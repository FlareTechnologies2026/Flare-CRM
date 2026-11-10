// Payment wording for template v2 (a copy of v1's payment.js plus the individual format's disputed-invoice sentence). Generated deterministically from the structured payment fields; free text can only
// ADD conditions after these sentences, never replace them. This file is covered by the template manifest hash, so it
// is immutable once released (a change needs a new template version).
const { formatDate, formatINR, amountInWords, ordinal, MONTHS, addMonthsKey } = require('../../format');
const { termEnd } = require('../../input');

const money = (paise, ctx, label) => (paise === null || paise === undefined ? ctx.v('', label) : `${formatINR(paise)} (${amountInWords(paise)})`);

const monthYear = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

const PERIOD = { monthly: 'month', quarterly: 'quarter' };
const periodWord = (t) => PERIOD[t.frequency] || (t.frequencyText ? t.frequencyText : 'period');

const BASIS_PHRASE = {
  unspecified: '',
  preceding: ', in respect of the preceding calendar month',
  same: ', in respect of the same calendar month',
  advance: ', in advance for that calendar month'
};

const whatIsSupplied = (input, ctx) => ({ services: 'the Services', goods: 'the Goods', both: 'the Services and the Goods' }[input.agreement.engagementType] || ctx.v('', 'engagement type'));

// What the Fee is, in one sentence.
function feeSentence(input, ctx) {
  const p = input.payment;
  const what = { services: 'the Services', goods: 'the Goods', both: 'the Services and the Goods' }[input.agreement.engagementType] || ctx.v('', 'engagement type');
  if (p.structure === 'one-time') return `The total fee for ${what} is ${money(p.oneTime.amountPaise, ctx, 'amount')} (the "Fee").`;
  if (p.structure === 'recurring') {
    const t = p.recurring;
    let s = `The Company shall pay the Vendor a fee of ${money(t.amountPaise, ctx, 'amount')} per ${periodWord(t)} for ${what} (the "Fee").`;
    if (t.periods) s += ` The Fee is payable for ${t.periods} ${periodWord(t)}${t.periods === 1 ? '' : 's'} in all.`;
    if (t.totalPaise) s += ` The total contract value is ${money(t.totalPaise, ctx)}.`;
    return s;
  }
  if (p.structure === 'milestone') {
    const total = p.milestones.reduce((n, m) => n + (m.amountPaise || 0), 0);
    return `The Fee for ${what} is payable in instalments tied to the milestones listed in Schedule B, and the total Fee is ${money(total, ctx, 'amount')} (the "Fee").`;
  }
  return ctx.v('', 'payment details');
}

const fromWhat = (t, input, ctx) => (t.from === 'acceptance'
  ? `the Company's written acceptance of the Deliverables under clause ${ctx.ref('acceptance')}`
  : (input.payment.invoiceRequired ? 'receiving a valid tax invoice from the Vendor' : "receiving the Vendor's written request for payment"));

// When the Fee is paid.
function timingSentences(input, ctx) {
  const p = input.payment;
  const out = [];
  if (p.structure === 'one-time') {
    const t = p.oneTime;
    if (t.type === 'date') out.push(`The Company shall pay the Fee on or before ${t.date ? formatDate(t.date) : ctx.v('', 'payment date')}.`);
    else out.push(`The Company shall pay the Fee within ${t.days || ctx.v('', 'days')} days of ${fromWhat(t, input, ctx)}.`);
  } else if (p.structure === 'recurring') {
    const t = p.recurring;
    const basis = BASIS_PHRASE[t.basis] || '';
    if (t.type === 'window') {
      const from = ordinal(t.fromDay || 1);
      const to = t.toLast ? 'last day' : `${ordinal(t.toDay || 1)} day`;
      out.push(`The Company shall pay the monthly Fee to the Vendor on any day between the ${from} day and the ${to} (both days inclusive) of each calendar month during the Term${basis}.`);
      const start = input.agreement.commencementDate;
      if (start) {
        const shift = t.basis === 'preceding' ? 1 : 0;
        const first = addMonthsKey(`${start.slice(0, 8)}01`, shift);
        let line = `The first payment window is ${monthYear(first)}`;
        const end = termEnd(input.agreement);
        if (end) line += ` and the last payment window is ${monthYear(addMonthsKey(`${end.slice(0, 8)}01`, shift))}`;
        out.push(`${line}.`);
      }
    } else {
      out.push(`The Company shall pay each instalment of the Fee within ${t.days || ctx.v('', 'days')} days of ${fromWhat(t, input, ctx)}${basis}.`);
    }
    const part = t.frequency === 'monthly' ? 'part of a month' : 'part of a payment period';
    out.push(t.proRata
      ? `For ${part}, the Fee is reduced pro rata by calendar days.`
      : `No Fee is reduced or increased for ${part} unless this Agreement states otherwise.`);
  } else if (p.structure === 'milestone') {
    out.push(`Each milestone Fee is payable within ${p.milestoneDays || ctx.v('', 'days')} days of the Company's written acceptance of that milestone under clause ${ctx.ref('acceptance')}.`);
  }
  return out;
}

const GST_TEXT = {
  inclusive: 'The Fee is inclusive of GST.',
  exclusive: 'The Fee is exclusive of GST. The Company shall pay GST in addition, at the rate applicable by law, against a valid tax invoice.',
  not_applicable: 'No GST is charged under this Agreement.'
};

// Everything the payment clause says after the Fee itself, as separate sub-clauses.
function paymentTerms(input, ctx) {
  const p = input.payment;
  const items = [];
  items.push(GST_TEXT[p.gstTreatment] || ctx.v('', 'GST treatment'));
  if (p.invoiceRequired) items.push('The Vendor shall issue a valid tax invoice for each payment, and shall quote its GSTIN on it where the Vendor is registered under GST.');
  // The individual format states the same two points more briefly.
  items.push(ctx.format === 'individual'
    ? 'The Company may deduct tax at source from any payment where the law requires it, and shall give the Vendor the details of each deduction. A payment made after such a deduction discharges the Company\'s obligation to that extent.'
    : 'The Company may deduct tax at source from any payment where applicable tax laws require it, and shall give the Vendor the details of each deduction so that the Vendor can claim credit for it. A payment made after such a deduction discharges the Company\'s obligation to that extent.');
  items.push(ctx.format === 'individual'
    ? 'The Company shall pay by bank transfer to the account that the Vendor has notified to the Company in writing.'
    : 'The Company shall pay by bank transfer to the account that the Vendor has notified to the Company in writing. No bank details are recorded in this Agreement.');
  // The individual format has no dispute resolution section, so it must not point to one.
  items.push(ctx.format === 'individual'
    ? 'If the Company disputes an invoice in good faith, it shall tell the Vendor in writing within 10 days of receiving it, giving its reasons, and shall pay the undisputed part on time. The parties shall discuss the rest in good faith.'
    : `If the Company disputes an invoice in good faith, it shall tell the Vendor in writing within 10 days of receiving it, giving its reasons, and shall pay the undisputed part on time. The parties shall resolve the dispute under clause ${ctx.ref('dispute')}.`);
  items.push(p.expensesReimbursable
    ? `The Company shall reimburse the Vendor's expenses only if the Company approved them in writing beforehand and the Vendor provides receipts.${p.expenseConditions ? ` Further conditions: ${p.expenseConditions}` : ''}`
    : `The Fee is all that the Company pays for ${ctx.format === 'individual' ? whatIsSupplied(input, ctx) : 'the Services and the Goods'}. The Vendor bears its own costs and expenses.`);
  if (p.additionalConditions) items.push(`Additional payment conditions: ${p.additionalConditions}`);
  return items;
}

module.exports = { feeSentence, timingSentences, paymentTerms };
