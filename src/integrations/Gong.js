/**
 * Gong Call Recording Integration
 */

const axios = require('axios');
const logger = require('../utils/logger');

class GongIntegration {
  constructor(config) {
    this.accessToken = config.accessToken;
    this.accessSecret = config.accessSecret;
    this.baseUrl = 'https://api.gong.io/v2';
  }

  async testConnection() {
    try {
      const response = await axios.get(`${this.baseUrl}/users`, {
        auth: {
          username: this.accessToken,
          password: this.accessSecret
        }
      });
      return response.status === 200;
    } catch (error) {
      logger.error('Gong connection test failed', { error });
      return false;
    }
  }

  async getCalls(fromDate, toDate) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/calls`,
        {
          filter: {
            fromDateTime: fromDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
            toDateTime: toDate || new Date().toISOString()
          }
        },
        {
          auth: {
            username: this.accessToken,
            password: this.accessSecret
          }
        }
      );
      
      // Get transcripts for each call
      const callsWithTranscripts = await Promise.all(
        response.data.calls.map(async (call) => {
          const transcript = await this.getTranscript(call.id);
          return {
            id: call.id,
            title: call.title,
            duration: call.duration,
            participants: call.parties,
            type: call.purpose,
            transcript
          };
        })
      );
      
      return callsWithTranscripts;
    } catch (error) {
      logger.error('Failed to get Gong calls', { error });
      return [];
    }
  }

  async getTranscript(callId) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/calls/transcript`,
        { filter: { callIds: [callId] } },
        {
          auth: {
            username: this.accessToken,
            password: this.accessSecret
          }
        }
      );
      
      const transcript = response.data.callTranscripts?.[0];
      if (!transcript) return '';
      
      return transcript.transcript
        .map(t => `${t.speakerName}: ${t.sentence}`)
        .join('\n');
    } catch (error) {
      logger.warn('Failed to get transcript', { error, callId });
      return '';
    }
  }
}

module.exports = GongIntegration;
