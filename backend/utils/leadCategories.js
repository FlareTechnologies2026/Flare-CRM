// The only valid Lead categories. Stable internal values everywhere (database, API, broadcasts);
// the labels are for display. A Lead with no category is a legacy record that "needs categorization":
// that is a missing value, never a third category.
const LEAD_CATEGORIES = ['custom_development', 'general_marketing'];

const LEAD_CATEGORY_LABELS = {
  custom_development: 'Custom Development',
  general_marketing: 'General Marketing'
};

const isLeadCategory = (v) => LEAD_CATEGORIES.includes(v);

// Mongo filter for a category filter value used by list/search endpoints:
//   'custom_development' | 'general_marketing' -> exactly that category
//   'uncategorized'                            -> legacy leads with no category
//   'categorized'                              -> either valid category
// Anything else returns null (no filtering).
function categoryFilter(value) {
  if (isLeadCategory(value)) return { category: value };
  if (value === 'uncategorized') return { category: { $nin: LEAD_CATEGORIES } };
  if (value === 'categorized') return { category: { $in: LEAD_CATEGORIES } };
  return null;
}

module.exports = { LEAD_CATEGORIES, LEAD_CATEGORY_LABELS, isLeadCategory, categoryFilter };
