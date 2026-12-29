const Joi = require('joi');
const { PRESENCE_STATUSES } = require('../models/AttendanceDay');

// The status, how long it lasts and a short note: the person and the start time come from the server.
const setStatus = Joi.object({
  status: Joi.string().valid(...PRESENCE_STATUSES).required()
    .messages({ 'any.only': 'Choose a valid status', 'any.required': 'Choose a status' }),
  until: Joi.date().iso().messages({ '*': 'Choose a valid end time' }),
  note: Joi.string().trim().allow('').max(80).messages({ 'string.max': 'Keep the note to 80 characters' })
});

module.exports = { setStatus };
