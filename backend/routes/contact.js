const express = require('express');
const router = express.Router();
const { sendEmail } = require('../utils/emailService');
const Lead = require('../models/Lead');

const CONTACT_RECIPIENT =
  process.env.CONTACT_RECIPIENT_EMAIL || 'raghavendrakrishnaprasad09@gmail.com';

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

// Split "First Last" → { firstName, lastName }. Fallback "—" if only one word
// (Lead.lastName is required by the schema).
const splitName = (fullName) => {
  const parts = String(fullName).trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: '—' };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' ')
  };
};

router.post('/', async (req, res) => {
  const { name = '', email = '', company = '', message = '' } = req.body || {};
  const trimmedName = String(name).trim();
  const trimmedEmail = String(email).trim();
  const trimmedCompany = String(company).trim();
  const trimmedMessage = String(message).trim();

  if (!trimmedName || !trimmedEmail || !trimmedMessage) {
    return res.status(400).json({
      success: false,
      message: 'Please fill in all required fields'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email address'
    });
  }

  const { firstName, lastName } = splitName(trimmedName);

  // 1. Create Lead in the CRM (admin panel)
  let lead;
  try {
    lead = await Lead.create({
      firstName,
      lastName,
      email: trimmedEmail.toLowerCase(),
      company: trimmedCompany || 'Not provided',
      source: 'website',
      sourceDetails: 'Contact form (flaretechnologies.com)',
      requirements: trimmedMessage,
      stage: 'new',
      priority: 'medium',
      activities: [
        {
          type: 'note',
          description: `Submitted contact form: "${trimmedMessage}"`
        }
      ]
    });
  } catch (leadErr) {
    console.error('Failed to create lead from contact form:', leadErr);
    // Don't fail the request — continue to email so the message still reaches sales.
  }

  // 2. Send notification email to sales recipient
  const safeName = escapeHtml(trimmedName);
  const safeEmail = escapeHtml(trimmedEmail);
  const safeCompany = escapeHtml(trimmedCompany) || 'Not provided';
  const safeMessage = escapeHtml(trimmedMessage).replace(/\n/g, '<br>');
  const leadLink = lead && process.env.FRONTEND_URL
    ? `${process.env.FRONTEND_URL.split(',')[0].trim()}/admin/leads/${lead._id}`
    : null;

  const html = `
    <!DOCTYPE html>
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #263F80, #7c3aed); color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h2 style="margin: 0;">New Contact Form Submission</h2>
          <p style="margin: 5px 0 0; opacity: 0.9;">Flare Technologies Website</p>
        </div>
        <div style="background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 8px 8px;">
          <p><strong>Name:</strong> ${safeName}</p>
          <p><strong>Email:</strong> <a href="mailto:${safeEmail}">${safeEmail}</a></p>
          <p><strong>Company:</strong> ${safeCompany}</p>
          <p><strong>Message:</strong></p>
          <div style="padding: 12px; background: white; border-radius: 4px; border: 1px solid #e0e0e0;">${safeMessage}</div>
          ${leadLink ? `<p style="margin-top: 20px;"><a href="${leadLink}" style="background: #263F80; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">View Lead in CRM</a></p>` : ''}
          <p style="margin-top: 20px; font-size: 12px; color: #666;">Received on: ${new Date().toLocaleString()}</p>
        </div>
      </div>
    </body>
    </html>
  `;

  const emailResult = await sendEmail({
    to: CONTACT_RECIPIENT,
    subject: `New Contact Form Submission from ${trimmedName}`,
    html,
    replyTo: trimmedEmail
  });

  // Succeed if either Lead OR email worked — the message reached us somehow.
  if (lead || emailResult.success) {
    return res.json({
      success: true,
      message: 'Thank you for your message. We will get back to you soon!'
    });
  }

  return res.status(500).json({
    success: false,
    message:
      'Failed to send message. Please try again later or contact us directly at info@flaretechnologies.com'
  });
});

module.exports = router;
