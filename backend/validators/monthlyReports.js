const Joi = require('joi');
const { monthKey } = require('./kpi');

// GET /api/monthly-reports?month=YYYY-MM&kind=client|employee
const listQuery = Joi.object({ month: monthKey, kind: Joi.string().valid('client', 'employee') });
// GET /api/monthly-reports/:id/pdf?disposition=inline (preview in the browser) | attachment (download, the default)
const pdfQuery = Joi.object({ disposition: Joi.string().valid('inline', 'attachment') });
// POST /api/monthly-reports/:id/send takes no input: the recipient is always the client's primary contact (or the employee)
const send = Joi.object({});

module.exports = { listQuery, pdfQuery, send };
