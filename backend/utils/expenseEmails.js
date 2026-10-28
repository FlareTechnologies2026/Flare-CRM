// Email content for the Expenses module: the employee settlement confirmation and the twice-monthly Finance report.
// Pure functions (no sending, no database). Everything user-supplied goes through escapeHtml.
const { escapeHtml: esc, wrapInLayout } = require('./emailService');
const { todayKey } = require('./istDate');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// 'YYYY-MM-DD' or an instant -> '16 Oct 2026' (the IST calendar date)
const day = (v) => {
  const key = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayKey(new Date(v));
  return `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
};
const name = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Unknown user' : 'Unknown user');

const TD = 'padding: 6px 8px; border: 1px solid #ddd; font-size: 13px;';
const TDR = `${TD} text-align: right;`;
const th = (t, right) => `<td style="${right ? TDR : TD} background: #f5f5f5;"><strong>${esc(t)}</strong></td>`;
const table = (head, rows) => `<table style="width: 100%; border-collapse: collapse; margin: 12px 0;"><tr>${head}</tr>${rows}</table>`;

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
  return `"${s.replace(/"/g, '""')}"`;
};

const HTML_LINE_CAP = 150;

// data: { period:{startKey,endKey,label}, expenses:[{date,employee,category,description,amount,settled,reference}], ... }
function renderFinanceReport({ period, rows }) {
  const total = rows.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;
  const group = (keyFn) => {
    const m = new Map();
    rows.forEach((r) => {
      const k = keyFn(r);
      const cur = m.get(k) || { count: 0, paise: 0 };
      cur.count += 1;
      cur.paise += Math.round(r.amount * 100);
      m.set(k, cur);
    });
    return [...m.entries()].sort((a, b) => b[1].paise - a[1].paise);
  };
  const breakdown = (title, entries) => `
    <h3 style="margin: 18px 0 4px;">${esc(title)}</h3>
    ${table(th('Name') + th('Count', true) + th('Amount', true), entries.map(([k, v]) => `<tr><td style="${TD}">${esc(k)}</td><td style="${TDR}">${v.count}</td><td style="${TDR}">${esc(inr(v.paise / 100))}</td></tr>`).join('') || `<tr><td style="${TD}" colspan="3">None</td></tr>`)}`;

  const shown = rows.slice(0, HTML_LINE_CAP);
  const lines = table(
    th('Date') + th('Employee') + th('Category') + th('Description') + th('Amount', true) + th('Status'),
    shown.map((r) => `<tr><td style="${TD}">${esc(day(r.date))}</td><td style="${TD}">${esc(r.employee)}</td><td style="${TD}">${esc(r.category)}</td><td style="${TD}">${esc(r.description)}</td><td style="${TDR}">${esc(inr(r.amount))}</td><td style="${TD}">${r.settled ? `Settled${r.reference ? ` (${esc(r.reference)})` : ''}` : 'Outstanding'}</td></tr>`).join('')
      || `<tr><td style="${TD}" colspan="6">No expenses in this period</td></tr>`
  );
  const more = rows.length > shown.length ? `<p style="font-size: 12px; color: #666;">Showing ${shown.length} of ${rows.length} lines. The attached CSV has all of them.</p>` : '';

  const settledPaise = rows.filter((r) => r.settled).reduce((s, r) => s + Math.round(r.amount * 100), 0);
  const html = wrapInLayout(`
    <h2>Expense report: ${esc(period.label)}</h2>
    <p>All active expenses dated in this period, in IST, whether or not they have been settled. Deleted expenses are not included.</p>
    <table style="border-collapse: collapse; margin: 12px 0;">
      <tr><td style="${TD}"><strong>Total</strong></td><td style="${TDR}"><strong>${esc(inr(total))}</strong></td></tr>
      <tr><td style="${TD}">Expenses</td><td style="${TDR}">${rows.length}</td></tr>
      <tr><td style="${TD}">Outstanding</td><td style="${TDR}">${esc(inr(total - settledPaise / 100))}</td></tr>
      <tr><td style="${TD}">Settled</td><td style="${TDR}">${esc(inr(settledPaise / 100))}</td></tr>
    </table>
    ${breakdown('By employee', group((r) => r.employee))}
    ${breakdown('By category', group((r) => r.category))}
    ${breakdown('By status', group((r) => (r.settled ? 'Settled' : 'Outstanding')))}
    <h3 style="margin: 18px 0 4px;">Line items</h3>
    ${lines}${more}
  `);

  const csv = [
    ['Date', 'Employee', 'Category', 'Description', 'Amount', 'Status', 'Settlement'],
    ...rows.map((r) => [todayKey(new Date(r.date)), r.employee, r.category, r.description, Number(r.amount).toFixed(2), r.settled ? 'Settled' : 'Outstanding', r.reference || (r.settled ? 'Legacy' : '')])
  ].map((l) => l.map(csvCell).join(',')).join('\r\n');

  return {
    subject: `Expense report: ${period.label}`,
    html,
    text: `Expense report ${period.label}. ${rows.length} expense(s), total ${inr(total)}. See the attached CSV for the line items.`,
    csv,
    csvFilename: `expenses-${period.startKey}_${period.endKey}.csv`,
    total,
    count: rows.length
  };
}

// The employee's confirmation that their dues for the period are cleared.
function renderSettlementEmail({ employee, batch, entry, expenses }) {
  const rows = expenses.map((e) => `<tr><td style="${TD}">${esc(day(e.date))}</td><td style="${TD}">${esc(e.category)}</td><td style="${TD}">${esc(e.description)}</td><td style="${TDR}">${esc(inr(e.amount))}</td></tr>`).join('');
  const cats = (entry.categoryTotals || []).map((c) => `<tr><td style="${TD}">${esc(c.category)}</td><td style="${TDR}">${c.count}</td><td style="${TDR}">${esc(inr(c.total))}</td></tr>`).join('');
  const period = `${day(batch.periodStartKey)} to ${day(batch.periodEndKey)}`;
  const html = wrapInLayout(`
    <h2>Your expenses are settled</h2>
    <p>Hi ${esc(employee.firstName || '')},</p>
    <p>Your expense dues for <strong>${esc(period)}</strong> are cleared. ${esc(inr(entry.total))} has been settled.</p>
    <table style="border-collapse: collapse; margin: 12px 0;">
      <tr><td style="${TD}"><strong>Reference</strong></td><td style="${TD}">${esc(batch.reference)}</td></tr>
      <tr><td style="${TD}"><strong>Period</strong></td><td style="${TD}">${esc(period)}</td></tr>
      <tr><td style="${TD}"><strong>Settled on</strong></td><td style="${TD}">${esc(day(batch.settledAt))}</td></tr>
      <tr><td style="${TD}"><strong>Amount settled</strong></td><td style="${TD}"><strong>${esc(inr(entry.total))}</strong> (${entry.count} expense${entry.count === 1 ? '' : 's'})</td></tr>
    </table>
    <h3 style="margin: 18px 0 4px;">By category</h3>
    ${table(th('Category') + th('Count', true) + th('Amount', true), cats)}
    <h3 style="margin: 18px 0 4px;">Expenses</h3>
    ${table(th('Date') + th('Category') + th('Description') + th('Amount', true), rows)}
    <p>If anything looks wrong, please reply to your finance contact and quote the reference.</p>
  `);
  return {
    subject: `Expenses settled: ${batch.reference}`,
    html,
    text: `Your expense dues for ${period} are cleared. ${inr(entry.total)} settled on ${day(batch.settledAt)}. Reference ${batch.reference}.`
  };
}

module.exports = { renderFinanceReport, renderSettlementEmail, inr, day, personName: name };
