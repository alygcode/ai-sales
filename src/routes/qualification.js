/**
 * Qualification Routes
 * 
 * Core API for the qualification engine
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { validateRequest } = require('../middleware/validation');
const logger = require('../utils/logger');

/**
 * @route POST /api/qualification/qualify
 * @desc Qualify a lead and get routing decision
 */
router.post('/qualify', authenticateToken, async (req, res) => {
  try {
    const { leadId, forceRequalify = false } = req.body;
    
    if (!leadId) {
      return res.status(400).json({ error: { message: 'leadId is required' } });
    }
    
    const qualificationEngine = req.app.get('qualificationEngine');
    
    // Get lead data
    const lead = await getLeadById(leadId);
    if (!lead) {
      return res.status(404).json({ error: { message: 'Lead not found' } });
    }
    
    // Qualify the lead
    const qualification = await qualificationEngine.qualifyLead(lead);
    
    // Store qualification
    await storeQualification(qualification);
    
    // Emit real-time update
    const io = req.app.get('io');
    io.to(`lead:${leadId}`).emit('qualification:complete', qualification);
    
    res.json({
      success: true,
      qualification
    });
    
  } catch (error) {
    logger.error('Qualification failed', { error });
    res.status(500).json({ error: { message: 'Qualification failed', details: error.message } });
  }
});

/**
 * @route POST /api/qualification/batch
 * @desc Qualify multiple leads
 */
router.post('/batch', authenticateToken, async (req, res) => {
  try {
    const { leadIds } = req.body;
    
    if (!leadIds || !Array.isArray(leadIds)) {
      return res.status(400).json({ error: { message: 'leadIds array is required' } });
    }
    
    const qualificationEngine = req.app.get('qualificationEngine');
    
    // Get all leads
    const leads = await Promise.all(leadIds.map(id => getLeadById(id)));
    const validLeads = leads.filter(Boolean);
    
    // Qualify batch
    const results = await qualificationEngine.qualifyBatch(validLeads);
    
    res.json({
      success: true,
      total: leadIds.length,
      qualified: results.filter(r => !r.error).length,
      failed: results.filter(r => r.error).length,
      results
    });
    
  } catch (error) {
    logger.error('Batch qualification failed', { error });
    res.status(500).json({ error: { message: 'Batch qualification failed' } });
  }
});

/**
 * @route GET /api/qualification/:leadId
 * @desc Get latest qualification for a lead
 */
router.get('/:leadId', authenticateToken, async (req, res) => {
  try {
    const { leadId } = req.params;
    
    const qualification = await getLatestQualification(leadId);
    
    if (!qualification) {
      return res.status(404).json({ error: { message: 'No qualification found' } });
    }
    
    res.json({ success: true, qualification });
    
  } catch (error) {
    logger.error('Failed to get qualification', { error });
    res.status(500).json({ error: { message: 'Failed to get qualification' } });
  }
});

/**
 * @route GET /api/qualification/:leadId/history
 * @desc Get qualification history for a lead
 */
router.get('/:leadId/history', authenticateToken, async (req, res) => {
  try {
    const { leadId } = req.params;
    const { limit = 10 } = req.query;
    
    const history = await getQualificationHistory(leadId, parseInt(limit));
    
    res.json({ success: true, history });
    
  } catch (error) {
    logger.error('Failed to get qualification history', { error });
    res.status(500).json({ error: { message: 'Failed to get history' } });
  }
});

/**
 * @route POST /api/qualification/:leadId/route
 * @desc Route a qualified lead to a rep
 */
router.post('/:leadId/route', authenticateToken, async (req, res) => {
  try {
    const { leadId } = req.params;
    const { repId, overrideReason } = req.body;
    
    const qualification = await getLatestQualification(leadId);
    if (!qualification) {
      return res.status(404).json({ error: { message: 'No qualification found' } });
    }
    
    const routingEngine = req.app.get('routingEngine');
    
    let assignment;
    if (repId) {
      // Manual override
      assignment = await routingEngine.reassignLead(leadId, repId, overrideReason || 'Manual override');
    } else {
      // Auto-route
      assignment = await routingEngine.routeLead(qualification);
    }
    
    // Emit real-time update
    const io = req.app.get('io');
    io.to(`lead:${leadId}`).emit('lead:assigned', assignment);
    io.to(`rep:${assignment.repId}`).emit('lead:new', { leadId, assignment });
    
    res.json({ success: true, assignment });
    
  } catch (error) {
    logger.error('Routing failed', { error });
    res.status(500).json({ error: { message: 'Routing failed' } });
  }
});

/**
 * @route POST /api/qualification/explain
 * @desc Get detailed explanation for a qualification decision
 */
router.post('/explain', authenticateToken, async (req, res) => {
  try {
    const { qualificationId } = req.body;
    
    const qualification = await getQualificationById(qualificationId);
    if (!qualification) {
      return res.status(404).json({ error: { message: 'Qualification not found' } });
    }
    
    // Generate detailed explanation
    const aiService = req.app.get('qualificationEngine').aiService;
    const explanation = await aiService.generate(`
      Provide a detailed explanation of this qualification decision:
      
      Decision: ${qualification.decision.action}
      Route To: ${qualification.decision.routeTo}
      Priority: ${qualification.decision.priority}
      Intent Score: ${qualification.intent.strength}
      Expected Value: ${qualification.expectedValue.totalExpectedValue}
      
      Key Signals:
      ${JSON.stringify(qualification.signals, null, 2)}
      
      Explain in plain English why this lead was qualified this way.
      Include specific data points that influenced the decision.
    `);
    
    res.json({
      success: true,
      explanation: {
        summary: qualification.explanation.summary,
        detailed: explanation,
        keyFactors: qualification.explanation.keyFactors,
        risks: qualification.explanation.risks
      }
    });
    
  } catch (error) {
    logger.error('Failed to generate explanation', { error });
    res.status(500).json({ error: { message: 'Failed to generate explanation' } });
  }
});

/**
 * @route GET /api/qualification/queue
 * @desc Get leads waiting for qualification
 */
router.get('/queue/pending', authenticateToken, async (req, res) => {
  try {
    const { limit = 50, priority } = req.query;
    
    const queue = await getPendingQualificationQueue(parseInt(limit), priority);
    
    res.json({ success: true, queue });
    
  } catch (error) {
    logger.error('Failed to get queue', { error });
    res.status(500).json({ error: { message: 'Failed to get queue' } });
  }
});

// Helper functions (would be in a service/repository in production)
const db = require('../database');

async function getLeadById(leadId) {
  try {
    const result = await db.query('SELECT * FROM leads WHERE id = $1', [leadId]);
    return result.rows[0];
  } catch {
    return null;
  }
}

async function storeQualification(qualification) {
  try {
    await db.query(`
      INSERT INTO qualifications 
      (id, lead_id, signals, intent_score, decision, route_to, priority, explanation, expected_value, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    `, [
      qualification.id,
      qualification.leadId,
      JSON.stringify(qualification.signals),
      qualification.intent.strength,
      qualification.decision.action,
      qualification.decision.routeTo,
      qualification.decision.priority,
      JSON.stringify(qualification.explanation),
      qualification.expectedValue.totalExpectedValue
    ]);
  } catch (error) {
    logger.error('Failed to store qualification', { error });
  }
}

async function getLatestQualification(leadId) {
  try {
    const result = await db.query(`
      SELECT * FROM qualifications 
      WHERE lead_id = $1 
      ORDER BY created_at DESC 
      LIMIT 1
    `, [leadId]);
    return result.rows[0];
  } catch {
    return null;
  }
}

async function getQualificationHistory(leadId, limit) {
  try {
    const result = await db.query(`
      SELECT * FROM qualifications 
      WHERE lead_id = $1 
      ORDER BY created_at DESC 
      LIMIT $2
    `, [leadId, limit]);
    return result.rows;
  } catch {
    return [];
  }
}

async function getQualificationById(id) {
  try {
    const result = await db.query('SELECT * FROM qualifications WHERE id = $1', [id]);
    return result.rows[0];
  } catch {
    return null;
  }
}

async function getPendingQualificationQueue(limit, priority) {
  try {
    let query = `
      SELECT l.* FROM leads l
      LEFT JOIN qualifications q ON l.id = q.lead_id
      WHERE q.id IS NULL OR q.created_at < NOW() - INTERVAL '24 hours'
    `;
    
    if (priority) {
      query += ` AND l.priority = $2`;
    }
    
    query += ` ORDER BY l.created_at DESC LIMIT $1`;
    
    const params = priority ? [limit, priority] : [limit];
    const result = await db.query(query, params);
    return result.rows;
  } catch {
    return [];
  }
}

module.exports = router;
