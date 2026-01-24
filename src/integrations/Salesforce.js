/**
 * Salesforce Integration
 */

const axios = require('axios');
const logger = require('../utils/logger');

class SalesforceIntegration {
  constructor(config) {
    this.instanceUrl = config.instanceUrl;
    this.accessToken = config.accessToken;
    this.refreshToken = config.refreshToken;
  }

  async testConnection() {
    try {
      const response = await axios.get(`${this.instanceUrl}/services/data/v58.0/`, {
        headers: { Authorization: `Bearer ${this.accessToken}` }
      });
      return response.status === 200;
    } catch (error) {
      logger.error('Salesforce connection test failed', { error });
      return false;
    }
  }

  async getLeads(query = {}) {
    try {
      const soql = `SELECT Id, Email, Name, Company, Title, Phone, Industry, Status 
                    FROM Lead 
                    WHERE CreatedDate > LAST_N_DAYS:30
                    LIMIT 1000`;
      
      const response = await axios.get(
        `${this.instanceUrl}/services/data/v58.0/query?q=${encodeURIComponent(soql)}`,
        { headers: { Authorization: `Bearer ${this.accessToken}` } }
      );
      
      return response.data.records;
    } catch (error) {
      logger.error('Failed to get Salesforce leads', { error });
      return [];
    }
  }

  async createLead(lead) {
    try {
      const response = await axios.post(
        `${this.instanceUrl}/services/data/v58.0/sobjects/Lead`,
        {
          Email: lead.email,
          FirstName: lead.name?.split(' ')[0],
          LastName: lead.name?.split(' ').slice(1).join(' ') || 'Unknown',
          Company: lead.company || 'Unknown',
          Title: lead.title,
          Phone: lead.phone,
          Industry: lead.industry,
          LeadSource: 'AI Qualification Platform',
          Description: `Expected Value: $${lead.expected_value || 0}\nDecision: ${lead.decision || 'Qualified'}`
        },
        { headers: { Authorization: `Bearer ${this.accessToken}` } }
      );
      
      return response.data.id;
    } catch (error) {
      logger.error('Failed to create Salesforce lead', { error });
      throw error;
    }
  }

  async updateLead(salesforceId, updates) {
    try {
      await axios.patch(
        `${this.instanceUrl}/services/data/v58.0/sobjects/Lead/${salesforceId}`,
        updates,
        { headers: { Authorization: `Bearer ${this.accessToken}` } }
      );
      return true;
    } catch (error) {
      logger.error('Failed to update Salesforce lead', { error });
      return false;
    }
  }
}

module.exports = SalesforceIntegration;
