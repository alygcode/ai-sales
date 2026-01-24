/**
 * Job Queues using Bull
 */

const Queue = require('bull');
const logger = require('../utils/logger');

const queues = {};

async function initializeQueues() {
  const redisConfig = {
    redis: process.env.REDIS_URL || 'redis://localhost:6379'
  };
  
  // Qualification queue
  queues.qualification = new Queue('qualification', redisConfig);
  queues.qualification.process(async (job) => {
    const { leadId, priority } = job.data;
    logger.info(`Processing qualification job for lead ${leadId}`);
    // Qualification logic handled by QualificationEngine
  });
  
  // Email queue
  queues.email = new Queue('email', redisConfig);
  queues.email.process(async (job) => {
    const { to, subject, body, template } = job.data;
    logger.info(`Sending email to ${to}`);
    // Email sending logic
  });
  
  // Enrichment queue
  queues.enrichment = new Queue('enrichment', redisConfig);
  queues.enrichment.process(async (job) => {
    const { leadId, type } = job.data;
    logger.info(`Processing enrichment for lead ${leadId}`);
    // Enrichment logic
  });
  
  // Sync queue
  queues.sync = new Queue('sync', redisConfig);
  queues.sync.process(async (job) => {
    const { integration, direction } = job.data;
    logger.info(`Processing sync for ${integration}`);
    // Sync logic
  });
  
  // Learning queue
  queues.learning = new Queue('learning', redisConfig);
  queues.learning.process(async (job) => {
    logger.info('Processing learning cycle');
    // Learning loop logic
  });
  
  logger.info('Job queues initialized');
  
  return queues;
}

function getQueue(name) {
  return queues[name];
}

async function addJob(queueName, data, options = {}) {
  const queue = queues[queueName];
  if (!queue) {
    logger.warn(`Queue ${queueName} not found`);
    return null;
  }
  
  return queue.add(data, {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000
    },
    ...options
  });
}

module.exports = {
  initializeQueues,
  getQueue,
  addJob
};
