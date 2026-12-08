import React from 'react';
import { BuildingOffice2Icon, UserIcon } from '@heroicons/react/24/outline';

export const ENTITY_LABELS = { individual: 'Individual', company: 'Company' };

// Small badge showing whether a record is a person or an organisation.
export const EntityBadge = ({ type, className = '' }) => {
  const company = type === 'company';
  const Icon = company ? BuildingOffice2Icon : UserIcon;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
        company
          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
      } ${className}`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {company ? 'Company' : 'Individual'}
    </span>
  );
};

// Segmented control. With `allowAll` it is a list filter (All / Individuals / Companies);
// without it, it is the "who is this record?" choice in a create form.
const EntityTypeSwitch = ({ value, onChange, allowAll = false, disabled = false, label = 'Type' }) => {
  const options = [
    ...(allowAll ? [{ value: '', label: 'All' }] : []),
    { value: 'individual', label: allowAll ? 'Individuals' : 'Individual', Icon: UserIcon },
    { value: 'company', label: allowAll ? 'Companies' : 'Company', Icon: BuildingOffice2Icon },
  ];
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-full border border-ink-line bg-white/80 p-1 dark:border-white/10 dark:bg-white/[0.04]">
      {options.map(({ value: v, label: text, Icon }) => {
        const selected = value === v;
        return (
          <button
            key={v || 'all'}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-60 ${
              selected
                ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink'
                : 'text-slate-600 hover:text-ink dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
            {text}
          </button>
        );
      })}
    </div>
  );
};

export default EntityTypeSwitch;
