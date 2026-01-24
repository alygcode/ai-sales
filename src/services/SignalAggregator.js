/**
 * Signal Aggregator Service
 * 
 * Aggregates all signals for a lead from various sources
 * into a unified view for qualification.
 */

const logger = require('../utils/logger');
const { getRedisClient } = require('../cache/redis');
const db = require('../database');

class SignalAggregator {
  constructor() {
    this.cacheTTL = 300; // 5 minutes
  }

  /**
   * Aggregate all signals for a lead
   */
  async aggregate(leadId) {
    // Check cache first
    const cached = await this.getCachedSignals(leadId);
    if (cached) return cached;
    
    // Fetch from all sources
    const [
      websiteSignals,
      emailSignals,
      chatSignals,
      callSignals,
      productSignals,
      enrichmentSignals
    ] = await Promise.all([
      this.getWebsiteSignals(leadId),
      this.getEmailSignals(leadId),
      this.getChatSignals(leadId),
      this.getCallSignals(leadId),
      this.getProductSignals(leadId),
      this.getEnrichmentSignals(leadId)
    ]);
    
    const aggregated = {
      // Behavioral
      website: websiteSignals.visits,
      pageViews: websiteSignals.pageViews,
      timeOnSite: websiteSignals.totalTime,
      productUsage: productSignals.usage,
      emailEngagement: emailSignals.engagement,
      demoInteractions: productSignals.demos,
      
      // Conversational
      emails: emailSignals.messages,
      chatTranscripts: chatSignals.transcripts,
      callTranscripts: callSignals.transcripts,
      formResponses: websiteSignals.formSubmissions,
      
      // Firmographic
      techStack: enrichmentSignals.techStack,
      hiringVelocity: enrichmentSignals.hiringVelocity,
      recentFunding: enrichmentSignals.funding,
      recentNews: enrichmentSignals.news,
      
      // Contextual
      repCapacity: await this.getRepCapacity(leadId),
      existingRelationships: await this.getExistingRelationships(leadId),
      
      // Metadata
      lastUpdated: new Date().toISOString(),
      signalCount: this.countTotalSignals({
        websiteSignals,
        emailSignals,
        chatSignals,
        callSignals,
        productSignals
      })
    };
    
    // Cache the result
    await this.cacheSignals(leadId, aggregated);
    
    return aggregated;
  }

  /**
   * Get website tracking signals
   */
  async getWebsiteSignals(leadId) {
    try {
      // Get from Redis (real-time tracking)
      const redis = getRedisClient();
      const recentVisits = await redis.lRange(`visits:${leadId}`, 0, 49);
      
      // Get from database (historical)
      const dbResult = await db.query(`
        SELECT 
          url,
          duration,
          timestamp,
          referrer,
          session_id
        FROM website_visits
        WHERE lead_id = $1
        ORDER BY timestamp DESC
        LIMIT 100
      `, [leadId]);
      
      const visits = [
        ...recentVisits.map(v => JSON.parse(v)),
        ...dbResult.rows
      ];
      
      return {
        visits: visits.slice(0, 100),
        pageViews: this.extractPageViews(visits),
        totalTime: this.calculateTotalTime(visits),
        formSubmissions: await this.getFormSubmissions(leadId)
      };
    } catch (error) {
      logger.warn('Failed to get website signals', { error, leadId });
      return { visits: [], pageViews: [], totalTime: 0, formSubmissions: [] };
    }
  }

  /**
   * Get email engagement signals
   */
  async getEmailSignals(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          e.id,
          e.subject,
          e.direction,
          e.sent_at,
          e.opened_at,
          e.clicked_at,
          e.replied_at,
          e.summary
        FROM emails e
        WHERE e.lead_id = $1
        ORDER BY e.sent_at DESC
        LIMIT 50
      `, [leadId]);
      
      const messages = result.rows;
      
      return {
        messages,
        engagement: {
          totalSent: messages.filter(m => m.direction === 'outbound').length,
          opened: messages.filter(m => m.opened_at).length,
          clicked: messages.filter(m => m.clicked_at).length,
          replied: messages.filter(m => m.replied_at).length,
          inbound: messages.filter(m => m.direction === 'inbound').length
        }
      };
    } catch (error) {
      logger.warn('Failed to get email signals', { error, leadId });
      return { messages: [], engagement: {} };
    }
  }

  /**
   * Get chat transcript signals
   */
  async getChatSignals(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          id,
          started_at,
          ended_at,
          message_count,
          summary,
          extracted_signals
        FROM chat_sessions
        WHERE lead_id = $1
        ORDER BY started_at DESC
        LIMIT 20
      `, [leadId]);
      
      return {
        transcripts: result.rows.map(r => ({
          ...r,
          summary: r.summary || 'No summary available'
        }))
      };
    } catch (error) {
      logger.warn('Failed to get chat signals', { error, leadId });
      return { transcripts: [] };
    }
  }

  /**
   * Get call transcript signals
   */
  async getCallSignals(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          id,
          call_type,
          duration,
          participants,
          summary,
          key_topics,
          next_steps,
          sentiment
        FROM call_recordings
        WHERE lead_id = $1
        ORDER BY recorded_at DESC
        LIMIT 10
      `, [leadId]);
      
      return {
        transcripts: result.rows
      };
    } catch (error) {
      logger.warn('Failed to get call signals', { error, leadId });
      return { transcripts: [] };
    }
  }

  /**
   * Get product usage signals (PLG)
   */
  async getProductSignals(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          pu.sessions_count,
          pu.actions_count,
          pu.last_active_at,
          pu.feature_usage,
          pu.invited_users,
          pu.usage_percentage
        FROM product_usage pu
        WHERE pu.lead_id = $1
      `, [leadId]);
      
      const demos = await db.query(`
        SELECT 
          type,
          duration,
          attended_at,
          questions_asked,
          features_explored
        FROM demo_interactions
        WHERE lead_id = $1
        ORDER BY attended_at DESC
      `, [leadId]);
      
      return {
        usage: result.rows[0] || null,
        demos: demos.rows
      };
    } catch (error) {
      logger.warn('Failed to get product signals', { error, leadId });
      return { usage: null, demos: [] };
    }
  }

  /**
   * Get enrichment data signals
   */
  async getEnrichmentSignals(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          tech_stack,
          hiring_velocity,
          recent_funding,
          recent_news,
          enriched_at
        FROM lead_enrichment
        WHERE lead_id = $1
        ORDER BY enriched_at DESC
        LIMIT 1
      `, [leadId]);
      
      const data = result.rows[0] || {};
      
      return {
        techStack: data.tech_stack || [],
        hiringVelocity: data.hiring_velocity,
        funding: data.recent_funding,
        news: data.recent_news || []
      };
    } catch (error) {
      logger.warn('Failed to get enrichment signals', { error, leadId });
      return { techStack: [], hiringVelocity: null, funding: null, news: [] };
    }
  }

  /**
   * Get rep capacity for routing context
   */
  async getRepCapacity(leadId) {
    try {
      // Get assigned territory
      const lead = await db.query('SELECT territory FROM leads WHERE id = $1', [leadId]);
      const territory = lead.rows[0]?.territory;
      
      if (!territory) return { available: true };
      
      const result = await db.query(`
        SELECT 
          COUNT(*) as rep_count,
          SUM(CASE WHEN current_capacity < max_capacity THEN 1 ELSE 0 END) as available_count
        FROM sales_reps
        WHERE $1 = ANY(territories)
          AND is_active = true
      `, [territory]);
      
      return {
        available: parseInt(result.rows[0]?.available_count || 0) > 0,
        totalReps: parseInt(result.rows[0]?.rep_count || 0),
        availableReps: parseInt(result.rows[0]?.available_count || 0)
      };
    } catch (error) {
      return { available: true };
    }
  }

  /**
   * Get existing relationships (previous deals, contacts)
   */
  async getExistingRelationships(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          r.type,
          r.description,
          r.strength,
          r.contact_name
        FROM relationships r
        WHERE r.lead_id = $1 OR r.company_id = (
          SELECT company_id FROM leads WHERE id = $1
        )
      `, [leadId]);
      
      return result.rows;
    } catch (error) {
      return [];
    }
  }

  /**
   * Get form submissions
   */
  async getFormSubmissions(leadId) {
    try {
      const result = await db.query(`
        SELECT 
          form_id,
          fields,
          free_text_responses,
          submitted_at
        FROM form_submissions
        WHERE lead_id = $1
        ORDER BY submitted_at DESC
        LIMIT 10
      `, [leadId]);
      
      return result.rows;
    } catch (error) {
      return [];
    }
  }

  // Helper methods
  extractPageViews(visits) {
    return visits.map(v => v.url).filter(Boolean);
  }

  calculateTotalTime(visits) {
    return visits.reduce((total, v) => total + (v.duration || 0), 0);
  }

  countTotalSignals(sources) {
    let count = 0;
    count += sources.websiteSignals?.visits?.length || 0;
    count += sources.emailSignals?.messages?.length || 0;
    count += sources.chatSignals?.transcripts?.length || 0;
    count += sources.callSignals?.transcripts?.length || 0;
    count += sources.productSignals?.demos?.length || 0;
    return count;
  }

  async getCachedSignals(leadId) {
    try {
      const redis = getRedisClient();
      const cached = await redis.get(`signals:aggregated:${leadId}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  }

  async cacheSignals(leadId, signals) {
    try {
      const redis = getRedisClient();
      await redis.setEx(
        `signals:aggregated:${leadId}`,
        this.cacheTTL,
        JSON.stringify(signals)
      );
    } catch (error) {
      logger.warn('Failed to cache signals', { error });
    }
  }
}

module.exports = SignalAggregator;
