// KPI status engine: every row of the rules (higher/lower, paced or not, band edges, zero and negative targets,
// missing data, tracking-only), progress %, the stale flag and the explanations. Pure. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, formatValue } = require('../services/kpi/status');

const START = new Date('2026-10-01T00:00:00+05:30');
const END = new Date('2026-11-01T00:00:00+05:30');
const AT = (frac) => new Date(START.getTime() + (END.getTime() - START.getTime()) * frac); // `frac` of the period gone

const base = {
  direction: 'higher_is_better', tolerancePct: 10, accumulates: false, state: 'open',
  effectiveStart: START, periodEnd: END, now: AT(0.5), unit: 'count', source: 'auto', lastUpdatedAt: null
};
const ev = (over) => evaluate({ ...base, ...over });

test('no value: closed manual is not_reported, everything else is no_data; no target is tracking', () => {
  assert.equal(ev({ actual: null, target: 10, state: 'closed', source: 'manual', now: new Date('2026-11-02T00:00:00+05:30') }).status, 'not_reported');
  assert.equal(ev({ actual: null, target: 10, state: 'open', source: 'manual' }).status, 'no_data');
  assert.equal(ev({ actual: null, target: 10, state: 'closed', source: 'auto' }).status, 'no_data');
  assert.equal(ev({ actual: null, target: 10, state: 'open', source: 'auto' }).status, 'no_data');
  const t = ev({ actual: 7, target: null });
  assert.equal(t.status, 'tracking');
  assert.equal(t.progressPct, null);
  assert.match(t.explanation, /No target is set/);
  assert.equal(ev({ actual: 7, target: null, state: 'closed' }).status, 'tracking');
});

test('not_reported explains the late-entry window while it is open and says it is closed afterwards', () => {
  const within = ev({ actual: null, target: 10, state: 'closed', source: 'manual', now: new Date('2026-11-03T12:00:00+05:30') });
  assert.equal(within.explanation, 'Not reported. Updates for this period close on 7 Nov.');
  const after = ev({ actual: null, target: 10, state: 'closed', source: 'manual', now: new Date('2026-11-20T12:00:00+05:30') });
  assert.match(after.explanation, /closed/);
  assert.equal(ev({ actual: null, target: 10, source: 'auto', noDataNote: 'No cards with deadlines were completed in this period.' }).explanation, 'No cards with deadlines were completed in this period.');
});

test('higher is better, not paced: good / band / bad, with the band edge exactly at the tolerance', () => {
  const r = (actual) => ev({ actual, target: 100 }).status; // open, non-accumulating
  assert.equal(r(100), 'on_track');
  assert.equal(r(150), 'on_track');
  assert.equal(r(90), 'at_risk');      // exactly target x (1 - 10%): still inside the band
  assert.equal(r(89.99), 'off_track');
  assert.equal(ev({ actual: 100, target: 100, state: 'closed' }).status, 'achieved');
  assert.equal(ev({ actual: 90, target: 100, state: 'closed' }).status, 'partial');
  assert.equal(ev({ actual: 80, target: 100, state: 'closed' }).status, 'missed');
});

test('higher is better, paced (open + accumulating): compares with expected-to-date, achieves early, waits when too early', () => {
  const paced = { accumulates: true, target: 100 };
  const half = (actual) => ev({ ...paced, actual, now: AT(0.5) });
  assert.equal(half(50).status, 'on_track');           // exactly on pace
  assert.equal(half(50).expected, 50);
  assert.equal(half(45).status, 'at_risk');            // 45 = 50 x 0.9, edge of the band
  assert.equal(half(44).status, 'off_track');
  assert.equal(half(100).status, 'achieved');          // target met before the period is over
  assert.equal(half(120).status, 'achieved');
  assert.equal(ev({ ...paced, actual: 3, now: AT(0.2) }).status, 'too_early'); // under 25% gone
  assert.equal(ev({ ...paced, actual: 100, now: AT(0.1) }).status, 'achieved'); // achieved wins over too early
  assert.equal(ev({ ...paced, actual: 23, now: AT(0.25) }).status, 'at_risk');   // 25% gone: judged. Expected 25, band edge 22.5
  assert.equal(ev({ ...paced, actual: 20, now: AT(0.25) }).status, 'off_track');
});

test('the 25% too-early cut-off is exact: at 25% gone the KPI is judged', () => {
  assert.equal(ev({ accumulates: true, target: 100, actual: 25, now: AT(0.25) }).status, 'on_track');
  assert.equal(ev({ accumulates: true, target: 100, actual: 1, now: AT(0.2499) }).status, 'too_early');
});

test('closed periods compare with the whole target even for an accumulating KPI', () => {
  assert.equal(ev({ accumulates: true, target: 100, actual: 60, state: 'closed', now: END }).status, 'missed');
  assert.equal(ev({ accumulates: true, target: 100, actual: 95, state: 'closed', now: END }).status, 'partial');
  assert.equal(ev({ accumulates: true, target: 100, actual: 100, state: 'closed', now: END }).status, 'achieved');
});

test('lower is better, not paced: good / band / bad with the band above the target', () => {
  const lo = { direction: 'lower_is_better', target: 100 };
  assert.equal(ev({ ...lo, actual: 100 }).status, 'on_track');
  assert.equal(ev({ ...lo, actual: 80 }).status, 'on_track');
  assert.equal(ev({ ...lo, actual: 110 }).status, 'at_risk');       // exactly +10%
  assert.equal(ev({ ...lo, actual: 110.01 }).status, 'off_track');
  assert.equal(ev({ ...lo, actual: 110, state: 'closed' }).status, 'partial');
  assert.equal(ev({ ...lo, actual: 130, state: 'closed' }).status, 'missed');
});

test('lower is better, paced: going over the total is off track at once; otherwise paced against expected', () => {
  const lo = { direction: 'lower_is_better', accumulates: true, target: 100 };
  assert.equal(ev({ ...lo, actual: 101, now: AT(0.5) }).status, 'off_track'); // a cumulative total cannot come back down
  assert.equal(ev({ ...lo, actual: 101, now: AT(0.1) }).status, 'off_track'); // even when it is early
  assert.equal(ev({ ...lo, actual: 40, now: AT(0.5) }).status, 'on_track');
  assert.equal(ev({ ...lo, actual: 55, now: AT(0.5) }).status, 'at_risk');    // 55 = 50 x 1.1
  assert.equal(ev({ ...lo, actual: 56, now: AT(0.5) }).status, 'off_track');
  assert.equal(ev({ ...lo, actual: 5, now: AT(0.2) }).status, 'too_early');
});

test('target of 0: higher is better passes at >= 0; lower is better needs exactly 0 and has no tolerance band', () => {
  assert.equal(ev({ target: 0, actual: 0 }).status, 'on_track');
  assert.equal(ev({ target: 0, actual: 3 }).status, 'on_track');
  assert.equal(ev({ target: 0, actual: -1 }).status, 'off_track');
  const lo = { direction: 'lower_is_better', target: 0 };
  assert.equal(ev({ ...lo, actual: 0 }).status, 'on_track');
  assert.equal(ev({ ...lo, actual: 1 }).status, 'off_track');
  assert.equal(ev({ ...lo, actual: 1, state: 'closed' }).status, 'missed');
  assert.equal(ev({ ...lo, actual: 0, state: 'closed' }).status, 'achieved');
});

test('negative targets compare directly with no band', () => {
  assert.equal(ev({ target: -5, actual: -5 }).status, 'on_track');
  assert.equal(ev({ target: -5, actual: -6 }).status, 'off_track');
  const lo = { direction: 'lower_is_better', target: -5 };
  assert.equal(ev({ ...lo, actual: -5 }).status, 'on_track');
  assert.equal(ev({ ...lo, actual: -4 }).status, 'off_track');
  assert.equal(ev({ ...lo, actual: -4 }).progressPct, null);
});

test('progress %: uncapped for higher-is-better with a positive target, null otherwise', () => {
  assert.equal(ev({ target: 100, actual: 135 }).progressPct, 135);
  assert.equal(ev({ target: 3, actual: 1 }).progressPct, 33.3);
  assert.equal(ev({ direction: 'lower_is_better', target: 100, actual: 90 }).progressPct, null);
  assert.equal(ev({ target: 0, actual: 5 }).progressPct, null);
  assert.equal(ev({ target: 100, actual: null }).progressPct, null);
});

test('zero tolerance leaves no band', () => {
  assert.equal(ev({ target: 100, actual: 99, tolerancePct: 0 }).status, 'off_track');
  assert.equal(ev({ target: 100, actual: 100, tolerancePct: 0 }).status, 'on_track');
});

test('stale: manual, open, accumulating, monthly/quarterly and last updated more than 7 days ago', () => {
  const now = AT(0.6);
  const day = 24 * 60 * 60 * 1000;
  const s = (over) => ev({ source: 'manual', accumulates: true, target: 20, actual: 10, now, frequency: 'monthly', lastUpdatedAt: new Date(now.getTime() - 8 * day), ...over }).stale;
  assert.equal(s({}), true);
  assert.equal(s({ lastUpdatedAt: new Date(now.getTime() - 6 * day) }), false);
  assert.equal(s({ accumulates: false }), false);
  assert.equal(s({ state: 'closed' }), false);
  assert.equal(s({ source: 'auto' }), false);
  assert.equal(s({ frequency: 'weekly' }), false);
  assert.equal(s({ lastUpdatedAt: null }), false);
  assert.equal(s({ frequency: 'quarterly' }), true);
});

test('explanations are one plain sentence built from formatted values', () => {
  const paced = ev({ accumulates: true, target: 30, actual: 24, now: AT(0.35) });
  assert.equal(paced.explanation, '24 of 30 with 35% of the period gone. Ahead of the expected 10.5.');
  const money = ev({ unit: 'currency', direction: 'lower_is_better', target: 350, actual: 412, state: 'closed' });
  assert.equal(money.explanation, '₹412 against a target of at most ₹350. 18% over, outside the 10% tolerance.');
  assert.match(ev({ unit: 'percent', target: 85, actual: 80, state: 'closed' }).explanation, /^80% against a target of at least 85%\. 6% under, within the 10% tolerance\.$/);
  assert.match(ev({ target: 10, actual: 10, state: 'closed' }).explanation, /Met\.$/);
  assert.match(ev({ accumulates: true, target: 100, actual: 100, now: AT(0.5) }).explanation, /Target already met/);
  assert.match(ev({ accumulates: true, target: 100, actual: 3, now: AT(0.1) }).explanation, /Too early/);
});

test('mid-period start: pacing uses the effective start, not the period start', () => {
  const eff = AT(0.5); // assigned halfway through the month
  const r = (actual, now) => evaluate({ ...base, accumulates: true, target: 10, actual, effectiveStart: eff, now });
  assert.equal(r(0, AT(0.55)).status, 'too_early');        // only 10% of the person's window has passed
  assert.equal(r(5, AT(0.75)).status, 'on_track');         // half of their window: expected 5
  assert.equal(r(1, AT(0.75)).status, 'off_track');
});

test('formatValue: units', () => {
  assert.equal(formatValue(1234567.5, 'currency'), '₹12,34,567.5');
  assert.equal(formatValue(92.456, 'percent'), '92.5%');
  assert.equal(formatValue(7.25, 'hours'), '7.3h');
  assert.equal(formatValue(7, 'count'), '7');
  assert.equal(formatValue(null, 'count'), '—');
});
