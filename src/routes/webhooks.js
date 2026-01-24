/**
 * Webhooks Routes
 * 
 * Receive real-time events from external systems
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const db = require('../database');

// Webhook signature verification middleware
function verifyWebhookSignature(secret) {
  return (req, res, next) => {
    const signature = req.headers['x-signature'] || req.headers['x-hub-signature-256'];
    
    if (!signature || !secret) {
      return next(); // Skip verification if no signature or secret
    }
    
    const hmac = crypto.createHmac('sha256', secret);
    const digest = 'sha256=' + hmac.update(JSON.stringify(req.body)).digest('hex');
    
    if (signature !== digest) {
      logger.warn('Invalid webhook signature');
      return res.status(401).json({ error: 'Invalid signature' });
    }
    
    next();
  };
}

/**
 * @route POST /api/webhooks/website
 * @desc Receive website tracking events
 */
router.post('/website', async (req, res) => {
  try {
    const { event, visitorId, leadId, data, timestamp } = req.body;
    
    const signalProcessor = req.app.get('signalProcessor');
    
    switch (event) {
      case 'page_view':
        await signalProcessor.processSignal('website_visit', leadId || visitorId, {
          url: data.url,
          duration: data.duration,
          referrer: data.referrer,
          timestamp
        });
        break;
        
      case 'form_submit':
        await signalProcessor.processSignal('form_submission', leadId || visitorId, {
          formId: data.formId,
          fields: data.fields,
          freeTextResponses: data.freeTextResponses
        });
        break;
        
      case 'identify':
        // Associate visitor with lead
        if (data.email) {
          await db.query(`
            UPDATE leads SET visitor_id = $1 WHERE email = $2
          `, [visitorId, data.email]);
        }
        break;
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Website webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

/**
 * @route POST /api/webhooks/email
 * @desc Receive email events (SendGrid, Mailgun, etc.)
 */
router.post('/email', verifyWebhookSignature(process.env.EMAIL_WEBHOOK_SECRET), async (req, res) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];
    
    const signalProcessor = req.app.get('signalProcessor');
    
    for (const event of events) {
      const { email, event: eventType, timestamp, sg_message_id } = event;
      
      // Find lead by email
      const lead = await db.query('SELECT id FROM leads WHERE email = $1', [email]);
      if (lead.rows.length === 0) continue;
      
      const leadId = lead.rows[0].id;
      
      switch (eventType) {
        case 'open':
          await db.query(`
            UPDATE emails SET opened_at = $2 WHERE lead_id = $1 AND opened_at IS NULL
          `, [leadId, timestamp]);
          break;
          
        case 'click':
          await db.query(`
            UPDATE emails SET clicked_at = $2 WHERE lead_id = $1 AND clicked_at IS NULL
          `, [leadId, timestamp]);
          
          await signalProcessor.processSignal('email_engagement', leadId, {
            clicks: 1,
            opens: 0,
            replies: 0
          });
          break;
          
        case 'bounce':
        case 'unsubscribe':
          await db.query(`
            UPDATE leads SET email_status = $2 WHERE id = $1
          `, [leadId, eventType]);
          break;
      }
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Email webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

/**
 * @route POST /api/webhooks/calendar
 * @desc Receive calendar events (Google Calendar, Calendly)
 */
router.post('/calendar', async (req, res) => {
  try {
    const { event, data } = req.body;
    
    switch (event) {
      case 'meeting.scheduled':
        // Find lead by attendee email
        const attendeeEmails = data.attendees?.map(a => a.email) || [];
        const lead = await db.query(
          'SELECT id FROM leads WHERE email = ANY($1)',
          [attendeeEmails]
        );
        
        if (lead.rows.length > 0) {
          const leadId = lead.rows[0].id;
          
          // Log activity
          await db.query(`
            INSERT INTO activities 
            (id, lead_id, type, description, metadata, created_at)
            VALUES ($1, $2, 'meeting_scheduled', $3, $4, NOW())
          `, [
            uuidv4(),
            leadId,
            `Meeting scheduled: ${data.title}`,
            JSON.stringify({ meetingTime: data.startTime, duration: data.duration })
          ]);
          
          // This is a strong buying signal
          const signalProcessor = req.app.get('signalProcessor');
          await signalProcessor.processSignal('demo_interaction', leadId, {
            demoType: 'scheduled',
            duration: data.duration,
            attendees: data.attendees
          });
        }
        break;
        
      case 'meeting.cancelled':
        // Handle cancellation
        break;
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Calendar webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

/**
 * @route POST /api/webhooks/crm/salesforce
 * @desc Receive Salesforce webhook events
 */
router.post('/crm/salesforce', async (req, res) => {
  try {
    const { event, data } = req.body;
    
    switch (event) {
      case 'Lead.created':
      case 'Lead.updated':
        // Sync lead from Salesforce
        await syncSalesforceLead(data);
        break;
        
      case 'Opportunity.won':
        // Record outcome
        const lead = await db.query(
          'SELECT id FROM leads WHERE salesforce_id = $1',
          [data.LeadId || data.ContactId]
        );
        
        if (lead.rows.length > 0) {
          await db.query(`
            INSERT INTO outcomes 
            (id, lead_id, outcome, deal_value, created_at)
            VALUES ($1, $2, 'closed_won', $3, NOW())
          `, [uuidv4(), lead.rows[0].id, data.Amount]);
        }
        break;
        
      case 'Opportunity.lost':
        const lostLead = await db.query(
          'SELECT id FROM leads WHERE salesforce_id = $1',
          [data.LeadId || data.ContactId]
        );
        
        if (lostLead.rows.length > 0) {
          await db.query(`
            INSERT INTO outcomes 
            (id, lead_id, outcome, close_reason, created_at)
            VALUES ($1, $2, 'closed_lost', $3, NOW())
          `, [uuidv4(), lostLead.rows[0].id, data.LossReason]);
        }
        break;
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Salesforce webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

/**
 * @route POST /api/webhooks/chat
 * @desc Receive chat widget events (Intercom, Drift, etc.)
 */
router.post('/chat', async (req, res) => {
  try {
    const { event, conversation, user, message } = req.body;
    
    const conversationalAI = req.app.get('conversationalAI');
    
    switch (event) {
      case 'conversation.started':
        // Handle with conversational AI
        if (user?.email) {
          const result = await conversationalAI.processChat(
            user.userId || user.email,
            message?.body,
            { page: user.currentPage }
          );
          
          // Return AI response to chat widget
          res.json({
            success: true,
            response: result.response,
            conversationId: result.conversationId
          });
          return;
        }
        break;
        
      case 'message.received':
        // Process message with AI
        if (conversation?.id) {
          const result = await conversationalAI.processMessage(
            conversation.id,
            message.body
          );
          
          res.json({
            success: true,
            response: result.response,
            handoff: result.handoff
          });
          return;
        }
        break;
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Chat webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

/**
 * @route POST /api/webhooks/enrichment
 * @desc Receive enrichment data updates
 */
router.post('/enrichment', async (req, res) => {
  try {
    const { leadId, enrichmentType, data } = req.body;
    
    const signalProcessor = req.app.get('signalProcessor');
    
    switch (enrichmentType) {
      case 'company':
        await signalProcessor.processSignal('company_data', leadId, data);
        break;
        
      case 'tech_stack':
        await signalProcessor.processSignal('tech_stack', leadId, data);
        break;
        
      case 'funding':
        await signalProcessor.processSignal('funding_news', leadId, data);
        break;
        
      case 'hiring':
        await signalProcessor.processSignal('hiring_data', leadId, data);
        break;
    }
    
    res.json({ success: true });
    
  } catch (error) {
    logger.error('Enrichment webhook failed', { error });
    res.status(500).json({ error: 'Processing failed' });
  }
});

// Helper function
async function syncSalesforceLead(data) {
  const leadId = uuidv4();
  await db.query(`
    INSERT INTO leads 
    (id, email, name, company, title, phone, industry, salesforce_id, source, status, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'salesforce', 'new', NOW())
    ON CONFLICT (salesforce_id) DO UPDATE SET
      name = $3, company = $4, title = $5, phone = $6, industry = $7, updated_at = NOW()
  `, [leadId, data.Email, data.Name, data.Company, data.Title, data.Phone, data.Industry, data.Id]);
}

module.exports = router;
