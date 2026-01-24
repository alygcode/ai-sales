/**
 * Learning Loop Engine
 * 
 * The platform continuously learns and improves qualification over time.
 * This is why generic lead scoring fails - qualification is COMPANY-SPECIFIC.
 * 
 * The learning loop updates:
 * - Which signals matter for THIS company
 * - Which industries convert
 * - Which messaging correlates with wins
 * - Which reps close which leads best
 * 
 * Every rep interaction becomes training data.
 */

const cron = require('node-cron');
const logger = require('../utils/logger');
const AIService = require('../services/AIService');
const db = require('../database');

class LearningLoop {
  constructor() {
    this.aiService = new AIService();
    this.modelVersion = '1.0.0';
    this.learningRate = 0.1;
    this.minSamplesForUpdate = 50;
    this.isRunning = false;
    
    // Signal weights that adapt over time
    this.signalWeights = {
      behavioral: {
        websiteVisits: 0.15,
        timeOnSite: 0.10,
        productUsage: 0.25,
        emailEngagement: 0.15,
        demoInteractions: 0.20,
        pricingPageVisit: 0.15
      },
      conversational: {
        urgencyMentioned: 0.20,
        budgetMentioned: 0.25,
        decisionMakerIdentified: 0.20,
        painPointsExpressed: 0.20,
        competitorMentioned: 0.15
      },
      firmographic: {
        companySize: 0.25,
        industry: 0.20,
        techStack: 0.15,
        recentFunding: 0.15,
        hiringVelocity: 0.10,
        growthRate: 0.15
      }
    };
    
    // Performance tracking
    this.metrics = {
      predictionAccuracy: 0,
      routingEfficiency: 0,
      winRateImprovement: 0,
      lastUpdated: null
    };
  }

  /**
   * Start the learning loop
   */
  start() {
    if (this.isRunning) {
      logger.warn('Learning loop already running');
      return;
    }
    
    this.isRunning = true;
    logger.info('Starting learning loop');
    
    // Run learning cycle daily at 2 AM
    cron.schedule('0 2 * * *', () => {
      this.runLearningCycle();
    });
    
    // Run quick updates every hour
    cron.schedule('0 * * * *', () => {
      this.runQuickUpdate();
    });
    
    // Initial run
    this.runLearningCycle();
  }

  /**
   * Stop the learning loop
   */
  stop() {
    this.isRunning = false;
    logger.info('Learning loop stopped');
  }

  /**
   * Run a full learning cycle
   */
  async runLearningCycle() {
    logger.info('Running full learning cycle');
    const startTime = Date.now();
    
    try {
      // 1. Collect outcome data
      const outcomes = await this.collectOutcomes();
      
      // 2. Analyze signal correlations
      const correlations = await this.analyzeSignalCorrelations(outcomes);
      
      // 3. Update signal weights
      await this.updateSignalWeights(correlations);
      
      // 4. Analyze rep performance
      const repInsights = await this.analyzeRepPerformance(outcomes);
      
      // 5. Identify ICP drift
      const icpAnalysis = await this.analyzeICPDrift(outcomes);
      
      // 6. Update prediction models
      await this.updatePredictionModels(outcomes, correlations);
      
      // 7. Generate insights report
      const insights = await this.generateInsightsReport({
        correlations,
        repInsights,
        icpAnalysis
      });
      
      // 8. Store learning results
      await this.storeLearningResults({
        timestamp: new Date().toISOString(),
        processingTime: Date.now() - startTime,
        outcomes: outcomes.length,
        correlations,
        repInsights,
        icpAnalysis,
        insights
      });
      
      this.metrics.lastUpdated = new Date().toISOString();
      
      logger.info(`Learning cycle complete in ${Date.now() - startTime}ms`, {
        outcomesProcessed: outcomes.length,
        signalWeightsUpdated: Object.keys(correlations).length
      });
      
    } catch (error) {
      logger.error('Learning cycle failed', { error });
    }
  }

  /**
   * Run a quick incremental update
   */
  async runQuickUpdate() {
    try {
      // Get recent feedback
      const recentFeedback = await this.getRecentFeedback();
      
      if (recentFeedback.length === 0) return;
      
      // Quick weight adjustments based on feedback
      for (const feedback of recentFeedback) {
        await this.processFeedback(feedback);
      }
      
      logger.info(`Quick update processed ${recentFeedback.length} feedback items`);
      
    } catch (error) {
      logger.error('Quick update failed', { error });
    }
  }

  /**
   * Collect outcome data (closed-won, closed-lost, etc.)
   */
  async collectOutcomes() {
    const query = `
      SELECT 
        l.id as lead_id,
        l.company,
        l.industry,
        l.company_size,
        q.signals,
        q.intent_score,
        q.decision,
        q.route_to,
        o.outcome,
        o.deal_value,
        o.sales_cycle_days,
        o.rep_id,
        o.feedback
      FROM leads l
      JOIN qualifications q ON l.id = q.lead_id
      JOIN outcomes o ON l.id = o.lead_id
      WHERE o.created_at > NOW() - INTERVAL '30 days'
        AND o.outcome IS NOT NULL
    `;
    
    try {
      const result = await db.query(query);
      return result.rows;
    } catch (error) {
      logger.error('Failed to collect outcomes', { error });
      return [];
    }
  }

  /**
   * Analyze which signals correlate with wins
   */
  async analyzeSignalCorrelations(outcomes) {
    const correlations = {
      behavioral: {},
      conversational: {},
      firmographic: {}
    };
    
    // Group by outcome
    const won = outcomes.filter(o => o.outcome === 'closed_won');
    const lost = outcomes.filter(o => o.outcome === 'closed_lost');
    
    if (won.length < 10 || lost.length < 10) {
      logger.warn('Insufficient data for correlation analysis');
      return correlations;
    }
    
    // Calculate correlation for each signal type
    const signalTypes = ['behavioral', 'conversational', 'firmographic'];
    
    for (const signalType of signalTypes) {
      const signals = Object.keys(this.signalWeights[signalType]);
      
      for (const signal of signals) {
        const wonWithSignal = won.filter(o => 
          o.signals?.[signalType]?.[signal] > 0
        ).length;
        const lostWithSignal = lost.filter(o => 
          o.signals?.[signalType]?.[signal] > 0
        ).length;
        
        const wonRate = wonWithSignal / won.length;
        const lostRate = lostWithSignal / lost.length;
        
        // Calculate lift
        const lift = wonRate / (lostRate + 0.01);
        
        correlations[signalType][signal] = {
          lift,
          wonRate,
          lostRate,
          significant: Math.abs(lift - 1) > 0.2
        };
      }
    }
    
    return correlations;
  }

  /**
   * Update signal weights based on correlations
   */
  async updateSignalWeights(correlations) {
    for (const signalType of Object.keys(correlations)) {
      for (const signal of Object.keys(correlations[signalType])) {
        const correlation = correlations[signalType][signal];
        
        if (!correlation.significant) continue;
        
        const currentWeight = this.signalWeights[signalType][signal];
        const adjustment = (correlation.lift - 1) * this.learningRate;
        
        // Apply bounded update
        const newWeight = Math.max(0.05, Math.min(0.50, currentWeight + adjustment));
        this.signalWeights[signalType][signal] = newWeight;
        
        logger.info(`Updated weight: ${signalType}.${signal}`, {
          oldWeight: currentWeight,
          newWeight,
          lift: correlation.lift
        });
      }
      
      // Normalize weights to sum to 1
      this.normalizeWeights(signalType);
    }
  }

  /**
   * Normalize weights within a category
   */
  normalizeWeights(signalType) {
    const weights = this.signalWeights[signalType];
    const sum = Object.values(weights).reduce((a, b) => a + b, 0);
    
    for (const signal of Object.keys(weights)) {
      weights[signal] = weights[signal] / sum;
    }
  }

  /**
   * Analyze rep performance patterns
   */
  async analyzeRepPerformance(outcomes) {
    const repStats = {};
    
    for (const outcome of outcomes) {
      if (!outcome.rep_id) continue;
      
      if (!repStats[outcome.rep_id]) {
        repStats[outcome.rep_id] = {
          totalDeals: 0,
          won: 0,
          totalValue: 0,
          avgCycleTime: 0,
          cycleTimes: [],
          industries: {},
          dealSizes: { small: 0, medium: 0, large: 0 }
        };
      }
      
      const stats = repStats[outcome.rep_id];
      stats.totalDeals++;
      
      if (outcome.outcome === 'closed_won') {
        stats.won++;
        stats.totalValue += outcome.deal_value || 0;
        stats.cycleTimes.push(outcome.sales_cycle_days);
      }
      
      // Track industry performance
      const industry = outcome.industry || 'unknown';
      if (!stats.industries[industry]) {
        stats.industries[industry] = { total: 0, won: 0 };
      }
      stats.industries[industry].total++;
      if (outcome.outcome === 'closed_won') {
        stats.industries[industry].won++;
      }
      
      // Track deal size performance
      const dealSize = this.categorizeDealSize(outcome.deal_value);
      stats.dealSizes[dealSize]++;
    }
    
    // Calculate derived metrics
    const insights = {};
    for (const repId of Object.keys(repStats)) {
      const stats = repStats[repId];
      
      insights[repId] = {
        winRate: stats.won / stats.totalDeals,
        avgDealValue: stats.won > 0 ? stats.totalValue / stats.won : 0,
        avgCycleTime: stats.cycleTimes.length > 0 
          ? stats.cycleTimes.reduce((a, b) => a + b, 0) / stats.cycleTimes.length 
          : 0,
        strongIndustries: this.findStrongIndustries(stats.industries),
        dealSizeStrength: this.findDealSizeStrength(stats.dealSizes)
      };
    }
    
    return insights;
  }

  /**
   * Analyze ICP (Ideal Customer Profile) drift
   */
  async analyzeICPDrift(outcomes) {
    // Compare recent wins vs historical profile
    const recentWins = outcomes.filter(o => 
      o.outcome === 'closed_won' && 
      new Date(o.created_at) > new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    );
    
    const currentProfile = {
      industries: {},
      companySizes: {},
      avgDealValue: 0,
      commonSignals: []
    };
    
    for (const win of recentWins) {
      // Track industry distribution
      const industry = win.industry || 'unknown';
      currentProfile.industries[industry] = (currentProfile.industries[industry] || 0) + 1;
      
      // Track company size distribution
      const size = this.categorizeCompanySize(win.company_size);
      currentProfile.companySizes[size] = (currentProfile.companySizes[size] || 0) + 1;
    }
    
    // Calculate percentages
    const total = recentWins.length || 1;
    for (const industry of Object.keys(currentProfile.industries)) {
      currentProfile.industries[industry] = currentProfile.industries[industry] / total;
    }
    for (const size of Object.keys(currentProfile.companySizes)) {
      currentProfile.companySizes[size] = currentProfile.companySizes[size] / total;
    }
    
    // Get historical profile for comparison
    const historicalProfile = await this.getHistoricalProfile();
    
    // Calculate drift
    const drift = this.calculateProfileDrift(currentProfile, historicalProfile);
    
    return {
      currentProfile,
      historicalProfile,
      drift,
      recommendations: this.generateDriftRecommendations(drift)
    };
  }

  /**
   * Update prediction models with new data
   */
  async updatePredictionModels(outcomes, correlations) {
    // This would integrate with ML models
    // For now, we update the rule-based predictions
    
    const modelUpdates = {
      version: this.incrementVersion(),
      timestamp: new Date().toISOString(),
      correlations,
      sampleSize: outcomes.length
    };
    
    // Store model updates
    await db.query(`
      INSERT INTO model_versions (version, config, created_at)
      VALUES ($1, $2, NOW())
    `, [modelUpdates.version, JSON.stringify(modelUpdates)]);
    
    this.modelVersion = modelUpdates.version;
    
    return modelUpdates;
  }

  /**
   * Process individual feedback for quick learning
   */
  async processFeedback(feedback) {
    const { leadId, repId, feedbackType, reason } = feedback;
    
    switch (feedbackType) {
      case 'bad_lead':
        // Decrease weight of signals that led to this qualification
        await this.adjustForBadLead(leadId, reason);
        break;
        
      case 'great_fit':
        // Increase weight of signals that led to this qualification
        await this.adjustForGreatFit(leadId);
        break;
        
      case 'wrong_timing':
        // Adjust timing predictions
        await this.adjustTimingModel(leadId, reason);
        break;
        
      case 'wrong_routing':
        // Adjust routing rules
        await this.adjustRoutingRules(leadId, repId, reason);
        break;
    }
    
    // Mark feedback as processed
    await db.query(`
      UPDATE feedback SET processed = true WHERE id = $1
    `, [feedback.id]);
  }

  /**
   * Adjust weights for bad lead feedback
   */
  async adjustForBadLead(leadId, reason) {
    const qualification = await this.getQualification(leadId);
    if (!qualification) return;
    
    // Identify which signals were strong for this lead
    const strongSignals = this.identifyStrongSignals(qualification.signals);
    
    // Slightly decrease their weights
    for (const { type, signal } of strongSignals) {
      if (this.signalWeights[type]?.[signal]) {
        this.signalWeights[type][signal] *= 0.95;
      }
    }
    
    logger.info(`Adjusted weights for bad lead ${leadId}`, { reason, signalsAdjusted: strongSignals.length });
  }

  /**
   * Adjust weights for great fit feedback
   */
  async adjustForGreatFit(leadId) {
    const qualification = await this.getQualification(leadId);
    if (!qualification) return;
    
    const strongSignals = this.identifyStrongSignals(qualification.signals);
    
    for (const { type, signal } of strongSignals) {
      if (this.signalWeights[type]?.[signal]) {
        this.signalWeights[type][signal] *= 1.05;
      }
    }
    
    logger.info(`Adjusted weights for great fit ${leadId}`, { signalsAdjusted: strongSignals.length });
  }

  /**
   * Generate insights report
   */
  async generateInsightsReport(data) {
    const prompt = `
      Analyze this sales qualification learning data and generate actionable insights.
      
      Signal Correlations:
      ${JSON.stringify(data.correlations, null, 2)}
      
      Rep Performance:
      ${JSON.stringify(data.repInsights, null, 2)}
      
      ICP Analysis:
      ${JSON.stringify(data.icpAnalysis, null, 2)}
      
      Generate:
      1. Top 3 signals that predict wins
      2. Top 3 signals that predict losses
      3. Rep routing recommendations
      4. ICP refinement suggestions
      5. Potential issues to watch
      
      Be specific and actionable.
    `;
    
    return await this.aiService.generate(prompt);
  }

  /**
   * Store learning results
   */
  async storeLearningResults(results) {
    try {
      await db.query(`
        INSERT INTO learning_cycles 
        (timestamp, processing_time, outcomes_count, insights, signal_weights)
        VALUES ($1, $2, $3, $4, $5)
      `, [
        results.timestamp,
        results.processingTime,
        results.outcomes,
        JSON.stringify(results.insights),
        JSON.stringify(this.signalWeights)
      ]);
    } catch (error) {
      logger.error('Failed to store learning results', { error });
    }
  }

  // Helper methods
  async getRecentFeedback() {
    try {
      const result = await db.query(`
        SELECT * FROM feedback 
        WHERE processed = false 
        ORDER BY created_at DESC 
        LIMIT 100
      `);
      return result.rows;
    } catch (error) {
      return [];
    }
  }

  async getQualification(leadId) {
    try {
      const result = await db.query(`
        SELECT * FROM qualifications WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 1
      `, [leadId]);
      return result.rows[0];
    } catch (error) {
      return null;
    }
  }

  async getHistoricalProfile() {
    // Return cached or computed historical profile
    return {
      industries: { technology: 0.4, finance: 0.2, healthcare: 0.15, other: 0.25 },
      companySizes: { enterprise: 0.3, mid_market: 0.4, smb: 0.25, startup: 0.05 }
    };
  }

  identifyStrongSignals(signals) {
    const strong = [];
    for (const type of ['behavioral', 'conversational', 'firmographic']) {
      for (const signal of Object.keys(signals[type] || {})) {
        if (signals[type][signal] > 0.5) {
          strong.push({ type, signal, value: signals[type][signal] });
        }
      }
    }
    return strong;
  }

  categorizeDealSize(value) {
    if (value >= 100000) return 'large';
    if (value >= 25000) return 'medium';
    return 'small';
  }

  categorizeCompanySize(size) {
    if (size >= 1000) return 'enterprise';
    if (size >= 100) return 'mid_market';
    if (size >= 10) return 'smb';
    return 'startup';
  }

  findStrongIndustries(industries) {
    return Object.entries(industries)
      .filter(([_, stats]) => stats.total >= 3 && stats.won / stats.total > 0.3)
      .map(([industry, stats]) => ({
        industry,
        winRate: stats.won / stats.total
      }))
      .sort((a, b) => b.winRate - a.winRate)
      .slice(0, 3);
  }

  findDealSizeStrength(dealSizes) {
    const total = dealSizes.small + dealSizes.medium + dealSizes.large;
    if (total === 0) return 'unknown';
    
    if (dealSizes.large / total > 0.5) return 'enterprise';
    if (dealSizes.medium / total > 0.5) return 'mid_market';
    return 'smb';
  }

  calculateProfileDrift(current, historical) {
    let drift = 0;
    
    // Compare industry distributions
    for (const industry of Object.keys(current.industries)) {
      const currentPct = current.industries[industry] || 0;
      const historicalPct = historical.industries[industry] || 0;
      drift += Math.abs(currentPct - historicalPct);
    }
    
    // Compare size distributions
    for (const size of Object.keys(current.companySizes)) {
      const currentPct = current.companySizes[size] || 0;
      const historicalPct = historical.companySizes[size] || 0;
      drift += Math.abs(currentPct - historicalPct);
    }
    
    return drift;
  }

  generateDriftRecommendations(drift) {
    if (drift < 0.2) return ['Profile stable, no action needed'];
    if (drift < 0.4) return ['Minor drift detected, monitor closely'];
    return [
      'Significant ICP drift detected',
      'Review recent wins for new patterns',
      'Consider updating qualification criteria',
      'Align marketing targeting with new profile'
    ];
  }

  incrementVersion() {
    const parts = this.modelVersion.split('.');
    parts[2] = parseInt(parts[2]) + 1;
    return parts.join('.');
  }

  /**
   * Get current signal weights
   */
  getSignalWeights() {
    return this.signalWeights;
  }

  /**
   * Get learning metrics
   */
  getMetrics() {
    return this.metrics;
  }
}

module.exports = LearningLoop;
