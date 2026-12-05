const Joi = require('joi');

const objectId = Joi.string().hex().length(24);
const target = Joi.number().allow(null);

const definitionFields = {
  name: Joi.string().trim().min(1).max(80).messages({ 'string.empty': 'Name is required', 'string.max': 'Name can be at most 80 characters' }),
  description: Joi.string().trim().min(1).max(300).messages({ 'string.empty': 'Say why this KPI matters', 'string.max': 'Keep it to 300 characters' }),
  jobRole: Joi.string().max(60).allow(null, ''), // existence is checked against the JobRole collection by the service
  frequency: Joi.string().valid('weekly', 'monthly', 'quarterly'),
  source: Joi.string().valid('auto', 'manual'),
  metricKey: Joi.string().max(60).allow(null, ''),
  metricParams: Joi.object().unknown(true).allow(null),
  unit: Joi.string().valid('count', 'percent', 'currency', 'hours', 'number'),
  direction: Joi.string().valid('higher_is_better', 'lower_is_better'),
  accumulates: Joi.boolean(),
  defaultTarget: target,
  tolerancePct: Joi.number().min(0).max(50)
};

const createDefinition = Joi.object({
  ...definitionFields,
  name: definitionFields.name.required().messages({ 'any.required': 'Name is required', 'string.empty': 'Name is required' }),
  description: definitionFields.description.required().messages({ 'any.required': 'Say why this KPI matters', 'string.empty': 'Say why this KPI matters' }),
  source: definitionFields.source.required().messages({ 'any.required': 'Choose how this KPI is measured' }),
  owners: Joi.array().items(Joi.object({ owner: objectId.required(), target })).max(100)
});

// Every field optional; the service refuses changes to locked fields once results exist
const updateDefinition = Joi.object(definitionFields).min(1);

const entry = Joi.object({
  value: Joi.number().required().messages({ 'number.base': 'Enter a valid number', 'any.required': 'Enter a value', 'number.infinity': 'Enter a valid number' }),
  note: Joi.string().trim().max(300).allow('', null),
  periodStart: Joi.date().iso()
});

const setTarget = Joi.object({ target: target.required() });

// GET /api/kpis/leaderboard?month=YYYY-MM (the IST calendar month; omitted = this month)
const monthKey = Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Choose a valid month (YYYY-MM)' });
const leaderboardQuery = Joi.object({ month: monthKey });

// Raise / promotion review flags (kpis.review)
const reviewFlagsQuery = Joi.object({ status: Joi.string().valid('pending', 'decided', 'all') });
const reviewDecision = Joi.object({
  decision: Joi.string().valid('approved', 'declined', 'deferred').required().messages({ 'any.required': 'Choose a decision', 'any.only': 'Choose approved, declined or deferred' }),
  note: Joi.string().trim().max(500).allow('', null).messages({ 'string.max': 'Keep the note to 500 characters' })
});
const addAssignment = Joi.object({ owner: objectId.required(), target });

// Retrospective on a closed period that ended below target ('' removes it)
const retrospective = Joi.object({ text: Joi.string().trim().max(500).allow('').required().messages({ 'string.max': 'Keep the note to 500 characters', 'any.required': 'Write a note' }) });

// KPI events (chart markers)
const eventsQuery = Joi.object({ definition: objectId, from: Joi.date().iso(), to: Joi.date().iso() });
const createEvent = Joi.object({
  title: Joi.string().trim().min(1).max(80).required().messages({ 'string.empty': 'Give the event a title', 'any.required': 'Give the event a title', 'string.max': 'Keep the title to 80 characters' }),
  date: Joi.date().iso().required().messages({ 'any.required': 'Choose a date', 'date.base': 'Choose a valid date', 'date.format': 'Choose a valid date' }),
  definition: objectId.allow(null)
});

module.exports = { createDefinition, updateDefinition, entry, setTarget, addAssignment, monthKey, leaderboardQuery, reviewFlagsQuery, reviewDecision, retrospective, eventsQuery, createEvent };
