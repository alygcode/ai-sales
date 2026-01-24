/**
 * Auth Routes
 */

const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const db = require('../database');

router.post('/register', async (req, res) => {
  try {
    const { email, password, name, organizationName } = req.body;
    
    // Check if user exists
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: { message: 'User already exists' } });
    }
    
    // Create organization
    const orgId = uuidv4();
    await db.query(`
      INSERT INTO organizations (id, name, created_at)
      VALUES ($1, $2, NOW())
    `, [orgId, organizationName]);
    
    // Create user
    const userId = uuidv4();
    const hashedPassword = await bcrypt.hash(password, 10);
    
    await db.query(`
      INSERT INTO users (id, email, password_hash, name, organization_id, role, created_at)
      VALUES ($1, $2, $3, $4, $5, 'admin', NOW())
    `, [userId, email, hashedPassword, name, orgId]);
    
    // Generate token
    const token = jwt.sign(
      { userId, organizationId: orgId, role: 'admin' },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    
    res.status(201).json({
      success: true,
      token,
      user: { id: userId, email, name, role: 'admin' }
    });
    
  } catch (error) {
    logger.error('Registration failed', { error });
    res.status(500).json({ error: { message: 'Registration failed' } });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    const result = await db.query(`
      SELECT u.*, o.name as organization_name
      FROM users u
      JOIN organizations o ON u.organization_id = o.id
      WHERE u.email = $1
    `, [email]);
    
    if (result.rows.length === 0) {
      return res.status(401).json({ error: { message: 'Invalid credentials' } });
    }
    
    const user = result.rows[0];
    const validPassword = await bcrypt.compare(password, user.password_hash);
    
    if (!validPassword) {
      return res.status(401).json({ error: { message: 'Invalid credentials' } });
    }
    
    const token = jwt.sign(
      { userId: user.id, organizationId: user.organization_id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    
    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        organization: user.organization_name
      }
    });
    
  } catch (error) {
    logger.error('Login failed', { error });
    res.status(500).json({ error: { message: 'Login failed' } });
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const { token } = req.body;
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
    
    const newToken = jwt.sign(
      { userId: decoded.userId, organizationId: decoded.organizationId, role: decoded.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    
    res.json({ success: true, token: newToken });
    
  } catch (error) {
    res.status(401).json({ error: { message: 'Invalid token' } });
  }
});

router.get('/me', require('../middleware/auth').authenticateToken, async (req, res) => {
  try {
    const result = await db.query(`
      SELECT u.id, u.email, u.name, u.role, o.name as organization_name
      FROM users u
      JOIN organizations o ON u.organization_id = o.id
      WHERE u.id = $1
    `, [req.user.userId]);
    
    res.json({ success: true, user: result.rows[0] });
    
  } catch (error) {
    res.status(500).json({ error: { message: 'Failed to get user' } });
  }
});

module.exports = router;
