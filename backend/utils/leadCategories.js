// The only valid Lead categories. Stable internal values everywhere (database, API, broadcasts);
// the labels are for display. A Lead with no category is a legacy record that "needs categorization":
// that is a missing value, never a third category.
const LEAD_CATEGORIES = ['custom_development', 'general_marketing', 'cosmo'];

const LEAD_CATEGORY_LABELS = {
  custom_development: 'Custom Development',
  general_marketing: 'General Marketing',
  cosmo: 'Cosmo'
};

const isLeadCategory = (v) => LEAD_CATEGORIES.includes(v);

// Mongo filter for a category filter value used by list/search endpoints:
//   any value in LEAD_CATEGORIES               -> exactly that category
//   'uncategorized'                            -> legacy leads with no category
//   'categorized'                              -> either valid category
// Anything else returns null (no filtering).
function categoryFilter(value) {
  if (isLeadCategory(value)) return { category: value };
  if (value === 'uncategorized') return { category: { $nin: LEAD_CATEGORIES } };
  if (value === 'categorized') return { category: { $in: LEAD_CATEGORIES } };
  return null;
}

// "Custom Development, General Marketing or Cosmo" for validation messages.
const categoryListText = () => {
  const labels = LEAD_CATEGORIES.map((c) => LEAD_CATEGORY_LABELS[c]);
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
};

module.exports = { categoryListText, LEAD_CATEGORIES, LEAD_CATEGORY_LABELS, isLeadCategory, categoryFilter };
