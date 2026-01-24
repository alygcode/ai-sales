/**
 * Feedback Routes
 * 
 * Human-in-the-loop feedback system.
 * Every rep interaction becomes training data.
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { authenticateToken } = require('../middleware/auth');
const logger = require('../utils/logger');
const db = require('../database');

/**
 * @route POST /api/feedback/lead
 * @desc Submit feedback on a lead qualification
 */
router.post('/lead', authenticateToken, async (req, res) => {
  try {
    const { leadId, feedbackType, reason, details, qualificationId } = req.body;
    const repId = req.user.id;
    
    // Validate feedback type
    const validTypes = [
      'bad_lead',           // Lead was poor quality
      'great_fit',          // Lead was excellent
      'wrong_timing',       // Timing was off
      'wrong_routing',      // Routed to wrong rep
      'missing_context',    // Missing important information
      'incorrect_priority', // Priority was wrong
      'good_qualification'  // Qualification was accurate
    ];
    
    if (!validTypes.includes(feedbackType)) {
      return res.status(400).json({ error: { message: 'Invalid feedback type' } });
    }
    
    const feedbackId = uuidv4();
    
    await db.query(`
      INSERT INTO feedback 
      (id, lead_id, qualification_id, rep_id, feedback_type, reason, details, processed, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, false, NOW())
    `, [feedbackId, leadId, qualificationId, repId, feedbackType, reason, JSON.stringify(details || {})]);
    
    // Trigger immediate learning for strong signals
    if (['bad_lead', 'great_fit'].includes(feedbackType)) {
      const learningLoop = req.app.get('learningLoop');
      await learningLoop.processFeedback({
        id: feedbackId,
        leadId,
        repId,
        feedbackType,
        reason
      });
    }
    
    logger.info(`Feedback received for lead ${leadId}`, { feedbackType, repId });
    
    res.json({
      success: true,
      feedbackId,
      message: 'Feedback recorded and will be used to improve qualification'
    });
    
  } catch (error) {
    logger.error('Failed to submit feedback', { error });
    res.status(500).json({ error: { message: 'Failed to submit feedback' } });
  }
});

/**
 * @route POST /api/feedback/outcome
 * @desc Record deal outcome (closed-won, closed-lost, etc.)
 */
router.post('/outcome', authenticateToken, async (req, res) => {
  try {
    const {
      leadId,
      outcome,         // 'closed_won', 'closed_lost', 'disqualified', 'nurture'
      dealValue,
      closeReason,
      competitorLost,
      salesCycleDays,
      notes
    } = req.body;
    const repId = req.user.id;
    
    const validOutcomes = ['closed_won', 'closed_lost', 'disqualified', 'nurture'];
    if (!validOutcomes.includes(outcome)) {
      return res.status(400).json({ error: { message: 'Invalid outcome' } });
    }
    
    const outcomeId = uuidv4();
    
    await db.query(`
      INSERT INTO outcomes 
      (id, lead_id, rep_id, outcome, deal_value, close_reason, competitor_lost, sales_cycle_days, notes, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    `, [outcomeId, leadId, repId, outcome, dealValue, closeReason, competitorLost, salesCycleDays, notes]);
    
    // Update lead status
    await db.query(`
      UPDATE leads 
      SET status = $2, 
          updated_at = NOW()
      WHERE id = $1
    `, [leadId, outcome]);
    
    // Update rep metrics
    if (outcome === 'closed_won') {
      await db.query(`
        UPDATE sales_reps 
        SET deals_won = deals_won + 1,
            total_revenue = total_revenue + $2
        WHERE id = $1
      `, [repId, dealValue || 0]);
    }
    
    // Release capacity
    const routingEngine = req.app.get('routingEngine');
    await routingEngine.releaseCapacity(repId);
    
    logger.info(`Outcome recorded for lead ${leadId}`, { outcome, dealValue });
    
    res.json({
      success: true,
      outcomeId,
      message: 'Outcome recorded'
    });
    
  } catch (error) {
    logger.error('Failed to record outcome', { error });
    res.status(500).json({ error: { message: 'Failed to record outcome' } });
  }
});

/**
 * @route POST /api/feedback/override
 * @desc Override a qualification decision
 */
router.post('/override', authenticateToken, async (req, res) => {
  try {
    const {
      qualificationId,
      newDecision,      // 'route_to_ae', 'route_to_sdr', 'nurture', 'disqualify'
      newPriority,
      reason
    } = req.body;
    const repId = req.user.id;
    
    // Get original qualification
    const original = await db.query(
      'SELECT * FROM qualifications WHERE id = $1',
      [qualificationId]
    );
    
    if (original.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Qualification not found' } });
    }
    
    const qualification = original.rows[0];
    
    // Store override
    const overrideId = uuidv4();
    await db.query(`
      INSERT INTO qualification_overrides 
      (id, qualification_id, lead_id, rep_id, original_decision, new_decision, original_priority, new_priority, reason, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    `, [
      overrideId,
      qualificationId,
      qualification.lead_id,
      repId,
      qualification.decision,
      newDecision,
      qualification.priority,
      newPriority,
      reason
    ]);
    
    // Update qualification
    await db.query(`
      UPDATE qualifications 
      SET decision = $2, 
          priority = $3, 
          overridden = true,
          override_reason = $4
      WHERE id = $1
    `, [qualificationId, newDecision, newPriority, reason]);
    
    // Record as feedback for learning
    await db.query(`
      INSERT INTO feedback 
      (id, lead_id, qualification_id, rep_id, feedback_type, reason, processed, created_at)
      VALUES ($1, $2, $3, $4, 'override', $5, false, NOW())
    `, [uuidv4(), qualification.lead_id, qualificationId, repId, reason]);
    
    logger.info(`Qualification overridden`, {
      qualificationId,
      originalDecision: qualification.decision,
      newDecision,
      repId
    });
    
    res.json({
      success: true,
      overrideId,
      message: 'Override recorded'
    });
    
  } catch (error) {
    logger.error('Failed to record override', { error });
    res.status(500).json({ error: { message: 'Failed to record override' } });
  }
});

/**
 * @route POST /api/feedback/call
 * @desc Record feedback after a call
 */
router.post('/call', authenticateToken, async (req, res) => {
  try {
    const {
      leadId,
      callId,
      callOutcome,     // 'positive', 'neutral', 'negative', 'no_answer'
      nextSteps,
      buyingSignals,
      objections,
      notes,
      scheduleFollowUp
    } = req.body;
    const repId = req.user.id;
    
    // Store call feedback
    const feedbackId = uuidv4();
    await db.query(`
      INSERT INTO call_feedback 
      (id, lead_id, call_id, rep_id, outcome, next_steps, buying_signals, objections, notes, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    `, [
      feedbackId,
      leadId,
      callId,
      repId,
      callOutcome,
      JSON.stringify(nextSteps || []),
      JSON.stringify(buyingSignals || []),
      JSON.stringify(objections || []),
      notes
    ]);
    
    // Update call recording with feedback
    if (callId) {
      await db.query(`
        UPDATE call_recordings 
        SET rep_feedback = $2
        WHERE id = $1
      `, [callId, JSON.stringify({ outcome: callOutcome, nextSteps, buyingSignals, objections })]);
    }
    
    // Schedule follow-up if requested
    if (scheduleFollowUp) {
      await db.query(`
        INSERT INTO tasks 
        (id, lead_id, rep_id, type, due_date, description, created_at)
        VALUES ($1, $2, $3, 'follow_up', $4, $5, NOW())
      `, [uuidv4(), leadId, repId, scheduleFollowUp.date, scheduleFollowUp.description]);
    }
    
    // Process signals for learning
    const signalProcessor = req.app.get('signalProcessor');
    await signalProcessor.processSignal('rep_call_feedback', leadId, {
      outcome: callOutcome,
      buyingSignals,
      objections
    });
    
    res.json({
      success: true,
      feedbackId,
      message: 'Call feedback recorded'
    });
    
  } catch (error) {
    logger.error('Failed to record call feedback', { error });
    res.status(500).json({ error: { message: 'Failed to record call feedback' } });
  }
});

/**
 * @route GET /api/feedback/stats
 * @desc Get feedback statistics for insights
 */
router.get('/stats', authenticateToken, async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    
    const stats = await db.query(`
      SELECT 
        feedback_type,
        COUNT(*) as count,
        COUNT(DISTINCT lead_id) as unique_leads
      FROM feedback
      WHERE created_at > NOW() - INTERVAL '${period}'
      GROUP BY feedback_type
    `);
    
    const outcomes = await db.query(`
      SELECT 
        outcome,
        COUNT(*) as count,
        AVG(deal_value) as avg_deal_value,
        AVG(sales_cycle_days) as avg_cycle
      FROM outcomes
      WHERE created_at > NOW() - INTERVAL '${period}'
      GROUP BY outcome
    `);
    
    const overrides = await db.query(`
      SELECT 
        original_decision,
        new_decision,
        COUNT(*) as count
      FROM qualification_overrides
      WHERE created_at > NOW() - INTERVAL '${period}'
      GROUP BY original_decision, new_decision
    `);
    
    res.json({
      success: true,
      period,
      feedbackByType: stats.rows,
      outcomeStats: outcomes.rows,
      overridePatterns: overrides.rows,
      insights: generateFeedbackInsights(stats.rows, outcomes.rows, overrides.rows)
    });
    
  } catch (error) {
    logger.error('Failed to get feedback stats', { error });
    res.status(500).json({ error: { message: 'Failed to get stats' } });
  }
});

/**
 * @route GET /api/feedback/learning
 * @desc Get learning loop metrics and insights
 */
router.get('/learning', authenticateToken, async (req, res) => {
  try {
    const learningLoop = req.app.get('learningLoop');
    
    const metrics = learningLoop.getMetrics();
    const weights = learningLoop.getSignalWeights();
    
    // Get recent learning cycles
    const cycles = await db.query(`
      SELECT * FROM learning_cycles
      ORDER BY timestamp DESC
      LIMIT 10
    `);
    
    res.json({
      success: true,
      metrics,
      currentSignalWeights: weights,
      recentCycles: cycles.rows
    });
    
  } catch (error) {
    logger.error('Failed to get learning metrics', { error });
    res.status(500).json({ error: { message: 'Failed to get learning metrics' } });
  }
});

// Helper function
function generateFeedbackInsights(feedbackStats, outcomeStats, overridePatterns) {
  const insights = [];
  
  // Check for high bad_lead rate
  const badLeadFeedback = feedbackStats.find(f => f.feedback_type === 'bad_lead');
  const totalFeedback = feedbackStats.reduce((sum, f) => sum + parseInt(f.count), 0);
  
  if (badLeadFeedback && parseInt(badLeadFeedback.count) / totalFeedback > 0.3) {
    insights.push({
      type: 'warning',
      message: 'High rate of bad lead feedback - review qualification criteria'
    });
  }
  
  // Check for frequent overrides
  const totalOverrides = overridePatterns.reduce((sum, o) => sum + parseInt(o.count), 0);
  if (totalOverrides > 20) {
    insights.push({
      type: 'info',
      message: 'Frequent overrides detected - learning loop is adjusting'
    });
  }
  
  // Check win rate
  const won = outcomeStats.find(o => o.outcome === 'closed_won');
  const lost = outcomeStats.find(o => o.outcome === 'closed_lost');
  
  if (won && lost) {
    const winRate = parseInt(won.count) / (parseInt(won.count) + parseInt(lost.count));
    if (winRate > 0.3) {
      insights.push({
        type: 'success',
        message: `Win rate: ${(winRate * 100).toFixed(1)}% - qualification is effective`
      });
    }
  }
  
  return insights;
}

module.exports = router;
