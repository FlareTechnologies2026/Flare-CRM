import React from 'react';
import { LEAD_CATEGORIES, CATEGORY_LABELS, NEEDS_CATEGORY_LABEL } from '../../utils/leadCategories';

const STYLES = {
  custom_development: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  general_marketing: 'bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300',
  cosmo: 'bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-300',
  none: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
};

// A lead's category, or an amber "Needs categorization" for legacy leads that have none (never a third category).
export const CategoryBadge = ({ value, className = '' }) => {
  const known = CATEGORY_LABELS[value];
  return (
    <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-medium ${STYLES[known ? value : 'none']} ${className}`}>
      {known || NEEDS_CATEGORY_LABEL}
    </span>
  );
};

// Required choice used when creating a lead (and importing leads). Nothing is preselected on purpose.
export const CategoryRadio = ({ value, onChange, error, name = 'category', disabled }) => (
  <fieldset aria-describedby={error ? `${name}-error` : undefined}>
    <legend className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Lead Category *</legend>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-required="true" aria-invalid={!!error}>
      {LEAD_CATEGORIES.map((c) => {
        const selected = value === c.value;
        return (
          <label
            key={c.value}
            className={`flex cursor-pointer items-start gap-3 rounded-3xl border px-4 py-3 transition-all focus-within:ring-2 focus-within:ring-primary-500 ${
              selected
                ? 'border-ink bg-white shadow-pill ring-1 ring-ink dark:border-white dark:bg-white/[0.08] dark:ring-white'
                : error
                  ? 'border-red-400 bg-white/80 dark:bg-white/[0.04]'
                  : 'border-ink-line bg-white/80 hover:-translate-y-0.5 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04]'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              type="radio"
              name={name}
              value={c.value}
              checked={selected}
              disabled={disabled}
              onChange={() => onChange(c.value)}
              className="mt-1 h-4 w-4 border-slate-300 text-ink focus:ring-primary-500 dark:text-white"
            />
            <span>
              <span className="block text-sm font-medium text-gray-900 dark:text-white">{c.label}</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">{c.hint}</span>
            </span>
          </label>
        );
      })}
    </div>
    {error && <p id={`${name}-error`} role="alert" className="ml-3 mt-1 text-sm text-red-600">{error}</p>}
  </fieldset>
);
