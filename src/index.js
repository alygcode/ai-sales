/**
 * AI-Powered Sales Qualification Platform
 * Main Entry Point
 * 
 * This is not just a lead-scoring tool. It's a real-time decision engine
 * that decides WHO deserves human attention, WHEN, and WHY.
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { createServer } = require('http');
const { Server } = require('socket.io');

const logger = require('./utils/logger');
const { initializeDatabase } = require('./database');
const { initializeRedis } = require('./cache/redis');
const { initializeQueues } = require('./queues');

// Route imports
const authRoutes = require('./routes/auth');
const leadsRoutes = require('./routes/leads');
const qualificationRoutes = require('./routes/qualification');
const conversationsRoutes = require('./routes/conversations');
const integrationsRoutes = require('./routes/integrations');
const analyticsRoutes = require('./routes/analytics');
const webhooksRoutes = require('./routes/webhooks');
const feedbackRoutes = require('./routes/feedback');

// Core engine imports
const QualificationEngine = require('./engines/QualificationEngine');
const ConversationalAI = require('./engines/ConversationalAI');
const LearningLoop = require('./engines/LearningLoop');
const SignalProcessor = require('./engines/SignalProcessor');
const RoutingEngine = require('./engines/RoutingEngine');

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    methods: ['GET', 'POST']
  }
});

// Middleware
app.use(helmet());
app.use(cors());
app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    components: {
      qualification_engine: 'active',
      conversational_ai: 'active',
      learning_loop: 'active',
      signal_processor: 'active'
    }
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/leads', leadsRoutes);
app.use('/api/qualification', qualificationRoutes);
app.use('/api/conversations', conversationsRoutes);
app.use('/api/integrations', integrationsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/webhooks', webhooksRoutes);
app.use('/api/feedback', feedbackRoutes);

// WebSocket handling for real-time updates
io.on('connection', (socket) => {
  logger.info(`Client connected: ${socket.id}`);
  
  socket.on('subscribe:lead', (leadId) => {
    socket.join(`lead:${leadId}`);
  });
  
  socket.on('subscribe:rep', (repId) => {
    socket.join(`rep:${repId}`);
  });
  
  socket.on('subscribe:dashboard', (dashboardType) => {
    socket.join(`dashboard:${dashboardType}`);
  });
  
  socket.on('disconnect', () => {
    logger.info(`Client disconnected: ${socket.id}`);
  });
});

// Make io available to routes
app.set('io', io);

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', err);
  res.status(err.status || 500).json({
    error: {
      message: err.message || 'Internal server error',
      code: err.code || 'INTERNAL_ERROR'
    }
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: { message: 'Not found', code: 'NOT_FOUND' } });
});

// Initialize and start server
async function startServer() {
  try {
    // Initialize database connection
    await initializeDatabase();
    logger.info('Database connected');
    
    // Initialize Redis
    await initializeRedis();
    logger.info('Redis connected');
    
    // Initialize job queues
    await initializeQueues();
    logger.info('Job queues initialized');
    
    // Initialize core engines
    const qualificationEngine = new QualificationEngine();
    const conversationalAI = new ConversationalAI();
    const learningLoop = new LearningLoop();
    const signalProcessor = new SignalProcessor();
    const routingEngine = new RoutingEngine();
    
    // Make engines available globally
    app.set('qualificationEngine', qualificationEngine);
    app.set('conversationalAI', conversationalAI);
    app.set('learningLoop', learningLoop);
    app.set('signalProcessor', signalProcessor);
    app.set('routingEngine', routingEngine);
    
    // Start the learning loop
    if (process.env.ENABLE_AUTO_LEARNING === 'true') {
      learningLoop.start();
      logger.info('Learning loop started');
    }
    
    const PORT = process.env.PORT || 3001;
    httpServer.listen(PORT, () => {
      logger.info(`🚀 AI Sales Qualification Platform running on port ${PORT}`);
      logger.info(`📊 Dashboard: http://localhost:${PORT}`);
      logger.info(`📡 API: http://localhost:${PORT}/api`);
      logger.info(`🔌 WebSocket: ws://localhost:${PORT}`);
    });
    
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();

module.exports = { app, httpServer };
