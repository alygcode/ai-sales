/**
 * Qualification Engine - The Heart of the Platform
 * 
 * This engine replaces traditional MQLs with intelligent decisions.
 * It doesn't just score leads - it decides where sales effort creates
 * the most revenue RIGHT NOW.
 * 
 * Output is NOT a score - it's a DECISION:
 * - "Route to senior AE now"
 * - "Send to SDR with context"
 * - "Nurture automatically"
 * - "Disqualify and explain why"
 */

const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const AIService = require('../services/AIService');
const SignalAggregator = require('../services/SignalAggregator');
const PredictionModel = require('../models/PredictionModel');
const { getRedisClient } = require('../cache/redis');

class QualificationEngine {
  constructor() {
    this.aiService = new AIService();
    this.signalAggregator = new SignalAggregator();
    this.predictionModel = new PredictionModel();
    this.decisionThresholds = {
      highIntent: 0.75,
      mediumIntent: 0.45,
      lowIntent: 0.20
    };
    this.routingRules = new Map();
    this.loadRoutingRules();
  }

  async loadRoutingRules() {
    // Default routing rules - customizable per company
    this.routingRules.set('enterprise', {
      minDealSize: 100000,
      routeTo: 'senior_ae',
      priority: 'urgent'
    });
    this.routingRules.set('mid_market', {
      minDealSize: 25000,
      maxDealSize: 99999,
      routeTo: 'ae',
      priority: 'high'
    });
    this.routingRules.set('smb', {
      maxDealSize: 24999,
      routeTo: 'sdr',
      priority: 'normal'
    });
  }

  /**
   * Main qualification method - the core decision maker
   * @param {Object} lead - Lead data with all available signals
   * @returns {Object} Qualification decision with explanation
   */
  async qualifyLead(lead) {
    const qualificationId = uuidv4();
    const startTime = Date.now();
    
    logger.info(`Starting qualification for lead ${lead.id}`, { qualificationId });
    
    try {
      // Step 1: Aggregate all signals
      const signals = await this.aggregateSignals(lead);
      
      // Step 2: Infer buying intent (not just interest)
      const intentAnalysis = await this.analyzeIntent(signals);
      
      // Step 3: Estimate deal value × probability
      const dealEstimate = await this.estimateDealPotential(lead, signals, intentAnalysis);
      
      // Step 4: Predict sales effort required
      const effortEstimate = await this.estimateSalesEffort(lead, signals);
      
      // Step 5: Calculate expected value (EV)
      const expectedValue = this.calculateExpectedValue(dealEstimate, effortEstimate);
      
      // Step 6: Make routing decision
      const decision = await this.makeRoutingDecision(
        lead, signals, intentAnalysis, dealEstimate, effortEstimate, expectedValue
      );
      
      // Step 7: Generate explanation
      const explanation = await this.generateExplanation(
        lead, signals, intentAnalysis, decision
      );
      
      const qualification = {
        id: qualificationId,
        leadId: lead.id,
        timestamp: new Date().toISOString(),
        processingTimeMs: Date.now() - startTime,
        
        // Core analysis
        signals: signals.summary,
        intent: intentAnalysis,
        dealEstimate,
        effortEstimate,
        expectedValue,
        
        // The Decision (not a score!)
        decision: {
          action: decision.action,
          routeTo: decision.routeTo,
          priority: decision.priority,
          timing: decision.timing,
          confidence: decision.confidence
        },
        
        // Why this decision was made
        explanation: {
          summary: explanation.summary,
          keyFactors: explanation.keyFactors,
          risks: explanation.risks,
          suggestedApproach: explanation.suggestedApproach
        },
        
        // Suggested first message
        suggestedOutreach: await this.generateOutreachSuggestion(lead, signals, intentAnalysis)
      };
      
      // Cache the qualification
      await this.cacheQualification(qualification);
      
      logger.info(`Qualification complete for lead ${lead.id}`, {
        qualificationId,
        decision: decision.action,
        confidence: decision.confidence
      });
      
      return qualification;
      
    } catch (error) {
      logger.error(`Qualification failed for lead ${lead.id}`, { error, qualificationId });
      throw error;
    }
  }

  /**
   * Aggregate all available signals for a lead
   */
  async aggregateSignals(lead) {
    const signals = await this.signalAggregator.aggregate(lead.id);
    
    return {
      behavioral: {
        websiteVisits: signals.website || [],
        pageViews: signals.pageViews || [],
        timeOnSite: signals.timeOnSite || 0,
        productUsage: signals.productUsage || null,
        emailEngagement: signals.emailEngagement || [],
        demoInteractions: signals.demoInteractions || []
      },
      conversational: {
        emails: signals.emails || [],
        chatTranscripts: signals.chatTranscripts || [],
        callTranscripts: signals.callTranscripts || [],
        formResponses: signals.formResponses || []
      },
      firmographic: {
        companySize: lead.companySize,
        industry: lead.industry,
        techStack: signals.techStack || [],
        hiringVelocity: signals.hiringVelocity,
        recentFunding: signals.recentFunding,
        recentNews: signals.recentNews || []
      },
      contextual: {
        territory: lead.territory,
        repCapacity: signals.repCapacity,
        existingRelationships: signals.existingRelationships || []
      },
      summary: {
        signalCount: this.countSignals(signals),
        signalStrength: this.calculateSignalStrength(signals),
        dataCompleteness: this.calculateDataCompleteness(signals)
      }
    };
  }

  /**
   * Use AI to infer buying intent from signals
   * This is where LLMs shine - understanding nuance
   */
  async analyzeIntent(signals) {
    // Combine conversational signals for AI analysis
    const conversationalContext = this.buildConversationalContext(signals);
    
    const intentPrompt = `
      Analyze the following signals and determine the buying intent of this lead.
      
      Behavioral Signals:
      - Website visits: ${signals.behavioral.websiteVisits.length} visits
      - Time on site: ${signals.behavioral.timeOnSite} minutes
      - Pages viewed: ${JSON.stringify(signals.behavioral.pageViews.slice(0, 10))}
      - Product usage: ${JSON.stringify(signals.behavioral.productUsage)}
      
      Conversational Context:
      ${conversationalContext}
      
      Firmographic Data:
      - Company size: ${signals.firmographic.companySize}
      - Industry: ${signals.firmographic.industry}
      - Recent funding: ${signals.firmographic.recentFunding}
      
      Determine:
      1. Buying stage (awareness, consideration, decision, purchase)
      2. Intent strength (0-1 scale)
      3. Key buying signals detected
      4. Potential objections or concerns
      5. Stakeholder identification (if any mentioned)
      6. Urgency indicators
      7. Budget indicators
      
      Respond in JSON format.
    `;
    
    const aiResponse = await this.aiService.analyze(intentPrompt);
    
    return {
      stage: aiResponse.buyingStage || 'awareness',
      strength: aiResponse.intentStrength || 0.5,
      buyingSignals: aiResponse.buyingSignals || [],
      objections: aiResponse.objections || [],
      stakeholders: aiResponse.stakeholders || [],
      urgency: aiResponse.urgency || 'low',
      budgetIndicators: aiResponse.budgetIndicators || null,
      rawAnalysis: aiResponse
    };
  }

  /**
   * Estimate potential deal value and probability
   */
  async estimateDealPotential(lead, signals, intentAnalysis) {
    // Use historical data + current signals
    const historicalData = await this.predictionModel.getHistoricalComparisons(lead);
    
    // Calculate base deal size from firmographics
    const baseDealSize = this.estimateBaseDealSize(
      signals.firmographic.companySize,
      signals.firmographic.industry
    );
    
    // Adjust based on signals and intent
    const dealSizeMultiplier = this.calculateDealSizeMultiplier(signals, intentAnalysis);
    
    // Calculate win probability
    const winProbability = await this.predictionModel.predictWinProbability({
      lead,
      signals,
      intentAnalysis,
      historicalData
    });
    
    return {
      estimatedDealSize: Math.round(baseDealSize * dealSizeMultiplier),
      winProbability,
      expectedValue: Math.round(baseDealSize * dealSizeMultiplier * winProbability),
      confidenceInterval: {
        low: Math.round(baseDealSize * 0.5 * winProbability * 0.8),
        high: Math.round(baseDealSize * 2 * winProbability * 1.2)
      },
      comparableDeals: historicalData.slice(0, 3)
    };
  }

  /**
   * Predict how much sales effort this lead will require
   */
  async estimateSalesEffort(lead, signals) {
    const factors = {
      // More stakeholders = more effort
      stakeholderComplexity: this.estimateStakeholderComplexity(signals),
      // Longer sales cycle = more effort
      expectedSalesCycle: this.estimateSalesCycle(signals.firmographic),
      // Technical complexity
      technicalRequirements: this.estimateTechnicalComplexity(signals),
      // Competition presence
      competitiveIntensity: this.estimateCompetitiveIntensity(signals)
    };
    
    // Calculate composite effort score (1-10)
    const effortScore = (
      factors.stakeholderComplexity * 0.3 +
      factors.expectedSalesCycle * 0.25 +
      factors.technicalRequirements * 0.25 +
      factors.competitiveIntensity * 0.2
    );
    
    return {
      score: Math.round(effortScore * 10) / 10,
      expectedHours: this.effortToHours(effortScore),
      expectedTouches: this.effortToTouches(effortScore),
      factors,
      category: this.categorizeEffort(effortScore)
    };
  }

  /**
   * Calculate expected value considering effort
   */
  calculateExpectedValue(dealEstimate, effortEstimate) {
    // EV = (Deal Size × Win Probability) / Effort Required
    const rawEV = dealEstimate.expectedValue / effortEstimate.expectedHours;
    
    // Normalize to revenue per hour of sales effort
    return {
      revenuePerHour: Math.round(rawEV),
      totalExpectedValue: dealEstimate.expectedValue,
      effortAdjustedScore: Math.round(rawEV / 100), // Scale for comparison
      rank: this.calculateRank(rawEV)
    };
  }

  /**
   * Make the routing decision - THE KEY OUTPUT
   */
  async makeRoutingDecision(lead, signals, intentAnalysis, dealEstimate, effortEstimate, expectedValue) {
    const decision = {
      action: null,
      routeTo: null,
      priority: null,
      timing: null,
      confidence: 0
    };
    
    // Decision tree based on expected value and intent
    if (intentAnalysis.strength >= this.decisionThresholds.highIntent) {
      // High intent - needs immediate attention
      if (dealEstimate.estimatedDealSize >= 100000) {
        decision.action = 'route_to_senior_ae';
        decision.routeTo = 'senior_ae';
        decision.priority = 'urgent';
        decision.timing = 'immediate';
      } else if (dealEstimate.estimatedDealSize >= 25000) {
        decision.action = 'route_to_ae';
        decision.routeTo = 'ae';
        decision.priority = 'high';
        decision.timing = 'within_1_hour';
      } else {
        decision.action = 'route_to_sdr';
        decision.routeTo = 'sdr';
        decision.priority = 'high';
        decision.timing = 'within_2_hours';
      }
      decision.confidence = 0.85;
      
    } else if (intentAnalysis.strength >= this.decisionThresholds.mediumIntent) {
      // Medium intent - SDR qualification or nurture
      if (expectedValue.revenuePerHour > 500) {
        decision.action = 'route_to_sdr';
        decision.routeTo = 'sdr';
        decision.priority = 'normal';
        decision.timing = 'within_24_hours';
        decision.confidence = 0.70;
      } else {
        decision.action = 'conversational_qualification';
        decision.routeTo = 'ai_agent';
        decision.priority = 'normal';
        decision.timing = 'immediate';
        decision.confidence = 0.75;
      }
      
    } else if (intentAnalysis.strength >= this.decisionThresholds.lowIntent) {
      // Low intent - automated nurture
      decision.action = 'nurture_automatically';
      decision.routeTo = 'automation';
      decision.priority = 'low';
      decision.timing = 'scheduled';
      decision.confidence = 0.80;
      
    } else {
      // Very low intent - disqualify
      decision.action = 'disqualify';
      decision.routeTo = null;
      decision.priority = null;
      decision.timing = null;
      decision.confidence = 0.90;
    }
    
    // Override based on special conditions
    await this.applyRoutingOverrides(decision, lead, signals, intentAnalysis);
    
    return decision;
  }

  /**
   * Apply special routing rules and overrides
   */
  async applyRoutingOverrides(decision, lead, signals, intentAnalysis) {
    // Check for VIP/strategic accounts
    if (lead.isStrategicAccount) {
      decision.routeTo = 'senior_ae';
      decision.priority = 'urgent';
    }
    
    // Check for existing relationships
    if (signals.contextual.existingRelationships?.length > 0) {
      decision.priority = 'high';
    }
    
    // Check for urgency signals
    if (intentAnalysis.urgency === 'high') {
      decision.timing = 'immediate';
      if (decision.priority !== 'urgent') {
        decision.priority = 'high';
      }
    }
    
    // Check rep capacity
    if (signals.contextual.repCapacity?.available === false) {
      decision.timing = 'when_available';
    }
  }

  /**
   * Generate human-readable explanation of the decision
   */
  async generateExplanation(lead, signals, intentAnalysis, decision) {
    const prompt = `
      Generate a concise explanation for why this lead was qualified as "${decision.action}".
      
      Lead: ${lead.company} (${lead.industry}, ${lead.companySize} employees)
      Intent Strength: ${intentAnalysis.strength}
      Buying Stage: ${intentAnalysis.stage}
      Key Signals: ${JSON.stringify(intentAnalysis.buyingSignals)}
      Decision: Route to ${decision.routeTo} with ${decision.priority} priority
      
      Provide:
      1. A 1-2 sentence summary
      2. Top 3 factors that influenced this decision
      3. Any risks or concerns
      4. Suggested approach for the sales rep
      
      Be specific and actionable.
    `;
    
    const explanation = await this.aiService.generate(prompt);
    
    return {
      summary: explanation.summary || this.generateDefaultSummary(decision, intentAnalysis),
      keyFactors: explanation.keyFactors || intentAnalysis.buyingSignals.slice(0, 3),
      risks: explanation.risks || intentAnalysis.objections,
      suggestedApproach: explanation.suggestedApproach || 'Standard qualification call'
    };
  }

  /**
   * Generate suggested first outreach message
   */
  async generateOutreachSuggestion(lead, signals, intentAnalysis) {
    const context = {
      company: lead.company,
      name: lead.name,
      role: lead.title,
      industry: lead.industry,
      recentActivity: signals.behavioral.pageViews.slice(0, 3),
      buyingSignals: intentAnalysis.buyingSignals,
      stage: intentAnalysis.stage
    };
    
    const prompt = `
      Generate a personalized first outreach message for this lead.
      
      Context:
      ${JSON.stringify(context)}
      
      Requirements:
      - Keep it under 100 words
      - Reference their specific activity or interest
      - Include a clear, low-friction call to action
      - Be conversational, not salesy
      
      Return just the message text.
    `;
    
    const message = await this.aiService.generate(prompt);
    
    return {
      email: message.email || message,
      subject: message.subject || `Quick question about ${lead.company}'s interest`,
      channel: this.recommendChannel(signals, intentAnalysis)
    };
  }

  // Helper methods
  buildConversationalContext(signals) {
    let context = '';
    
    if (signals.conversational.emails?.length > 0) {
      context += `Recent emails:\n${signals.conversational.emails.slice(0, 3).map(e => e.summary).join('\n')}\n\n`;
    }
    
    if (signals.conversational.chatTranscripts?.length > 0) {
      context += `Chat excerpts:\n${signals.conversational.chatTranscripts.slice(0, 2).map(c => c.summary).join('\n')}\n\n`;
    }
    
    if (signals.conversational.formResponses?.length > 0) {
      context += `Form responses:\n${JSON.stringify(signals.conversational.formResponses)}\n`;
    }
    
    return context || 'No conversational data available';
  }

  countSignals(signals) {
    let count = 0;
    count += signals.website?.length || 0;
    count += signals.emails?.length || 0;
    count += signals.chatTranscripts?.length || 0;
    count += signals.pageViews?.length || 0;
    return count;
  }

  calculateSignalStrength(signals) {
    // Weighted signal strength calculation
    let strength = 0;
    strength += Math.min((signals.website?.length || 0) * 0.1, 2);
    strength += Math.min((signals.emails?.length || 0) * 0.3, 3);
    strength += Math.min((signals.pageViews?.length || 0) * 0.05, 1);
    strength += signals.productUsage ? 2 : 0;
    strength += signals.demoInteractions?.length ? 2 : 0;
    return Math.min(strength / 10, 1); // Normalize to 0-1
  }

  calculateDataCompleteness(signals) {
    const fields = [
      'website', 'emails', 'companySize', 'industry',
      'techStack', 'pageViews'
    ];
    const filled = fields.filter(f => signals[f] && 
      (Array.isArray(signals[f]) ? signals[f].length > 0 : true)).length;
    return filled / fields.length;
  }

  estimateBaseDealSize(companySize, industry) {
    // Base deal size estimation from firmographics
    const sizeMultipliers = {
      'enterprise': 100000,
      'mid_market': 35000,
      'smb': 8000,
      'startup': 3000
    };
    
    const industryMultipliers = {
      'technology': 1.3,
      'finance': 1.4,
      'healthcare': 1.2,
      'retail': 0.9,
      'manufacturing': 1.0,
      'default': 1.0
    };
    
    const sizeCategory = this.categorizeSizeCompany(companySize);
    const baseSize = sizeMultipliers[sizeCategory] || 10000;
    const industryMult = industryMultipliers[industry?.toLowerCase()] || 1.0;
    
    return baseSize * industryMult;
  }

  categorizeSizeCompany(size) {
    if (size >= 1000) return 'enterprise';
    if (size >= 100) return 'mid_market';
    if (size >= 10) return 'smb';
    return 'startup';
  }

  calculateDealSizeMultiplier(signals, intentAnalysis) {
    let multiplier = 1.0;
    
    // Adjust based on intent strength
    multiplier *= (0.5 + intentAnalysis.strength);
    
    // Adjust based on buying stage
    const stageMultipliers = {
      'purchase': 1.5,
      'decision': 1.3,
      'consideration': 1.0,
      'awareness': 0.7
    };
    multiplier *= stageMultipliers[intentAnalysis.stage] || 1.0;
    
    // Adjust based on product usage (PLG indicator)
    if (signals.behavioral.productUsage) {
      multiplier *= 1.2;
    }
    
    return multiplier;
  }

  estimateStakeholderComplexity(signals) {
    const stakeholders = signals.conversational.stakeholders || [];
    if (stakeholders.length >= 5) return 10;
    if (stakeholders.length >= 3) return 7;
    if (stakeholders.length >= 1) return 4;
    return 5; // Unknown defaults to medium
  }

  estimateSalesCycle(firmographic) {
    // Estimate sales cycle length based on company size
    if (firmographic.companySize >= 1000) return 9; // Long cycle
    if (firmographic.companySize >= 100) return 6; // Medium cycle
    return 3; // Short cycle
  }

  estimateTechnicalComplexity(signals) {
    // Based on tech stack and integration requirements
    const techStackSize = signals.firmographic.techStack?.length || 0;
    return Math.min(techStackSize, 10);
  }

  estimateCompetitiveIntensity(signals) {
    // Default to medium if unknown
    return 5;
  }

  effortToHours(effortScore) {
    // Convert effort score to expected hours
    return Math.round(effortScore * 5);
  }

  effortToTouches(effortScore) {
    // Convert effort score to expected touchpoints
    return Math.round(effortScore * 3);
  }

  categorizeEffort(score) {
    if (score >= 7) return 'high';
    if (score >= 4) return 'medium';
    return 'low';
  }

  calculateRank(revenuePerHour) {
    if (revenuePerHour > 1000) return 'A';
    if (revenuePerHour > 500) return 'B';
    if (revenuePerHour > 200) return 'C';
    return 'D';
  }

  generateDefaultSummary(decision, intentAnalysis) {
    return `Lead shows ${intentAnalysis.stage} stage behavior with ${Math.round(intentAnalysis.strength * 100)}% intent strength. Recommended action: ${decision.action.replace(/_/g, ' ')}.`;
  }

  recommendChannel(signals, intentAnalysis) {
    // Recommend best outreach channel based on signals
    if (signals.conversational.chatTranscripts?.length > 0) return 'chat';
    if (signals.conversational.emails?.length > 0) return 'email';
    if (intentAnalysis.urgency === 'high') return 'phone';
    return 'email';
  }

  async cacheQualification(qualification) {
    try {
      const redis = getRedisClient();
      await redis.setEx(
        `qualification:${qualification.leadId}`,
        3600, // 1 hour TTL
        JSON.stringify(qualification)
      );
    } catch (error) {
      logger.warn('Failed to cache qualification', { error });
    }
  }

  /**
   * Batch qualify multiple leads
   */
  async qualifyBatch(leads) {
    const results = await Promise.all(
      leads.map(lead => this.qualifyLead(lead).catch(err => ({
        leadId: lead.id,
        error: err.message
      })))
    );
    return results;
  }

  /**
   * Re-qualify a lead with new signals
   */
  async requalify(leadId, newSignals) {
    logger.info(`Re-qualifying lead ${leadId} with new signals`);
    const lead = await this.getLead(leadId);
    return this.qualifyLead({ ...lead, newSignals });
  }
}

module.exports = QualificationEngine;
