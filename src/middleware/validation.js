/**
 * Request Validation Middleware
 */

const Joi = require('joi');

const schemas = {
  createLead: Joi.object({
    email: Joi.string().email().required(),
    name: Joi.string(),
    company: Joi.string(),
    title: Joi.string(),
    phone: Joi.string(),
    industry: Joi.string(),
    companySize: Joi.number().integer().min(1),
    website: Joi.string().uri(),
    source: Joi.string(),
    territory: Joi.string(),
    customFields: Joi.object()
  }),
  
  qualification: Joi.object({
    leadId: Joi.string().uuid().required(),
    forceRequalify: Joi.boolean()
  }),
  
  feedback: Joi.object({
    leadId: Joi.string().uuid().required(),
    feedbackType: Joi.string().valid(
      'bad_lead', 'great_fit', 'wrong_timing', 'wrong_routing',
      'missing_context', 'incorrect_priority', 'good_qualification'
    ).required(),
    reason: Joi.string(),
    details: Joi.object(),
    qualificationId: Joi.string().uuid()
  }),
  
  outcome: Joi.object({
    leadId: Joi.string().uuid().required(),
    outcome: Joi.string().valid('closed_won', 'closed_lost', 'disqualified', 'nurture').required(),
    dealValue: Joi.number().integer().min(0),
    closeReason: Joi.string(),
    competitorLost: Joi.string(),
    salesCycleDays: Joi.number().integer().min(0),
    notes: Joi.string()
  }),
  
  chatMessage: Joi.object({
    conversationId: Joi.string().uuid().required(),
    message: Joi.string().required().min(1).max(5000)
  })
};

function validateRequest(schemaName) {
  return (req, res, next) => {
    const schema = schemas[schemaName];
    if (!schema) {
      return next();
    }
    
    const { error, value } = schema.validate(req.body, { 
      abortEarly: false,
      stripUnknown: true 
    });
    
    if (error) {
      const errors = error.details.map(d => ({
        field: d.path.join('.'),
        message: d.message
      }));
      
      return res.status(400).json({
        error: {
          message: 'Validation failed',
          details: errors
        }
      });
    }
    
    req.body = value;
    next();
  };
}

module.exports = {
  validateRequest,
  schemas
};
