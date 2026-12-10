const Joi = require('joi');
const { sanitizeBroadcastHtml, htmlToText } = require('../utils/broadcastEmail');
const { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES } = require('../utils/broadcastAttachments');
const { BROADCAST_SENDERS } = require('../utils/broadcastSenders');

const text = (label, max) =>
  Joi.string().trim().min(1).max(max).required().messages({
    'any.required': `${label} is required`,
    'string.empty': `${label} is required`,
    'string.base': `${label} is required`,
    'string.max': `${label} must be at most ${max} characters`
  });

// Editor HTML is sanitised here, so nothing unsanitised ever reaches the database or an email.
const content = Joi.string()
  .max(200_000)
  .required()
  .custom((html, helpers) => {
    const clean = sanitizeBroadcastHtml(html);
    return htmlToText(clean).length > 0 ? clean : helpers.error('any.invalid');
  })
  .messages({
    'any.required': 'Email content is required',
    'string.empty': 'Email content is required',
    'string.base': 'Email content is required',
    'any.invalid': 'Email content is required',
    'string.max': 'Email content is too long'
  });

const scheduledAt = Joi.date().iso().allow(null).messages({ 'date.format': 'Enter a valid date and time', 'date.base': 'Enter a valid date and time' });

// An attachment is either an already-saved one to keep ({id}) or a new upload ({filename, data: base64}).
// Only shape and size are checked here; type/content checks happen in the service, which has the bytes decoded.
const MAX_BASE64_CHARS = Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 8;
const attachments = Joi.array()
  .items(
    Joi.object({ id: Joi.string().hex().length(24).required() }),
    Joi.object({
      filename: Joi.string().min(1).max(300).required(),
      data: Joi.string().min(1).max(MAX_BASE64_CHARS).required().messages({ 'string.max': 'Each file must be 400 KB or smaller' })
    })
  )
  .max(MAX_ATTACHMENTS)
  .messages({ 'array.max': `You can attach up to ${MAX_ATTACHMENTS} files` });

// Sender and recipients. The server re-validates all of it (allowlist, 10-address limit, record existence) in the
// service; this only checks shape. Unknown/arbitrary sender addresses are rejected here and again there.
const senderEmail = Joi.string().trim().lowercase().valid(...BROADCAST_SENDERS).allow(null).messages({
  'any.only': 'Choose one of the approved sender addresses'
});
const manualEmails = Joi.array().items(Joi.string().trim().max(254)).max(50);
const recordIds = Joi.array().items(Joi.string().hex().length(24)).max(20000);
// Contacts imported from a CSV file. The service normalises, de-duplicates and re-checks every address.
const importedContacts = Joi.array()
  .items(Joi.object({ email: Joi.string().trim().max(254).required(), name: Joi.string().trim().max(200).allow('') }))
  .max(5000)
  .messages({ 'array.max': 'You can import up to 5,000 contacts from a file' });

const createBroadcast = Joi.object({
  senderEmail,
  manualEmails,
  leadIds: recordIds,
  investorIds: recordIds,
  importedContacts,
  subject: text('Subject', 300),
  preview: text('Preview', 300),
  content,
  scheduledAt,
  attachments
});

const updateBroadcast = Joi.object({
  senderEmail,
  manualEmails,
  leadIds: recordIds,
  investorIds: recordIds,
  importedContacts,
  subject: text('Subject', 300),
  preview: text('Preview', 300),
  content,
  scheduledAt,
  attachments
}).fork(['subject', 'preview', 'content'], (s) => s.optional()).min(1);

// Live recipient count in the wizard. Same shapes as above; nothing is stored.
const previewRecipients = Joi.object({ manualEmails, leadIds: recordIds, investorIds: recordIds, importedContacts });

module.exports = { createBroadcast, updateBroadcast, previewRecipients };
