import React from 'react';
import { BuildingOffice2Icon, UserIcon } from '@heroicons/react/24/outline';

export const ENTITY_LABELS = { individual: 'Individual', company: 'Company' };

// Small badge showing whether a record is a person or an organisation.
export const EntityBadge = ({ type }) => {
  const company = type === 'company';
  const Icon = company ? BuildingOffice2Icon : UserIcon;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
        company
          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
      }`}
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
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-700 p-1">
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
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-60 disabled:cursor-not-allowed ${
              selected
                ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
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
