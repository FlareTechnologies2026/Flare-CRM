// Mirrors backend/utils/leadStages.js. The server is authoritative; this is what the UI lists and how it labels stages.
export const LEAD_STAGES = [
  { value: 'new', label: 'New', open: true },
  { value: 'contacted', label: 'Contacted', open: true },
  { value: 'discovery_call', label: 'Discovery Call', open: true },
  { value: 'proposal_sent', label: 'Proposal Sent', open: true },
  { value: 'negotiation', label: 'Negotiation', open: true },
  { value: 'won', label: 'Won', open: false },
  { value: 'lost', label: 'Lost', open: false },
];

export const OPEN_STAGES = LEAD_STAGES.filter((s) => s.open).map((s) => s.value);
export const CLOSED_STAGES = LEAD_STAGES.filter((s) => !s.open).map((s) => s.value);
export const STAGE_LABELS = Object.fromEntries(LEAD_STAGES.map((s) => [s.value, s.label]));

// Names used before the pipeline revamp; records keep them until the one-time migration has run.
const LEGACY_STAGE_MAP = { qualified: 'contacted', proposal: 'proposal_sent' };

export const normalizeStage = (v) => (Object.prototype.hasOwnProperty.call(LEGACY_STAGE_MAP, v) ? LEGACY_STAGE_MAP[v] : v);
export const isOpenStage = (stage) => OPEN_STAGES.includes(normalizeStage(stage));
export const stageLabel = (stage) => STAGE_LABELS[normalizeStage(stage)] || stage;
