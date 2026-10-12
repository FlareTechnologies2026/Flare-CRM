// The one place that groups KPI statuses. Every screen (My KPIs, Team, Reports, the KPI summary counts) reads the
// `bucket` and `severity` that results.resolve() puts on each row, so the groupings can never drift apart.
//
// bucket        statuses                                            meaning
// good          achieved, on_track                                  meeting the target (or pace)
// below         at_risk, partial (band) / off_track, missed (bad)   not meeting it
// awaiting      manual no_data / not_reported                       data is missing: not a performance verdict
// not_evaluable too_early, tracking, auto no_data                   can't be judged (yet)
// unavailable   unavailable                                         an automatic metric failed to calculate
const BUCKETS = ['good', 'below', 'awaiting', 'not_evaluable', 'unavailable'];

const GOOD = ['achieved', 'on_track'];
const BAND = ['at_risk', 'partial'];
const BAD = ['off_track', 'missed'];

function bucketOf(status, source) {
  if (GOOD.includes(status)) return 'good';
  if (BAND.includes(status) || BAD.includes(status)) return 'below';
  if (status === 'unavailable') return 'unavailable';
  if (status === 'no_data' || status === 'not_reported') return source === 'manual' ? 'awaiting' : 'not_evaluable';
  return 'not_evaluable'; // too_early, tracking and anything unknown: not judged
}

// How far below target a `below` result is; null for everything else
function severityOf(status) {
  if (BAND.includes(status)) return 'band';
  if (BAD.includes(status)) return 'bad';
  return null;
}

// Plain-text status labels (CSV exports). Mirrors the labels in frontend/src/components/kpis/kpiStatus.js.
const STATUS_LABELS = {
  achieved: 'Achieved', on_track: 'On track', at_risk: 'At risk', partial: 'Partially met', off_track: 'Off track', missed: 'Missed',
  too_early: 'Too early', no_data: 'No data yet', not_reported: 'Not reported', tracking: 'Tracking only', unavailable: 'Unavailable'
};

module.exports = { BUCKETS, STATUS_LABELS, bucketOf, severityOf };
