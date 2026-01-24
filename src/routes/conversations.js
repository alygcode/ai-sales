/**
 * Conversations Routes
 * 
 * API for conversational qualification (chat, email, voice)
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { authenticateToken, authenticateWebhook } = require('../middleware/auth');
const logger = require('../utils/logger');
const db = require('../database');

/**
 * @route POST /api/conversations/chat/start
 * @desc Start a new chat qualification conversation
 */
router.post('/chat/start', async (req, res) => {
  try {
    const { leadId, email, name, company, websiteContext } = req.body;
    
    const conversationalAI = req.app.get('conversationalAI');
    
    // Get or create lead
    let lead;
    if (leadId) {
      const result = await db.query('SELECT * FROM leads WHERE id = $1', [leadId]);
      lead = result.rows[0];
    } else if (email) {
      // Try to find existing lead
      const existing = await db.query('SELECT * FROM leads WHERE email = $1', [email]);
      if (existing.rows.length > 0) {
        lead = existing.rows[0];
      } else {
        // Create new lead
        lead = {
          id: uuidv4(),
          email,
          firstName: name?.split(' ')[0],
          name,
          company
        };
        await db.query(`
          INSERT INTO leads (id, email, name, company, source, status, created_at)
          VALUES ($1, $2, $3, $4, 'chat', 'new', NOW())
        `, [lead.id, email, name, company]);
      }
    } else {
      // Anonymous visitor
      lead = {
        id: `anon_${uuidv4()}`,
        firstName: 'Visitor'
      };
    }
    
    // Start conversation
    const result = await conversationalAI.startConversation('chat', lead, null);
    
    // Store conversation
    await db.query(`
      INSERT INTO chat_sessions 
      (id, lead_id, started_at, page_context, status)
      VALUES ($1, $2, NOW(), $3, 'active')
    `, [result.conversationId, lead.id, JSON.stringify(websiteContext || {})]);
    
    res.json({
      success: true,
      conversationId: result.conversationId,
      message: result.response,
      leadId: lead.id
    });
    
  } catch (error) {
    logger.error('Failed to start chat', { error });
    res.status(500).json({ error: { message: 'Failed to start conversation' } });
  }
});

/**
 * @route POST /api/conversations/chat/message
 * @desc Send a message in a chat conversation
 */
router.post('/chat/message', async (req, res) => {
  try {
    const { conversationId, message } = req.body;
    
    if (!conversationId || !message) {
      return res.status(400).json({ error: { message: 'conversationId and message are required' } });
    }
    
    const conversationalAI = req.app.get('conversationalAI');
    
    // Process message
    const result = await conversationalAI.processMessage(conversationId, message);
    
    // Update message count
    await db.query(`
      UPDATE chat_sessions 
      SET message_count = message_count + 2, 
          last_message_at = NOW()
      WHERE id = $1
    `, [conversationId]);
    
    // Check for handoff
    if (result.handoff?.ready) {
      // Update session status
      await db.query(`
        UPDATE chat_sessions 
        SET status = 'handed_off', 
            ended_at = NOW(),
            extracted_signals = $2,
            summary = $3
        WHERE id = $1
      `, [conversationId, JSON.stringify(result.state.extractedSignals), result.handoff.summary?.qualification]);
      
      // Get lead ID
      const session = await db.query('SELECT lead_id FROM chat_sessions WHERE id = $1', [conversationId]);
      const leadId = session.rows[0]?.lead_id;
      
      if (leadId && !leadId.startsWith('anon_')) {
        // Trigger qualification and routing
        const qualificationEngine = req.app.get('qualificationEngine');
        const lead = await db.query('SELECT * FROM leads WHERE id = $1', [leadId]);
        
        if (lead.rows[0]) {
          await qualificationEngine.qualifyLead(lead.rows[0]);
        }
        
        // Emit handoff event
        const io = req.app.get('io');
        io.to('dashboard:sales').emit('chat:handoff', {
          conversationId,
          leadId,
          summary: result.handoff.summary
        });
      }
    }
    
    res.json({
      success: true,
      response: result.response,
      handoff: result.handoff,
      progress: result.state.progress
    });
    
  } catch (error) {
    logger.error('Failed to process chat message', { error });
    res.status(500).json({ error: { message: 'Failed to process message' } });
  }
});

/**
 * @route POST /api/conversations/email/inbound
 * @desc Process an inbound email for qualification
 */
router.post('/email/inbound', authenticateWebhook, async (req, res) => {
  try {
    const { from, to, subject, body, html, headers } = req.body;
    
    const conversationalAI = req.app.get('conversationalAI');
    const signalProcessor = req.app.get('signalProcessor');
    
    // Extract email address
    const fromEmail = extractEmail(from);
    
    // Find or create lead
    let lead;
    const existing = await db.query('SELECT * FROM leads WHERE email = $1', [fromEmail]);
    
    if (existing.rows.length > 0) {
      lead = existing.rows[0];
    } else {
      // Create new lead from email
      const fromName = extractName(from);
      const leadId = uuidv4();
      
      await db.query(`
        INSERT INTO leads (id, email, name, source, status, created_at)
        VALUES ($1, $2, $3, 'email', 'new', NOW())
      `, [leadId, fromEmail, fromName]);
      
      lead = { id: leadId, email: fromEmail, name: fromName, firstName: fromName?.split(' ')[0] };
    }
    
    // Store email
    const emailId = uuidv4();
    await db.query(`
      INSERT INTO emails 
      (id, lead_id, direction, from_address, to_address, subject, body, sent_at)
      VALUES ($1, $2, 'inbound', $3, $4, $5, $6, NOW())
    `, [emailId, lead.id, fromEmail, to, subject, body]);
    
    // Process as signal
    await signalProcessor.processSignal('email_received', lead.id, {
      subject,
      body,
      from: fromEmail,
      timestamp: new Date().toISOString()
    });
    
    // Process with conversational AI
    const result = await conversationalAI.processEmail(lead.id, body, subject);
    
    // Check if we should auto-respond
    if (result.handoff?.ready) {
      // Queue for human follow-up
      logger.info(`Email from ${fromEmail} ready for handoff`, { leadId: lead.id });
    } else if (process.env.ENABLE_AUTO_EMAIL_RESPONSE === 'true') {
      // Send automated response
      await queueEmailResponse(lead.id, result.response);
    }
    
    res.json({
      success: true,
      leadId: lead.id,
      emailId,
      handoffReady: result.handoff?.ready
    });
    
  } catch (error) {
    logger.error('Failed to process inbound email', { error });
    res.status(500).json({ error: { message: 'Failed to process email' } });
  }
});

/**
 * @route POST /api/conversations/call/transcript
 * @desc Process a call transcript for signals
 */
router.post('/call/transcript', authenticateToken, async (req, res) => {
  try {
    const { leadId, transcript, duration, participants, callType, recordingUrl } = req.body;
    
    const signalProcessor = req.app.get('signalProcessor');
    
    // Store call recording
    const callId = uuidv4();
    await db.query(`
      INSERT INTO call_recordings 
      (id, lead_id, transcript, duration, participants, call_type, recording_url, recorded_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    `, [callId, leadId, transcript, duration, JSON.stringify(participants), callType, recordingUrl]);
    
    // Process transcript for signals
    const processedSignal = await signalProcessor.processSignal('call_transcript', leadId, {
      transcript,
      duration,
      participants,
      callType
    });
    
    // Update call with analysis
    await db.query(`
      UPDATE call_recordings 
      SET summary = $2,
          key_topics = $3,
          next_steps = $4,
          sentiment = $5
      WHERE id = $1
    `, [
      callId,
      processedSignal.analysis.summary,
      JSON.stringify(processedSignal.analysis.keyTopics),
      JSON.stringify(processedSignal.analysis.nextSteps),
      processedSignal.analysis.sentiment
    ]);
    
    // Trigger requalification if significant signals found
    if (processedSignal.weight > 0.6) {
      const qualificationEngine = req.app.get('qualificationEngine');
      await qualificationEngine.requalify(leadId, processedSignal);
    }
    
    res.json({
      success: true,
      callId,
      analysis: processedSignal.analysis,
      signalWeight: processedSignal.weight
    });
    
  } catch (error) {
    logger.error('Failed to process call transcript', { error });
    res.status(500).json({ error: { message: 'Failed to process transcript' } });
  }
});

/**
 * @route GET /api/conversations/:conversationId
 * @desc Get conversation details and transcript
 */
router.get('/:conversationId', authenticateToken, async (req, res) => {
  try {
    const { conversationId } = req.params;
    
    const result = await db.query(`
      SELECT 
        cs.*,
        l.email as lead_email,
        l.name as lead_name,
        l.company as lead_company
      FROM chat_sessions cs
      LEFT JOIN leads l ON cs.lead_id = l.id
      WHERE cs.id = $1
    `, [conversationId]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Conversation not found' } });
    }
    
    const conversation = result.rows[0];
    
    // Get messages from conversational AI state (if still active)
    // or from stored transcript
    
    res.json({
      success: true,
      conversation
    });
    
  } catch (error) {
    logger.error('Failed to get conversation', { error });
    res.status(500).json({ error: { message: 'Failed to get conversation' } });
  }
});

/**
 * @route GET /api/conversations/lead/:leadId
 * @desc Get all conversations for a lead
 */
router.get('/lead/:leadId', authenticateToken, async (req, res) => {
  try {
    const { leadId } = req.params;
    
    const [chats, emails, calls] = await Promise.all([
      db.query(`
        SELECT * FROM chat_sessions 
        WHERE lead_id = $1 
        ORDER BY started_at DESC
      `, [leadId]),
      db.query(`
        SELECT * FROM emails 
        WHERE lead_id = $1 
        ORDER BY sent_at DESC
      `, [leadId]),
      db.query(`
        SELECT * FROM call_recordings 
        WHERE lead_id = $1 
        ORDER BY recorded_at DESC
      `, [leadId])
    ]);
    
    res.json({
      success: true,
      conversations: {
        chats: chats.rows,
        emails: emails.rows,
        calls: calls.rows
      }
    });
    
  } catch (error) {
    logger.error('Failed to get lead conversations', { error });
    res.status(500).json({ error: { message: 'Failed to get conversations' } });
  }
});

// Helper functions
function extractEmail(from) {
  const match = from.match(/<(.+)>/);
  return match ? match[1] : from;
}

function extractName(from) {
  const match = from.match(/^([^<]+)/);
  return match ? match[1].trim() : null;
}

async function queueEmailResponse(leadId, response) {
  // Would queue email for sending via email service
  logger.info(`Queued email response for lead ${leadId}`);
}

module.exports = router;
