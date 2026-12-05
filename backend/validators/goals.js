const Joi = require('joi');

const objectId = Joi.string().hex().length(24);
const fields = {
  title: Joi.string().trim().min(1).max(120).messages({ 'string.empty': 'Give the goal a title', 'string.max': 'Keep the title to 120 characters' }),
  description: Joi.string().trim().max(1000).allow(''),
  level: Joi.string().valid('company', 'team'),
  jobRole: Joi.string().max(60).allow(null, ''), // checked against the JobRole collection by the service
  parent: objectId.allow(null, ''),
  owner: objectId,
  startDate: Joi.date().iso(),
  endDate: Joi.date().iso(),
  kpis: Joi.array().items(objectId).max(20)
};

const listQuery = Joi.object({ status: Joi.string().valid('active', 'closed', 'all') });
const create = Joi.object({
  ...fields,
  title: fields.title.required(),
  level: fields.level.required(),
  owner: fields.owner.required().messages({ 'any.required': 'Choose an owner' }),
  startDate: fields.startDate.required().messages({ 'any.required': 'Choose a start date' }),
  endDate: fields.endDate.required().messages({ 'any.required': 'Choose an end date' })
});
const update = Joi.object(fields).min(1);
const checkIn = Joi.object({
  status: Joi.string().valid('on_track', 'caution', 'off_track').required().messages({ 'any.required': 'Choose how it is going' }),
  note: Joi.string().trim().min(1).max(2000).required().messages({ 'string.empty': 'Say how it is going', 'any.required': 'Say how it is going', 'string.max': 'Keep it to 2000 characters' })
});
const close = Joi.object({
  status: Joi.string().valid('achieved', 'missed', 'dropped').required().messages({ 'any.required': 'Choose how the goal ended' }),
  note: Joi.string().trim().max(1000).allow('', null)
});

module.exports = { listQuery, create, update, checkIn, close };
