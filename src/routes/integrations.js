/**
 * Integration Routes
 * 
 * The platform must plug into:
 * - CRMs (Salesforce, HubSpot)
 * - Email & Calendar
 * - Call Recording Tools
 * - Chat Widgets
 * - Data Enrichment APIs
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { authenticateToken } = require('../middleware/auth');
const logger = require('../utils/logger');
const db = require('../database');

// Integration service imports (would be in separate files)
const SalesforceIntegration = require('../integrations/Salesforce');
const HubSpotIntegration = require('../integrations/HubSpot');
const ClearbitIntegration = require('../integrations/Clearbit');
const GongIntegration = require('../integrations/Gong');

/**
 * @route GET /api/integrations
 * @desc Get all configured integrations
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const result = await db.query(`
      SELECT 
        id, name, type, status, config, last_sync_at, created_at
      FROM integrations
      WHERE organization_id = $1
    `, [req.user.organizationId]);
    
    res.json({
      success: true,
      integrations: result.rows.map(i => ({
        ...i,
        config: { ...i.config, apiKey: '***' } // Hide sensitive data
      }))
    });
    
  } catch (error) {
    logger.error('Failed to get integrations', { error });
    res.status(500).json({ error: { message: 'Failed to get integrations' } });
  }
});

/**
 * @route POST /api/integrations/salesforce/connect
 * @desc Connect Salesforce integration
 */
router.post('/salesforce/connect', authenticateToken, async (req, res) => {
  try {
    const { instanceUrl, accessToken, refreshToken } = req.body;
    
    const salesforce = new SalesforceIntegration({
      instanceUrl,
      accessToken,
      refreshToken
    });
    
    // Test connection
    const connected = await salesforce.testConnection();
    
    if (!connected) {
      return res.status(400).json({ error: { message: 'Failed to connect to Salesforce' } });
    }
    
    // Store integration
    const integrationId = uuidv4();
    await db.query(`
      INSERT INTO integrations 
      (id, organization_id, name, type, status, config, created_at)
      VALUES ($1, $2, 'Salesforce', 'crm', 'active', $3, NOW())
      ON CONFLICT (organization_id, type) 
      DO UPDATE SET config = $3, status = 'active', updated_at = NOW()
    `, [integrationId, req.user.organizationId, JSON.stringify({ instanceUrl, refreshToken })]);
    
    res.json({
      success: true,
      integrationId,
      message: 'Salesforce connected successfully'
    });
    
  } catch (error) {
    logger.error('Failed to connect Salesforce', { error });
    res.status(500).json({ error: { message: 'Failed to connect Salesforce' } });
  }
});

/**
 * @route POST /api/integrations/salesforce/sync
 * @desc Sync data with Salesforce
 */
router.post('/salesforce/sync', authenticateToken, async (req, res) => {
  try {
    const { direction = 'both', objectTypes = ['Lead', 'Contact', 'Opportunity'] } = req.body;
    
    // Get integration config
    const integration = await db.query(`
      SELECT config FROM integrations 
      WHERE organization_id = $1 AND type = 'crm'
    `, [req.user.organizationId]);
    
    if (integration.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Salesforce not connected' } });
    }
    
    const salesforce = new SalesforceIntegration(integration.rows[0].config);
    
    const syncResults = {
      leads: { synced: 0, errors: 0 },
      contacts: { synced: 0, errors: 0 },
      opportunities: { synced: 0, errors: 0 }
    };
    
    // Perform sync based on direction
    if (direction === 'pull' || direction === 'both') {
      if (objectTypes.includes('Lead')) {
        const leads = await salesforce.getLeads();
        for (const lead of leads) {
          try {
            await syncLeadFromSalesforce(lead, req.user.organizationId);
            syncResults.leads.synced++;
          } catch {
            syncResults.leads.errors++;
          }
        }
      }
    }
    
    if (direction === 'push' || direction === 'both') {
      // Push qualified leads to Salesforce
      const qualifiedLeads = await db.query(`
        SELECT l.*, q.decision, q.expected_value
        FROM leads l
        JOIN qualifications q ON l.id = q.lead_id
        WHERE l.salesforce_id IS NULL
          AND q.decision IN ('route_to_ae', 'route_to_sdr')
        LIMIT 100
      `);
      
      for (const lead of qualifiedLeads.rows) {
        try {
          const sfId = await salesforce.createLead(lead);
          await db.query('UPDATE leads SET salesforce_id = $1 WHERE id = $2', [sfId, lead.id]);
          syncResults.leads.synced++;
        } catch {
          syncResults.leads.errors++;
        }
      }
    }
    
    // Update last sync time
    await db.query(`
      UPDATE integrations 
      SET last_sync_at = NOW()
      WHERE organization_id = $1 AND type = 'crm'
    `, [req.user.organizationId]);
    
    res.json({
      success: true,
      syncResults
    });
    
  } catch (error) {
    logger.error('Salesforce sync failed', { error });
    res.status(500).json({ error: { message: 'Sync failed' } });
  }
});

/**
 * @route POST /api/integrations/hubspot/connect
 * @desc Connect HubSpot integration
 */
router.post('/hubspot/connect', authenticateToken, async (req, res) => {
  try {
    const { accessToken, refreshToken, portalId } = req.body;
    
    const hubspot = new HubSpotIntegration({ accessToken, refreshToken, portalId });
    
    const connected = await hubspot.testConnection();
    if (!connected) {
      return res.status(400).json({ error: { message: 'Failed to connect to HubSpot' } });
    }
    
    const integrationId = uuidv4();
    await db.query(`
      INSERT INTO integrations 
      (id, organization_id, name, type, status, config, created_at)
      VALUES ($1, $2, 'HubSpot', 'crm', 'active', $3, NOW())
      ON CONFLICT (organization_id, type) 
      DO UPDATE SET config = $3, status = 'active', updated_at = NOW()
    `, [integrationId, req.user.organizationId, JSON.stringify({ refreshToken, portalId })]);
    
    res.json({ success: true, integrationId });
    
  } catch (error) {
    logger.error('Failed to connect HubSpot', { error });
    res.status(500).json({ error: { message: 'Failed to connect HubSpot' } });
  }
});

/**
 * @route POST /api/integrations/enrichment/enrich
 * @desc Enrich lead data using external APIs
 */
router.post('/enrichment/enrich', authenticateToken, async (req, res) => {
  try {
    const { leadId, email, domain } = req.body;
    
    const clearbit = new ClearbitIntegration({
      apiKey: process.env.CLEARBIT_API_KEY
    });
    
    let enrichedData = {};
    
    if (email) {
      enrichedData = await clearbit.enrichPerson(email);
    } else if (domain) {
      enrichedData = await clearbit.enrichCompany(domain);
    }
    
    if (leadId) {
      // Store enrichment data
      await db.query(`
        INSERT INTO lead_enrichment 
        (id, lead_id, tech_stack, hiring_velocity, recent_funding, recent_news, enriched_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        ON CONFLICT (lead_id) 
        DO UPDATE SET 
          tech_stack = $3, 
          hiring_velocity = $4, 
          recent_funding = $5, 
          recent_news = $6, 
          enriched_at = NOW()
      `, [
        uuidv4(),
        leadId,
        JSON.stringify(enrichedData.techStack || []),
        enrichedData.hiringVelocity,
        JSON.stringify(enrichedData.funding),
        JSON.stringify(enrichedData.news || [])
      ]);
      
      // Update lead with enriched data
      if (enrichedData.company) {
        await db.query(`
          UPDATE leads SET
            company_size = COALESCE(company_size, $2),
            industry = COALESCE(industry, $3),
            website = COALESCE(website, $4)
          WHERE id = $1
        `, [leadId, enrichedData.company.employees, enrichedData.company.industry, enrichedData.company.domain]);
      }
      
      // Trigger requalification with new data
      const signalProcessor = req.app.get('signalProcessor');
      await signalProcessor.processSignal('company_data', leadId, enrichedData);
    }
    
    res.json({
      success: true,
      enrichedData
    });
    
  } catch (error) {
    logger.error('Enrichment failed', { error });
    res.status(500).json({ error: { message: 'Enrichment failed' } });
  }
});

/**
 * @route POST /api/integrations/gong/connect
 * @desc Connect Gong call recording integration
 */
router.post('/gong/connect', authenticateToken, async (req, res) => {
  try {
    const { accessToken, accessSecret } = req.body;
    
    const gong = new GongIntegration({ accessToken, accessSecret });
    const connected = await gong.testConnection();
    
    if (!connected) {
      return res.status(400).json({ error: { message: 'Failed to connect to Gong' } });
    }
    
    const integrationId = uuidv4();
    await db.query(`
      INSERT INTO integrations 
      (id, organization_id, name, type, status, config, created_at)
      VALUES ($1, $2, 'Gong', 'call_recording', 'active', $3, NOW())
    `, [integrationId, req.user.organizationId, JSON.stringify({ accessToken, accessSecret })]);
    
    res.json({ success: true, integrationId });
    
  } catch (error) {
    logger.error('Failed to connect Gong', { error });
    res.status(500).json({ error: { message: 'Failed to connect Gong' } });
  }
});

/**
 * @route POST /api/integrations/gong/sync-calls
 * @desc Sync call recordings from Gong
 */
router.post('/gong/sync-calls', authenticateToken, async (req, res) => {
  try {
    const { fromDate, toDate } = req.body;
    
    const integration = await db.query(`
      SELECT config FROM integrations 
      WHERE organization_id = $1 AND type = 'call_recording'
    `, [req.user.organizationId]);
    
    if (integration.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Gong not connected' } });
    }
    
    const gong = new GongIntegration(integration.rows[0].config);
    const calls = await gong.getCalls(fromDate, toDate);
    
    const signalProcessor = req.app.get('signalProcessor');
    let processed = 0;
    
    for (const call of calls) {
      // Find matching lead by email
      const lead = await db.query(
        'SELECT id FROM leads WHERE email = ANY($1)',
        [call.participants.map(p => p.email)]
      );
      
      if (lead.rows.length > 0) {
        await signalProcessor.processSignal('call_transcript', lead.rows[0].id, {
          transcript: call.transcript,
          duration: call.duration,
          participants: call.participants,
          callType: call.type
        });
        processed++;
      }
    }
    
    res.json({
      success: true,
      callsFound: calls.length,
      callsProcessed: processed
    });
    
  } catch (error) {
    logger.error('Gong sync failed', { error });
    res.status(500).json({ error: { message: 'Sync failed' } });
  }
});

/**
 * @route DELETE /api/integrations/:id
 * @desc Disconnect an integration
 */
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    
    await db.query(`
      UPDATE integrations 
      SET status = 'disconnected', updated_at = NOW()
      WHERE id = $1 AND organization_id = $2
    `, [id, req.user.organizationId]);
    
    res.json({ success: true, message: 'Integration disconnected' });
    
  } catch (error) {
    logger.error('Failed to disconnect integration', { error });
    res.status(500).json({ error: { message: 'Failed to disconnect' } });
  }
});

// Helper function
async function syncLeadFromSalesforce(sfLead, organizationId) {
  const leadId = uuidv4();
  await db.query(`
    INSERT INTO leads 
    (id, organization_id, email, name, company, title, phone, industry, salesforce_id, source, status, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'salesforce', 'new', NOW())
    ON CONFLICT (salesforce_id) DO UPDATE SET
      name = $4, company = $5, title = $6, phone = $7, industry = $8, updated_at = NOW()
  `, [leadId, organizationId, sfLead.Email, sfLead.Name, sfLead.Company, sfLead.Title, sfLead.Phone, sfLead.Industry, sfLead.Id]);
}

module.exports = router;
