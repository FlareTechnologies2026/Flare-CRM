import React from 'react';
import { Listbox } from '@headlessui/react';
import { CheckIcon, ChevronDownIcon } from '@heroicons/react/24/outline';

// A dropdown whose list we can style (a native <select> list ignores the theme): see-through glass,
// black text in light mode and white text in dark mode. options: [{ value, label }]
const FilterSelect = ({ label, value, onChange, options }) => (
  <Listbox value={value} onChange={onChange}>
    <div className="relative">
      <Listbox.Label className="block text-sm font-medium text-black dark:text-white">{label}</Listbox.Label>
      <Listbox.Button className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-black/20 bg-transparent px-3 py-2 text-left text-sm text-black focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-white/20 dark:text-white">
        <span className="truncate">{options.find((o) => o.value === value)?.label}</span>
        <ChevronDownIcon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
      </Listbox.Button>
      <Listbox.Options className="absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-black/15 bg-white/70 p-1 text-sm text-black shadow-xl backdrop-blur-xl focus:outline-none dark:border-white/20 dark:bg-black/60 dark:text-white">
        {options.map((o) => (
          <Listbox.Option key={o.value} value={o.value}
            className={({ active }) => `flex cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-1.5 ${active ? 'bg-black/10 dark:bg-white/15' : ''}`}>
            {({ selected }) => (
              <>
                <span className={`truncate ${selected ? 'font-semibold' : ''}`}>{o.label}</span>
                {selected && <CheckIcon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
              </>
            )}
          </Listbox.Option>
        ))}
      </Listbox.Options>
    </div>
  </Listbox>
);

export default FilterSelect;
