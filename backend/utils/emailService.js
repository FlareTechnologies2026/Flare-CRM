const nodemailer = require('nodemailer');
const EmailTemplate = require('../models/EmailTemplate');

// Create transporter
const createTransporter = () => {
  return nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: process.env.SMTP_PORT == 465,
  family: 4,   // Railway lacks reliable outbound IPv6 — force IPv4 to smtp.gmail.com
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});
};

// Send email
const sendEmail = async (options) => {
  const transporter = createTransporter();

  const mailOptions = {
    from: `${process.env.FROM_NAME} <${process.env.FROM_EMAIL}>`,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text
  };

  if (options.attachments) {
    mailOptions.attachments = options.attachments;
  }

  if (options.cc) {
    mailOptions.cc = options.cc;
  }

  if (options.bcc) {
    mailOptions.bcc = options.bcc;
  }

  if (options.replyTo) {
    mailOptions.replyTo = options.replyTo;
  }

  try {
    const info = await transporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Email send error:', error);
    return { success: false, error: error.message };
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
      subject: `New Lead Assigned: ${lead.company}`,
      html: wrapInLayout(`
        <h2>New Lead Assigned to You</h2>
        <p>A new lead has been assigned to you:</p>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Company</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${lead.company}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Contact</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${lead.fullName}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Email</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${lead.email}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Source</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${lead.source}</td></tr>
        </table>
        <p style="margin-top: 20px;">
          <a href="${process.env.FRONTEND_URL}/leads/${lead._id}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">View Lead</a>
        </p>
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
    const projectName = card.project?.name || '—';
    const projectId = card.project?._id || card.project;
    const deadline = card.deadline
      ? new Date(card.deadline).toLocaleDateString()
      : 'No deadline set';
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
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Card title</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${card.title}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Description</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${card.description || '—'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Project</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${projectName}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Deadline</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${deadline}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Assigned By</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${assignedByName}</td></tr>
        </table>
        <p style="margin-top: 20px;">
          <a href="${process.env.FRONTEND_URL}/projects/${projectId}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">View Project</a>
        </p>
      `)
    });
  },

  expenseLoggedAdmin: async (expense, recipientEmail) => {
    const paidByName = expense.paidBy
      ? `${expense.paidBy.firstName} ${expense.paidBy.lastName}`
      : '—';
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
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Date</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date(expense.date).toLocaleDateString()}</td></tr>
        </table>
      `)
    });
  },

  expenseLoggedConfirmation: async (expense) => {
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
  sendEmail,
  sendTemplateEmail,
  emailTemplates
};
