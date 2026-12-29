const Joi = require('joi');

const objectId = Joi.string().hex().length(24);

// Shape only. The service re-reads every Lead / Investor / Client contact / User from the database, so a client
// can't make up emails for people in the CRM; only manual participants use the text supplied here.
const externalParticipant = Joi.object({
  sourceType: Joi.string().valid('lead', 'investor', 'client_contact', 'manual').required(),
  id: objectId.when('sourceType', { is: Joi.valid('lead', 'investor'), then: Joi.required(), otherwise: Joi.optional() }),
  client: objectId.when('sourceType', { is: 'client_contact', then: Joi.required(), otherwise: Joi.optional() }),
  contact: objectId.when('sourceType', { is: 'client_contact', then: Joi.required(), otherwise: Joi.optional() }),
  name: Joi.string().trim().max(120).allow(''),
  email: Joi.string().trim().max(254).when('sourceType', { is: 'manual', then: Joi.required(), otherwise: Joi.optional() })
});

// The month and day views. The service checks the dates itself; `user` narrows the view to one person's meetings.
const viewQuery = Joi.object({
  year: Joi.any(),
  month: Joi.any(),
  date: Joi.any(),
  tz: Joi.any(),
  user: objectId.allow('').messages({ '*': 'Choose a valid person' }),
  users: Joi.string().pattern(/^[a-f0-9]{24}(,[a-f0-9]{24}){0,49}$/).allow('').messages({ '*': 'Choose valid people' })
});

const peopleQuery = Joi.object({ date: Joi.string().pattern(/^20\d{2}-\d{2}-\d{2}$/).messages({ '*': 'Choose a valid date' }) });

const createMeeting = Joi.object({
  title: Joi.string().trim().min(1).max(200).required().messages({ 'any.required': 'Event title is required', 'string.empty': 'Event title is required' }),
  startTime: Joi.date().iso().required().messages({ 'any.required': 'Start time is required', 'date.base': 'Enter a valid start time', 'date.format': 'Enter a valid start time' }),
  endTime: Joi.date().iso().required().messages({ 'any.required': 'End time is required', 'date.base': 'Enter a valid end time', 'date.format': 'Enter a valid end time' }),
  timezone: Joi.string().max(64).required(),
  meetingLink: Joi.string().max(300).allow('', null),
  meetingRoomName: Joi.string().max(100).allow('', null),
  internalParticipants: Joi.array().items(Joi.object({ user: objectId.required() })).max(50),
  externalParticipants: Joi.array().items(externalParticipant).max(50),
  lead: objectId.allow(null, ''),
  investor: objectId.allow(null, ''),
  client: objectId.allow(null, ''),
  project: Joi.any().strip(), // the Projects feature is gone; old clients may still send it
  board: objectId.allow(null, '')
});

// Every field optional; only what is sent changes. Participant lists REPLACE the stored list for that group.
const updateMeeting = Joi.object({
  title: Joi.string().trim().min(1).max(200).messages({ 'string.empty': 'Event title is required' }),
  startTime: Joi.date().iso().messages({ 'date.base': 'Enter a valid start time', 'date.format': 'Enter a valid start time' }),
  endTime: Joi.date().iso().messages({ 'date.base': 'Enter a valid end time', 'date.format': 'Enter a valid end time' }),
  timezone: Joi.string().max(64),
  meetingLink: Joi.string().max(300).allow('', null),
  meetingRoomName: Joi.string().max(100).allow('', null),
  internalParticipants: Joi.array().items(Joi.object({ user: objectId.required() })).max(50),
  externalParticipants: Joi.array().items(externalParticipant).max(50),
  lead: objectId.allow(null, ''),
  investor: objectId.allow(null, ''),
  client: objectId.allow(null, ''),
  project: Joi.any().strip(), // the Projects feature is gone; old clients may still send it
  board: objectId.allow(null, '')
}).min(1);

module.exports = { viewQuery, peopleQuery, createMeeting, updateMeeting };
