/**
 * Conversational AI Engine
 * 
 * Modern qualification happens through CONVERSATION, not forms.
 * This engine:
 * - Engages inbound leads (chat, email, voice)
 * - Asks adaptive questions
 * - Extracts structured signals from unstructured text
 * - Hands off only when confident
 * 
 * It feels like a sharp SDR who never sleeps, is perfectly consistent,
 * and never forgets to log context.
 */

const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const AIService = require('../services/AIService');

class ConversationalAI {
  constructor() {
    this.aiService = new AIService();
    this.conversationStates = new Map();
    this.qualificationQuestions = this.initQualificationQuestions();
    this.handoffThreshold = 0.75;
  }

  initQualificationQuestions() {
    return {
      // BANT-style questions adapted for conversation
      budget: [
        "What kind of budget has been allocated for solving this challenge?",
        "Is this something you've set aside budget for this quarter?",
        "What range are you typically looking at for solutions like this?"
      ],
      authority: [
        "Who else would be involved in making this decision?",
        "What does your typical evaluation process look like?",
        "Should we loop in anyone else from your team?"
      ],
      need: [
        "What's driving the urgency around this right now?",
        "How is this challenge impacting your team day-to-day?",
        "What would success look like for you?"
      ],
      timeline: [
        "When are you looking to have something in place?",
        "What's your timeline for making a decision?",
        "Are there any deadlines driving this?"
      ],
      // Additional discovery questions
      painPoints: [
        "What's the biggest challenge you're facing with your current approach?",
        "What have you tried before that didn't work?",
        "What would change if you solved this problem?"
      ],
      currentSolution: [
        "What are you using today to handle this?",
        "How long have you been with your current solution?",
        "What's missing from what you have now?"
      ],
      competition: [
        "Are you evaluating other solutions as well?",
        "What other approaches are you considering?",
        "What would make the difference in your decision?"
      ]
    };
  }

  /**
   * Start a new qualification conversation
   */
  async startConversation(channel, lead, initialMessage = null) {
    const conversationId = uuidv4();
    
    const state = {
      id: conversationId,
      leadId: lead.id,
      channel,
      startedAt: new Date().toISOString(),
      messages: [],
      extractedSignals: {
        budget: null,
        authority: null,
        need: null,
        timeline: null,
        painPoints: [],
        currentSolution: null,
        competitors: [],
        stakeholders: [],
        objections: [],
        urgencyLevel: 'unknown'
      },
      questionsAsked: [],
      qualificationProgress: 0,
      readyForHandoff: false,
      handoffReason: null
    };
    
    this.conversationStates.set(conversationId, state);
    
    // Generate initial response
    const response = await this.generateInitialResponse(channel, lead, initialMessage);
    
    state.messages.push({
      role: 'assistant',
      content: response,
      timestamp: new Date().toISOString()
    });
    
    if (initialMessage) {
      state.messages.unshift({
        role: 'user',
        content: initialMessage,
        timestamp: new Date().toISOString()
      });
      
      // Extract signals from initial message
      await this.extractSignals(conversationId, initialMessage);
    }
    
    logger.info(`Started qualification conversation ${conversationId} for lead ${lead.id}`);
    
    return {
      conversationId,
      response,
      state: this.getPublicState(state)
    };
  }

  /**
   * Process an incoming message and generate response
   */
  async processMessage(conversationId, message) {
    const state = this.conversationStates.get(conversationId);
    if (!state) {
      throw new Error('Conversation not found');
    }
    
    // Add user message
    state.messages.push({
      role: 'user',
      content: message,
      timestamp: new Date().toISOString()
    });
    
    // Extract signals from the message
    await this.extractSignals(conversationId, message);
    
    // Check if ready for handoff
    const handoffCheck = await this.checkHandoffReadiness(state);
    
    if (handoffCheck.ready) {
      state.readyForHandoff = true;
      state.handoffReason = handoffCheck.reason;
      
      // Generate handoff message
      const response = await this.generateHandoffMessage(state);
      state.messages.push({
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString()
      });
      
      return {
        response,
        handoff: {
          ready: true,
          reason: handoffCheck.reason,
          routeTo: handoffCheck.routeTo,
          summary: await this.generateHandoffSummary(state)
        },
        state: this.getPublicState(state)
      };
    }
    
    // Generate next response/question
    const response = await this.generateResponse(state);
    state.messages.push({
      role: 'assistant',
      content: response.message,
      timestamp: new Date().toISOString()
    });
    
    if (response.questionType) {
      state.questionsAsked.push(response.questionType);
    }
    
    // Update qualification progress
    state.qualificationProgress = this.calculateProgress(state);
    
    return {
      response: response.message,
      handoff: { ready: false },
      state: this.getPublicState(state)
    };
  }

  /**
   * Extract structured signals from unstructured conversation
   */
  async extractSignals(conversationId, message) {
    const state = this.conversationStates.get(conversationId);
    
    const prompt = `
      Analyze this message from a sales lead and extract any relevant qualification signals.
      
      Message: "${message}"
      
      Previous conversation context:
      ${state.messages.slice(-4).map(m => `${m.role}: ${m.content}`).join('\n')}
      
      Extract the following if mentioned (return null if not mentioned):
      {
        "budget": {
          "mentioned": boolean,
          "amount": number or null,
          "range": string or null,
          "hasApproval": boolean or null
        },
        "authority": {
          "isDecisionMaker": boolean or null,
          "stakeholdersMentioned": string[] (names/roles),
          "processDescription": string or null
        },
        "need": {
          "painPointsMentioned": string[],
          "urgencyIndicators": string[],
          "desiredOutcomes": string[]
        },
        "timeline": {
          "mentioned": boolean,
          "deadline": string or null,
          "urgency": "immediate" | "this_quarter" | "next_quarter" | "exploring" | null
        },
        "currentSolution": {
          "mentioned": boolean,
          "name": string or null,
          "satisfaction": "satisfied" | "neutral" | "dissatisfied" | null
        },
        "competitors": string[],
        "objections": string[],
        "buyingSignals": string[],
        "sentiment": "positive" | "neutral" | "negative"
      }
      
      Return valid JSON only.
    `;
    
    try {
      const extracted = await this.aiService.analyze(prompt);
      
      // Merge extracted signals with existing state
      if (extracted.budget?.mentioned) {
        state.extractedSignals.budget = extracted.budget;
      }
      if (extracted.authority?.isDecisionMaker !== null) {
        state.extractedSignals.authority = extracted.authority;
        if (extracted.authority.stakeholdersMentioned) {
          state.extractedSignals.stakeholders.push(...extracted.authority.stakeholdersMentioned);
        }
      }
      if (extracted.need?.painPointsMentioned?.length > 0) {
        state.extractedSignals.painPoints.push(...extracted.need.painPointsMentioned);
        state.extractedSignals.need = extracted.need;
      }
      if (extracted.timeline?.mentioned) {
        state.extractedSignals.timeline = extracted.timeline;
        state.extractedSignals.urgencyLevel = extracted.timeline.urgency || 'unknown';
      }
      if (extracted.currentSolution?.mentioned) {
        state.extractedSignals.currentSolution = extracted.currentSolution;
      }
      if (extracted.competitors?.length > 0) {
        state.extractedSignals.competitors.push(...extracted.competitors);
      }
      if (extracted.objections?.length > 0) {
        state.extractedSignals.objections.push(...extracted.objections);
      }
      
      logger.info(`Extracted signals from conversation ${conversationId}`, {
        signalsFound: Object.keys(extracted).filter(k => extracted[k] !== null)
      });
      
    } catch (error) {
      logger.error(`Signal extraction failed for ${conversationId}`, { error });
    }
  }

  /**
   * Check if the conversation is ready for human handoff
   */
  async checkHandoffReadiness(state) {
    const signals = state.extractedSignals;
    
    // Calculate qualification score
    let score = 0;
    let maxScore = 0;
    
    // Budget (25%)
    maxScore += 25;
    if (signals.budget?.mentioned) {
      score += signals.budget.hasApproval ? 25 : 15;
    }
    
    // Authority (20%)
    maxScore += 20;
    if (signals.authority) {
      score += signals.authority.isDecisionMaker ? 20 : 10;
    }
    
    // Need (25%)
    maxScore += 25;
    if (signals.painPoints.length > 0) {
      score += Math.min(signals.painPoints.length * 8, 25);
    }
    
    // Timeline (20%)
    maxScore += 20;
    if (signals.timeline?.mentioned) {
      const urgencyScores = {
        'immediate': 20,
        'this_quarter': 15,
        'next_quarter': 10,
        'exploring': 5
      };
      score += urgencyScores[signals.urgencyLevel] || 5;
    }
    
    // Engagement (10%)
    maxScore += 10;
    score += Math.min(state.messages.filter(m => m.role === 'user').length * 2, 10);
    
    const qualificationScore = score / maxScore;
    
    // Determine if ready for handoff
    if (qualificationScore >= this.handoffThreshold) {
      return {
        ready: true,
        reason: 'Sufficient qualification data collected',
        routeTo: this.determineRouting(signals),
        score: qualificationScore
      };
    }
    
    // Check for urgent signals that warrant immediate handoff
    if (signals.urgencyLevel === 'immediate') {
      return {
        ready: true,
        reason: 'High urgency detected',
        routeTo: 'sdr',
        score: qualificationScore
      };
    }
    
    // Check for disqualification signals
    if (this.shouldDisqualify(signals)) {
      return {
        ready: true,
        reason: 'Lead disqualified',
        routeTo: 'nurture',
        score: qualificationScore
      };
    }
    
    return { ready: false, score: qualificationScore };
  }

  /**
   * Generate the next response in the conversation
   */
  async generateResponse(state) {
    // Determine what information we still need
    const missingInfo = this.identifyMissingInfo(state);
    
    const prompt = `
      You are a helpful sales assistant having a qualification conversation.
      
      Conversation so far:
      ${state.messages.map(m => `${m.role === 'user' ? 'Lead' : 'You'}: ${m.content}`).join('\n')}
      
      Information we still need to gather:
      ${missingInfo.join(', ')}
      
      Questions we've already asked about: ${state.questionsAsked.join(', ')}
      
      Generate a natural, conversational response that:
      1. Acknowledges what they said
      2. Provides value or insight when appropriate
      3. Asks ONE relevant qualifying question (not multiple)
      4. Keeps the conversation flowing naturally
      
      Be helpful, not pushy. Be curious, not interrogative.
      
      Return JSON: { "message": "your response", "questionType": "budget|authority|need|timeline|painPoints|currentSolution|null" }
    `;
    
    try {
      const response = await this.aiService.generate(prompt);
      return {
        message: response.message || response,
        questionType: response.questionType || null
      };
    } catch (error) {
      logger.error('Failed to generate response', { error });
      return {
        message: "Thanks for sharing that. Could you tell me more about what you're hoping to achieve?",
        questionType: 'need'
      };
    }
  }

  /**
   * Generate initial greeting/response
   */
  async generateInitialResponse(channel, lead, initialMessage) {
    const channelGreetings = {
      chat: `Hi ${lead.firstName || 'there'}! Thanks for reaching out. `,
      email: `Hi ${lead.firstName || 'there'},\n\nThanks for your interest. `,
      voice: `Hi ${lead.firstName || 'there'}, thanks for your call. `
    };
    
    let greeting = channelGreetings[channel] || channelGreetings.chat;
    
    if (initialMessage) {
      // Generate contextual response
      const prompt = `
        A lead named ${lead.firstName || 'someone'} from ${lead.company || 'a company'} just reached out with:
        "${initialMessage}"
        
        Generate a warm, helpful response that:
        1. Acknowledges their specific question or interest
        2. Shows you understand their potential need
        3. Asks one clarifying question to understand better
        
        Keep it under 50 words. Be conversational, not salesy.
      `;
      
      const response = await this.aiService.generate(prompt);
      return greeting + response;
    }
    
    return greeting + "How can I help you today? I'd love to learn more about what you're looking for.";
  }

  /**
   * Generate message for human handoff
   */
  async generateHandoffMessage(state) {
    const signals = state.extractedSignals;
    
    const prompt = `
      Generate a brief, natural message transitioning this lead to a human sales rep.
      
      What we know about them:
      - Pain points: ${signals.painPoints.join(', ') || 'Not specified'}
      - Timeline: ${signals.urgencyLevel}
      - Budget discussion: ${signals.budget?.mentioned ? 'Yes' : 'No'}
      
      The message should:
      1. Acknowledge their needs
      2. Express enthusiasm about helping
      3. Explain that a specialist will follow up
      4. Set expectations on timing
      
      Keep it under 40 words.
    `;
    
    return await this.aiService.generate(prompt);
  }

  /**
   * Generate summary for human handoff
   */
  async generateHandoffSummary(state) {
    const signals = state.extractedSignals;
    
    return {
      conversationId: state.id,
      leadId: state.leadId,
      channel: state.channel,
      duration: this.calculateDuration(state),
      messageCount: state.messages.length,
      
      qualification: {
        budget: signals.budget,
        authority: signals.authority,
        need: {
          painPoints: [...new Set(signals.painPoints)],
          urgency: signals.urgencyLevel
        },
        timeline: signals.timeline,
        currentSolution: signals.currentSolution
      },
      
      stakeholders: [...new Set(signals.stakeholders)],
      competitors: [...new Set(signals.competitors)],
      objections: [...new Set(signals.objections)],
      
      conversationHighlights: this.extractHighlights(state),
      suggestedNextSteps: this.suggestNextSteps(signals),
      
      fullTranscript: state.messages
    };
  }

  /**
   * Identify what qualification info is still missing
   */
  identifyMissingInfo(state) {
    const signals = state.extractedSignals;
    const missing = [];
    
    if (!signals.painPoints.length) missing.push('pain points');
    if (!signals.timeline?.mentioned) missing.push('timeline');
    if (!signals.budget?.mentioned) missing.push('budget');
    if (!signals.authority) missing.push('decision process');
    if (!signals.currentSolution?.mentioned) missing.push('current solution');
    
    return missing;
  }

  /**
   * Calculate qualification progress percentage
   */
  calculateProgress(state) {
    const signals = state.extractedSignals;
    let filled = 0;
    let total = 5;
    
    if (signals.budget?.mentioned) filled++;
    if (signals.authority) filled++;
    if (signals.painPoints.length > 0) filled++;
    if (signals.timeline?.mentioned) filled++;
    if (signals.currentSolution?.mentioned) filled++;
    
    return Math.round((filled / total) * 100);
  }

  /**
   * Determine routing based on signals
   */
  determineRouting(signals) {
    if (signals.budget?.amount > 50000 || signals.urgencyLevel === 'immediate') {
      return 'ae';
    }
    if (signals.authority?.isDecisionMaker) {
      return 'sdr';
    }
    return 'sdr';
  }

  /**
   * Check if lead should be disqualified
   */
  shouldDisqualify(signals) {
    // Add disqualification logic
    return false;
  }

  calculateDuration(state) {
    const start = new Date(state.startedAt);
    const end = new Date();
    return Math.round((end - start) / 1000 / 60); // minutes
  }

  extractHighlights(state) {
    return state.messages
      .filter(m => m.role === 'user')
      .slice(-3)
      .map(m => m.content.slice(0, 100));
  }

  suggestNextSteps(signals) {
    const steps = [];
    
    if (signals.urgencyLevel === 'immediate') {
      steps.push('Schedule demo within 24 hours');
    }
    if (signals.stakeholders.length > 1) {
      steps.push('Plan multi-stakeholder meeting');
    }
    if (signals.competitors.length > 0) {
      steps.push(`Prepare competitive positioning vs ${signals.competitors.join(', ')}`);
    }
    if (signals.objections.length > 0) {
      steps.push('Address objections: ' + signals.objections.join(', '));
    }
    
    return steps.length > 0 ? steps : ['Standard discovery call'];
  }

  getPublicState(state) {
    return {
      conversationId: state.id,
      progress: state.qualificationProgress,
      messageCount: state.messages.length,
      extractedSignals: state.extractedSignals,
      readyForHandoff: state.readyForHandoff
    };
  }

  /**
   * Handle email-based qualification
   */
  async processEmail(leadId, emailContent, subject) {
    // Start or continue conversation via email
    let state = this.findEmailConversation(leadId);
    
    if (!state) {
      const lead = await this.getLead(leadId);
      const result = await this.startConversation('email', lead, emailContent);
      return result;
    }
    
    return this.processMessage(state.id, emailContent);
  }

  /**
   * Handle chat-based qualification
   */
  async processChat(leadId, message, websiteContext = null) {
    let state = this.findChatConversation(leadId);
    
    if (!state) {
      const lead = await this.getLead(leadId);
      if (websiteContext) {
        lead.websiteContext = websiteContext;
      }
      const result = await this.startConversation('chat', lead, message);
      return result;
    }
    
    return this.processMessage(state.id, message);
  }

  findEmailConversation(leadId) {
    for (const [id, state] of this.conversationStates) {
      if (state.leadId === leadId && state.channel === 'email' && !state.readyForHandoff) {
        return state;
      }
    }
    return null;
  }

  findChatConversation(leadId) {
    for (const [id, state] of this.conversationStates) {
      if (state.leadId === leadId && state.channel === 'chat' && !state.readyForHandoff) {
        return state;
      }
    }
    return null;
  }

  async getLead(leadId) {
    // Fetch lead from database
    return { id: leadId };
  }
}

module.exports = ConversationalAI;
