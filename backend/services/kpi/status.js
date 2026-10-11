// Status, progress and the one-sentence explanation for a KPI result. Pure: everything comes in as arguments.
// This is the only place status is decided. The frontend renders what the server returns and never recomputes it.
const { elapsedFraction, formatIstDay } = require('./periods');

const TOO_EARLY_FRACTION = 0.25; // an accumulating KPI isn't judged until this much of the period has passed
const STALE_DAYS = 7;            // a manual, accumulating KPI not updated for this long is flagged stale
const LATE_ENTRY_GRACE_DAYS = 7; // the owner may still enter a value for the period that just ended this long after it closes
const DAY_MS = 24 * 60 * 60 * 1000;

const round = (n, dp = 0) => { const f = 10 ** dp; return Math.round(n * f) / f; };

// Plain-text value for explanations (the UI formats values itself)
function formatValue(value, unit) {
  if (value == null || !Number.isFinite(value)) return '—';
  switch (unit) {
    case 'currency': return `₹${round(value, 2).toLocaleString('en-IN')}`;
    case 'percent': return `${round(value, 1)}%`;
    case 'hours': return `${round(value, 1)}h`;
    case 'count': return String(Math.round(value));
    default: return String(round(value, 2));
  }
}

const OPEN_STATUS = { good: 'on_track', band: 'at_risk', bad: 'off_track' };
const CLOSED_STATUS = { good: 'achieved', band: 'partial', bad: 'missed' };

function evaluate(input) {
  const {
    actual, target, direction, tolerancePct = 10, accumulates, state, effectiveStart, periodEnd, now,
    unit, source, lastUpdatedAt, frequency, noDataNote
  } = input;
  const open = state === 'open';
  const fmt = (v) => formatValue(v, unit);
  const t = (Number(tolerancePct) || 0) / 100;
  const tolText = `${round(t * 100, 1)}%`;
  const higher = direction !== 'lower_is_better';
  const f = elapsedFraction(effectiveStart, periodEnd, now);
  const pctGone = Math.round(f * 100);

  const stale = Boolean(
    source === 'manual' && open && accumulates && frequency !== 'weekly' && lastUpdatedAt &&
    new Date(now).getTime() - new Date(lastUpdatedAt).getTime() > STALE_DAYS * DAY_MS
  );
  const out = (status, extra) => ({ status, progressPct: null, expected: null, explanation: '', stale, ...extra });

  // Step 1: nothing to compare
  if (actual == null || !Number.isFinite(actual)) {
    if (!open && source === 'manual') {
      const graceEnds = new Date(new Date(periodEnd).getTime() + LATE_ENTRY_GRACE_DAYS * DAY_MS);
      const explanation = new Date(now) < graceEnds
        ? `Not reported. Updates for this period close on ${formatIstDay(new Date(graceEnds.getTime() - 1))}.`
        : 'Not reported. Updates for this period are closed.';
      return out('not_reported', { explanation });
    }
    return out('no_data', { explanation: noDataNote || (source === 'manual' ? 'No value has been entered yet.' : 'There is nothing to measure in this period yet.') });
  }
  if (target == null) {
    return out('tracking', { explanation: `${fmt(actual)}${open ? ' so far' : ''}. No target is set, so this KPI is tracked only.` });
  }

  const paced = open && Boolean(accumulates);
  const expected = paced ? target * f : null;
  const C = paced ? expected : target;
  const progressPct = higher && target > 0 ? round((actual / target) * 100, 1) : null;
  const done = (status, explanation) => ({ status, progressPct, expected, explanation, stale });

  // Step 3: classify
  let verdict; // 'good' | 'band' | 'bad'
  if (higher) {
    if (paced && actual >= target) return done('achieved', `${fmt(actual)} of ${fmt(target)}. Target already met with ${pctGone}% of the period gone.`);
    if (paced && f < TOO_EARLY_FRACTION) return done('too_early', `${fmt(actual)} of ${fmt(target)} with ${pctGone}% of the period gone. Too early to judge.`);
    if (target > 0) verdict = actual >= C ? 'good' : actual >= C * (1 - t) ? 'band' : 'bad';
    else verdict = actual >= target ? 'good' : 'bad';
  } else {
    if (paced && actual > target) return done('off_track', `${fmt(actual)} already exceeds the limit of ${fmt(target)} for this period.`);
    if (paced && f < TOO_EARLY_FRACTION) return done('too_early', `${fmt(actual)} against a limit of ${fmt(target)} with ${pctGone}% of the period gone. Too early to judge.`);
    if (target > 0) verdict = actual <= C ? 'good' : actual <= C * (1 + t) ? 'band' : 'bad';
    else verdict = actual <= target ? 'good' : 'bad'; // target 0 (or below): no tolerance band
  }

  // Step 4: map to the vocabulary and write the sentence
  const status = (open ? OPEN_STATUS : CLOSED_STATUS)[verdict];
  let explanation;
  if (paced) {
    const lead = higher
      ? `${fmt(actual)} of ${fmt(target)} with ${pctGone}% of the period gone.`
      : `${fmt(actual)} against a limit of ${fmt(target)} with ${pctGone}% of the period gone.`;
    const exp = unit === 'count' ? String(round(expected, 1)) : fmt(expected); // counts are whole, but the pace to date isn't
    if (higher) {
      explanation = verdict === 'good' ? `${lead} Ahead of the expected ${exp}.`
        : verdict === 'band' ? `${lead} Behind the expected ${exp}, within the ${tolText} tolerance.`
          : `${lead} Behind the expected ${exp}, outside the ${tolText} tolerance.`;
    } else {
      explanation = verdict === 'good' ? `${lead} Within the expected ${exp}.`
        : verdict === 'band' ? `${lead} Above the expected ${exp}, within the ${tolText} tolerance.`
          : `${lead} Above the expected ${exp}, outside the ${tolText} tolerance.`;
    }
  } else {
    const goal = higher ? `a target of at least ${fmt(target)}` : `a target of at most ${fmt(target)}`;
    const lead = `${fmt(actual)} against ${goal}.`;
    const gap = target !== 0 ? Math.round((Math.abs(actual - target) / Math.abs(target)) * 100) : null;
    const dir = higher ? 'under' : 'over';
    if (verdict === 'good') explanation = `${lead} ${open ? 'Currently meeting it' : 'Met'}.`;
    else if (gap == null || target < 0 || (target === 0 && !higher)) explanation = `${lead} ${open ? 'Currently not meeting it' : 'Not met'}.`;
    else explanation = `${lead} ${gap}% ${dir}, ${verdict === 'band' ? 'within' : 'outside'} the ${tolText} tolerance.`;
  }
  return done(status, explanation);
}

module.exports = { evaluate, formatValue, TOO_EARLY_FRACTION, STALE_DAYS, LATE_ENTRY_GRACE_DAYS };
