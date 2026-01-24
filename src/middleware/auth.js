/**
 * Authentication Middleware
 */

const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ error: { message: 'Authentication required' } });
  }
  
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = {
      id: decoded.userId,
      userId: decoded.userId,
      organizationId: decoded.organizationId,
      role: decoded.role
    };
    next();
  } catch (error) {
    logger.warn('Invalid token', { error: error.message });
    return res.status(403).json({ error: { message: 'Invalid or expired token' } });
  }
}

function authenticateWebhook(req, res, next) {
  // Webhooks may use different auth mechanisms
  const apiKey = req.headers['x-api-key'];
  const signature = req.headers['x-signature'];
  
  // For now, allow through (would validate in production)
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: { message: 'Insufficient permissions' } });
    }
    next();
  };
}

module.exports = {
  authenticateToken,
  authenticateWebhook,
  requireRole
};
