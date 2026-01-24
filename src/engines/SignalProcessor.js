/**
 * Signal Processor Engine
 * 
 * A real qualification platform fuses MANY WEAK SIGNALS into strong decisions.
 * This engine ingests and processes all signal types:
 * - Behavioral signals
 * - Conversational signals  
 * - Firmographic signals
 * - Contextual signals
 */

const logger = require('../utils/logger');
const { getRedisClient } = require('../cache/redis');

class SignalProcessor {
  constructor() {
    this.signalTypes = {
      BEHAVIORAL: 'behavioral',
      CONVERSATIONAL: 'conversational',
      FIRMOGRAPHIC: 'firmographic',
      CONTEXTUAL: 'contextual'
    };
    
    this.processorMap = new Map();
    this.initializeProcessors();
  }

  initializeProcessors() {
    // Behavioral signal processors
    this.processorMap.set('website_visit', this.processWebsiteVisit.bind(this));
    this.processorMap.set('page_view', this.processPageView.bind(this));
    this.processorMap.set('product_usage', this.processProductUsage.bind(this));
    this.processorMap.set('email_engagement', this.processEmailEngagement.bind(this));
    this.processorMap.set('demo_interaction', this.processDemoInteraction.bind(this));
    
    // Conversational signal processors
    this.processorMap.set('email_received', this.processInboundEmail.bind(this));
    this.processorMap.set('chat_message', this.processChatMessage.bind(this));
    this.processorMap.set('call_transcript', this.processCallTranscript.bind(this));
    this.processorMap.set('form_submission', this.processFormSubmission.bind(this));
    
    // Firmographic signal processors
    this.processorMap.set('company_data', this.processCompanyData.bind(this));
    this.processorMap.set('tech_stack', this.processTechStack.bind(this));
    this.processorMap.set('funding_news', this.processFundingNews.bind(this));
    this.processorMap.set('hiring_data', this.processHiringData.bind(this));
  }

  /**
   * Process an incoming signal
   */
  async processSignal(signalType, leadId, data) {
    const processor = this.processorMap.get(signalType);
    
    if (!processor) {
      logger.warn(`Unknown signal type: ${signalType}`);
      return null;
    }
    
    try {
      const processedSignal = await processor(leadId, data);
      
      // Store the signal
      await this.storeSignal(leadId, signalType, processedSignal);
      
      // Check if this triggers re-qualification
      await this.checkRequalificationTrigger(leadId, signalType, processedSignal);
      
      logger.info(`Processed ${signalType} signal for lead ${leadId}`);
      
      return processedSignal;
      
    } catch (error) {
      logger.error(`Failed to process signal ${signalType}`, { error, leadId });
      throw error;
    }
  }

  /**
   * Process batch of signals
   */
  async processSignalBatch(signals) {
    const results = await Promise.all(
      signals.map(s => 
        this.processSignal(s.type, s.leadId, s.data)
          .catch(err => ({ error: err.message, signal: s }))
      )
    );
    
    return {
      processed: results.filter(r => !r.error).length,
      failed: results.filter(r => r.error).length,
      results
    };
  }

  // === BEHAVIORAL SIGNAL PROCESSORS ===

  async processWebsiteVisit(leadId, data) {
    const { url, duration, referrer, timestamp, sessionId } = data;
    
    // Extract intent signals from visit
    const intentSignals = {
      isPricingPage: url.includes('pricing'),
      isProductPage: url.includes('product') || url.includes('features'),
      isDemoPage: url.includes('demo') || url.includes('trial'),
      isCaseStudyPage: url.includes('case-stud') || url.includes('customer'),
      isComparisonPage: url.includes('vs') || url.includes('compare'),
      duration: duration,
      isHighEngagement: duration > 60 // More than 60 seconds
    };
    
    return {
      type: this.signalTypes.BEHAVIORAL,
      subtype: 'website_visit',
      leadId,
      timestamp: timestamp || new Date().toISOString(),
      data: {
        url,
        duration,
        referrer,
        sessionId
      },
      intentSignals,
      weight: this.calculateVisitWeight(intentSignals)
    };
  }

  async processPageView(leadId, data) {
    const { pages, totalTime, bounceRate } = data;
    
    // Analyze page view patterns
    const patterns = {
      viewedPricing: pages.some(p => p.includes('pricing')),
      viewedMultipleProducts: pages.filter(p => p.includes('product')).length > 1,
      deepEngagement: pages.length > 5,
      researchBehavior: pages.some(p => p.includes('blog') || p.includes('resource'))
    };
    
    return {
      type: this.signalTypes.BEHAVIORAL,
      subtype: 'page_view',
      leadId,
      timestamp: new Date().toISOString(),
      data: { pages, totalTime, bounceRate },
      patterns,
      weight: this.calculatePageViewWeight(patterns, pages.length, totalTime)
    };
  }

  async processProductUsage(leadId, data) {
    const { 
      featureUsage, 
      sessionsCount, 
      lastActiveAt, 
      actionsCount,
      invitedUsers 
    } = data;
    
    // PLG signals
    const plgSignals = {
      isActiveUser: sessionsCount > 3,
      isPowerUser: actionsCount > 50,
      hasTeamUsage: invitedUsers > 0,
      keyFeaturesUsed: this.identifyKeyFeatures(featureUsage),
      usageGrowthTrend: this.calculateUsageTrend(data),
      atCapacityLimit: this.checkCapacityLimit(data)
    };
    
    return {
      type: this.signalTypes.BEHAVIORAL,
      subtype: 'product_usage',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      plgSignals,
      weight: this.calculateUsageWeight(plgSignals)
    };
  }

  async processEmailEngagement(leadId, data) {
    const { opens, clicks, replies, unsubscribed, campaignId } = data;
    
    const engagement = {
      hasOpened: opens > 0,
      hasClicked: clicks > 0,
      hasReplied: replies > 0,
      engagementScore: this.calculateEmailEngagementScore(opens, clicks, replies),
      isHighlyEngaged: clicks > 2 || replies > 0
    };
    
    return {
      type: this.signalTypes.BEHAVIORAL,
      subtype: 'email_engagement',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      engagement,
      weight: engagement.engagementScore * 0.1
    };
  }

  async processDemoInteraction(leadId, data) {
    const { 
      demoType, 
      duration, 
      questionsAsked, 
      featuresExplored,
      attendees 
    } = data;
    
    const demoSignals = {
      isHighInterest: duration > 30, // More than 30 minutes
      askedQuestions: questionsAsked?.length > 0,
      multipleAttendees: attendees?.length > 1,
      exploredKeyFeatures: this.checkKeyFeaturesExplored(featuresExplored),
      requestedFollowUp: data.requestedFollowUp || false
    };
    
    return {
      type: this.signalTypes.BEHAVIORAL,
      subtype: 'demo_interaction',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      demoSignals,
      weight: this.calculateDemoWeight(demoSignals)
    };
  }

  // === CONVERSATIONAL SIGNAL PROCESSORS ===

  async processInboundEmail(leadId, data) {
    const { subject, body, from, timestamp } = data;
    
    // NLP analysis of email content
    const analysis = await this.analyzeEmailContent(subject, body);
    
    return {
      type: this.signalTypes.CONVERSATIONAL,
      subtype: 'inbound_email',
      leadId,
      timestamp: timestamp || new Date().toISOString(),
      data: {
        subject,
        from,
        wordCount: body.split(/\s+/).length
      },
      analysis: {
        intent: analysis.intent,
        urgency: analysis.urgency,
        sentiment: analysis.sentiment,
        buyingSignals: analysis.buyingSignals,
        objections: analysis.objections,
        questions: analysis.questions
      },
      weight: this.calculateEmailContentWeight(analysis)
    };
  }

  async processChatMessage(leadId, data) {
    const { messages, sessionDuration, pageContext } = data;
    
    // Analyze chat conversation
    const analysis = await this.analyzeChatConversation(messages);
    
    return {
      type: this.signalTypes.CONVERSATIONAL,
      subtype: 'chat_message',
      leadId,
      timestamp: new Date().toISOString(),
      data: {
        messageCount: messages.length,
        sessionDuration,
        pageContext
      },
      analysis,
      weight: this.calculateChatWeight(analysis, messages.length)
    };
  }

  async processCallTranscript(leadId, data) {
    const { transcript, duration, participants, callType } = data;
    
    // Deep analysis of call transcript
    const analysis = await this.analyzeCallTranscript(transcript);
    
    return {
      type: this.signalTypes.CONVERSATIONAL,
      subtype: 'call_transcript',
      leadId,
      timestamp: new Date().toISOString(),
      data: {
        duration,
        participants,
        callType,
        wordCount: transcript.split(/\s+/).length
      },
      analysis: {
        keyTopics: analysis.keyTopics,
        buyingStage: analysis.buyingStage,
        stakeholders: analysis.stakeholders,
        nextSteps: analysis.nextSteps,
        objections: analysis.objections,
        competitorsMentioned: analysis.competitorsMentioned,
        budgetDiscussion: analysis.budgetDiscussion,
        timelineDiscussion: analysis.timelineDiscussion
      },
      weight: this.calculateCallWeight(analysis, duration)
    };
  }

  async processFormSubmission(leadId, data) {
    const { formId, fields, freeTextResponses } = data;
    
    // Analyze free-text responses
    const freeTextAnalysis = freeTextResponses 
      ? await this.analyzeFreeTextResponses(freeTextResponses)
      : null;
    
    return {
      type: this.signalTypes.CONVERSATIONAL,
      subtype: 'form_submission',
      leadId,
      timestamp: new Date().toISOString(),
      data: {
        formId,
        fieldsCount: Object.keys(fields).length,
        hasFreeText: !!freeTextResponses
      },
      structuredData: fields,
      freeTextAnalysis,
      weight: this.calculateFormWeight(fields, freeTextAnalysis)
    };
  }

  // === FIRMOGRAPHIC SIGNAL PROCESSORS ===

  async processCompanyData(leadId, data) {
    const {
      name, industry, employeeCount, revenue, 
      founded, headquarters, description
    } = data;
    
    const firmographics = {
      segment: this.determineSegment(employeeCount, revenue),
      industryFit: this.calculateIndustryFit(industry),
      maturity: this.determineMaturity(founded),
      geographyFit: this.checkGeographyFit(headquarters)
    };
    
    return {
      type: this.signalTypes.FIRMOGRAPHIC,
      subtype: 'company_data',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      firmographics,
      weight: this.calculateFirmographicWeight(firmographics)
    };
  }

  async processTechStack(leadId, data) {
    const { technologies, categories } = data;
    
    const techAnalysis = {
      hasComplementaryTech: this.checkComplementaryTech(technologies),
      hasCompetingTech: this.checkCompetingTech(technologies),
      techSophistication: this.assessTechSophistication(technologies),
      integrationOpportunities: this.identifyIntegrationOpportunities(technologies)
    };
    
    return {
      type: this.signalTypes.FIRMOGRAPHIC,
      subtype: 'tech_stack',
      leadId,
      timestamp: new Date().toISOString(),
      data: { technologies, categories },
      techAnalysis,
      weight: this.calculateTechStackWeight(techAnalysis)
    };
  }

  async processFundingNews(leadId, data) {
    const { amount, round, date, investors } = data;
    
    const fundingSignals = {
      isRecent: this.isRecentFunding(date),
      fundingSize: this.categorizeFundingSize(amount),
      growthIndicator: round !== 'seed',
      budgetLikelihood: this.assessBudgetFromFunding(amount, round)
    };
    
    return {
      type: this.signalTypes.FIRMOGRAPHIC,
      subtype: 'funding_news',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      fundingSignals,
      weight: this.calculateFundingWeight(fundingSignals)
    };
  }

  async processHiringData(leadId, data) {
    const { openRoles, departments, growthRate } = data;
    
    const hiringSignals = {
      isActivelyHiring: openRoles.length > 5,
      relevantRoles: this.findRelevantRoles(openRoles),
      growthDepartments: this.identifyGrowthDepartments(departments),
      growthVelocity: growthRate
    };
    
    return {
      type: this.signalTypes.FIRMOGRAPHIC,
      subtype: 'hiring_data',
      leadId,
      timestamp: new Date().toISOString(),
      data,
      hiringSignals,
      weight: this.calculateHiringWeight(hiringSignals)
    };
  }

  // === HELPER METHODS ===

  calculateVisitWeight(signals) {
    let weight = 0.1;
    if (signals.isPricingPage) weight += 0.3;
    if (signals.isDemoPage) weight += 0.25;
    if (signals.isProductPage) weight += 0.15;
    if (signals.isHighEngagement) weight += 0.2;
    return Math.min(weight, 1);
  }

  calculatePageViewWeight(patterns, pageCount, totalTime) {
    let weight = Math.min(pageCount * 0.05, 0.3);
    if (patterns.viewedPricing) weight += 0.25;
    if (patterns.deepEngagement) weight += 0.2;
    weight += Math.min(totalTime / 600, 0.25);
    return Math.min(weight, 1);
  }

  calculateUsageWeight(signals) {
    let weight = 0.2;
    if (signals.isPowerUser) weight += 0.3;
    if (signals.hasTeamUsage) weight += 0.25;
    if (signals.atCapacityLimit) weight += 0.25;
    return Math.min(weight, 1);
  }

  calculateEmailEngagementScore(opens, clicks, replies) {
    return Math.min((opens * 0.2) + (clicks * 0.4) + (replies * 0.4), 1);
  }

  calculateDemoWeight(signals) {
    let weight = 0.3;
    if (signals.isHighInterest) weight += 0.2;
    if (signals.multipleAttendees) weight += 0.2;
    if (signals.requestedFollowUp) weight += 0.3;
    return Math.min(weight, 1);
  }

  calculateEmailContentWeight(analysis) {
    let weight = 0.2;
    if (analysis.urgency === 'high') weight += 0.3;
    if (analysis.buyingSignals?.length > 0) weight += 0.25;
    if (analysis.intent === 'purchase') weight += 0.25;
    return Math.min(weight, 1);
  }

  calculateChatWeight(analysis, messageCount) {
    let weight = Math.min(messageCount * 0.05, 0.3);
    if (analysis.buyingIntent) weight += 0.3;
    if (analysis.urgency === 'high') weight += 0.2;
    return Math.min(weight, 1);
  }

  calculateCallWeight(analysis, duration) {
    let weight = Math.min(duration / 60 * 0.1, 0.3);
    if (analysis.budgetDiscussion) weight += 0.25;
    if (analysis.timelineDiscussion) weight += 0.2;
    if (analysis.nextSteps?.length > 0) weight += 0.25;
    return Math.min(weight, 1);
  }

  calculateFormWeight(fields, freeTextAnalysis) {
    let weight = 0.2;
    if (fields.budget) weight += 0.2;
    if (fields.timeline) weight += 0.15;
    if (freeTextAnalysis?.buyingSignals) weight += 0.25;
    return Math.min(weight, 1);
  }

  calculateFirmographicWeight(firmographics) {
    let weight = 0.2;
    if (firmographics.segment === 'enterprise') weight += 0.3;
    if (firmographics.industryFit > 0.7) weight += 0.25;
    if (firmographics.geographyFit) weight += 0.15;
    return Math.min(weight, 1);
  }

  calculateTechStackWeight(analysis) {
    let weight = 0.1;
    if (analysis.hasComplementaryTech) weight += 0.3;
    if (!analysis.hasCompetingTech) weight += 0.2;
    if (analysis.integrationOpportunities?.length > 0) weight += 0.2;
    return Math.min(weight, 1);
  }

  calculateFundingWeight(signals) {
    let weight = 0.1;
    if (signals.isRecent) weight += 0.3;
    if (signals.budgetLikelihood === 'high') weight += 0.3;
    return Math.min(weight, 1);
  }

  calculateHiringWeight(signals) {
    let weight = 0.1;
    if (signals.isActivelyHiring) weight += 0.2;
    if (signals.relevantRoles.length > 0) weight += 0.3;
    if (signals.growthVelocity > 0.2) weight += 0.2;
    return Math.min(weight, 1);
  }

  // Analysis methods (would integrate with AI service in production)
  async analyzeEmailContent(subject, body) {
    // Simplified analysis - would use LLM in production
    const text = `${subject} ${body}`.toLowerCase();
    return {
      intent: text.includes('pricing') || text.includes('demo') ? 'purchase' : 'inquiry',
      urgency: text.includes('urgent') || text.includes('asap') ? 'high' : 'normal',
      sentiment: 'neutral',
      buyingSignals: this.extractBuyingSignals(text),
      objections: [],
      questions: []
    };
  }

  async analyzeChatConversation(messages) {
    return {
      buyingIntent: messages.some(m => 
        m.content?.toLowerCase().includes('pricing') ||
        m.content?.toLowerCase().includes('buy')
      ),
      urgency: 'normal',
      topics: []
    };
  }

  async analyzeCallTranscript(transcript) {
    return {
      keyTopics: [],
      buyingStage: 'consideration',
      stakeholders: [],
      nextSteps: [],
      objections: [],
      competitorsMentioned: [],
      budgetDiscussion: transcript.toLowerCase().includes('budget'),
      timelineDiscussion: transcript.toLowerCase().includes('timeline')
    };
  }

  async analyzeFreeTextResponses(responses) {
    return {
      buyingSignals: [],
      painPoints: [],
      requirements: []
    };
  }

  extractBuyingSignals(text) {
    const signals = [];
    if (text.includes('pricing')) signals.push('pricing_interest');
    if (text.includes('demo')) signals.push('demo_request');
    if (text.includes('trial')) signals.push('trial_interest');
    if (text.includes('implement')) signals.push('implementation_discussion');
    return signals;
  }

  identifyKeyFeatures(featureUsage) {
    return Object.entries(featureUsage || {})
      .filter(([_, count]) => count > 5)
      .map(([feature, _]) => feature);
  }

  calculateUsageTrend(data) {
    return 'stable';
  }

  checkCapacityLimit(data) {
    return data.usagePercentage > 80;
  }

  checkKeyFeaturesExplored(features) {
    const keyFeatures = ['reporting', 'integration', 'automation'];
    return features?.some(f => keyFeatures.includes(f.toLowerCase()));
  }

  determineSegment(employeeCount, revenue) {
    if (employeeCount >= 1000 || revenue >= 100000000) return 'enterprise';
    if (employeeCount >= 100 || revenue >= 10000000) return 'mid_market';
    return 'smb';
  }

  calculateIndustryFit(industry) {
    const highFitIndustries = ['technology', 'saas', 'software', 'finance', 'healthcare'];
    return highFitIndustries.includes(industry?.toLowerCase()) ? 0.9 : 0.5;
  }

  determineMaturity(founded) {
    const yearsOld = new Date().getFullYear() - new Date(founded).getFullYear();
    if (yearsOld > 10) return 'mature';
    if (yearsOld > 3) return 'growth';
    return 'early';
  }

  checkGeographyFit(headquarters) {
    return true; // Would check against target territories
  }

  checkComplementaryTech(technologies) {
    const complementary = ['salesforce', 'hubspot', 'slack', 'microsoft'];
    return technologies?.some(t => complementary.includes(t.toLowerCase()));
  }

  checkCompetingTech(technologies) {
    const competing = []; // Would list competitors
    return technologies?.some(t => competing.includes(t.toLowerCase()));
  }

  assessTechSophistication(technologies) {
    return technologies?.length > 10 ? 'high' : 'moderate';
  }

  identifyIntegrationOpportunities(technologies) {
    return technologies?.filter(t => 
      ['salesforce', 'hubspot', 'slack'].includes(t.toLowerCase())
    ) || [];
  }

  isRecentFunding(date) {
    const monthsAgo = (new Date() - new Date(date)) / (1000 * 60 * 60 * 24 * 30);
    return monthsAgo <= 6;
  }

  categorizeFundingSize(amount) {
    if (amount >= 50000000) return 'large';
    if (amount >= 10000000) return 'medium';
    return 'small';
  }

  assessBudgetFromFunding(amount, round) {
    if (amount >= 20000000) return 'high';
    if (amount >= 5000000) return 'medium';
    return 'low';
  }

  findRelevantRoles(roles) {
    const relevant = ['sales', 'revenue', 'growth', 'marketing'];
    return roles.filter(r => 
      relevant.some(rel => r.toLowerCase().includes(rel))
    );
  }

  identifyGrowthDepartments(departments) {
    return departments?.filter(d => d.growth > 0.1) || [];
  }

  async storeSignal(leadId, signalType, signal) {
    try {
      const redis = getRedisClient();
      const key = `signals:${leadId}:${signalType}`;
      await redis.lPush(key, JSON.stringify(signal));
      await redis.lTrim(key, 0, 99); // Keep last 100 signals
      await redis.expire(key, 86400 * 30); // 30 day TTL
    } catch (error) {
      logger.warn('Failed to store signal in Redis', { error });
    }
  }

  async checkRequalificationTrigger(leadId, signalType, signal) {
    // High-weight signals trigger immediate re-qualification
    if (signal.weight > 0.7) {
      logger.info(`High-weight signal triggers requalification for ${leadId}`);
      // Would emit event to qualification engine
    }
  }
}

module.exports = SignalProcessor;
