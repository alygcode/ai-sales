/**
 * Redis Cache Connection
 */

const { createClient } = require('redis');
const logger = require('../utils/logger');

let client = null;

async function initializeRedis() {
  client = createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379'
  });
  
  client.on('error', (err) => {
    logger.error('Redis Client Error', { error: err });
  });
  
  client.on('connect', () => {
    logger.info('Redis connected');
  });
  
  await client.connect();
  
  return client;
}

function getRedisClient() {
  if (!client) {
    // Return mock client for development
    return {
      get: async () => null,
      set: async () => 'OK',
      setEx: async () => 'OK',
      del: async () => 1,
      lPush: async () => 1,
      lRange: async () => [],
      lTrim: async () => 'OK',
      expire: async () => 1,
      zAdd: async () => 1,
      zRange: async () => [],
      zRem: async () => 1
    };
  }
  return client;
}

module.exports = {
  initializeRedis,
  getRedisClient
};
