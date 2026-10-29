// Email content for the Leaves module. Pure functions (no sending, no database). Everything user-supplied goes through
// escapeHtml; dates are IST calendar dates; the link goes to the Leave page of the CRM.
const { escapeHtml: esc, wrapInLayout, appBaseUrl } = require('./emailService');
const { storedDateToKey } = require('./istDate');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (key) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const name = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'a team member' : 'a team member');
const stripCrlf = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ');
const TYPE = { monthly_paid: 'regular leave', longer: 'longer leave' };

const TD = 'padding: 8px; border: 1px solid #ddd;';
const row = (label, value) => `<tr><td style="${TD} width: 30%;"><strong>${esc(label)}</strong></td><td style="${TD}">${value}</td></tr>`;

function dateRange(leave) {
  const a = storedDateToKey(leave.startDate);
  const b = storedDateToKey(leave.endDate);
  const days = `${leave.days} working ${leave.days === 1 ? 'day' : 'days'}`;
  return `${a === b ? day(a) : `${day(a)} to ${day(b)}`} (${days})`;
}

// What each (event, audience) says. `who` is the applicant's name; `actor` the person who acted (reviewer, canceller).
const COPY = {
  submitted: {
    applicant: (c) => ({
      subject: `We received your ${c.type} request`,
      title: 'Your leave request was received',
      intro: c.leave.leaveType === 'longer'
        ? 'Your longer leave application has been sent to the CEO and the administrators. It stays pending until an administrator decides it in the CRM.'
        : 'Your regular leave request is waiting for an administrator to review it. You will get an email when it is decided.',
      status: 'Pending'
    }),
    reviewer: (c) => ({
      subject: `Leave request to review: ${c.who} (${c.type})`,
      title: 'A leave request needs your decision',
      intro: `${c.who} has asked for ${c.type}. Please approve or reject it in the CRM.`,
      status: 'Pending', button: 'Review request', showReason: true
    }),
    ceo: (c) => ({
      subject: `Longer leave application: ${c.who}`,
      title: 'Longer leave application awaiting a decision',
      intro: `${c.who} has submitted a longer leave application. This email is a notification only; it is not an approval. The request stays pending until an authorised administrator decides it in the CRM.`,
      status: 'Pending, awaiting a decision', button: 'Open in the CRM', showReason: true
    })
  },
  approved: {
    applicant: (c) => ({ subject: `Your ${c.type} was approved`, title: 'Your leave was approved', intro: `${c.actor} approved your ${c.type} request.`, status: 'Approved', showComment: true }),
    ceo: (c) => ({ subject: `Longer leave approved: ${c.who}`, title: 'Longer leave approved', intro: `${c.actor} approved the longer leave application from ${c.who}. For your information.`, status: 'Approved', showComment: true })
  },
  rejected: {
    applicant: (c) => ({ subject: `Your ${c.type} was not approved`, title: 'Your leave was not approved', intro: `${c.actor} did not approve your ${c.type} request.`, status: 'Rejected', showComment: true, button: 'Open in the CRM' }),
    ceo: (c) => ({ subject: `Longer leave not approved: ${c.who}`, title: 'Longer leave not approved', intro: `${c.actor} rejected the longer leave application from ${c.who}. For your information.`, status: 'Rejected', showComment: true })
  },
  cancelled: {
    applicant: (c) => ({ subject: `Your ${c.type} request was cancelled`, title: 'Your leave request was cancelled', intro: `You cancelled your ${c.type} request. The days are available again.`, status: 'Cancelled' }),
    reviewer: (c) => ({ subject: `Leave request cancelled: ${c.who}`, title: 'A leave request was cancelled', intro: `${c.who} cancelled their ${c.type} request. No decision is needed.`, status: 'Cancelled', showCancel: true }),
    ceo: (c) => ({ subject: `Longer leave cancelled: ${c.who}`, title: 'Longer leave cancelled', intro: `${c.who} cancelled their longer leave application. For your information.`, status: 'Cancelled', showCancel: true })
  },
  admin_cancelled: {
    applicant: (c) => ({ subject: `Your ${c.type} was cancelled by an administrator`, title: 'Your approved leave was cancelled', intro: `${c.actor} cancelled your approved ${c.type}. Please speak to them if you have questions.`, status: 'Cancelled', showCancel: true, button: 'Open in the CRM' }),
    ceo: (c) => ({ subject: `Longer leave cancelled by an administrator: ${c.who}`, title: 'Approved longer leave cancelled', intro: `${c.actor} cancelled the approved longer leave of ${c.who}. For your information.`, status: 'Cancelled', showCancel: true })
  },
  expired: {
    applicant: (c) => ({ subject: `Your ${c.type} request expired`, title: 'Your leave request expired', intro: 'Nobody decided your request in time, so it expired. You can submit it again if you still need the leave.', status: 'Expired', button: 'Open in the CRM' }),
    ceo: (c) => ({ subject: `Longer leave expired: ${c.who}`, title: 'Longer leave application expired', intro: `The longer leave application from ${c.who} expired without a decision. For your information.`, status: 'Expired' })
  }
};

// leave: Leave with user / reviewedBy / cancelledBy populated (names only are used).
function renderLeaveEmail({ event, audience, leave }) {
  const make = COPY[event] && COPY[event][audience];
  if (!make) throw new Error(`No leave email for ${event}/${audience}`);
  const ctx = {
    leave,
    type: TYPE[leave.leaveType] || 'leave',
    who: name(leave.user),
    actor: name(event === 'cancelled' || event === 'admin_cancelled' ? leave.cancelledBy : leave.reviewedBy)
  };
  const c = make(ctx);
  const link = `${appBaseUrl()}/leave`;
  const rows = [
    row('Applicant', esc(ctx.who)),
    row('Type', esc(TYPE[leave.leaveType] ? TYPE[leave.leaveType][0].toUpperCase() + TYPE[leave.leaveType].slice(1) : 'Leave')),
    row('Dates', esc(dateRange(leave))),
    row('Status', esc(c.status))
  ];
  if (c.showReason) rows.push(row('Reason given', esc(leave.reason)));
  if (c.showComment && leave.adminComments) rows.push(row('Comment', esc(leave.adminComments)));
  if (c.showCancel && leave.cancelReason) rows.push(row('Reason', esc(leave.cancelReason)));

  const html = wrapInLayout(`
    <h2>${esc(c.title)}</h2>
    <p>${esc(c.intro)}</p>
    <table style="width: 100%; border-collapse: collapse;">${rows.join('')}</table>
    ${c.button ? `<p style="margin-top: 20px;"><a href="${esc(link)}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">${esc(c.button)}</a></p>` : ''}
  `);
  const text = [c.title, '', c.intro, '', `Applicant: ${ctx.who}`, `Dates: ${dateRange(leave)}`, `Status: ${c.status}`,
    ...(c.showReason ? [`Reason given: ${leave.reason}`] : []),
    ...(c.showComment && leave.adminComments ? [`Comment: ${leave.adminComments}`] : []),
    ...(c.showCancel && leave.cancelReason ? [`Reason: ${leave.cancelReason}`] : []),
    ...(c.button ? ['', `${c.button}: ${link}`] : [])].join('\n');
  return { subject: stripCrlf(c.subject), html, text };
}

module.exports = { renderLeaveEmail };
