// Mirrors backend/utils/leadCategories.js. The server is authoritative (it validates every request); this is only
// what the UI lists and how it labels them, so the two labels read the same in forms, lists, details and broadcasts.
export const LEAD_CATEGORIES = [
  { value: 'custom_development', label: 'Custom Development', hint: 'Bespoke software & product work' },
  { value: 'general_marketing', label: 'General Marketing', hint: 'Newsletters, offers & announcements' },
  { value: 'cosmo', label: 'Cosmo', hint: 'Cosmo leads' },
];

export const CATEGORY_LABELS = Object.fromEntries(LEAD_CATEGORIES.map((c) => [c.value, c.label]));
export const NEEDS_CATEGORY_LABEL = 'Needs categorization';

export const categoryLabel = (value) => CATEGORY_LABELS[value] || NEEDS_CATEGORY_LABEL;
