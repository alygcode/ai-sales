/**
 * Clearbit Data Enrichment Integration
 */

const axios = require('axios');
const logger = require('../utils/logger');

class ClearbitIntegration {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.baseUrl = 'https://person.clearbit.com/v2';
    this.companyUrl = 'https://company.clearbit.com/v2';
  }

  async enrichPerson(email) {
    if (!this.apiKey) {
      return this.getMockPersonData(email);
    }
    
    try {
      const response = await axios.get(`${this.baseUrl}/people/find?email=${email}`, {
        headers: { Authorization: `Bearer ${this.apiKey}` }
      });
      
      return {
        person: {
          name: response.data.name?.fullName,
          title: response.data.employment?.title,
          role: response.data.employment?.role,
          seniority: response.data.employment?.seniority,
          linkedin: response.data.linkedin?.handle
        },
        company: response.data.company ? {
          name: response.data.company.name,
          domain: response.data.company.domain,
          employees: response.data.company.metrics?.employees,
          industry: response.data.company.category?.industry,
          sector: response.data.company.category?.sector
        } : null
      };
    } catch (error) {
      logger.warn('Clearbit person enrichment failed', { error, email });
      return this.getMockPersonData(email);
    }
  }

  async enrichCompany(domain) {
    if (!this.apiKey) {
      return this.getMockCompanyData(domain);
    }
    
    try {
      const response = await axios.get(`${this.companyUrl}/companies/find?domain=${domain}`, {
        headers: { Authorization: `Bearer ${this.apiKey}` }
      });
      
      return {
        company: {
          name: response.data.name,
          domain: response.data.domain,
          employees: response.data.metrics?.employees,
          industry: response.data.category?.industry,
          revenue: response.data.metrics?.estimatedAnnualRevenue
        },
        techStack: response.data.tech || [],
        funding: {
          raised: response.data.metrics?.raised,
          fundingRound: response.data.crunchbase?.handle
        },
        news: []
      };
    } catch (error) {
      logger.warn('Clearbit company enrichment failed', { error, domain });
      return this.getMockCompanyData(domain);
    }
  }

  getMockPersonData(email) {
    return {
      person: { name: null, title: null },
      company: null
    };
  }

  getMockCompanyData(domain) {
    return {
      company: { name: domain, domain },
      techStack: [],
      funding: null,
      news: []
    };
  }
}

module.exports = ClearbitIntegration;
