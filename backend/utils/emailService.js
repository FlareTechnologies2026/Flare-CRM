const fs = require('fs');
const EmailTemplate = require('../models/EmailTemplate');
const Settings = require('../models/Settings');
const ses = require('./sesSender');

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stripCrlf = (v) => String(v ?? "").replace(/[\r\n]+/g, " ");

// The CRM is served under /admin (see server.js)
const appBaseUrl = () => {
  const raw = process.env.APP_URL || (process.env.FRONTEND_URL || '').split(',')[0] || '';
  return `${raw.trim().replace(/\/$/, '')}/admin`;
};

const leadSummaryTable = (lead) => `
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Company</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(lead.company)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Contact</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(lead.fullName)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Email</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(lead.email)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Source</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(lead.source)}</td></tr>
        </table>`;

const leadButton = (id) => `
        <p style="margin-top: 20px;">
          <a href="${appBaseUrl()}/leads/${escapeHtml(id)}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">View Lead</a>
        </p>`;

// Send email (Amazon SES). Never throws; without SES settings it returns an error and makes no network call.
let warnedUnconfigured = false;
const sendEmail = async (options) => {
  if (!ses.isConfigured()) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true; // once per process, so logs are not flooded
      console.warn('Email not sent: email sending is not configured (SES_REGION / SES_CONFIGURATION_SET).');
    }
    return { success: false, error: 'Email sending is not configured (SES_REGION / SES_CONFIGURATION_SET)' };
  }
  try {
    const payload = {
      from: options.from || `${process.env.FROM_NAME} <${process.env.FROM_EMAIL}>`,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text
    };

    if (options.attachments) {
      payload.attachments = options.attachments.map(a => ({
        filename: a.filename,
        content: a.path ? fs.readFileSync(a.path) : a.content,
        ...(a.contentType ? { contentType: a.contentType } : {})
      }));
    }
    if (options.cc) payload.cc = options.cc;
    if (options.bcc) payload.bcc = options.bcc;
    if (options.replyTo) payload.replyTo = options.replyTo;

    const { id } = await ses.sendOne(payload);
    return { success: true, messageId: id };
  } catch (error) {
    // The classified message is truncated and never contains the email body or credentials.
    const { message } = ses.classifySesError(error, options);
    console.error('Email send error:', message);
    return { success: false, error: message };
  }
};

// Send email using template
const sendTemplateEmail = async (templateSlug, to, data, options = {}) => {
  try {
    const template = await EmailTemplate.findOne({ slug: templateSlug, isActive: true });

    if (!template) {
      throw new Error(`Email template '${templateSlug}' not found`);
    }

    const { subject, body } = template.render(data);

    return await sendEmail({
      to,
      subject,
      html: wrapInLayout(body),
      text: stripHtml(body),
      ...options
    });
  } catch (error) {
    console.error('Template email error:', error);
    return { success: false, error: error.message };
  }
};

// Email templates for common actions
const emailTemplates = {
  // Lead notifications
  leadAssigned: async (lead, assignedUser) => {
    return await sendEmail({
      to: assignedUser.email,
      subject: `New Lead Assigned: ${stripCrlf(lead.company)}`,
      html: wrapInLayout(`
        <h2>New Lead Assigned to You</h2>
        <p>A lead has been assigned to you:</p>
        ${leadSummaryTable(lead)}
        ${leadButton(lead._id)}
      `)
    });
  },

  // The previous owner of a lead that has just been given to someone else
  leadUnassigned: async (lead, previousOwner, newOwnerName) => {
    return await sendEmail({
      to: previousOwner.email,
      subject: `Lead reassigned: ${stripCrlf(lead.company)}`,
      html: wrapInLayout(`
        <h2>A lead was reassigned</h2>
        <p>${escapeHtml(lead.company)} is now owned by ${escapeHtml(newOwnerName || 'someone else')}. You no longer need to follow it up.</p>
        ${leadButton(lead._id)}
      `)
    });
  },

  // A superadmin changed a lead that someone else owns
  leadChangedBySuperadmin: async (lead, owner, actorName, changes) => {
    const items = (changes || []).map((c) => `<li>${escapeHtml(c)}</li>`).join('');
    return await sendEmail({
      to: owner.email,
      subject: `Your lead was updated: ${stripCrlf(lead.company)}`,
      html: wrapInLayout(`
        <h2>Your lead was updated</h2>
        <p>${escapeHtml(actorName || 'A superadmin')} changed ${escapeHtml(lead.company)}:</p>
        <ul>${items}</ul>
        ${leadButton(lead._id)}
      `)
    });
  },

  // CSV import: one summary per owner instead of one email per lead
  leadsImported: async (owner, count) => {
    return await sendEmail({
      to: owner.email,
      subject: `${count} lead${count === 1 ? ' was' : 's were'} imported and assigned to you`,
      html: wrapInLayout(`
        <h2>Leads imported</h2>
        <p>${Number(count)} lead${count === 1 ? ' was' : 's were'} imported and assigned to you.</p>
        <p style="margin-top: 20px;"><a href="${appBaseUrl()}/leads" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Open leads</a></p>
      `)
    });
  },

  // Quote notifications
  quoteSent: async (quote, client, overrides = {}) => {
    const primaryContact = client.primaryContact || client.contacts[0];
    const defaultMessage = 'Thank you for your interest in our services. Please find attached our quote for your review.';
    const bodyMessage = overrides.message || defaultMessage;
    return await sendEmail({
      to: primaryContact.email,
      subject: overrides.subject || `Quote ${quote.quoteNumber} from Flare Technologies`,
      html: wrapInLayout(`
        <h2>Quote for Your Review</h2>
        <p>Dear ${primaryContact.firstName},</p>
        <p>${bodyMessage}</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Quote Number</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${quote.quoteNumber}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Title</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${quote.title}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Total Amount</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${quote.currency} ${quote.totalAmount.toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Valid Until</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(quote.validUntil).toLocaleDateString()}</td></tr>
        </table>
        <p>If you have any questions, please don't hesitate to reach out.</p>
      `),
      attachments: overrides.attachmentPath ? [{
        filename: overrides.attachmentName || `${quote.quoteNumber}.pdf`,
        path: overrides.attachmentPath
      }] : undefined
    });
  },

  // Invoice notifications
  invoiceSent: async (invoice, client) => {
    const primaryContact = client.primaryContact || client.contacts[0];
    return await sendEmail({
      to: primaryContact.email,
      subject: `Invoice ${invoice.invoiceNumber} from Flare Technologies`,
      html: wrapInLayout(`
        <h2>Invoice for Payment</h2>
        <p>Dear ${primaryContact.firstName},</p>
        <p>Please find below the details of your invoice:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Invoice Number</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.invoiceNumber}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Amount Due</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.currency} ${invoice.balanceDue.toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Due Date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(invoice.dueDate).toLocaleDateString()}</td></tr>
        </table>
        <p>Please ensure payment is made by the due date.</p>
      `)
    });
  },

  // Payment received
  paymentReceived: async (invoice, payment, client) => {
    const primaryContact = client.primaryContact || client.contacts[0];
    return await sendEmail({
      to: primaryContact.email,
      subject: `Payment Received - Invoice ${invoice.invoiceNumber}`,
      html: wrapInLayout(`
        <h2>Payment Confirmation</h2>
        <p>Dear ${primaryContact.firstName},</p>
        <p>Thank you! We have received your payment.</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Invoice Number</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.invoiceNumber}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Amount Paid</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.currency} ${payment.amount.toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Payment Method</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${payment.method.replace('_', ' ')}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Balance Due</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.currency} ${invoice.balanceDue.toLocaleString()}</td></tr>
        </table>
      `)
    });
  },

  // Overdue reminder
  invoiceOverdue: async (invoice, client) => {
    const primaryContact = client.primaryContact || client.contacts[0];
    return await sendEmail({
      to: primaryContact.email,
      subject: `Overdue Invoice Reminder - ${invoice.invoiceNumber}`,
      html: wrapInLayout(`
        <h2 style="color: #dc3545;">Payment Overdue</h2>
        <p>Dear ${primaryContact.firstName},</p>
        <p>This is a friendly reminder that the following invoice is now overdue:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Invoice Number</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.invoiceNumber}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Amount Due</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.currency} ${invoice.balanceDue.toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Due Date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(invoice.dueDate).toLocaleDateString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Days Overdue</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${invoice.daysOverdue} days</td></tr>
        </table>
        <p>Please process the payment at your earliest convenience.</p>
      `)
    });
  },

  cardAssigned: async (card, assignedUser, assignedByUser) => {
    const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const boardName = card.board?.name || '—';
    const listName = card.list?.name || '—';
    const boardId = card.board?._id || card.board;
    const deadline = card.deadline
      ? new Date(card.deadline).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : 'No due date set';
    const assignedByName = assignedByUser
      ? `${assignedByUser.firstName} ${assignedByUser.lastName}`
      : '—';
    return await sendEmail({
      to: assignedUser.email,
      subject: `New Card Assigned: ${card.title}`,
      html: wrapInLayout(`
        <h2>New Card Assigned to You</h2>
        <p>A card has been assigned to you:</p>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Card title</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${esc(card.title)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Description</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${esc(card.description) || '—'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Board</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${esc(boardName)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>List</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${esc(listName)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Due date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${deadline}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Assigned By</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${assignedByName}</td></tr>
        </table>
        <p style="margin-top: 20px;">
          <a href="${process.env.FRONTEND_URL}/boards/${boardId}/cards/${card._id}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">View card</a>
        </p>
      `)
    });
  },

  expenseLoggedAdmin: async (expense, recipientEmail) => {
    const paidByName = expense.paidBy
      ? `${expense.paidBy.firstName} ${expense.paidBy.lastName}`
      : '—';
    const attachments = expense.receipt?.data
      ? [{
          filename: expense.receipt.filename || 'receipt',
          content: expense.receipt.data,
          contentType: expense.receipt.contentType
        }]
      : undefined;
    return await sendEmail({
      to: recipientEmail,
      subject: `New Expense Logged: ${expense.description}`,
      html: wrapInLayout(`
        <h2>New Expense Logged</h2>
        <p>An expense has been recorded in the CRM:</p>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Description</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.description}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Amount</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${Number(expense.amount).toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Category</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.category}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Paid By</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${paidByName}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Remarks</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.remarks || 'None'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(expense.date).toLocaleDateString()}</td></tr>
        </table>
      `),
      attachments
    });
  },

  leaveApplied: async (leave, admin) => {
    const applicant = leave.user
      ? `${leave.user.firstName} ${leave.user.lastName}`
      : '—';
    const startDate = new Date(leave.startDate).toLocaleDateString();
    const endDate = new Date(leave.endDate).toLocaleDateString();
    const dateRange = startDate === endDate ? startDate : `${startDate} – ${endDate}`;
    const dayLabel = leave.days === 1 ? '1 day' : `${leave.days} days`;
    const expiresAt = new Date(new Date(leave.createdAt).getTime() + 24 * 60 * 60 * 1000)
      .toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return await sendEmail({
      to: admin.email,
      subject: `Leave Application: ${applicant}`,
      html: wrapInLayout(`
        <h2>New Leave Application</h2>
        <p>Dear Admin,</p>
        <p>${applicant} has applied for leave.</p>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Applicant</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${applicant}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Reason</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${leave.reason || '—'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Date(s)</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${dateRange} (${dayLabel})</td></tr>
        </table>
        <p style="margin-top: 20px;">
          <a href="${process.env.FRONTEND_URL}/leave" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Review Leave</a>
        </p>
        <p>Dear Admin, please accept/reject leave before expiry. This request expires at ${expiresAt}.</p>
      `)
    });
  },

  expenseCycleConsolidated: async (employeeUser, expenses, cycleLabel) => {
    const recipient = await Settings.getValue('expense_notification_recipient', '');
    if (!recipient) {
      return { success: false, error: 'No expense_notification_recipient configured' };
    }
    const total = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const rows = expenses.map((e) => {
      const date = e.date ? new Date(e.date).toLocaleDateString() : '—';
      const amount = Number(e.amount || 0).toLocaleString();
      return `<tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${date}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${e.description || '—'}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: right;">${amount}</td>
      </tr>`;
    }).join('');
    const employeeName = `${employeeUser.firstName} ${employeeUser.lastName}`;
    return await sendEmail({
      to: recipient,
      subject: `Expense Summary: ${cycleLabel}`,
      html: wrapInLayout(`
        <h2>Expenses — ${cycleLabel}</h2>
        <p>Expense summary for ${employeeName}:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr>
            <td style="padding: 8px; border: 1px solid #ddd;"><strong>Date</strong></td>
            <td style="padding: 8px; border: 1px solid #ddd;"><strong>Description</strong></td>
            <td style="padding: 8px; border: 1px solid #ddd; text-align: right;"><strong>Amount</strong></td>
          </tr>
          ${rows}
          <tr>
            <td style="padding: 8px; border: 1px solid #ddd;" colspan="2"><strong>Total</strong></td>
            <td style="padding: 8px; border: 1px solid #ddd; text-align: right;"><strong>${total.toLocaleString()}</strong></td>
          </tr>
        </table>
      `)
    });
  },

  expenseLoggedConfirmation: async (expense) => {
    const paidByName = expense.paidBy
      ? `${expense.paidBy.firstName} ${expense.paidBy.lastName}`
      : '—';
    return await sendEmail({
      to: expense.paidBy.email,
      subject: `Your Expense Has Been Logged: ${expense.description}`,
      html: wrapInLayout(`
        <h2>Expense Confirmation</h2>
        <p>Your expense has been logged successfully.</p>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Description</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.description}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Amount</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${Number(expense.amount).toLocaleString()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Category</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.category}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Paid By</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${paidByName}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Remarks</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${expense.remarks || 'None'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(expense.date).toLocaleDateString()}</td></tr>
        </table>
      `)
    });
  }
};

// Wrap content in email layout
function wrapInLayout(content) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="background-color: #0a1f3f; padding: 20px; text-align: center; margin-bottom: 20px;">
        <h1 style="color: #edbc5c; margin: 0;">Flare Technologies</h1>
        <p style="color: #ffffff; margin: 5px 0 0;">IT Services Excellence</p>
      </div>
      <div style="padding: 20px;">
        ${content}
      </div>
      <div style="background-color: #f5f5f5; padding: 20px; text-align: center; margin-top: 20px; font-size: 12px; color: #666;">
        <p style="margin: 0;">&copy; ${new Date().getFullYear()} Flare Technologies. All rights reserved.</p>
        <p style="margin: 5px 0 0;">This is an automated message. Please do not reply directly to this email.</p>
      </div>
    </body>
    </html>
  `;
}

// Strip HTML for text version
function stripHtml(html) {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

module.exports = {
  escapeHtml,
  wrapInLayout,
  appBaseUrl,
  sendEmail,
  sendTemplateEmail,
  emailTemplates
};
