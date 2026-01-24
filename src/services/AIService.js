/**
 * AI Service
 * 
 * Central service for all AI/LLM interactions.
 * Supports OpenAI and Anthropic models.
 */

const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk');
const logger = require('../utils/logger');

class AIService {
  constructor() {
    this.openai = null;
    this.anthropic = null;
    this.defaultModel = process.env.AI_MODEL || 'gpt-4-turbo-preview';
    this.initialize();
  }

  initialize() {
    if (process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
    }
    
    if (process.env.ANTHROPIC_API_KEY) {
      this.anthropic = new Anthropic({
        apiKey: process.env.ANTHROPIC_API_KEY
      });
    }
    
    if (!this.openai && !this.anthropic) {
      logger.warn('No AI API keys configured - using mock responses');
    }
  }

  /**
   * Analyze content using AI
   */
  async analyze(prompt, options = {}) {
    const { model, temperature = 0.3, maxTokens = 2000 } = options;
    
    try {
      const response = await this.complete(prompt, {
        model: model || this.defaultModel,
        temperature,
        maxTokens,
        responseFormat: 'json'
      });
      
      return this.parseJsonResponse(response);
      
    } catch (error) {
      logger.error('AI analysis failed', { error });
      return this.getMockAnalysis(prompt);
    }
  }

  /**
   * Generate content using AI
   */
  async generate(prompt, options = {}) {
    const { model, temperature = 0.7, maxTokens = 1000 } = options;
    
    try {
      const response = await this.complete(prompt, {
        model: model || this.defaultModel,
        temperature,
        maxTokens
      });
      
      // Try to parse as JSON if it looks like JSON
      if (response.trim().startsWith('{')) {
        try {
          return JSON.parse(response);
        } catch {
          return response;
        }
      }
      
      return response;
      
    } catch (error) {
      logger.error('AI generation failed', { error });
      return this.getMockGeneration(prompt);
    }
  }

  /**
   * Complete a prompt using the configured AI provider
   */
  async complete(prompt, options = {}) {
    const { model, temperature, maxTokens, responseFormat } = options;
    
    // Try OpenAI first
    if (this.openai && (model?.startsWith('gpt') || !model)) {
      return this.completeWithOpenAI(prompt, { model, temperature, maxTokens, responseFormat });
    }
    
    // Try Anthropic
    if (this.anthropic && (model?.startsWith('claude') || !this.openai)) {
      return this.completeWithAnthropic(prompt, { model, temperature, maxTokens });
    }
    
    // Mock response
    return this.getMockResponse(prompt);
  }

  /**
   * Complete using OpenAI
   */
  async completeWithOpenAI(prompt, options) {
    const { model = 'gpt-4-turbo-preview', temperature = 0.5, maxTokens = 2000, responseFormat } = options;
    
    const messages = [
      {
        role: 'system',
        content: 'You are an expert sales qualification assistant. Analyze data accurately and provide actionable insights. When asked for JSON, return only valid JSON without markdown formatting.'
      },
      {
        role: 'user',
        content: prompt
      }
    ];
    
    const requestOptions = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens
    };
    
    if (responseFormat === 'json') {
      requestOptions.response_format = { type: 'json_object' };
    }
    
    const response = await this.openai.chat.completions.create(requestOptions);
    
    return response.choices[0].message.content;
  }

  /**
   * Complete using Anthropic
   */
  async completeWithAnthropic(prompt, options) {
    const { model = 'claude-3-opus-20240229', temperature = 0.5, maxTokens = 2000 } = options;
    
    const response = await this.anthropic.messages.create({
      model,
      max_tokens: maxTokens,
      temperature,
      system: 'You are an expert sales qualification assistant. Analyze data accurately and provide actionable insights. When asked for JSON, return only valid JSON without markdown formatting.',
      messages: [
        {
          role: 'user',
          content: prompt
        }
      ]
    });
    
    return response.content[0].text;
  }

  /**
   * Generate embeddings for semantic search
   */
  async getEmbeddings(text) {
    if (!this.openai) {
      return this.getMockEmbeddings(text);
    }
    
    try {
      const response = await this.openai.embeddings.create({
        model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
        input: text
      });
      
      return response.data[0].embedding;
      
    } catch (error) {
      logger.error('Embedding generation failed', { error });
      return this.getMockEmbeddings(text);
    }
  }

  /**
   * Classify intent from text
   */
  async classifyIntent(text) {
    const prompt = `
      Classify the intent of this message from a potential customer:
      "${text}"
      
      Classify into one of these categories:
      - purchase_intent: Ready to buy or asking about pricing/purchase
      - demo_request: Wants to see a demo or trial
      - information_seeking: Looking for general information
      - support: Has a question about existing product/service
      - comparison: Comparing with competitors
      - objection: Expressing concerns or objections
      - other: Doesn't fit other categories
      
      Also rate the urgency (high, medium, low) and sentiment (positive, neutral, negative).
      
      Return JSON: { "intent": "...", "urgency": "...", "sentiment": "...", "confidence": 0.0-1.0 }
    `;
    
    return this.analyze(prompt);
  }

  /**
   * Extract entities from text
   */
  async extractEntities(text) {
    const prompt = `
      Extract business entities from this text:
      "${text}"
      
      Look for:
      - Company names
      - Person names and titles
      - Budget/monetary amounts
      - Dates/timeframes
      - Product/feature mentions
      - Competitor mentions
      
      Return JSON: {
        "companies": [...],
        "people": [{ "name": "...", "title": "..." }],
        "budget": { "amount": null, "range": null },
        "timeline": { "date": null, "timeframe": null },
        "products": [...],
        "competitors": [...]
      }
    `;
    
    return this.analyze(prompt);
  }

  /**
   * Summarize a conversation
   */
  async summarizeConversation(messages) {
    const transcript = messages.map(m => 
      `${m.role === 'user' ? 'Lead' : 'Rep'}: ${m.content}`
    ).join('\n');
    
    const prompt = `
      Summarize this sales conversation:
      
      ${transcript}
      
      Include:
      1. Key points discussed
      2. Pain points mentioned
      3. Next steps agreed upon
      4. Open questions
      5. Overall sentiment
      
      Keep the summary concise but complete.
    `;
    
    return this.generate(prompt);
  }

  /**
   * Score lead quality from available data
   */
  async scoreLead(leadData, signals) {
    const prompt = `
      Score this lead's quality based on available data:
      
      Lead Data:
      ${JSON.stringify(leadData, null, 2)}
      
      Behavioral Signals:
      ${JSON.stringify(signals, null, 2)}
      
      Evaluate:
      1. Fit (how well they match ideal customer profile)
      2. Intent (likelihood of purchase)
      3. Timing (readiness to buy)
      4. Value (potential deal size)
      
      Return JSON: {
        "overallScore": 0-100,
        "fit": { "score": 0-100, "factors": [...] },
        "intent": { "score": 0-100, "signals": [...] },
        "timing": { "score": 0-100, "indicators": [...] },
        "value": { "score": 0-100, "estimate": "..." },
        "recommendation": "..."
      }
    `;
    
    return this.analyze(prompt);
  }

  // Parse JSON response safely
  parseJsonResponse(response) {
    if (typeof response === 'object') return response;
    
    try {
      // Remove markdown code blocks if present
      let cleaned = response.replace(/```json\n?/g, '').replace(/```\n?/g, '');
      return JSON.parse(cleaned);
    } catch (error) {
      logger.warn('Failed to parse JSON response', { response });
      return { raw: response };
    }
  }

  // Mock responses for development/testing
  getMockAnalysis(prompt) {
    return {
      buyingStage: 'consideration',
      intentStrength: 0.6,
      buyingSignals: ['pricing interest', 'demo request'],
      objections: [],
      stakeholders: [],
      urgency: 'medium',
      budgetIndicators: null
    };
  }

  getMockGeneration(prompt) {
    return {
      summary: 'Lead shows moderate interest with consideration-stage behavior.',
      keyFactors: ['Active website engagement', 'Requested information'],
      risks: ['Timeline unclear'],
      suggestedApproach: 'Schedule discovery call'
    };
  }

  getMockResponse(prompt) {
    return JSON.stringify({
      status: 'mock',
      message: 'AI service not configured'
    });
  }

  getMockEmbeddings(text) {
    // Return random-ish embedding for testing
    return Array(1536).fill(0).map(() => Math.random() - 0.5);
  }
}

module.exports = AIService;
