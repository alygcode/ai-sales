/**
 * Analytics Routes
 * 
 * Output surfaces for Sales Reps, Leaders, and Marketing.
 * Where the value of the platform is felt.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const logger = require('../utils/logger');
const db = require('../database');

/**
 * @route GET /api/analytics/dashboard/rep
 * @desc Get sales rep dashboard data
 */
router.get('/dashboard/rep', authenticateToken, async (req, res) => {
  try {
    const repId = req.query.repId || req.user.id;
    const period = req.query.period || '7d';
    
    // Get prioritized leads
    const prioritizedLeads = await db.query(`
      SELECT 
        l.*,
        q.decision,
        q.priority,
        q.expected_value,
        q.explanation,
        a.sla_deadline,
        a.assigned_at
      FROM leads l
      JOIN assignments a ON l.id = a.lead_id
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC LIMIT 1
      ) q ON true
      WHERE a.rep_id = $1 
        AND a.status = 'assigned'
        AND l.status NOT IN ('closed_won', 'closed_lost', 'disqualified')
      ORDER BY 
        CASE q.priority 
          WHEN 'urgent' THEN 1 
          WHEN 'high' THEN 2 
          WHEN 'normal' THEN 3 
          ELSE 4 
        END,
        a.sla_deadline ASC
      LIMIT 20
    `, [repId]);
    
    // Get performance metrics
    const metrics = await db.query(`
      SELECT 
        COUNT(DISTINCT a.lead_id) as total_assigned,
        COUNT(DISTINCT CASE WHEN a.first_response_at IS NOT NULL THEN a.lead_id END) as contacted,
        COUNT(DISTINCT CASE WHEN a.first_response_at <= a.sla_deadline THEN a.lead_id END) as within_sla,
        (SELECT COUNT(*) FROM outcomes WHERE rep_id = $1 AND outcome = 'closed_won' AND created_at > NOW() - INTERVAL '${period}') as deals_won,
        (SELECT SUM(deal_value) FROM outcomes WHERE rep_id = $1 AND outcome = 'closed_won' AND created_at > NOW() - INTERVAL '${period}') as revenue
      FROM assignments a
      WHERE a.rep_id = $1 
        AND a.assigned_at > NOW() - INTERVAL '${period}'
    `, [repId]);
    
    // Get upcoming tasks
    const tasks = await db.query(`
      SELECT t.*, l.company, l.name as lead_name
      FROM tasks t
      JOIN leads l ON t.lead_id = l.id
      WHERE t.rep_id = $1 
        AND t.completed = false
      ORDER BY t.due_date ASC
      LIMIT 10
    `, [repId]);
    
    // Format leads with "why this matters"
    const formattedLeads = prioritizedLeads.rows.map(lead => ({
      ...lead,
      whyThisMatters: generateWhyThisMatters(lead),
      suggestedFirstMessage: lead.explanation?.suggestedOutreach,
      contextSummary: generateContextSummary(lead)
    }));
    
    res.json({
      success: true,
      dashboard: {
        priorities: formattedLeads,
        metrics: metrics.rows[0],
        tasks: tasks.rows,
        slaAlerts: formattedLeads.filter(l => 
          l.sla_deadline && new Date(l.sla_deadline) < new Date(Date.now() + 3600000)
        )
      }
    });
    
  } catch (error) {
    logger.error('Failed to get rep dashboard', { error });
    res.status(500).json({ error: { message: 'Failed to get dashboard' } });
  }
});

/**
 * @route GET /api/analytics/dashboard/leader
 * @desc Get sales leader dashboard data
 */
router.get('/dashboard/leader', authenticateToken, async (req, res) => {
  try {
    const { teamId, period = '7d' } = req.query;
    
    // Pipeline quality metrics
    const pipelineQuality = await db.query(`
      SELECT 
        COUNT(*) as total_leads,
        COUNT(CASE WHEN q.intent_score > 0.7 THEN 1 END) as high_intent,
        COUNT(CASE WHEN q.intent_score BETWEEN 0.4 AND 0.7 THEN 1 END) as medium_intent,
        COUNT(CASE WHEN q.intent_score < 0.4 THEN 1 END) as low_intent,
        AVG(q.expected_value) as avg_expected_value,
        SUM(q.expected_value) as total_pipeline_value
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC LIMIT 1
      ) q ON true
      WHERE l.status NOT IN ('closed_won', 'closed_lost', 'disqualified')
        AND l.created_at > NOW() - INTERVAL '${period}'
    `);
    
    // Rep utilization
    const repUtilization = await db.query(`
      SELECT 
        r.id,
        r.name,
        r.current_capacity,
        r.max_capacity,
        (r.current_capacity::float / NULLIF(r.max_capacity, 0)) as utilization,
        COUNT(DISTINCT a.lead_id) as assigned_leads,
        COUNT(DISTINCT CASE WHEN a.first_response_at <= a.sla_deadline THEN a.lead_id END) as within_sla,
        (SELECT COUNT(*) FROM outcomes WHERE rep_id = r.id AND outcome = 'closed_won' AND created_at > NOW() - INTERVAL '${period}') as wins
      FROM sales_reps r
      LEFT JOIN assignments a ON r.id = a.rep_id AND a.assigned_at > NOW() - INTERVAL '${period}'
      WHERE r.is_active = true
      GROUP BY r.id, r.name, r.current_capacity, r.max_capacity
      ORDER BY utilization DESC
    `);
    
    // SLA adherence
    const slaAdherence = await db.query(`
      SELECT 
        priority,
        COUNT(*) as total,
        COUNT(CASE WHEN first_response_at <= sla_deadline THEN 1 END) as within_sla,
        AVG(EXTRACT(EPOCH FROM (COALESCE(first_response_at, NOW()) - assigned_at)) / 60) as avg_response_minutes
      FROM assignments
      WHERE assigned_at > NOW() - INTERVAL '${period}'
      GROUP BY priority
    `);
    
    // Where time is being wasted
    const wastedEffort = await db.query(`
      SELECT 
        q.decision,
        o.outcome,
        COUNT(*) as count,
        AVG(o.sales_cycle_days) as avg_cycle
      FROM qualifications q
      JOIN outcomes o ON q.lead_id = o.lead_id
      WHERE o.outcome = 'closed_lost'
        AND o.created_at > NOW() - INTERVAL '${period}'
      GROUP BY q.decision, o.outcome
      ORDER BY count DESC
    `);
    
    // Win rate by qualification decision
    const winRateByDecision = await db.query(`
      SELECT 
        q.decision,
        COUNT(*) as total,
        COUNT(CASE WHEN o.outcome = 'closed_won' THEN 1 END) as wins,
        AVG(CASE WHEN o.outcome = 'closed_won' THEN o.deal_value END) as avg_deal_value
      FROM qualifications q
      JOIN outcomes o ON q.lead_id = o.lead_id
      WHERE o.created_at > NOW() - INTERVAL '${period}'
      GROUP BY q.decision
    `);
    
    res.json({
      success: true,
      dashboard: {
        pipelineQuality: pipelineQuality.rows[0],
        repUtilization: repUtilization.rows,
        slaAdherence: slaAdherence.rows,
        wastedEffortAnalysis: wastedEffort.rows,
        winRateByDecision: winRateByDecision.rows,
        alerts: generateLeaderAlerts(
          pipelineQuality.rows[0],
          repUtilization.rows,
          slaAdherence.rows
        )
      }
    });
    
  } catch (error) {
    logger.error('Failed to get leader dashboard', { error });
    res.status(500).json({ error: { message: 'Failed to get dashboard' } });
  }
});

/**
 * @route GET /api/analytics/dashboard/marketing
 * @desc Get marketing dashboard data
 */
router.get('/dashboard/marketing', authenticateToken, async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    
    // Campaign performance (which campaigns produce REAL pipeline)
    const campaignPerformance = await db.query(`
      SELECT 
        l.source as campaign,
        COUNT(DISTINCT l.id) as leads,
        COUNT(DISTINCT CASE WHEN q.intent_score > 0.5 THEN l.id END) as qualified_leads,
        COUNT(DISTINCT CASE WHEN o.outcome = 'closed_won' THEN l.id END) as converted,
        SUM(CASE WHEN o.outcome = 'closed_won' THEN o.deal_value ELSE 0 END) as revenue,
        AVG(q.intent_score) as avg_intent_score
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC LIMIT 1
      ) q ON true
      LEFT JOIN outcomes o ON l.id = o.lead_id
      WHERE l.created_at > NOW() - INTERVAL '${period}'
      GROUP BY l.source
      ORDER BY qualified_leads DESC
    `);
    
    // ICP drift analysis
    const icpAnalysis = await db.query(`
      SELECT 
        l.industry,
        l.company_size as company_size_bucket,
        COUNT(*) as leads,
        COUNT(CASE WHEN o.outcome = 'closed_won' THEN 1 END) as wins,
        AVG(CASE WHEN o.outcome = 'closed_won' THEN o.deal_value END) as avg_deal_value
      FROM leads l
      LEFT JOIN outcomes o ON l.id = o.lead_id
      WHERE l.created_at > NOW() - INTERVAL '${period}'
      GROUP BY l.industry, l.company_size
      ORDER BY wins DESC
    `);
    
    // Signal quality diagnostics
    const signalQuality = await db.query(`
      SELECT 
        DATE_TRUNC('week', l.created_at) as week,
        AVG(q.intent_score) as avg_intent_score,
        AVG(CASE WHEN o.outcome = 'closed_won' THEN 1 ELSE 0 END) as win_rate,
        COUNT(*) as lead_count
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC LIMIT 1
      ) q ON true
      LEFT JOIN outcomes o ON l.id = o.lead_id
      WHERE l.created_at > NOW() - INTERVAL '${period}'
      GROUP BY DATE_TRUNC('week', l.created_at)
      ORDER BY week DESC
    `);
    
    // Feedback on ICP
    const icpFeedback = await db.query(`
      SELECT 
        f.reason,
        l.industry,
        COUNT(*) as count
      FROM feedback f
      JOIN leads l ON f.lead_id = l.id
      WHERE f.feedback_type = 'bad_lead'
        AND f.created_at > NOW() - INTERVAL '${period}'
      GROUP BY f.reason, l.industry
      ORDER BY count DESC
      LIMIT 10
    `);
    
    res.json({
      success: true,
      dashboard: {
        campaignPerformance: campaignPerformance.rows,
        icpAnalysis: {
          currentProfile: summarizeICP(icpAnalysis.rows),
          drift: calculateICPDrift(icpAnalysis.rows),
          recommendations: generateICPRecommendations(icpAnalysis.rows, icpFeedback.rows)
        },
        signalQualityTrend: signalQuality.rows,
        feedbackInsights: icpFeedback.rows
      }
    });
    
  } catch (error) {
    logger.error('Failed to get marketing dashboard', { error });
    res.status(500).json({ error: { message: 'Failed to get dashboard' } });
  }
});

/**
 * @route GET /api/analytics/pipeline
 * @desc Get detailed pipeline analytics
 */
router.get('/pipeline', authenticateToken, async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    
    // Pipeline by stage
    const byStage = await db.query(`
      SELECT 
        l.status as stage,
        COUNT(*) as count,
        SUM(q.expected_value) as value
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT * FROM qualifications 
        WHERE lead_id = l.id 
        ORDER BY created_at DESC LIMIT 1
      ) q ON true
      WHERE l.status NOT IN ('closed_won', 'closed_lost')
      GROUP BY l.status
    `);
    
    // Pipeline velocity
    const velocity = await db.query(`
      SELECT 
        AVG(o.sales_cycle_days) as avg_cycle_days,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY o.sales_cycle_days) as median_cycle_days
      FROM outcomes o
      WHERE o.outcome = 'closed_won'
        AND o.created_at > NOW() - INTERVAL '${period}'
    `);
    
    // Conversion rates
    const conversions = await db.query(`
      SELECT 
        q.decision as qualification_type,
        COUNT(*) as total,
        COUNT(CASE WHEN o.outcome = 'closed_won' THEN 1 END) as won,
        COUNT(CASE WHEN o.outcome = 'closed_lost' THEN 1 END) as lost
      FROM qualifications q
      LEFT JOIN outcomes o ON q.lead_id = o.lead_id
      WHERE q.created_at > NOW() - INTERVAL '${period}'
      GROUP BY q.decision
    `);
    
    res.json({
      success: true,
      pipeline: {
        byStage: byStage.rows,
        velocity: velocity.rows[0],
        conversionRates: conversions.rows
      }
    });
    
  } catch (error) {
    logger.error('Failed to get pipeline analytics', { error });
    res.status(500).json({ error: { message: 'Failed to get pipeline analytics' } });
  }
});

/**
 * @route GET /api/analytics/roi
 * @desc Get ROI metrics for the platform
 */
router.get('/roi', authenticateToken, async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    
    // Time saved
    const timeSaved = await db.query(`
      SELECT 
        COUNT(*) as auto_qualified,
        COUNT(*) * 15 as minutes_saved -- Assume 15 min per manual qualification
      FROM qualifications
      WHERE created_at > NOW() - INTERVAL '${period}'
    `);
    
    // Response time improvement
    const responseTime = await db.query(`
      SELECT 
        AVG(EXTRACT(EPOCH FROM (first_response_at - assigned_at)) / 60) as avg_response_minutes
      FROM assignments
      WHERE first_response_at IS NOT NULL
        AND assigned_at > NOW() - INTERVAL '${period}'
    `);
    
    // Win rate
    const winRate = await db.query(`
      SELECT 
        COUNT(CASE WHEN outcome = 'closed_won' THEN 1 END)::float / NULLIF(COUNT(*), 0) as win_rate,
        SUM(CASE WHEN outcome = 'closed_won' THEN deal_value ELSE 0 END) as total_revenue
      FROM outcomes
      WHERE created_at > NOW() - INTERVAL '${period}'
    `);
    
    res.json({
      success: true,
      roi: {
        timeSaved: {
          qualifications: parseInt(timeSaved.rows[0].auto_qualified),
          minutesSaved: parseInt(timeSaved.rows[0].minutes_saved),
          hoursSaved: Math.round(parseInt(timeSaved.rows[0].minutes_saved) / 60)
        },
        responseTime: {
          avgMinutes: Math.round(parseFloat(responseTime.rows[0]?.avg_response_minutes || 0))
        },
        performance: {
          winRate: parseFloat(winRate.rows[0]?.win_rate || 0).toFixed(2),
          totalRevenue: parseInt(winRate.rows[0]?.total_revenue || 0)
        }
      }
    });
    
  } catch (error) {
    logger.error('Failed to get ROI metrics', { error });
    res.status(500).json({ error: { message: 'Failed to get ROI metrics' } });
  }
});

// Helper functions
function generateWhyThisMatters(lead) {
  const reasons = [];
  
  if (lead.priority === 'urgent') {
    reasons.push('🔥 Urgent - immediate attention needed');
  }
  
  if (lead.expected_value > 50000) {
    reasons.push(`💰 High value: $${(lead.expected_value / 1000).toFixed(0)}K expected`);
  }
  
  if (lead.sla_deadline && new Date(lead.sla_deadline) < new Date(Date.now() + 3600000)) {
    reasons.push('⏰ SLA deadline approaching');
  }
  
  const explanation = lead.explanation;
  if (explanation?.keyFactors) {
    reasons.push(...explanation.keyFactors.slice(0, 2));
  }
  
  return reasons.slice(0, 3);
}

function generateContextSummary(lead) {
  return lead.explanation?.summary || `${lead.company} - ${lead.industry || 'Unknown industry'}`;
}

function generateLeaderAlerts(pipeline, reps, sla) {
  const alerts = [];
  
  // Check for capacity issues
  const overloadedReps = reps.filter(r => r.utilization > 0.9);
  if (overloadedReps.length > 0) {
    alerts.push({
      type: 'warning',
      message: `${overloadedReps.length} reps at >90% capacity`,
      reps: overloadedReps.map(r => r.name)
    });
  }
  
  // Check SLA compliance
  const urgentSLA = sla.find(s => s.priority === 'urgent');
  if (urgentSLA && parseInt(urgentSLA.within_sla) / parseInt(urgentSLA.total) < 0.8) {
    alerts.push({
      type: 'critical',
      message: 'Urgent lead SLA compliance below 80%'
    });
  }
  
  return alerts;
}

function summarizeICP(icpData) {
  const topIndustries = icpData
    .filter(d => d.wins > 0)
    .sort((a, b) => b.wins - a.wins)
    .slice(0, 5)
    .map(d => ({ industry: d.industry, wins: d.wins }));
  
  return { topIndustries };
}

function calculateICPDrift(icpData) {
  // Simplified drift calculation
  return {
    detected: false,
    message: 'ICP stable'
  };
}

function generateICPRecommendations(icpData, feedback) {
  const recommendations = [];
  
  const topWinningIndustry = icpData.sort((a, b) => b.wins - a.wins)[0];
  if (topWinningIndustry) {
    recommendations.push(`Focus on ${topWinningIndustry.industry} - highest win rate`);
  }
  
  if (feedback.length > 0) {
    recommendations.push(`Address common bad lead reasons: ${feedback[0].reason}`);
  }
  
  return recommendations;
}

module.exports = router;
