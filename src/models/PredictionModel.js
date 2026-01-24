/**
 * Prediction Model
 * 
 * Handles predictive analytics for deal probability,
 * effort estimation, and historical comparisons.
 */

const logger = require('../utils/logger');
const db = require('../database');

class PredictionModel {
  constructor() {
    this.modelVersion = '1.0.0';
    this.featureWeights = this.loadFeatureWeights();
  }

  loadFeatureWeights() {
    return {
      // Intent signals
      intentStrength: 0.25,
      buyingStage: 0.20,
      
      // Firmographic fit
      companySize: 0.10,
      industryFit: 0.10,
      
      // Engagement
      websiteEngagement: 0.10,
      emailEngagement: 0.08,
      productUsage: 0.12,
      
      // Timing
      urgencyLevel: 0.05
    };
  }

  /**
   * Predict win probability for a lead
   */
  async predictWinProbability(data) {
    const { lead, signals, intentAnalysis, historicalData } = data;
    
    // Calculate feature scores
    const features = {
      intentStrength: intentAnalysis?.strength || 0.5,
      buyingStage: this.scoreBuyingStage(intentAnalysis?.stage),
      companySize: this.scoreCompanySize(lead.companySize),
      industryFit: await this.scoreIndustryFit(lead.industry),
      websiteEngagement: this.scoreWebsiteEngagement(signals?.behavioral),
      emailEngagement: this.scoreEmailEngagement(signals?.behavioral),
      productUsage: this.scoreProductUsage(signals?.behavioral),
      urgencyLevel: this.scoreUrgency(intentAnalysis?.urgency)
    };
    
    // Calculate weighted probability
    let probability = 0;
    for (const [feature, weight] of Object.entries(this.featureWeights)) {
      probability += (features[feature] || 0) * weight;
    }
    
    // Adjust based on historical similar deals
    if (historicalData?.length > 0) {
      const historicalWinRate = this.calculateHistoricalWinRate(historicalData);
      probability = probability * 0.7 + historicalWinRate * 0.3;
    }
    
    return Math.min(Math.max(probability, 0.05), 0.95);
  }

  /**
   * Get historical comparisons for a lead
   */
  async getHistoricalComparisons(lead) {
    try {
      const result = await db.query(`
        SELECT 
          l.id,
          l.company,
          l.industry,
          l.company_size,
          o.outcome,
          o.deal_value,
          o.sales_cycle_days,
          q.intent_score,
          q.signals
        FROM leads l
        JOIN outcomes o ON l.id = o.lead_id
        LEFT JOIN qualifications q ON l.id = q.lead_id
        WHERE l.industry = $1
          AND l.company_size BETWEEN $2 * 0.5 AND $2 * 2
          AND o.outcome IN ('closed_won', 'closed_lost')
        ORDER BY o.created_at DESC
        LIMIT 50
      `, [lead.industry, lead.companySize]);
      
      return result.rows;
    } catch (error) {
      logger.warn('Failed to get historical comparisons', { error });
      return [];
    }
  }

  /**
   * Predict sales cycle length
   */
  async predictSalesCycle(lead, signals) {
    // Base prediction from company size
    let baseDays = 30;
    
    if (lead.companySize >= 1000) baseDays = 90;
    else if (lead.companySize >= 100) baseDays = 60;
    else if (lead.companySize >= 10) baseDays = 30;
    else baseDays = 14;
    
    // Adjust based on signals
    if (signals?.behavioral?.productUsage) {
      baseDays *= 0.8; // PLG shortens cycle
    }
    
    if (signals?.conversational?.urgencyLevel === 'high') {
      baseDays *= 0.7;
    }
    
    // Get historical average for similar deals
    const historical = await this.getHistoricalCycleTime(lead);
    if (historical) {
      baseDays = baseDays * 0.6 + historical * 0.4;
    }
    
    return Math.round(baseDays);
  }

  /**
   * Predict likely objections
   */
  async predictObjections(lead, signals) {
    const objections = [];
    
    // Price objection likelihood
    if (lead.companySize < 50) {
      objections.push({
        type: 'price',
        likelihood: 0.7,
        suggestion: 'Lead with value, offer flexible pricing'
      });
    }
    
    // Timeline objection
    if (!signals?.conversational?.urgencyLevel || signals.conversational.urgencyLevel === 'low') {
      objections.push({
        type: 'timing',
        likelihood: 0.6,
        suggestion: 'Create urgency with limited offer or competitor activity'
      });
    }
    
    // Technical objection
    if (signals?.firmographic?.techStack?.length > 10) {
      objections.push({
        type: 'integration',
        likelihood: 0.5,
        suggestion: 'Prepare integration documentation and case studies'
      });
    }
    
    return objections;
  }

  // Scoring functions
  scoreBuyingStage(stage) {
    const scores = {
      'purchase': 0.95,
      'decision': 0.75,
      'consideration': 0.50,
      'awareness': 0.25
    };
    return scores[stage] || 0.3;
  }

  scoreCompanySize(size) {
    // Assumes mid-market is ideal fit
    if (size >= 100 && size <= 1000) return 0.9;
    if (size >= 50 && size <= 2000) return 0.7;
    if (size >= 10) return 0.5;
    return 0.3;
  }

  async scoreIndustryFit(industry) {
    try {
      // Get historical win rate for industry
      const result = await db.query(`
        SELECT 
          COUNT(CASE WHEN outcome = 'closed_won' THEN 1 END)::float / 
          NULLIF(COUNT(*), 0) as win_rate
        FROM leads l
        JOIN outcomes o ON l.id = o.lead_id
        WHERE l.industry = $1
      `, [industry]);
      
      return result.rows[0]?.win_rate || 0.5;
    } catch {
      return 0.5;
    }
  }

  scoreWebsiteEngagement(behavioral) {
    if (!behavioral) return 0.3;
    
    let score = 0.3;
    const visits = behavioral.websiteVisits?.length || 0;
    const timeOnSite = behavioral.timeOnSite || 0;
    
    score += Math.min(visits * 0.05, 0.3);
    score += Math.min(timeOnSite / 600, 0.4);
    
    return Math.min(score, 1.0);
  }

  scoreEmailEngagement(behavioral) {
    if (!behavioral?.emailEngagement) return 0.3;
    
    const engagement = behavioral.emailEngagement;
    let score = 0.3;
    
    if (engagement.opened) score += 0.2;
    if (engagement.clicked) score += 0.3;
    if (engagement.replied) score += 0.2;
    
    return Math.min(score, 1.0);
  }

  scoreProductUsage(behavioral) {
    if (!behavioral?.productUsage) return 0;
    
    const usage = behavioral.productUsage;
    let score = 0.4; // Base score for any usage
    
    if (usage.sessionsCount > 5) score += 0.2;
    if (usage.actionsCount > 50) score += 0.2;
    if (usage.invitedUsers > 0) score += 0.2;
    
    return Math.min(score, 1.0);
  }

  scoreUrgency(urgency) {
    const scores = {
      'high': 0.9,
      'immediate': 1.0,
      'medium': 0.6,
      'low': 0.3,
      'unknown': 0.4
    };
    return scores[urgency] || 0.4;
  }

  calculateHistoricalWinRate(historicalData) {
    if (!historicalData || historicalData.length === 0) return 0.3;
    
    const won = historicalData.filter(d => d.outcome === 'closed_won').length;
    return won / historicalData.length;
  }

  async getHistoricalCycleTime(lead) {
    try {
      const result = await db.query(`
        SELECT AVG(sales_cycle_days) as avg_cycle
        FROM outcomes o
        JOIN leads l ON o.lead_id = l.id
        WHERE l.industry = $1
          AND l.company_size BETWEEN $2 * 0.5 AND $2 * 2
          AND o.outcome = 'closed_won'
      `, [lead.industry, lead.companySize]);
      
      return result.rows[0]?.avg_cycle;
    } catch {
      return null;
    }
  }
}

module.exports = PredictionModel;
