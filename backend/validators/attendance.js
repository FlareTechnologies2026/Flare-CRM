const Joi = require('joi');
const { isDateKey, daysBetween } = require('../utils/istDate');

const lat = Joi.number().min(-90).max(90);
const lng = Joi.number().min(-180).max(180);
const accuracy = Joi.number().min(0).max(10000);
const time = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).messages({ 'string.pattern.base': 'Use a 24-hour time such as 09:30' });

// The time, the mode and the result are never accepted from the client; unknown fields are stripped.
const location = { lat, lng, accuracy };
const punch = Joi.object({ ...location, note: Joi.string().trim().allow('').max(200) }).and('lat', 'lng');
const testLocation = Joi.object(location).and('lat', 'lng');
const note = Joi.object({
  punch: Joi.string().valid('checkIn', 'checkOut').required(),
  note: Joi.string().trim().min(1).max(200).required().messages({ 'string.empty': 'Write a short note', 'any.required': 'Write a short note' })
});
const month = Joi.string().pattern(/^20\d{2}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Month must be YYYY-MM' });
const dateKey = Joi.string().custom((v, helpers) => (isDateKey(v) ? v : helpers.error('any.invalid')));

// A report covers a month, or `from` to `to`: both ends included, at most 366 days. Only years 20xx, like `month`.
const rangeDate = dateKey.pattern(/^20/).messages({ 'any.invalid': 'Dates must be valid dates (YYYY-MM-DD)', 'string.pattern.base': 'Dates must be valid dates (YYYY-MM-DD)' });
const periodQuery = (extra = {}) => Joi.object({ month, from: rangeDate, to: rangeDate, ...extra })
  .and('from', 'to')
  .without('month', ['from', 'to'])
  .custom((q, helpers) => (q.from && (q.from > q.to || daysBetween(q.from, q.to) > 365) ? helpers.error('range') : q))
  .messages({ range: 'Choose a range of up to 366 days, with the start before the end', 'object.and': 'Give both the start and the end date', 'object.without': 'Choose a month or a date range, not both' });
const monthQuery = periodQuery(); // also the CSV; My month reads only `month`
const reportQuery = periodQuery({ user: Joi.string().hex().length(24).lowercase() });

const teamQuery = Joi.object({ date: dateKey.messages({ 'any.invalid': 'Date must be a valid date (YYYY-MM-DD)' }) });

const flagDate = dateKey.messages({ 'any.invalid': 'Dates must be valid dates (YYYY-MM-DD)' });
const flagsQuery = Joi.object({ from: flagDate, to: flagDate, page: Joi.number().integer().min(1).max(10000) })
  .with('from', 'to')
  .custom((q, helpers) => (q.from && (q.from > q.to || daysBetween(q.from, q.to) > 92) ? helpers.error('range') : q))
  .messages({ range: 'Choose a range of up to 3 months, with the start before the end', 'object.with': 'Give the end date too' });

const reason = (min) => Joi.string().trim().min(min).max(500).required()
  .messages({ 'string.min': `Give a reason (at least ${min} characters)`, 'string.empty': 'Give a reason', 'any.required': 'Give a reason' });
const day = dateKey.required().messages({ 'any.invalid': 'Choose a valid date', 'any.required': 'Choose a date' });
const proposedTime = time.when('type', { is: 'correction', otherwise: Joi.forbidden() });
// Times are IST times of day on `date`, so a correction can never reach into another day
const createRequest = Joi.object({
  type: Joi.string().valid('wfh', 'correction').required(),
  date: day,
  checkInAt: proposedTime,
  checkOutAt: proposedTime,
  reason: reason(10)
}).when(Joi.object({ type: Joi.valid('correction').required() }).unknown(), { then: Joi.object().or('checkInAt', 'checkOutAt') })
  .messages({ 'object.missing': 'Give the check-in time, the check-out time, or both' });
const listRequests = Joi.object({
  mine: Joi.boolean().truthy('1').falsy('0'),
  status: Joi.string().valid('Pending', 'Approved', 'Rejected', 'Cancelled'),
  page: Joi.number().integer().min(1).max(10000)
});
const decideRequest = Joi.object({ status: Joi.string().valid('Approved', 'Rejected').required(), comment: Joi.string().trim().allow('').max(500) });
const noBody = Joi.object({});
const declareWfh = Joi.object({
  date: day,
  scope: Joi.string().valid('all', 'users').required(),
  users: Joi.array().items(Joi.string().hex().length(24)).min(1).max(500).when('scope', { is: 'users', then: Joi.required(), otherwise: Joi.forbidden() })
    .messages({ 'any.required': 'Choose at least one person', 'array.min': 'Choose at least one person' }),
  reason: reason(5)
});
const removeWfh = Joi.object({ reason: reason(5) });

const updatePolicy = Joi.object({
  startDate: dateKey.allow(null).messages({ 'any.invalid': 'Start date must be a valid date (YYYY-MM-DD)' }),
  office: Joi.object({ name: Joi.string().trim().allow('').max(100), lat: lat.required(), lng: lng.required() }),
  radiusMeters: Joi.number().integer().min(20).max(5000),
  maxAccuracyMeters: Joi.number().integer().min(10).max(5000),
  workStart: time,
  workEnd: time,
  graceMinutes: Joi.number().integer().min(0).max(240),
  correctionWindowDays: Joi.number().integer().min(0).max(60),
  ipCheckEnabled: Joi.boolean(),
  officeIps: Joi.array().items(Joi.string().trim().ip({ version: ['ipv4', 'ipv6'], cidr: 'forbidden' })).max(20),
  locationRetentionDays: Joi.number().integer().min(1).max(3650)
}).min(1);

module.exports = { punch, testLocation, note, monthQuery, teamQuery, reportQuery, flagsQuery, createRequest, listRequests, decideRequest, noBody, declareWfh, removeWfh, updatePolicy };
