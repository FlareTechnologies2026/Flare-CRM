const Joi = require('joi');

const objectId = Joi.string().hex().length(24);
const target = Joi.number().allow(null);
const base = {
  name: Joi.string().trim().min(1).max(80).messages({ 'string.empty': 'Name is required', 'string.max': 'Name can be at most 80 characters' }),
  description: Joi.string().trim().max(300).allow(''),
  target,
  tolerancePct: Joi.number().min(0).max(50)
};

const listQuery = Joi.object({ client: objectId.required().messages({ 'any.required': 'Choose a client' }), archived: Joi.boolean() });
const create = Joi.object({
  ...base,
  name: base.name.required(),
  client: objectId.required(),
  source: Joi.string().valid('auto', 'manual').required().messages({ 'any.required': 'Choose how this KPI is measured' }),
  metricKey: Joi.string().max(40).allow(null, ''),             // checked against the catalogue by the service
  unit: Joi.string().valid('count', 'percent', 'currency', 'hours', 'number'),
  direction: Joi.string().valid('higher_is_better', 'lower_is_better'),
  accumulates: Joi.boolean(),
  frequency: Joi.string().valid('monthly', 'quarterly')
});
const update = Joi.object(base).min(1);
const entry = Joi.object({
  value: Joi.number().required().messages({ 'number.base': 'Enter a valid number', 'any.required': 'Enter a value' }),
  note: Joi.string().trim().max(300).allow('', null),
  periodStart: Joi.date().iso()
});

module.exports = { listQuery, create, update, entry };
