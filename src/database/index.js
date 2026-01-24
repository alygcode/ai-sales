/**
 * Database Connection and Initialization
 */

const { Pool } = require('pg');
const logger = require('./utils/logger');

let pool = null;

async function initializeDatabase() {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  });

  // Test connection
  const client = await pool.connect();
  await client.query('SELECT NOW()');
  client.release();
  
  logger.info('Database pool created');
  
  // Run migrations
  await runMigrations();
  
  return pool;
}

async function runMigrations() {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    // Organizations
    await client.query(`
      CREATE TABLE IF NOT EXISTS organizations (
        id UUID PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        settings JSONB DEFAULT '{}',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP
      )
    `);
    
    // Users
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY,
        organization_id UUID REFERENCES organizations(id),
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255),
        name VARCHAR(255),
        role VARCHAR(50) DEFAULT 'user',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP
      )
    `);
    
    // Sales Reps
    await client.query(`
      CREATE TABLE IF NOT EXISTS sales_reps (
        id UUID PRIMARY KEY,
        organization_id UUID REFERENCES organizations(id),
        user_id UUID REFERENCES users(id),
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'sdr',
        territories TEXT[],
        industries TEXT[],
        deal_size_min INTEGER DEFAULT 0,
        deal_size_max INTEGER DEFAULT 999999999,
        current_capacity INTEGER DEFAULT 0,
        max_capacity INTEGER DEFAULT 50,
        skills JSONB DEFAULT '{}',
        win_rate DECIMAL(3,2) DEFAULT 0.30,
        avg_deal_size INTEGER DEFAULT 0,
        deals_won INTEGER DEFAULT 0,
        total_revenue BIGINT DEFAULT 0,
        availability_status VARCHAR(20) DEFAULT 'available',
        last_assigned_at TIMESTAMP,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Leads
    await client.query(`
      CREATE TABLE IF NOT EXISTS leads (
        id UUID PRIMARY KEY,
        organization_id UUID REFERENCES organizations(id),
        email VARCHAR(255) NOT NULL,
        name VARCHAR(255),
        company VARCHAR(255),
        title VARCHAR(255),
        phone VARCHAR(50),
        industry VARCHAR(100),
        company_size INTEGER,
        website VARCHAR(255),
        source VARCHAR(100),
        territory VARCHAR(100),
        status VARCHAR(50) DEFAULT 'new',
        priority VARCHAR(20),
        visitor_id VARCHAR(255),
        salesforce_id VARCHAR(255) UNIQUE,
        hubspot_id VARCHAR(255),
        email_status VARCHAR(50) DEFAULT 'valid',
        custom_fields JSONB DEFAULT '{}',
        assigned_to UUID REFERENCES sales_reps(id),
        converted_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP
      )
    `);
    
    // Qualifications
    await client.query(`
      CREATE TABLE IF NOT EXISTS qualifications (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        signals JSONB,
        intent_score DECIMAL(3,2),
        decision VARCHAR(50),
        route_to VARCHAR(50),
        priority VARCHAR(20),
        explanation JSONB,
        expected_value INTEGER,
        overridden BOOLEAN DEFAULT false,
        override_reason TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Assignments
    await client.query(`
      CREATE TABLE IF NOT EXISTS assignments (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        rep_id UUID REFERENCES sales_reps(id),
        qualification_id UUID REFERENCES qualifications(id),
        priority VARCHAR(20),
        sla_target INTEGER,
        sla_deadline TIMESTAMP,
        reason TEXT,
        score DECIMAL(3,2),
        status VARCHAR(20) DEFAULT 'assigned',
        first_response_at TIMESTAMP,
        reassigned_at TIMESTAMP,
        reassign_reason TEXT,
        assigned_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Outcomes
    await client.query(`
      CREATE TABLE IF NOT EXISTS outcomes (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        rep_id UUID REFERENCES sales_reps(id),
        outcome VARCHAR(50) NOT NULL,
        deal_value INTEGER,
        close_reason TEXT,
        competitor_lost VARCHAR(255),
        sales_cycle_days INTEGER,
        notes TEXT,
        feedback JSONB,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Feedback
    await client.query(`
      CREATE TABLE IF NOT EXISTS feedback (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        qualification_id UUID REFERENCES qualifications(id),
        rep_id UUID REFERENCES sales_reps(id),
        feedback_type VARCHAR(50) NOT NULL,
        reason TEXT,
        details JSONB,
        processed BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Qualification Overrides
    await client.query(`
      CREATE TABLE IF NOT EXISTS qualification_overrides (
        id UUID PRIMARY KEY,
        qualification_id UUID REFERENCES qualifications(id),
        lead_id UUID REFERENCES leads(id),
        rep_id UUID REFERENCES sales_reps(id),
        original_decision VARCHAR(50),
        new_decision VARCHAR(50),
        original_priority VARCHAR(20),
        new_priority VARCHAR(20),
        reason TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Chat Sessions
    await client.query(`
      CREATE TABLE IF NOT EXISTS chat_sessions (
        id UUID PRIMARY KEY,
        lead_id VARCHAR(255),
        started_at TIMESTAMP DEFAULT NOW(),
        ended_at TIMESTAMP,
        message_count INTEGER DEFAULT 0,
        last_message_at TIMESTAMP,
        page_context JSONB,
        status VARCHAR(20) DEFAULT 'active',
        summary TEXT,
        extracted_signals JSONB
      )
    `);
    
    // Emails
    await client.query(`
      CREATE TABLE IF NOT EXISTS emails (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        direction VARCHAR(20),
        from_address VARCHAR(255),
        to_address VARCHAR(255),
        subject VARCHAR(500),
        body TEXT,
        summary TEXT,
        sent_at TIMESTAMP DEFAULT NOW(),
        opened_at TIMESTAMP,
        clicked_at TIMESTAMP,
        replied_at TIMESTAMP
      )
    `);
    
    // Call Recordings
    await client.query(`
      CREATE TABLE IF NOT EXISTS call_recordings (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        call_type VARCHAR(50),
        duration INTEGER,
        participants JSONB,
        transcript TEXT,
        recording_url VARCHAR(500),
        summary TEXT,
        key_topics JSONB,
        next_steps JSONB,
        sentiment VARCHAR(20),
        rep_feedback JSONB,
        recorded_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Call Feedback
    await client.query(`
      CREATE TABLE IF NOT EXISTS call_feedback (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        call_id UUID REFERENCES call_recordings(id),
        rep_id UUID REFERENCES sales_reps(id),
        outcome VARCHAR(50),
        next_steps JSONB,
        buying_signals JSONB,
        objections JSONB,
        notes TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Website Visits
    await client.query(`
      CREATE TABLE IF NOT EXISTS website_visits (
        id UUID PRIMARY KEY,
        lead_id VARCHAR(255),
        url VARCHAR(500),
        duration INTEGER,
        referrer VARCHAR(500),
        session_id VARCHAR(255),
        timestamp TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Form Submissions
    await client.query(`
      CREATE TABLE IF NOT EXISTS form_submissions (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        form_id VARCHAR(255),
        fields JSONB,
        free_text_responses JSONB,
        submitted_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Product Usage
    await client.query(`
      CREATE TABLE IF NOT EXISTS product_usage (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        sessions_count INTEGER DEFAULT 0,
        actions_count INTEGER DEFAULT 0,
        last_active_at TIMESTAMP,
        feature_usage JSONB,
        invited_users INTEGER DEFAULT 0,
        usage_percentage INTEGER DEFAULT 0
      )
    `);
    
    // Demo Interactions
    await client.query(`
      CREATE TABLE IF NOT EXISTS demo_interactions (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        type VARCHAR(50),
        duration INTEGER,
        attended_at TIMESTAMP,
        questions_asked JSONB,
        features_explored JSONB
      )
    `);
    
    // Lead Enrichment
    await client.query(`
      CREATE TABLE IF NOT EXISTS lead_enrichment (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id) UNIQUE,
        tech_stack JSONB,
        hiring_velocity DECIMAL(3,2),
        recent_funding JSONB,
        recent_news JSONB,
        enriched_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Activities
    await client.query(`
      CREATE TABLE IF NOT EXISTS activities (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        type VARCHAR(50),
        description TEXT,
        metadata JSONB,
        user_id UUID REFERENCES users(id),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Tasks
    await client.query(`
      CREATE TABLE IF NOT EXISTS tasks (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        rep_id UUID REFERENCES sales_reps(id),
        type VARCHAR(50),
        description TEXT,
        due_date TIMESTAMP,
        completed BOOLEAN DEFAULT false,
        completed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Opportunities
    await client.query(`
      CREATE TABLE IF NOT EXISTS opportunities (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        deal_value INTEGER,
        expected_close_date DATE,
        stage VARCHAR(50),
        notes TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Relationships
    await client.query(`
      CREATE TABLE IF NOT EXISTS relationships (
        id UUID PRIMARY KEY,
        lead_id UUID REFERENCES leads(id),
        company_id UUID,
        type VARCHAR(50),
        description TEXT,
        strength DECIMAL(3,2),
        contact_name VARCHAR(255)
      )
    `);
    
    // Integrations
    await client.query(`
      CREATE TABLE IF NOT EXISTS integrations (
        id UUID PRIMARY KEY,
        organization_id UUID REFERENCES organizations(id),
        name VARCHAR(100),
        type VARCHAR(50),
        status VARCHAR(20),
        config JSONB,
        last_sync_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP,
        UNIQUE(organization_id, type)
      )
    `);
    
    // Learning Cycles
    await client.query(`
      CREATE TABLE IF NOT EXISTS learning_cycles (
        id SERIAL PRIMARY KEY,
        timestamp TIMESTAMP,
        processing_time INTEGER,
        outcomes_count INTEGER,
        insights JSONB,
        signal_weights JSONB
      )
    `);
    
    // Model Versions
    await client.query(`
      CREATE TABLE IF NOT EXISTS model_versions (
        id SERIAL PRIMARY KEY,
        version VARCHAR(20),
        config JSONB,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    
    // Create indexes
    await client.query('CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_leads_org ON leads(organization_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_qualifications_lead ON qualifications(lead_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_assignments_rep ON assignments(rep_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_assignments_lead ON assignments(lead_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_outcomes_lead ON outcomes(lead_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_feedback_lead ON feedback(lead_id)');
    
    await client.query('COMMIT');
    logger.info('Database migrations completed');
    
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Migration failed', { error });
    throw error;
  } finally {
    client.release();
  }
}

function query(text, params) {
  return pool.query(text, params);
}

function getPool() {
  return pool;
}

module.exports = {
  initializeDatabase,
  query,
  getPool
};
