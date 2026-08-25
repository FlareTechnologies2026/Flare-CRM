import React, { useState, useEffect } from 'react';
import { Combobox } from '@headlessui/react';
import { CheckIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useFloating, autoUpdate, offset, flip, size, FloatingPortal } from '@floating-ui/react';
import { userAPI } from '../../services/api';

const EmployeePicker = ({ value = [], onChange, label = 'Assign employees', options: fixedOptions }) => {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);

  const { refs, floatingStyles } = useFloating({
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, elements, rects }) {
          Object.assign(elements.floating.style, {
            maxHeight: `${Math.min(availableHeight, 240)}px`,
            minWidth: `${rects.reference.width}px`,
          });
        },
      }),
    ],
  });

  useEffect(() => {
    if (fixedOptions) {
      const q = query.trim().toLowerCase();
      const filtered = !q
        ? fixedOptions
        : fixedOptions.filter((u) => {
            const name = `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase();
            const role = (u.role || '').toLowerCase();
            return name.includes(q) || role.includes(q);
          });
      setOptions(filtered);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    const timeout = setTimeout(() => {
      userAPI.getAssignable({ search: query })
        .then(res => { if (active) setOptions(res.data.data); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; clearTimeout(timeout); };
  }, [query, fixedOptions]);

  const selectedIds = value.map(u => u._id);

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{label}</label>
      <Combobox value={value} onChange={onChange} multiple by="_id">
        <div ref={refs.setReference}>
          {value.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-1.5">
              {value.map(u => (
                <span
                  key={u._id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary-100 text-primary-800 dark:bg-primary-900 dark:text-primary-200 text-xs"
                >
                  {u.firstName} {u.lastName}
                  <button type="button" onClick={() => onChange(value.filter(v => v._id !== u._id))}>
                    <XMarkIcon className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <Combobox.Input
            className="input"
            placeholder="Search employee..."
            onChange={(e) => setQuery(e.target.value)}
            displayValue={() => query}
          />
        </div>
        <FloatingPortal>
          <Combobox.Options
            ref={refs.setFloating}
            style={floatingStyles}
            className="z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md shadow-lg overflow-auto"
          >
            {loading && <div className="px-4 py-2 text-sm text-gray-500">Searching...</div>}
            {!loading && options.length === 0 && (
              <div className="px-4 py-2 text-sm text-gray-500">No matches</div>
            )}
            {options.map(u => (
              <Combobox.Option
                key={u._id}
                value={u}
                className={({ active }) => `px-4 py-2 text-sm cursor-pointer ${active ? 'bg-primary-50 dark:bg-gray-700' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span>
                    {u.firstName} {u.lastName}{' '}
                    <span className="text-gray-400 capitalize">· {u.role?.replace('_', ' ')}</span>
                  </span>
                  {selectedIds.includes(u._id) && <CheckIcon className="h-4 w-4 text-primary-900" />}
                </div>
              </Combobox.Option>
            ))}
          </Combobox.Options>
        </FloatingPortal>
      </Combobox>
    </div>
  );
};

export default EmployeePicker;
