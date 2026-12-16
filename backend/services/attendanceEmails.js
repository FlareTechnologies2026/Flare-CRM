// Attendance emails. Each is tried once, after the change is saved: a failure is logged (ids only) and never undoes or delays
// the change, and the request stays visible in the CRM. Importing this file has no side effects.
const User = require('../models/User');
const { sendEmail, escapeHtml: esc, wrapInLayout, appBaseUrl } = require('../utils/emailService');

// Mutable on purpose so tests can swap the sender.
const deps = { send: sendEmail };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (key) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const name = (u) => `${(u && u.firstName) || ''} ${(u && u.lastName) || ''}`.trim() || 'A team member';
const WHAT = { wfh: 'work from home', correction: 'attendance correction' };

const isPerson = { isActive: true, isServiceAccount: { $ne: true } };
const TD = 'padding: 8px; border: 1px solid #ddd;';

// rows: [label, value]. Everything typed by a person is escaped in the HTML, and line breaks never reach the subject.
function render({ subject, title, intro, rows, button, tab }) {
  const link = `${appBaseUrl()}/attendance${tab ? `?tab=${tab}` : ''}`;
  const kept = rows.filter(([, value]) => value);
  const html = wrapInLayout(`
    <h2>${esc(title)}</h2>
    <p>${esc(intro)}</p>
    <table style="width: 100%; border-collapse: collapse;">${kept.map(([label, value]) => `<tr><td style="${TD} width: 30%;"><strong>${esc(label)}</strong></td><td style="${TD}">${esc(value)}</td></tr>`).join('')}</table>
    <p style="margin-top: 20px;"><a href="${esc(link)}" style="background-color: #0a1f3f; color: #edbc5c; padding: 10px 20px; text-decoration: none; border-radius: 5px;">${esc(button)}</a></p>
  `);
  const text = [title, '', intro, '', ...kept.map(([label, value]) => `${label}: ${value}`), '', `${button}: ${link}`].join('\n');
  return { subject: subject.replace(/[\r\n]+/g, ' '), html, text };
}

const requestRows = (r) => [
  ['Date', day(r.date)],
  ['Check-in', r.checkInAt && clock.format(r.checkInAt)],
  ['Check-out', r.checkOutAt && clock.format(r.checkOutAt)]
];

async function sendAll(people, mail, event, id) {
  const seen = new Set();
  for (const person of people) {
    const to = String(person.email || '').trim().toLowerCase();
    if (!to || seen.has(to)) continue;
    seen.add(to);
    try {
      const result = await deps.send({ to, ...mail });
      if (result && result.success === false) throw new Error('send failed');
    } catch (err) {
      console.error('[attendance-emails] Send failed:', event, String(id), 'to user', String(person._id)); // no personal data
    }
  }
}

// A new request: everyone who can decide it.
async function requestSubmitted(request) {
  const [who, approvers] = await Promise.all([
    User.findById(request.user).select('firstName lastName').lean(),
    User.find({ ...isPerson, _id: { $ne: request.user }, $or: [{ role: 'superadmin' }, { permissions: 'attendance.manage' }] }).select('email').lean()
  ]);
  await sendAll(approvers, render({
    subject: `Attendance request to review: ${name(who)} (${WHAT[request.type]})`,
    title: 'An attendance request needs your decision',
    intro: `${name(who)} has sent a request: ${WHAT[request.type]}. Please approve or reject it in the CRM.`,
    rows: [...requestRows(request), ['Reason given', request.reason]],
    button: 'Review request',
    tab: 'team'
  }), 'submitted', request._id);
}

// A decision: the person who asked.
async function requestDecided(request) {
  const approved = request.status === 'Approved';
  const [who, reviewer] = await Promise.all([
    User.findOne({ ...isPerson, _id: request.user }).select('email').lean(),
    User.findById(request.reviewedBy).select('firstName lastName').lean()
  ]);
  if (!who) return;
  const outcome = approved ? 'approved' : 'not approved';
  await sendAll([who], render({
    subject: `Your ${WHAT[request.type]} request was ${outcome}`,
    title: `Your request was ${outcome}`,
    intro: `${name(reviewer)} ${approved ? 'approved' : 'did not approve'} your ${WHAT[request.type]} request.`,
    rows: [...requestRows(request), ['Comment', request.reviewComment]],
    button: 'Open attendance',
    tab: 'requests'
  }), approved ? 'approved' : 'rejected', request._id);
}

// A WFH day was declared, or a declared one was removed: the people it covers. Remote staff are left out of a day for
// everyone, because nothing changes for them.
async function wfhDay(declaration, { removed = false } = {}) {
  const covered = declaration.scope === 'all'
    ? { permissions: 'attendance.mark', role: { $ne: 'superadmin' }, workMode: { $ne: 'remote' } }
    : { _id: { $in: declaration.users } };
  const people = await User.find({ $and: [isPerson, covered] }).select('email').lean();
  const date = day(declaration.date);
  await sendAll(people, removed ? render({
    subject: `${date} is no longer a work-from-home day`,
    title: 'A work-from-home day was cancelled',
    intro: `${date} is no longer a work-from-home day for you. Please work as usual on that day.`,
    rows: [['Date', date], ['Reason', declaration.deleteReason]],
    button: 'Open attendance'
  }) : render({
    subject: `Work from home on ${date}`,
    title: `Work from home on ${date}`,
    intro: `${date} is a work-from-home day for you. Please still check in and check out; your location is not checked on that day.`,
    rows: [['Date', date], ['Reason', declaration.reason]],
    button: 'Open attendance'
  }), removed ? 'wfh_removed' : 'wfh_declared', declaration._id);
}

// Fire and forget for request handlers: the response never waits for email.
const inBackground = (promise, id) => { promise.catch(() => console.error('[attendance-emails] Could not prepare the emails for', String(id))); };

module.exports = { deps, requestSubmitted, requestDecided, wfhDay, inBackground };
