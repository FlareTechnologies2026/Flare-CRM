const Joi = require('joi');

// Shape only: the service trims and checks the name and says exactly what is wrong.
const createJobRole = Joi.object({
  name: Joi.string().max(200).required().messages({ 'any.required': 'Job role name is required.', 'string.empty': 'Job role name is required.' })
});
const renameJobRole = Joi.object({
  name: Joi.string().max(200).required().messages({ 'any.required': 'Job role name is required.', 'string.empty': 'Job role name is required.' })
});
const removeJobRole = Joi.object({
  reassignTo: Joi.string().max(60).allow('', null),
  clear: Joi.boolean()
});

module.exports = { createJobRole, renameJobRole, removeJobRole };
