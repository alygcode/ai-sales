# AI Sales Qualification Platform

> A real-time decision engine that decides **WHO** deserves human attention, **WHEN**, and **WHY**—and then continuously learns from outcomes.

## 🎯 Vision

This isn't another lead scoring tool. It's an intelligent **attention allocation system** that:
- Maximizes revenue per hour of sales time
- Provides explainable decisions ("Why this lead, why now")
- Learns and improves from every outcome
- Integrates conversational AI for automated qualification

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                    Frontend (React + Vite)                       │
│  Dashboard │ Leads │ Conversations │ Analytics │ Settings       │
└─────────────────────────┬───────────────────────────────────────┘
                          │ API + WebSocket
┌─────────────────────────┴───────────────────────────────────────┐
│                    Backend (Node.js + Express)                   │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │ Qualification│  │Conversational│  │  Learning   │             │
│  │   Engine     │  │     AI       │  │    Loop     │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │   Signal    │  │   Routing   │  │     AI      │             │
│  │  Processor  │  │   Engine    │  │   Service   │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
├─────────────────────────────────────────────────────────────────┤
│           PostgreSQL  │  Redis  │  Bull Queues                   │
└─────────────────────────────────────────────────────────────────┘
```

## 🚀 Quick Start

### Prerequisites
- Node.js 18+
- PostgreSQL 14+
- Redis 6+
- OpenAI API key (or Anthropic)
### Installation

```bash
# Clone and install backend
cd "ai sales"
npm install

# Install frontend
cd frontend
npm install

# Configure environment
cp .env.example .env
# Edit .env with your credentials
```

### Database Setup

```bash
# Create database
createdb ai_sales

# Run migrations (automatic on first start)
npm run migrate
```

### Start Development

```bash
# Terminal 1: Start backend
npm run dev

# Terminal 2: Start frontend
cd frontend
npm run dev
```

Visit http://localhost:3000

## 📊 Core Features

### 1. Real-Time Qualification Engine

The qualification engine doesn't just score leads—it makes **routing decisions**:

```javascript
// Decision output example
{
  decision: "route_to_ae",
  confidence: 0.87,
  expectedValue: 45000,
  explanation: {
    summary: "High-intent enterprise prospect with budget authority",
    keyFactors: ["pricing_page_3x", "director_level", "100-500_employees"],
    risks: ["competitor_evaluation"]
  }
}
```

**Decisions available:**
- `route_to_ae` - High value, ready for human
- `route_to_sdr` - Needs further qualification
- `nurture` - Not ready, add to sequence
- `auto_qualify` - Fast-track to sales
- `disqualify` - Not a fit

### 2. Signal Ingestion

Processes three signal categories:

**Behavioral Signals**
- Page views (especially pricing, case studies)
- Content downloads
- Email engagement
- Product usage (if applicable)

**Conversational Signals**
- Chat/email transcript analysis
- Call recording insights (via Gong)
- Demo request details

**Firmographic Signals**
- Company size, industry, revenue
- Tech stack detection
- Funding/growth indicators

### 3. Conversational AI Qualification

AI conducts qualification conversations via:
- **Chat** - Real-time website chat
- **Email** - Automated email sequences
- **Voice** - (Roadmap) Transcription analysis

The AI uses adaptive questioning based on BANT framework:
- Budget confirmation
- Authority identification
- Need assessment
- Timeline discovery

### 4. Human-in-the-Loop Learning

Every rep interaction improves the model:

```javascript
// Feedback types
"great_fit"     // Model under-ranked
"bad_lead"      // Model over-ranked  
"wrong_timing"  // Right lead, wrong time
"converted"     // Outcome tracking
```

### 5. Intelligent Routing

Routes leads based on:
- Rep expertise matching
- Current workload/capacity
- Historical performance
- SLA requirements

### 6. Output Surfaces

**For Sales Reps:**
- Ranked priority list with explanations
- "Why this lead matters" context
- Suggested next actions

**For Sales Leaders:**
- Pipeline quality metrics
- Rep utilization dashboards
- SLA tracking

**For Marketing:**
- Source attribution by quality
- ICP drift detection
- Campaign effectiveness

## 🔌 Integrations

### CRM
- **Salesforce** - Full bidirectional sync
- **HubSpot** - Contacts and deals

### Enrichment
- **Clearbit** - Company and contact data
- **ZoomInfo** - (Roadmap)

### Conversation Intelligence
- **Gong** - Call recordings and transcripts

### Webhooks

Receive real-time updates:

```bash
POST /api/webhooks/inbound
{
  "type": "lead.created",
  "data": { ... }
}
```

## 📁 Project Structure

```
ai-sales/
├── src/
│   ├── engines/           # Core business logic
│   │   ├── QualificationEngine.js
│   │   ├── ConversationalAI.js
│   │   ├── LearningLoop.js
│   │   ├── SignalProcessor.js
│   │   └── RoutingEngine.js
│   ├── services/          # External services
│   │   ├── AIService.js
│   │   ├── SignalAggregator.js
│   │   └── PredictionModel.js
│   ├── routes/            # API endpoints
│   │   ├── auth.js
│   │   ├── leads.js
│   │   ├── qualification.js
│   │   ├── conversations.js
│   │   ├── feedback.js
│   │   ├── analytics.js
│   │   ├── integrations.js
│   │   └── webhooks.js
│   ├── integrations/      # Third-party connectors
│   │   ├── salesforce.js
│   │   ├── hubspot.js
│   │   ├── clearbit.js
│   │   └── gong.js
│   ├── infrastructure/    # Database, cache, queues
│   │   ├── database.js
│   │   ├── cache.js
│   │   └── queues.js
│   ├── middleware/        # Express middleware
│   │   ├── auth.js
│   │   └── validation.js
│   └── server.js          # Entry point
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── context/
│   │   └── utils/
│   └── ...config files
├── package.json
└── README.md
```

## 🔧 Configuration

### Environment Variables

```env
# Database
DATABASE_URL=postgresql://user:pass@localhost:5432/ai_sales

# Redis
REDIS_URL=redis://localhost:6379

# AI
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...

# JWT
JWT_SECRET=your-secret-key

# Integrations
SALESFORCE_CLIENT_ID=...
SALESFORCE_CLIENT_SECRET=...
HUBSPOT_API_KEY=...
CLEARBIT_API_KEY=...
GONG_API_KEY=...
```

### Qualification Weights

Adjust signal weights in the database or via Settings UI:

```javascript
// Default weights
{
  behavioral: {
    pricing_page: 0.85,
    demo_request: 0.92,
    content_download: 0.45
  },
  firmographic: {
    company_size_fit: 0.78,
    industry_match: 0.71
  }
}
```

## 📈 API Reference

### Leads

```bash
# Get leads
GET /api/leads
GET /api/leads/:id

# Create lead
POST /api/leads
{ "email": "...", "company": "..." }

# Update lead
PUT /api/leads/:id
```

### Qualification

```bash
# Qualify a lead
POST /api/qualification/qualify
{ "leadId": "...", "forceRequalify": false }

# Bulk qualify
POST /api/qualification/bulk
{ "leadIds": ["...", "..."] }
```

### Feedback

```bash
# Submit feedback
POST /api/feedback/lead
{
  "leadId": "...",
  "feedbackType": "great_fit|bad_lead|wrong_timing",
  "reason": "..."
}

# Record outcome
POST /api/feedback/outcome
{
  "leadId": "...",
  "outcome": "won|lost|stalled",
  "dealValue": 50000
}
```

### Analytics

```bash
GET /api/analytics/pipeline
GET /api/analytics/rep-performance
GET /api/analytics/sla
GET /api/analytics/marketing-attribution
```

## 🧪 Testing

```bash
# Run tests
npm test

# Run with coverage
npm run test:coverage
```

## 🚀 Deployment

### Docker

```bash
docker-compose up -d
```

### Production Checklist

- [ ] Set NODE_ENV=production
- [ ] Configure SSL/TLS
- [ ] Set up database backups
- [ ] Configure monitoring (DataDog, etc.)
- [ ] Set up error tracking (Sentry)
- [ ] Configure rate limiting
- [ ] Review security headers

## 📊 Metrics to Track

### Leading Indicators
- Signal-to-qualified ratio
- Time-to-first-response
- AI conversation completion rate
- Feedback submission rate

### Lagging Indicators
- Lead-to-opportunity conversion
- Sales cycle length
- Win rate by source
- Revenue per qualified lead

## 🛣️ Roadmap

### Phase 1 (Current)
- [x] Core qualification engine
- [x] Signal processing
- [x] Basic integrations
- [x] Web dashboard

### Phase 2
- [ ] Voice AI integration
- [ ] Advanced analytics
- [ ] A/B testing framework
- [ ] Mobile app

### Phase 3
- [ ] Multi-tenant SaaS
- [ ] Custom ML models
- [ ] Revenue attribution
- [ ] Forecasting

## 🤝 Contributing

1. Fork the repository
2. Create feature branch (`git checkout -b feature/amazing`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing`)
5. Open a Pull Request

## 📄 License

MIT License - see LICENSE file for details.

---

Built with ❤️ for sales teams who want to work smarter, not harder.
