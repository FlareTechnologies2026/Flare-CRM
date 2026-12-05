// PDF rendering of the monthly reports from their stored snapshots (./content.js). Pure apart from reading the bundled
// fonts and logo: no database, no clock. Returns a Buffer. Uses the bundled Carlito font (it has the rupee sign);
// characters it can't print are replaced with '?' instead of printing empty boxes.
const path = require('path');
const PDFDocument = require('pdfkit');
const { FONT_FILES, supportsCodePoint } = require('../agreements/fonts');
const { formatValue } = require('../kpi/status');
const { formatIstDay } = require('../kpi/periods');

const LOGO = path.join(__dirname, '..', '..', 'assets', 'logo.png');
const C = { navy: '#0a1f3f', gold: '#edbc5c', text: '#1f2937', muted: '#6b7280', line: '#e5e7eb', zebra: '#f9fafb', good: '#047857', bad: '#b91c1c' };
const STATUS_LABEL = {
  achieved: 'Achieved', on_track: 'On track', at_risk: 'At risk', partial: 'Partially met', off_track: 'Off track', missed: 'Missed',
  too_early: 'Too early', no_data: 'No data', not_reported: 'Not reported', tracking: 'Tracking only', unavailable: 'Unavailable'
};
const FREQUENCY_LABEL = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly' };
// No ligatures: Carlito joins 'ti', 'fi', 'ft', which breaks copying and searching the text of the PDF ('tme')
const NL = { features: { liga: false, clig: false } };

const safe = (t) => [...String(t == null ? '' : t)].map((ch) => {
  const cp = ch.codePointAt(0);
  return cp === 10 || supportsCodePoint(cp) ? ch : '?';
}).join('');
const day = (d) => (d ? formatIstDay(d, true) : '—');
const num = (n, dp = 1) => (n == null ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: dp }));

function render(title, draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true, info: { Title: safe(title), Author: 'Flare CRM' } });
    doc.registerFont('R', FONT_FILES.regular);
    doc.registerFont('B', FONT_FILES.bold);
    doc.registerFont('I', FONT_FILES.italic);
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      draw(doc);
      footer(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

const left = (doc) => doc.page.margins.left;
const width = (doc) => doc.page.width - doc.page.margins.left - doc.page.margins.right;
const bottom = (doc) => doc.page.height - doc.page.margins.bottom;
const ensure = (doc, h) => { if (doc.y + h > bottom(doc)) doc.addPage(); };

function header(doc, title, subtitle) {
  doc.rect(0, 0, doc.page.width, 96).fill(C.navy);
  try { doc.image(LOGO, doc.page.width - 50 - 56, 20, { fit: [56, 56] }); } catch (e) { /* the logo is decoration only */ }
  doc.fillColor('#ffffff').font('B').fontSize(22).text(safe(title), 50, 26, { ...NL, width: width(doc) - 70 });
  doc.fillColor(C.gold).font('R').fontSize(12).text(safe(subtitle), 50, 56, { ...NL, width: width(doc) - 70 });
  doc.fillColor(C.text);
  doc.x = 50;
  doc.y = 120;
}

function footer(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - 36;
    const { bottom: margin } = doc.page.margins;
    doc.page.margins.bottom = 0; // writing below the bottom margin would otherwise start a new page
    doc.font('R').fontSize(8).fillColor(C.muted)
      .text(`Flare Technologies · Page ${i + 1} of ${range.count}`, 50, y, { ...NL, width: width(doc), align: 'center', lineBreak: false });
    doc.page.margins.bottom = margin;
  }
}

function heading(doc, text) {
  ensure(doc, 60);
  doc.moveDown(0.6);
  doc.font('B').fontSize(13).fillColor(C.navy).text(safe(text), left(doc), doc.y, NL);
  const y = doc.y + 2;
  doc.moveTo(left(doc), y).lineTo(left(doc) + width(doc), y).lineWidth(0.7).strokeColor(C.line).stroke();
  doc.y = y + 6;
  doc.fillColor(C.text).font('R').fontSize(10);
}

function paragraph(doc, text, { color = C.text, font = 'R', size = 10 } = {}) {
  ensure(doc, 20);
  doc.font(font).fontSize(size).fillColor(color).text(safe(text), left(doc), doc.y, { ...NL, width: width(doc) });
  doc.fillColor(C.text);
}

// tiles: [{ label, value, note }]
function tiles(doc, items) {
  const gap = 10;
  const w = (width(doc) - gap * (items.length - 1)) / items.length;
  const h = 62;
  ensure(doc, h + 10);
  const y = doc.y;
  items.forEach((t, i) => {
    const x = left(doc) + i * (w + gap);
    doc.roundedRect(x, y, w, h, 6).lineWidth(0.8).strokeColor(C.line).stroke();
    doc.font('R').fontSize(8.5).fillColor(C.muted).text(safe(t.label).toUpperCase(), x + 10, y + 9, { ...NL, width: w - 20 });
    doc.font('B').fontSize(18).fillColor(C.navy).text(safe(t.value), x + 10, y + 22, { ...NL, width: w - 20 });
    if (t.note) doc.font('R').fontSize(8).fillColor(C.muted).text(safe(t.note), x + 10, y + 45, { ...NL, width: w - 20, lineBreak: false, ellipsis: true });
  });
  doc.x = left(doc);
  doc.y = y + h + 8;
  doc.fillColor(C.text);
}

// columns: [{ header, width (fraction), align }], rows: [[cell, ...]] (cells may be { text, color })
function table(doc, columns, rows, { empty = 'Nothing to show.' } = {}) {
  if (!rows.length) { paragraph(doc, empty, { color: C.muted, font: 'I' }); return; }
  const total = width(doc);
  const widths = columns.map((c) => c.width * total);
  const pad = 5;
  const cellText = (c) => safe(c && typeof c === 'object' ? c.text : c);
  const drawRow = (cells, { bold = false, fill = null } = {}) => {
    doc.font(bold ? 'B' : 'R').fontSize(9);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(cellText(c), { ...NL, width: widths[i] - pad * 2 }))) + pad * 2;
    if (doc.y + h > bottom(doc)) { doc.addPage(); if (!bold) drawRow(columns.map((col) => col.header), { bold: true, fill: C.navy }); }
    const y = doc.y;
    if (fill) doc.rect(left(doc), y, total, h).fill(fill);
    let x = left(doc);
    cells.forEach((c, i) => {
      const color = bold ? '#ffffff' : (c && typeof c === 'object' && c.color) || C.text;
      doc.fillColor(color).font(bold ? 'B' : 'R').fontSize(9).text(cellText(c), x + pad, y + pad, { ...NL, width: widths[i] - pad * 2, align: columns[i].align || 'left' });
      x += widths[i];
    });
    doc.y = y + h;
    if (!bold) doc.moveTo(left(doc), doc.y).lineTo(left(doc) + total, doc.y).lineWidth(0.4).strokeColor(C.line).stroke();
  };
  ensure(doc, 40);
  drawRow(columns.map((c) => c.header), { bold: true, fill: C.navy });
  rows.forEach((r, i) => drawRow(r, { fill: i % 2 ? C.zebra : null }));
  doc.x = left(doc);
  doc.y += 6;
  doc.fillColor(C.text);
}

const onTimeCell = (v) => (v === true ? { text: 'On time', color: C.good } : v === false ? { text: 'Late', color: C.bad } : 'No due date');

// ---------------------------------------------------------------------------------------------------------------------
function renderEmployeeReport(d) {
  const name = `${d.person.firstName || ''} ${d.person.lastName || ''}`.trim();
  return render(`Monthly performance report · ${name} · ${d.month.label}`, (doc) => {
    header(doc, 'Monthly performance report', [name, d.person.jobRole, d.month.label].filter(Boolean).join(' · '));

    const s = d.standing;
    tiles(doc, [
      { label: 'Score', value: num(s.score), note: `of up to ${d.rules.pointsCap} per KPI` },
      { label: 'Rank', value: s.rank ? `#${s.rank}` : 'Not ranked', note: s.rank ? `of ${s.totalRanked} ranked` : '' },
      { label: 'KPIs scored', value: `${s.kpisScored} of ${s.kpisTotal}` },
      { label: 'Cards completed', value: String(d.work.completed), note: d.work.onTimeRate == null ? '' : `${d.work.onTimeRate}% on time` }
    ]);
    if (s.reason) paragraph(doc, s.reason, { color: C.muted, font: 'I' });

    heading(doc, 'Your KPIs this month');
    table(doc, [
      { header: 'KPI', width: 0.32 }, { header: 'Frequency', width: 0.12 }, { header: 'Target', width: 0.14, align: 'right' },
      { header: 'Actual', width: 0.14, align: 'right' }, { header: 'Status', width: 0.16 }, { header: 'Points', width: 0.12, align: 'right' }
    ], d.kpis.map((k) => [
      k.name,
      `${FREQUENCY_LABEL[k.frequency] || ''}${k.periods > 1 ? ` (${k.periodsScored}/${k.periods})` : ''}`,
      k.target == null ? 'No target' : `${k.direction === 'lower_is_better' ? '≤ ' : ''}${formatValue(k.target, k.unit)}`,
      formatValue(k.actual, k.unit),
      STATUS_LABEL[k.status] || k.status || '—',
      k.points == null ? 'not scored' : String(k.points)
    ]), { empty: 'You had no KPIs this month.' });

    if (d.notes && d.notes.length) {
      heading(doc, 'Notes on missed targets');
      table(doc, [{ header: 'KPI', width: 0.28 }, { header: 'Period', width: 0.2 }, { header: 'What happened / next step', width: 0.52 }],
        d.notes.map((n) => [`${n.kpi} (${STATUS_LABEL[n.status] || n.status})`, n.period, n.text]));
    }

    heading(doc, 'Score over recent months');
    table(doc, [{ header: 'Month', width: 0.4 }, { header: 'Score', width: 0.3, align: 'right' }, { header: 'Rank', width: 0.3, align: 'right' }],
      d.trend.map((t) => [t.label, num(t.score), t.rank ? `#${t.rank} of ${t.totalRanked}` : 'Not ranked']));

    heading(doc, 'Updates and delivery');
    paragraph(doc, d.updates.total
      ? `You entered ${d.updates.total} KPI update${d.updates.total === 1 ? '' : 's'} for ${d.updates.kpis} KPI${d.updates.kpis === 1 ? '' : 's'} during ${d.month.label}${d.updates.late ? `, ${d.updates.late} of them after the period had ended` : ''}.`
      : `You entered no manual KPI updates during ${d.month.label}.`);
    doc.moveDown(0.4);
    paragraph(doc, d.work.completed
      ? `You completed ${d.work.completed} card${d.work.completed === 1 ? '' : 's'}${d.work.withDeadline ? `; ${d.work.onTime} of the ${d.work.withDeadline} with a due date were on time` : ''}.`
      : 'No cards assigned to you were completed this month.');
    if (d.work.cards.length) {
      doc.moveDown(0.4);
      table(doc, [{ header: 'Card', width: 0.6 }, { header: 'Completed', width: 0.2 }, { header: 'Due date', width: 0.2 }],
        d.work.cards.map((c) => [c.title, day(c.doneAt), onTimeCell(c.onTime)]));
      if (d.work.completed > d.work.cards.length) paragraph(doc, `Showing the latest ${d.work.cards.length} of ${d.work.completed}.`, { color: C.muted, font: 'I', size: 9 });
    }

    heading(doc, 'How points work');
    paragraph(doc, `Each KPI earns its achievement against target (80% of target = 80 points, up to ${d.rules.pointsCap}; inverted for "lower is better" KPIs). Your score is the average of your KPI points; at least ${d.rules.minScoredKpis} scored KPIs are needed to be ranked. A manual KPI that was never reported scores 0. These are the final figures for ${d.month.label}, frozen on ${day(d.generatedAt)}.`, { color: C.muted, size: 9 });
  });
}

function renderClientReport(d) {
  return render(`Monthly work report · ${d.client.name} · ${d.month.label}`, (doc) => {
    header(doc, 'Monthly work report', `${d.client.name} · ${d.month.label}`);
    paragraph(doc, `Prepared by Flare Technologies${d.accountManager ? ` · Your account manager: ${d.accountManager}` : ''}`, { color: C.muted });
    if (d.boards.length) paragraph(doc, `Projects covered: ${d.boards.join(', ')}`, { color: C.muted, size: 9 });
    doc.moveDown(0.6);

    tiles(doc, [
      { label: 'Tasks completed', value: String(d.delivery.completed) },
      { label: 'On time', value: d.delivery.onTimeRate == null ? '—' : `${d.delivery.onTimeRate}%`, note: d.delivery.withDeadline ? `${d.delivery.onTime} of ${d.delivery.withDeadline} with a due date` : '' },
      { label: 'Open at month end', value: String(d.open.total), note: d.open.overdue ? `${d.open.overdue} past due date` : '' },
      { label: 'Meetings', value: String(d.meetings.length) }
    ]);

    if (d.kpis && d.kpis.length) {
      heading(doc, 'Agreed KPIs');
      table(doc, [{ header: 'KPI', width: 0.36 }, { header: 'Period', width: 0.2 }, { header: 'Target', width: 0.14, align: 'right' }, { header: 'Result', width: 0.14, align: 'right' }, { header: 'Status', width: 0.16 }],
        d.kpis.map((k) => [
          k.name, k.period,
          k.target == null ? '—' : `${k.direction === 'lower_is_better' ? '≤ ' : ''}${formatValue(k.target, k.unit)}`,
          formatValue(k.actual, k.unit),
          { text: STATUS_LABEL[k.status] || k.status || '—', color: k.status === 'achieved' ? C.good : k.status === 'missed' ? C.bad : C.text }
        ]));
    }

    heading(doc, `Completed in ${d.month.label}`);
    table(doc, [{ header: 'Task', width: 0.46 }, { header: 'Project', width: 0.24 }, { header: 'Completed', width: 0.15 }, { header: 'Due date', width: 0.15 }],
      d.delivery.tasks.map((t) => [t.title, t.board, day(t.doneAt), onTimeCell(t.onTime)]), { empty: 'No tasks were completed this month.' });
    if (d.delivery.more) paragraph(doc, `And ${d.delivery.more} earlier task${d.delivery.more === 1 ? '' : 's'}.`, { color: C.muted, font: 'I', size: 9 });

    heading(doc, `Coming up in ${d.nextMonth.label}`);
    table(doc, [{ header: 'Task', width: 0.55 }, { header: 'Project', width: 0.27 }, { header: 'Due', width: 0.18 }],
      d.open.dueNextTasks.map((t) => [t.title, t.board, day(t.deadline)]), { empty: 'Nothing is scheduled with a due date next month yet.' });

    if (d.open.overdue) {
      heading(doc, 'Open items past their due date');
      table(doc, [{ header: 'Task', width: 0.55 }, { header: 'Project', width: 0.27 }, { header: 'Was due', width: 0.18 }],
        d.open.overdueTasks.map((t) => [t.title, t.board, day(t.deadline)]));
    }

    heading(doc, 'Meetings');
    table(doc, [{ header: 'Date', width: 0.25 }, { header: 'Meeting', width: 0.75 }], d.meetings.map((m) => [day(m.startTime), m.title]), { empty: 'No meetings this month.' });

    doc.moveDown(0.8);
    paragraph(doc, `Figures are as of the end of ${d.month.label} (India time). Please reply to this email if you have any questions.`, { color: C.muted, size: 9 });
  });
}

module.exports = { renderEmployeeReport, renderClientReport, STATUS_LABEL };
