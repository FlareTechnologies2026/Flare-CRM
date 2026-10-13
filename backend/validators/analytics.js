const Joi = require('joi');

const objectId = Joi.string().hex().length(24).messages({ '*': 'Choose a valid id.' });
const frequency = Joi.string().valid('weekly', 'monthly', 'quarterly').messages({ '*': 'Frequency must be weekly, monthly or quarterly.' });
// Kept as strings: the controllers parse them with utils/analyticsParams so a bad value is a readable 400
const date = Joi.string().max(40);
const jobRole = Joi.string().max(60); // a filter: an unknown job role simply matches nobody
const count = Joi.number().integer();

const teamOverview = Joi.object({
  mode: Joi.string().valid('now', 'period'),
  frequency,
  date,
  scope: Joi.string().valid('my_boards', 'my_projects', 'all'), // my_projects is the old name, accepted for saved links
  jobRole,
  status: Joi.string().valid('all', 'attention', 'awaiting'),
  q: Joi.string().max(80).allow('')
});

const teamMembers = Joi.object({
  q: Joi.string().max(80).allow(''),
  jobRole,
  active: Joi.string().valid('true', 'false')
});

const teamMember = Joi.object({
  mode: Joi.string().valid('now', 'period'),
  frequency,
  date,
  history: count
});

const kpiReview = Joi.object({
  frequency, date, jobRole, owner: objectId, definition: objectId,
  status: Joi.string().valid('all', 'good', 'below', 'awaiting', 'not_evaluable', 'unavailable')
});

const kpiTrends = Joi.object({ frequency, date, periods: count, definition: objectId, owner: objectId, jobRole });
const kpiCompleteness = Joi.object({ frequency, date, periods: count, jobRole });
const delivery = Joi.object({ frequency, date, board: objectId, owner: objectId });
const leads = Joi.object({ frequency, date });

module.exports = { teamOverview, teamMembers, teamMember, kpiReview, kpiTrends, kpiCompleteness, delivery, leads };
