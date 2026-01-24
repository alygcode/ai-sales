/**
 * Leads Routes
 * 
 * CRUD operations and management for leads
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { authenticateToken } = require('../middleware/auth');
const logger = require('../utils/logger');
const db = require('../database');

/**
 * @route GET /api/leads
 * @desc Get all leads with pagination and filters
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 50,
      status,
      priority,
      industry,
      assignedTo,
      search,
      sortBy = 'created_at',
      sortOrder = 'DESC'
    } = req.query;
    
    const offset = (parseInt(page) - 1) * parseInt(limit);
    
    let query = 'SELECT * FROM leads WHERE 1=1';
    const params = [];
    let paramIndex = 1;
    
    if (status) {
      query += ` AND status = $${paramIndex++}`;
      params.push(status);
    }
    
    if (priority) {
      query += ` AND priority = $${paramIndex++}`;
      params.push(priority);
    }
    
    if (industry) {
      query += ` AND industry = $${paramIndex++}`;
      params.push(industry);
    }
    
    if (assignedTo) {
      query += ` AND assigned_to = $${paramIndex++}`;
      params.push(assignedTo);
    }
    
    if (search) {
      query += ` AND (company ILIKE $${paramIndex} OR email ILIKE $${paramIndex} OR name ILIKE $${paramIndex++})`;
      params.push(`%${search}%`);
    }
    
    // Count total
    const countResult = await db.query(
      query.replace('SELECT *', 'SELECT COUNT(*)'),
      params
    );
    const total = parseInt(countResult.rows[0].count);
    
    // Add sorting and pagination
    const validSortColumns = ['created_at', 'company', 'priority', 'status'];
    const sortColumn = validSortColumns.includes(sortBy) ? sortBy : 'created_at';
    const order = sortOrder.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    
    query += ` ORDER BY ${sortColumn} ${order} LIMIT $${paramIndex++} OFFSET $${paramIndex}`;
    params.push(parseInt(limit), offset);
    
    const result = await db.query(query, params);
    
    res.json({
      success: true,
      data: result.rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
    
  } catch (error) {
    logger.error('Failed to get leads', { error });
    res.status(500).json({ error: { message: 'Failed to get leads' } });
  }
});

/**
 * @route GET /api/leads/prioritized
 * @desc Get leads prioritized by qualification score
 */
router.get('/prioritized', authenticateToken, async (req, res) => {
  try {
    const { repId, limit = 20 } = req.query;
    
    let query = `
      SELECT 
        l.*,
        q.decision,
        q.priority as qualification_priority,
        q.expected_value,
        q.intent_score,
        q.explanation,
        a.sla_deadline,
        a.assigned_at
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC 
        LIMIT 1
      ) q ON true
      LEFT JOIN LATERAL (
        SELECT * FROM assignments 
        WHERE lead_id = l.id AND status = 'assigned'
        ORDER BY assigned_at DESC 
        LIMIT 1
      ) a ON true
      WHERE l.status NOT IN ('closed_won', 'closed_lost', 'disqualified')
    `;
    
    const params = [];
    
    if (repId) {
      query += ` AND a.rep_id = $1`;
      params.push(repId);
    }
    
    query += `
      ORDER BY 
        CASE q.priority 
          WHEN 'urgent' THEN 1 
          WHEN 'high' THEN 2 
          WHEN 'normal' THEN 3 
          ELSE 4 
        END,
        q.expected_value DESC NULLS LAST,
        a.sla_deadline ASC NULLS LAST
      LIMIT $${params.length + 1}
    `;
    params.push(parseInt(limit));
    
    const result = await db.query(query, params);
    
    // Format response with "why this matters" explanations
    const prioritizedLeads = result.rows.map(lead => ({
      ...lead,
      whyThisMatters: formatWhyThisMatters(lead),
      suggestedAction: formatSuggestedAction(lead)
    }));
    
    res.json({
      success: true,
      leads: prioritizedLeads
    });
    
  } catch (error) {
    logger.error('Failed to get prioritized leads', { error });
    res.status(500).json({ error: { message: 'Failed to get prioritized leads' } });
  }
});

/**
 * @route GET /api/leads/:id
 * @desc Get a single lead with full details
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    
    // Get lead with related data
    const leadResult = await db.query('SELECT * FROM leads WHERE id = $1', [id]);
    
    if (leadResult.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Lead not found' } });
    }
    
    const lead = leadResult.rows[0];
    
    // Get latest qualification
    const qualResult = await db.query(`
      SELECT * FROM qualifications 
      WHERE lead_id = $1 
      ORDER BY created_at DESC 
      LIMIT 1
    `, [id]);
    
    // Get assignment
    const assignResult = await db.query(`
      SELECT a.*, r.name as rep_name, r.email as rep_email
      FROM assignments a
      LEFT JOIN sales_reps r ON a.rep_id = r.id
      WHERE a.lead_id = $1 AND a.status = 'assigned'
      ORDER BY a.assigned_at DESC
      LIMIT 1
    `, [id]);
    
    // Get activity timeline
    const activityResult = await db.query(`
      SELECT * FROM activities
      WHERE lead_id = $1
      ORDER BY created_at DESC
      LIMIT 20
    `, [id]);
    
    res.json({
      success: true,
      lead: {
        ...lead,
        qualification: qualResult.rows[0] || null,
        assignment: assignResult.rows[0] || null,
        activities: activityResult.rows
      }
    });
    
  } catch (error) {
    logger.error('Failed to get lead', { error });
    res.status(500).json({ error: { message: 'Failed to get lead' } });
  }
});

/**
 * @route POST /api/leads
 * @desc Create a new lead
 */
router.post('/', authenticateToken, async (req, res) => {
  try {
    const {
      email,
      name,
      company,
      title,
      phone,
      industry,
      companySize,
      website,
      source,
      territory,
      customFields
    } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: { message: 'Email is required' } });
    }
    
    // Check for existing lead
    const existing = await db.query('SELECT id FROM leads WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ 
        error: { message: 'Lead with this email already exists' },
        existingLeadId: existing.rows[0].id
      });
    }
    
    const id = uuidv4();
    
    await db.query(`
      INSERT INTO leads 
      (id, email, name, company, title, phone, industry, company_size, website, source, territory, custom_fields, status, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'new', NOW())
    `, [id, email, name, company, title, phone, industry, companySize, website, source, territory, JSON.stringify(customFields || {})]);
    
    // Trigger automatic qualification
    const qualificationEngine = req.app.get('qualificationEngine');
    const signalProcessor = req.app.get('signalProcessor');
    
    // Process initial signals if provided
    if (req.body.initialSignals) {
      await signalProcessor.processSignalBatch(
        req.body.initialSignals.map(s => ({ ...s, leadId: id }))
      );
    }
    
    // Auto-qualify
    const lead = { id, email, name, company, industry, companySize, territory };
    const qualification = await qualificationEngine.qualifyLead(lead);
    
    // Emit new lead event
    const io = req.app.get('io');
    io.to('dashboard:sales').emit('lead:new', { lead, qualification });
    
    res.status(201).json({
      success: true,
      lead: { id, ...req.body },
      qualification
    });
    
  } catch (error) {
    logger.error('Failed to create lead', { error });
    res.status(500).json({ error: { message: 'Failed to create lead' } });
  }
});

/**
 * @route PUT /api/leads/:id
 * @desc Update a lead
 */
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    
    // Build dynamic update query
    const fields = [];
    const values = [];
    let paramIndex = 1;
    
    const allowedFields = [
      'name', 'company', 'title', 'phone', 'industry',
      'company_size', 'website', 'territory', 'status', 'custom_fields'
    ];
    
    for (const [key, value] of Object.entries(updates)) {
      const dbKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
      if (allowedFields.includes(dbKey)) {
        fields.push(`${dbKey} = $${paramIndex++}`);
        values.push(key === 'customFields' ? JSON.stringify(value) : value);
      }
    }
    
    if (fields.length === 0) {
      return res.status(400).json({ error: { message: 'No valid fields to update' } });
    }
    
    fields.push(`updated_at = NOW()`);
    values.push(id);
    
    await db.query(
      `UPDATE leads SET ${fields.join(', ')} WHERE id = $${paramIndex}`,
      values
    );
    
    // Get updated lead
    const result = await db.query('SELECT * FROM leads WHERE id = $1', [id]);
    
    res.json({
      success: true,
      lead: result.rows[0]
    });
    
  } catch (error) {
    logger.error('Failed to update lead', { error });
    res.status(500).json({ error: { message: 'Failed to update lead' } });
  }
});

/**
 * @route POST /api/leads/:id/activity
 * @desc Log an activity for a lead
 */
router.post('/:id/activity', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { type, description, metadata } = req.body;
    
    const activityId = uuidv4();
    
    await db.query(`
      INSERT INTO activities 
      (id, lead_id, type, description, metadata, user_id, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
    `, [activityId, id, type, description, JSON.stringify(metadata || {}), req.user.id]);
    
    res.status(201).json({
      success: true,
      activity: { id: activityId, type, description, metadata }
    });
    
  } catch (error) {
    logger.error('Failed to log activity', { error });
    res.status(500).json({ error: { message: 'Failed to log activity' } });
  }
});

/**
 * @route POST /api/leads/:id/convert
 * @desc Convert a lead to opportunity
 */
router.post('/:id/convert', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { dealValue, expectedCloseDate, notes } = req.body;
    
    // Update lead status
    await db.query(`
      UPDATE leads 
      SET status = 'converted', converted_at = NOW()
      WHERE id = $1
    `, [id]);
    
    // Create opportunity
    const opportunityId = uuidv4();
    await db.query(`
      INSERT INTO opportunities 
      (id, lead_id, deal_value, expected_close_date, notes, stage, created_at)
      VALUES ($1, $2, $3, $4, $5, 'qualification', NOW())
    `, [opportunityId, id, dealValue, expectedCloseDate, notes]);
    
    res.json({
      success: true,
      opportunityId,
      message: 'Lead converted to opportunity'
    });
    
  } catch (error) {
    logger.error('Failed to convert lead', { error });
    res.status(500).json({ error: { message: 'Failed to convert lead' } });
  }
});

// Helper functions
function formatWhyThisMatters(lead) {
  const reasons = [];
  
  if (lead.qualification_priority === 'urgent') {
    reasons.push('High urgency - immediate response needed');
  }
  
  if (lead.expected_value > 50000) {
    reasons.push(`High value opportunity ($${lead.expected_value.toLocaleString()})`);
  }
  
  if (lead.intent_score > 0.7) {
    reasons.push('Strong buying signals detected');
  }
  
  if (lead.sla_deadline && new Date(lead.sla_deadline) < new Date(Date.now() + 3600000)) {
    reasons.push('SLA deadline approaching');
  }
  
  return reasons.length > 0 ? reasons : ['Standard priority lead'];
}

function formatSuggestedAction(lead) {
  if (lead.qualification_priority === 'urgent') {
    return 'Call immediately';
  }
  if (lead.intent_score > 0.7) {
    return 'Send personalized email and schedule call';
  }
  return 'Review and reach out within SLA';
}

module.exports = router;
