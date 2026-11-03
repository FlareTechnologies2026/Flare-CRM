// The only addresses a broadcast may be sent from. Enforced on the server (validation + again at send time);
// the browser only displays this list, it never decides it. The domain must be verified in Resend.
const BROADCAST_SENDERS = [
  'ceo@flaretechnologies.in',
  'marketing@flaretechnologies.in',
  'finance@flaretechnologies.in',
  'growth.lead@flaretechnologies.in'
];

const isAllowedSender = (email) =>
  typeof email === 'string' && BROADCAST_SENDERS.includes(email.trim().toLowerCase());

module.exports = { BROADCAST_SENDERS, isAllowedSender };
