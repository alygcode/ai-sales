/**
 * Routing Engine
 * 
 * Intelligent routing that considers:
 * - Rep availability and capacity
 * - Skill match and industry expertise
 * - Deal size thresholds
 * - SLAs and response-time targets
 * - Territory assignments
 * - Round-robin fairness
 * 
 * The platform should OWN the decision, not defer it to the CRM.
 */

const logger = require('../utils/logger');
const db = require('../database');
const { getRedisClient } = require('../cache/redis');

class RoutingEngine {
  constructor() {
    this.routingStrategies = {
      ROUND_ROBIN: 'round_robin',
      SKILL_MATCH: 'skill_match',
      CAPACITY_BASED: 'capacity_based',
      TERRITORY: 'territory',
      HYBRID: 'hybrid'
    };
    
    this.defaultStrategy = this.routingStrategies.HYBRID;
    this.slaTargets = {
      urgent: 5,     // 5 minutes
      high: 60,      // 1 hour
      normal: 240,   // 4 hours
      low: 1440      // 24 hours
    };
    
    this.repCache = new Map();
    this.lastAssignments = new Map();
  }

  /**
   * Route a qualified lead to the best available rep
   */
  async routeLead(qualification, routingPreference = null) {
    const { leadId, decision } = qualification;
    const { routeTo, priority, timing } = decision;
    
    logger.info(`Routing lead ${leadId}`, { routeTo, priority });
    
    // Get available reps
    const availableReps = await this.getAvailableReps(routeTo);
    
    if (availableReps.length === 0) {
      logger.warn(`No available reps for ${routeTo}`, { leadId });
      return this.handleNoAvailableReps(qualification);
    }
    
    // Score reps based on routing criteria
    const scoredReps = await this.scoreReps(
      availableReps, 
      qualification, 
      routingPreference
    );
    
    // Select best rep
    const selectedRep = scoredReps[0];
    
    // Create assignment
    const assignment = await this.createAssignment({
      leadId,
      repId: selectedRep.id,
      qualificationId: qualification.id,
      priority,
      slaTarget: this.calculateSlaTarget(timing, priority),
      reason: this.generateRoutingReason(selectedRep, qualification),
      score: selectedRep.routingScore
    });
    
    // Update rep capacity
    await this.updateRepCapacity(selectedRep.id);
    
    // Record assignment for round-robin fairness
    this.lastAssignments.set(routeTo, selectedRep.id);
    
    logger.info(`Lead ${leadId} assigned to rep ${selectedRep.id}`, {
      reason: assignment.reason,
      slaMinutes: assignment.slaTarget
    });
    
    return assignment;
  }

  /**
   * Get available reps for a role type
   */
  async getAvailableReps(roleType) {
    const query = `
      SELECT 
        r.id,
        r.name,
        r.email,
        r.role,
        r.territories,
        r.industries,
        r.deal_size_min,
        r.deal_size_max,
        r.current_capacity,
        r.max_capacity,
        r.skills,
        r.win_rate,
        r.avg_deal_size,
        r.availability_status,
        r.last_assigned_at
      FROM sales_reps r
      WHERE r.role = $1
        AND r.is_active = true
        AND r.availability_status IN ('available', 'limited')
        AND r.current_capacity < r.max_capacity
      ORDER BY r.current_capacity ASC
    `;
    
    try {
      const result = await db.query(query, [roleType]);
      return result.rows;
    } catch (error) {
      logger.error('Failed to get available reps', { error, roleType });
      return [];
    }
  }

  /**
   * Score reps based on multiple criteria
   */
  async scoreReps(reps, qualification, preference) {
    const { leadId, signals, dealEstimate, explanation } = qualification;
    const leadData = await this.getLeadData(leadId);
    
    const scoredReps = reps.map(rep => {
      let score = 0;
      const scoreBreakdown = {};
      
      // 1. Territory match (20%)
      const territoryScore = this.scoreTerritory(rep, leadData);
      score += territoryScore * 0.20;
      scoreBreakdown.territory = territoryScore;
      
      // 2. Industry expertise (25%)
      const industryScore = this.scoreIndustryExpertise(rep, leadData.industry);
      score += industryScore * 0.25;
      scoreBreakdown.industry = industryScore;
      
      // 3. Deal size fit (15%)
      const dealSizeScore = this.scoreDealSizeFit(rep, dealEstimate);
      score += dealSizeScore * 0.15;
      scoreBreakdown.dealSize = dealSizeScore;
      
      // 4. Capacity availability (15%)
      const capacityScore = this.scoreCapacity(rep);
      score += capacityScore * 0.15;
      scoreBreakdown.capacity = capacityScore;
      
      // 5. Historical performance (15%)
      const performanceScore = this.scorePerformance(rep);
      score += performanceScore * 0.15;
      scoreBreakdown.performance = performanceScore;
      
      // 6. Round-robin fairness (10%)
      const fairnessScore = this.scoreFairness(rep);
      score += fairnessScore * 0.10;
      scoreBreakdown.fairness = fairnessScore;
      
      return {
        ...rep,
        routingScore: Math.round(score * 100) / 100,
        scoreBreakdown
      };
    });
    
    // Sort by score descending
    return scoredReps.sort((a, b) => b.routingScore - a.routingScore);
  }

  /**
   * Score territory match
   */
  scoreTerritory(rep, leadData) {
    if (!rep.territories || !leadData.territory) return 0.5;
    return rep.territories.includes(leadData.territory) ? 1.0 : 0.2;
  }

  /**
   * Score industry expertise
   */
  scoreIndustryExpertise(rep, industry) {
    if (!rep.industries || !industry) return 0.5;
    
    // Exact match
    if (rep.industries.includes(industry)) return 1.0;
    
    // Related industry
    const relatedIndustries = this.getRelatedIndustries(industry);
    if (rep.industries.some(i => relatedIndustries.includes(i))) return 0.7;
    
    return 0.3;
  }

  /**
   * Score deal size fit
   */
  scoreDealSizeFit(rep, dealEstimate) {
    const dealSize = dealEstimate?.estimatedDealSize || 0;
    
    // Check if within rep's range
    if (dealSize >= (rep.deal_size_min || 0) && 
        dealSize <= (rep.deal_size_max || Infinity)) {
      // Perfect fit
      return 1.0;
    }
    
    // Calculate how far out of range
    if (dealSize < rep.deal_size_min) {
      const ratio = dealSize / rep.deal_size_min;
      return Math.max(ratio, 0.3);
    }
    
    if (dealSize > rep.deal_size_max) {
      const ratio = rep.deal_size_max / dealSize;
      return Math.max(ratio, 0.3);
    }
    
    return 0.5;
  }

  /**
   * Score capacity availability
   */
  scoreCapacity(rep) {
    const usedCapacity = rep.current_capacity / rep.max_capacity;
    return 1 - usedCapacity;
  }

  /**
   * Score historical performance
   */
  scorePerformance(rep) {
    // Combine win rate and deal size performance
    const winRateScore = rep.win_rate || 0.3;
    return Math.min(winRateScore * 1.5, 1.0); // Slight boost for high performers
  }

  /**
   * Score for round-robin fairness
   */
  scoreFairness(rep) {
    const lastAssigned = rep.last_assigned_at;
    if (!lastAssigned) return 1.0; // Never assigned, highest priority
    
    const minutesSinceAssignment = (Date.now() - new Date(lastAssigned).getTime()) / 60000;
    
    // Score increases with time since last assignment
    return Math.min(minutesSinceAssignment / 60, 1.0); // Max score after 1 hour
  }

  /**
   * Create an assignment record
   */
  async createAssignment(data) {
    const {
      leadId,
      repId,
      qualificationId,
      priority,
      slaTarget,
      reason,
      score
    } = data;
    
    const assignment = {
      id: require('uuid').v4(),
      leadId,
      repId,
      qualificationId,
      priority,
      slaTarget,
      slaDeadline: new Date(Date.now() + slaTarget * 60000).toISOString(),
      reason,
      score,
      status: 'assigned',
      assignedAt: new Date().toISOString()
    };
    
    // Store in database
    try {
      await db.query(`
        INSERT INTO assignments 
        (id, lead_id, rep_id, qualification_id, priority, sla_target, sla_deadline, reason, score, status, assigned_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      `, [
        assignment.id,
        leadId,
        repId,
        qualificationId,
        priority,
        slaTarget,
        assignment.slaDeadline,
        reason,
        score,
        'assigned',
        assignment.assignedAt
      ]);
    } catch (error) {
      logger.error('Failed to create assignment', { error });
    }
    
    // Publish assignment event
    await this.publishAssignmentEvent(assignment);
    
    return assignment;
  }

  /**
   * Generate human-readable routing reason
   */
  generateRoutingReason(rep, qualification) {
    const reasons = [];
    const breakdown = rep.scoreBreakdown;
    
    if (breakdown.industry >= 0.8) {
      reasons.push(`Strong ${qualification.signals?.firmographic?.industry} expertise`);
    }
    if (breakdown.territory >= 0.8) {
      reasons.push('Territory match');
    }
    if (breakdown.performance >= 0.7) {
      reasons.push('High performer');
    }
    if (breakdown.capacity >= 0.7) {
      reasons.push('Good availability');
    }
    
    return reasons.length > 0 
      ? reasons.join(', ')
      : 'Best available match';
  }

  /**
   * Calculate SLA target in minutes
   */
  calculateSlaTarget(timing, priority) {
    if (timing === 'immediate') return 5;
    
    const slaMap = {
      urgent: this.slaTargets.urgent,
      high: this.slaTargets.high,
      normal: this.slaTargets.normal,
      low: this.slaTargets.low
    };
    
    return slaMap[priority] || this.slaTargets.normal;
  }

  /**
   * Handle case when no reps are available
   */
  async handleNoAvailableReps(qualification) {
    const { leadId, decision } = qualification;
    
    // Try escalation path
    const escalationOptions = [
      { role: 'manager', priority: 'high' },
      { role: 'overflow_queue', priority: 'normal' }
    ];
    
    for (const option of escalationOptions) {
      const escalationReps = await this.getAvailableReps(option.role);
      if (escalationReps.length > 0) {
        logger.info(`Escalating lead ${leadId} to ${option.role}`);
        return this.routeLead({
          ...qualification,
          decision: { ...decision, routeTo: option.role }
        });
      }
    }
    
    // Queue for later assignment
    return this.queueForLaterAssignment(qualification);
  }

  /**
   * Queue lead for later assignment
   */
  async queueForLaterAssignment(qualification) {
    const queueEntry = {
      qualificationId: qualification.id,
      leadId: qualification.leadId,
      priority: qualification.decision.priority,
      queuedAt: new Date().toISOString(),
      retryCount: 0
    };
    
    const redis = getRedisClient();
    await redis.zAdd('assignment_queue', {
      score: this.getPriorityScore(queueEntry.priority),
      value: JSON.stringify(queueEntry)
    });
    
    return {
      status: 'queued',
      ...queueEntry,
      message: 'Lead queued for assignment when capacity becomes available'
    };
  }

  /**
   * Process assignment queue
   */
  async processAssignmentQueue() {
    const redis = getRedisClient();
    
    // Get highest priority items
    const items = await redis.zRange('assignment_queue', 0, 9, { REV: true });
    
    for (const item of items) {
      const queueEntry = JSON.parse(item);
      
      // Try to route
      const qualification = await this.getQualification(queueEntry.qualificationId);
      if (!qualification) continue;
      
      const reps = await this.getAvailableReps(qualification.decision.routeTo);
      
      if (reps.length > 0) {
        await this.routeLead(qualification);
        await redis.zRem('assignment_queue', item);
      } else {
        // Update retry count
        queueEntry.retryCount++;
        if (queueEntry.retryCount > 10) {
          await redis.zRem('assignment_queue', item);
          logger.warn(`Lead ${queueEntry.leadId} exceeded retry limit`);
        }
      }
    }
  }

  /**
   * Update rep capacity after assignment
   */
  async updateRepCapacity(repId) {
    await db.query(`
      UPDATE sales_reps 
      SET current_capacity = current_capacity + 1,
          last_assigned_at = NOW()
      WHERE id = $1
    `, [repId]);
  }

  /**
   * Release capacity when lead is closed
   */
  async releaseCapacity(repId) {
    await db.query(`
      UPDATE sales_reps 
      SET current_capacity = GREATEST(current_capacity - 1, 0)
      WHERE id = $1
    `, [repId]);
  }

  /**
   * Reassign a lead to a different rep
   */
  async reassignLead(leadId, newRepId, reason) {
    // Get current assignment
    const currentAssignment = await this.getCurrentAssignment(leadId);
    
    if (currentAssignment) {
      // Release capacity from old rep
      await this.releaseCapacity(currentAssignment.repId);
      
      // Mark old assignment as reassigned
      await db.query(`
        UPDATE assignments 
        SET status = 'reassigned', reassigned_at = NOW(), reassign_reason = $1
        WHERE id = $2
      `, [reason, currentAssignment.id]);
    }
    
    // Create new assignment
    const qualification = await this.getQualification(currentAssignment?.qualificationId);
    
    return this.createAssignment({
      leadId,
      repId: newRepId,
      qualificationId: qualification?.id,
      priority: currentAssignment?.priority || 'normal',
      slaTarget: currentAssignment?.slaTarget || this.slaTargets.normal,
      reason: `Reassigned: ${reason}`,
      score: 0
    });
  }

  /**
   * Get SLA compliance metrics
   */
  async getSlaMetrics(period = '7d') {
    const query = `
      SELECT 
        COUNT(*) as total_assignments,
        COUNT(CASE WHEN first_response_at <= sla_deadline THEN 1 END) as within_sla,
        AVG(EXTRACT(EPOCH FROM (first_response_at - assigned_at)) / 60) as avg_response_minutes,
        priority,
        rep_id
      FROM assignments
      WHERE assigned_at > NOW() - INTERVAL '${period}'
      GROUP BY priority, rep_id
    `;
    
    const result = await db.query(query);
    
    return {
      overall: this.calculateOverallSla(result.rows),
      byPriority: this.groupByPriority(result.rows),
      byRep: this.groupByRep(result.rows)
    };
  }

  // Helper methods
  getRelatedIndustries(industry) {
    const relations = {
      'technology': ['software', 'saas', 'fintech'],
      'finance': ['banking', 'insurance', 'fintech'],
      'healthcare': ['biotech', 'pharma', 'medical_devices']
    };
    return relations[industry?.toLowerCase()] || [];
  }

  getPriorityScore(priority) {
    const scores = { urgent: 100, high: 75, normal: 50, low: 25 };
    return scores[priority] || 50;
  }

  async getLeadData(leadId) {
    try {
      const result = await db.query('SELECT * FROM leads WHERE id = $1', [leadId]);
      return result.rows[0] || {};
    } catch (error) {
      return {};
    }
  }

  async getCurrentAssignment(leadId) {
    try {
      const result = await db.query(`
        SELECT * FROM assignments 
        WHERE lead_id = $1 AND status = 'assigned' 
        ORDER BY assigned_at DESC LIMIT 1
      `, [leadId]);
      return result.rows[0];
    } catch (error) {
      return null;
    }
  }

  async getQualification(qualificationId) {
    try {
      const result = await db.query(`
        SELECT * FROM qualifications WHERE id = $1
      `, [qualificationId]);
      return result.rows[0];
    } catch (error) {
      return null;
    }
  }

  async publishAssignmentEvent(assignment) {
    // Would publish to message queue/websocket
    logger.info('Assignment event published', { assignmentId: assignment.id });
  }

  calculateOverallSla(rows) {
    const total = rows.reduce((sum, r) => sum + parseInt(r.total_assignments), 0);
    const withinSla = rows.reduce((sum, r) => sum + parseInt(r.within_sla || 0), 0);
    return total > 0 ? (withinSla / total * 100).toFixed(1) : 0;
  }

  groupByPriority(rows) {
    const grouped = {};
    for (const row of rows) {
      if (!grouped[row.priority]) {
        grouped[row.priority] = { total: 0, withinSla: 0 };
      }
      grouped[row.priority].total += parseInt(row.total_assignments);
      grouped[row.priority].withinSla += parseInt(row.within_sla || 0);
    }
    return grouped;
  }

  groupByRep(rows) {
    const grouped = {};
    for (const row of rows) {
      if (!grouped[row.rep_id]) {
        grouped[row.rep_id] = { total: 0, withinSla: 0 };
      }
      grouped[row.rep_id].total += parseInt(row.total_assignments);
      grouped[row.rep_id].withinSla += parseInt(row.within_sla || 0);
    }
    return grouped;
  }
}

module.exports = RoutingEngine;
