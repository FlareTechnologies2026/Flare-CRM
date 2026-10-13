const Joi = require('joi');
const { LABEL_COLORS, BOARD_COLORS } = require('../models/Board');

const objectId = Joi.string().hex().length(24);
const nullableObjectId = objectId.allow(null);
const url = Joi.string().trim().max(2000).uri({ scheme: ['http', 'https'] }).messages({ 'string.uri': 'Enter a valid http:// or https:// link' });

const recurrence = Joi.object({
  type: Joi.string().valid('none', 'daily', 'weekly', 'monthly').required(),
  daysOfWeek: Joi.array().items(Joi.number().integer().min(0).max(6)).max(7),
  dayOfMonth: Joi.number().integer().min(1).max(31)
}).custom((v, helpers) => {
  if (v.type === 'weekly' && !(v.daysOfWeek && v.daysOfWeek.length)) return helpers.message('Pick at least one weekday');
  if (v.type === 'monthly' && !v.dayOfMonth) return helpers.message('Pick a day of the month');
  return v;
});

const title = Joi.string().trim().min(1).max(512).messages({ 'string.empty': 'Title is required', 'string.max': 'Title can be at most 512 characters' });
const description = Joi.string().trim().max(10000).allow('').messages({ 'string.max': 'Description can be at most 10,000 characters' });

const startingList = Joi.object({
  name: Joi.string().trim().min(1).max(80).required(),
  completesCards: Joi.boolean(),
  requireDueDate: Joi.boolean()
});

const createBoard = Joi.object({
  name: Joi.string().trim().min(1).max(120).required().messages({ 'string.empty': 'Board name is required', 'any.required': 'Board name is required' }),
  description: Joi.string().trim().max(2000).allow(''),
  client: nullableObjectId,
  color: Joi.string().valid(...BOARD_COLORS),
  lists: Joi.array().items(startingList).max(20)
});

const updateBoard = Joi.object({
  name: Joi.string().trim().min(1).max(120),
  description: Joi.string().trim().max(2000).allow(''),
  client: nullableObjectId,
  color: Joi.string().valid(...BOARD_COLORS)
}).min(1);

const addMember = Joi.object({ user: objectId.required(), role: Joi.string().valid('admin', 'member') });
const updateMember = Joi.object({ role: Joi.string().valid('admin', 'member').required() });

const label = Joi.object({
  name: Joi.string().trim().max(40).allow(''),
  color: Joi.string().valid(...LABEL_COLORS)
});
const createLabel = label.fork('color', (s) => s.required());
const updateLabel = label.min(1);

const createList = Joi.object({
  name: Joi.string().trim().min(1).max(80).required().messages({ 'string.empty': 'List name is required', 'any.required': 'List name is required' }),
  completesCards: Joi.boolean(),
  requireDueDate: Joi.boolean(),
  beforeListId: nullableObjectId,
  afterListId: nullableObjectId
});
const updateList = Joi.object({
  name: Joi.string().trim().min(1).max(80),
  completesCards: Joi.boolean(),
  requireDueDate: Joi.boolean()
}).min(1);
const moveList = Joi.object({ beforeListId: nullableObjectId, afterListId: nullableObjectId });

const createCard = Joi.object({
  title: title.required().messages({ 'any.required': 'Title is required' }),
  description,
  assignees: Joi.array().items(objectId).max(50),
  labels: Joi.array().items(objectId).max(30),
  startDate: Joi.date().iso().allow(null),
  deadline: Joi.date().iso().allow(null),
  links: Joi.array().items(Joi.object({ url: url.required(), title: Joi.string().trim().max(200).allow('') })).max(20),
  recurrence
});

const updateCard = Joi.object({
  title,
  description,
  assignees: Joi.array().items(objectId).max(50),
  labels: Joi.array().items(objectId).max(30),
  startDate: Joi.date().iso().allow(null),
  deadline: Joi.date().iso().allow(null),
  recurrence,
  expectedUpdatedAt: Joi.date().iso()
}).min(1);

const moveCard = Joi.object({
  listId: objectId.required(),
  boardId: objectId,
  beforeCardId: nullableObjectId,
  afterCardId: nullableObjectId,
  deadline: Joi.date().iso().allow(null),
  addMissingMembers: Joi.boolean(),
  expectedUpdatedAt: Joi.date().iso()
});

const checklist = Joi.object({ title: Joi.string().trim().min(1).max(120).required() });
const checklistItem = Joi.object({ text: Joi.string().trim().min(1).max(500).required() });
const updateChecklistItem = Joi.object({
  text: Joi.string().trim().min(1).max(500),
  done: Joi.boolean(),
  move: Joi.string().valid('up', 'down')
}).min(1);

const addLink = Joi.object({ url: url.required(), title: Joi.string().trim().max(200).allow('') });
const updateLink = Joi.object({ url, title: Joi.string().trim().max(200).allow('') }).min(1);

const comment = Joi.object({ body: Joi.string().trim().min(1).max(5000).required().messages({ 'string.empty': 'Write a comment first' }) });

module.exports = {
  createBoard, updateBoard, addMember, updateMember, createLabel, updateLabel,
  createList, updateList, moveList,
  createCard, updateCard, moveCard,
  checklist, checklistItem, updateChecklistItem, addLink, updateLink, comment
};
