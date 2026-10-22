// HTML and plain-text bodies for the owner digest and the CEO daily summary. Pure functions of plain data.
// Every interpolated value is escaped (lead names, companies and owners are user-entered).
const { escapeHtml, wrapInLayout } = require('./emailService');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// '2026-10-22' -> '22 Oct' (or '22 Oct 2026')
const shortDate = (key, withYear = false) => {
  if (!key) return '';
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
};

const rupees = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const plural = (n, word) => `${n} ${word}`;

const noEmoji = (s) => String(s ?? '');
const cell = 'padding: 6px 8px; border-bottom: 1px solid #e5e5e5; font-size: 14px; vertical-align: top;';

const leadLine = (l, { showOwner = false } = {}) => {
  const bits = [l.stage];
  if (l.category) bits.push(l.category);
  if (l.proposalInr) bits.push(rupees(l.proposalInr));
  if (showOwner) bits.push(`Owner: ${l.owner || 'Unassigned'}`);
  return bits.map(noEmoji);
};

const followUpNote = (l) => {
  if (l.daysOverdue) return `${l.daysOverdue} day${l.daysOverdue === 1 ? '' : 's'} overdue (${shortDate(l.followUpDate)})`;
  if (l.followUpDate) return `Follow-up ${shortDate(l.followUpDate)}`;
  return 'No follow-up date';
};

const button = (href, label) =>
  `<a href="${escapeHtml(href)}" style="background-color: #0a1f3f; color: #edbc5c; padding: 8px 16px; text-decoration: none; border-radius: 5px; font-size: 14px;">${escapeHtml(label)}</a>`;

// One section: heading with count, a table of leads, and an "and N more" link when capped.
function sectionHtml(section, opts) {
  const rows = section.leads.map((l) => `
      <tr>
        <td style="${cell}"><a href="${escapeHtml(l.link)}" style="color: #0a1f3f; font-weight: bold;">${escapeHtml(l.name)}</a>${l.name !== l.company && l.company ? `<br><span style="color:#666;">${escapeHtml(l.company)}</span>` : ''}
          <br><span style="color:#666;">${leadLine(l, opts).map(escapeHtml).join(' &middot; ')}</span>
          ${l.alsoNotes && l.alsoNotes.length ? `<br><span style="color:#666; font-style: italic;">${escapeHtml(l.alsoNotes.join(', '))}</span>` : ''}</td>
        <td style="${cell} white-space: nowrap;">${escapeHtml(followUpNote(l))}</td>
      </tr>`).join('');
  const more = section.more > 0
    ? `<p style="margin: 8px 0;">and ${section.more} more &mdash; <a href="${escapeHtml(section.moreLink)}">open in CRM</a></p>`
    : '';
  return `
    <h3 style="margin: 24px 0 8px; color: #0a1f3f;">${escapeHtml(section.title)} (${section.total})</h3>
    <table style="width: 100%; border-collapse: collapse;">${rows}</table>${more}`;
}

function sectionText(section, opts) {
  const lines = section.leads.map((l) => `- ${l.name}${l.company && l.company !== l.name ? ` (${l.company})` : ''}: ${leadLine(l, opts).join(', ')}; ${followUpNote(l)}${l.alsoNotes && l.alsoNotes.length ? ` [${l.alsoNotes.join(', ')}]` : ''}\n  ${l.link}`);
  if (section.more > 0) lines.push(`and ${section.more} more - open in CRM: ${section.moreLink}`);
  return `${section.title} (${section.total})\n${lines.join('\n')}`;
}

// data: { dateKey, ownerName, sections: [{ title, total, leads, more, moreLink }], counts: { dueToday, overdue, missing }, crmLink }
function renderOwnerDigest(data) {
  const parts = [];
  if (data.counts.dueToday) parts.push(`${data.counts.dueToday} due today`);
  if (data.counts.overdue) parts.push(`${data.counts.overdue} overdue`);
  if (data.counts.missing) parts.push(`${data.counts.missing} need a date`);
  const subject = `Your leads for ${shortDate(data.dateKey)}: ${parts.join(', ')}`.replace(/[\r\n]+/g, ' ');
  const hello = data.ownerName ? `Good morning ${escapeHtml(data.ownerName)},` : 'Good morning,';
  const html = wrapInLayout(`
    <h2 style="margin-top: 0;">Your leads for ${escapeHtml(shortDate(data.dateKey))}</h2>
    <p>${hello} here is what needs your attention.</p>
    ${data.sections.map((s) => sectionHtml(s)).join('')}
    <p style="margin-top: 24px;">${button(data.crmLink, 'Open my leads')}</p>`);
  const text = `Your leads for ${shortDate(data.dateKey)}\n\n${data.sections.map((s) => sectionText(s)).join('\n\n')}\n\nOpen my leads: ${data.crmLink}`;
  return { subject, html, text };
}

// data: { dateKey, counts: { new, dueToday, overdue, stageChanges }, sections: [{ title, groups: [{ owner, leads }], total, shown, more, moreLink }], crmLink }
function renderCeoSummary(data) {
  const c = data.counts;
  const subject = `Flare CRM daily lead summary — ${shortDate(data.dateKey, true)}`;
  const countsLine = `${c.new} new · ${c.dueToday} due today · ${c.overdue} overdue · ${c.stageChanges} stage changes`;
  const quiet = !c.new && !c.dueToday && !c.overdue && !c.stageChanges;

  const sectionBlock = (s) => {
    const groups = s.groups.map((g) => `
      <p style="margin: 12px 0 4px; font-weight: bold;">${escapeHtml(g.owner || 'Unassigned')}</p>
      <table style="width: 100%; border-collapse: collapse;">${g.leads.map((l) => `
        <tr>
          <td style="${cell}"><a href="${escapeHtml(l.link)}" style="color: #0a1f3f; font-weight: bold;">${escapeHtml(l.name)}</a>${l.name !== l.company && l.company ? `<br><span style="color:#666;">${escapeHtml(l.company)}</span>` : ''}
            <br><span style="color:#666;">${[l.transition || l.stage, l.category, l.proposalInr ? rupees(l.proposalInr) : null].filter(Boolean).map(escapeHtml).join(' &middot; ')}</span>
            ${l.alsoNotes && l.alsoNotes.length ? `<br><span style="color:#666; font-style: italic;">${escapeHtml(l.alsoNotes.join(', '))}</span>` : ''}</td>
          <td style="${cell} white-space: nowrap;">${escapeHtml(followUpNote(l))}</td>
        </tr>`).join('')}</table>`).join('');
    const more = s.more > 0 ? `<p style="margin: 8px 0;">and ${s.more} more &mdash; <a href="${escapeHtml(s.moreLink)}">open in CRM</a></p>` : '';
    return `<h3 style="margin: 24px 0 8px; color: #0a1f3f;">${escapeHtml(s.title)} (${s.total})</h3>${groups}${more}`;
  };
  const sectionPlain = (s) => {
    const body = s.groups.map((g) => `${g.owner || 'Unassigned'}\n${g.leads.map((l) => `- ${l.name}${l.company && l.company !== l.name ? ` (${l.company})` : ''}: ${[l.transition || l.stage, l.category, l.proposalInr ? rupees(l.proposalInr) : null].filter(Boolean).join(', ')}; ${followUpNote(l)}${l.alsoNotes && l.alsoNotes.length ? ` [${l.alsoNotes.join(', ')}]` : ''}\n  ${l.link}`).join('\n')}`).join('\n');
    return `${s.title} (${s.total})\n${body}${s.more > 0 ? `\nand ${s.more} more - open in CRM: ${s.moreLink}` : ''}`;
  };

  const bodyHtml = quiet
    ? '<p>No new leads, nothing due or overdue.</p>'
    : `<p style="font-size: 16px; font-weight: bold;">${escapeHtml(countsLine)}</p>${data.sections.filter((s) => s.total > 0).map(sectionBlock).join('')}`;
  const html = wrapInLayout(`
    <h2 style="margin-top: 0;">Daily lead summary</h2>
    <p style="color:#666;">${escapeHtml(shortDate(data.dateKey, true))}</p>
    ${bodyHtml}
    <p style="margin-top: 24px;">${button(data.crmLink, 'Open leads')}</p>`);
  const text = `Daily lead summary - ${shortDate(data.dateKey, true)}\n\n${quiet ? 'No new leads, nothing due or overdue.' : `${countsLine}\n\n${data.sections.filter((s) => s.total > 0).map(sectionPlain).join('\n\n')}`}\n\nOpen leads: ${data.crmLink}`;
  return { subject, html, text };
}

module.exports = { renderOwnerDigest, renderCeoSummary, shortDate, rupees, plural };
