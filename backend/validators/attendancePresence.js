const Joi = require('joi');
const { PRESENCE_STATUSES } = require('../models/AttendanceDay');

// The status only: the person and the time come from the server.
const setStatus = Joi.object({
  status: Joi.string().valid(...PRESENCE_STATUSES).required()
    .messages({ 'any.only': 'Choose a valid status', 'any.required': 'Choose a status' })
});

module.exports = { setStatus };
