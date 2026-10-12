const Joi = require('joi');

// Shape only: the service trims, de-duplicates and checks names and permissions against the real catalogue, and says
// exactly what is wrong. These just stop obviously malformed bodies early.
const permissions = Joi.array().items(Joi.string().max(60)).max(100);

const createRole = Joi.object({
  name: Joi.string().max(200).required().messages({ 'any.required': 'Role name is required.', 'string.empty': 'Role name is required.' }),
  description: Joi.string().max(1000).allow(''),
  permissions
});

const updateRole = Joi.object({
  name: Joi.string().max(200).messages({ 'string.empty': 'Role name is required.' }),
  description: Joi.string().max(1000).allow(''),
  permissions,
  applyToUsers: Joi.boolean()
});

const removeRole = Joi.object({ reassignTo: Joi.string().max(60).allow('', null) });

module.exports = { createRole, updateRole, removeRole };
