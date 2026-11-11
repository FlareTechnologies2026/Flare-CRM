const Joi = require('joi');
const { SCOPES } = require('../mcp/allowlist');

const objectId = Joi.string().hex().length(24);

const issueKey = Joi.object({
  userId: objectId.required(),
  label: Joi.string().trim().min(1).max(80).required(),
  scopes: Joi.array().items(Joi.string().valid(...SCOPES)).min(1).unique().default(['core']),
  expiresInDays: Joi.number().integer().min(1).max(90).default(90)
});

const idParam = Joi.object({ id: objectId.required() });

module.exports = { issueKey, idParam };
