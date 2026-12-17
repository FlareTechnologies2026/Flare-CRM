const Joi = require('joi');

const objectId = Joi.string().hex().length(24);
const trelloId = Joi.string().hex().length(24);

const lookup = Joi.object({ url: Joi.string().trim().max(300).required().messages({ 'any.required': 'Paste a Trello board address', 'string.empty': 'Paste a Trello board address' }) });
const createLink = Joi.object({
  trelloBoardId: trelloId.required(),
  doneListId: trelloId.required().messages({ 'any.required': 'Choose the Done list' }),
  client: objectId.allow(null)
});
const updateLink = Joi.object({ doneListId: trelloId, client: objectId.allow(null) }).min(1);
const idParam = Joi.object({ id: objectId.required() });
const memberParam = Joi.object({ trelloMemberId: trelloId.required() });
const setMember = Joi.object({ user: objectId.allow(null).required() });
const empty = Joi.object({});

module.exports = { lookup, createLink, updateLink, idParam, memberParam, setMember, empty };
