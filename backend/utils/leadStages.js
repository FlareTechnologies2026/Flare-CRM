// The only place lead stage names live. Everything else (Joi, model, filters, reports, emails) imports from here.
// Stored values are stable; labels are for display. Pipeline order is the order of this list.
const LEAD_STAGES = [
  { value: 'new', label: 'New', open: true },
  { value: 'contacted', label: 'Contacted', open: true },
  { value: 'discovery_call', label: 'Discovery Call', open: true },
  { value: 'proposal_sent', label: 'Proposal Sent', open: true },
  { value: 'negotiation', label: 'Negotiation', open: true },
  { value: 'won', label: 'Won', open: false },
  { value: 'lost', label: 'Lost', open: false }
];

const STAGE_VALUES = LEAD_STAGES.map((s) => s.value);
const OPEN_STAGES = LEAD_STAGES.filter((s) => s.open).map((s) => s.value);
const CLOSED_STAGES = LEAD_STAGES.filter((s) => !s.open).map((s) => s.value);
const LEAD_STAGE_LABELS = Object.fromEntries(LEAD_STAGES.map((s) => [s.value, s.label]));

// Names used before the pipeline was revamped. Records keep them until the one-time migration has run,
// so every read and every query must tolerate both. Keep this layer permanently.
const LEGACY_STAGE_MAP = { qualified: 'contacted', proposal: 'proposal_sent' };

// Maps a legacy stage name to its current one; anything else is returned unchanged.
const normalizeStage = (v) => (Object.prototype.hasOwnProperty.call(LEGACY_STAGE_MAP, v) ? LEGACY_STAGE_MAP[v] : v);

const isStage = (v) => STAGE_VALUES.includes(v);
const isOpen = (stage) => OPEN_STAGES.includes(normalizeStage(stage));
const stageLabel = (stage) => LEAD_STAGE_LABELS[normalizeStage(stage)] || stage;

// Every stored value that means `stage` (the current name plus any legacy name).
const storedStageValues = (stage) => {
  const target = normalizeStage(stage);
  return [target, ...Object.keys(LEGACY_STAGE_MAP).filter((old) => LEGACY_STAGE_MAP[old] === target)];
};

// Mongo filter value for `stage` / a list of stages, matching records stored under either name.
//   stageQuery('contacted') -> { $in: ['contacted', 'qualified'] }
const stageQuery = (stageOrList) => {
  const list = Array.isArray(stageOrList) ? stageOrList : [stageOrList];
  return { $in: [...new Set(list.flatMap(storedStageValues))] };
};

// Aggregation expression that yields the current stage name for a stored field, e.g. stageExpr('$stage').
const stageExpr = (field = '$stage') => ({
  $switch: {
    branches: Object.entries(LEGACY_STAGE_MAP).map(([old, current]) => ({ case: { $eq: [field, old] }, then: current })),
    default: field
  }
});

// The latest history entry for a stage change, tolerant of duplicate entries and legacy names.
const latestStageEntry = (history, stage) => {
  const target = normalizeStage(stage);
  return (history || [])
    .filter((h) => h && normalizeStage(h.stage) === target)
    .sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt))[0] || null;
};

module.exports = {
  LEAD_STAGES, STAGE_VALUES, OPEN_STAGES, CLOSED_STAGES, LEAD_STAGE_LABELS, LEGACY_STAGE_MAP,
  normalizeStage, isStage, isOpen, stageLabel, storedStageValues, stageQuery, stageExpr, latestStageEntry
};
