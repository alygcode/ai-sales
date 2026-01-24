/**
 * HubSpot Integration
 */

const axios = require('axios');
const logger = require('../utils/logger');

class HubSpotIntegration {
  constructor(config) {
    this.accessToken = config.accessToken;
    this.portalId = config.portalId;
    this.baseUrl = 'https://api.hubapi.com';
  }

  async testConnection() {
    try {
      const response = await axios.get(`${this.baseUrl}/crm/v3/objects/contacts?limit=1`, {
        headers: { Authorization: `Bearer ${this.accessToken}` }
      });
      return response.status === 200;
    } catch (error) {
      logger.error('HubSpot connection test failed', { error });
      return false;
    }
  }

  async getContacts(limit = 100) {
    try {
      const response = await axios.get(`${this.baseUrl}/crm/v3/objects/contacts`, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        params: { limit, properties: 'email,firstname,lastname,company,jobtitle,phone' }
      });
      return response.data.results;
    } catch (error) {
      logger.error('Failed to get HubSpot contacts', { error });
      return [];
    }
  }

  async createContact(contact) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/crm/v3/objects/contacts`,
        {
          properties: {
            email: contact.email,
            firstname: contact.name?.split(' ')[0],
            lastname: contact.name?.split(' ').slice(1).join(' '),
            company: contact.company,
            jobtitle: contact.title,
            phone: contact.phone
          }
        },
        { headers: { Authorization: `Bearer ${this.accessToken}` } }
      );
      return response.data.id;
    } catch (error) {
      logger.error('Failed to create HubSpot contact', { error });
      throw error;
    }
  }
}

module.exports = HubSpotIntegration;
