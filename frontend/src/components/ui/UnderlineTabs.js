import React, { useId } from 'react';
import { LayoutGroup, motion } from 'framer-motion';

// Plain text tabs; a bar slides under the active one. options: [{ key, label, count? }]
const UnderlineTabs = ({ options, value, onChange, label, className = '' }) => {
  const id = useId();
  return (
    <LayoutGroup id={id}>
      <div role="tablist" aria-label={label} className={`flex items-center gap-6 ${className}`}>
        {options.map((o) => {
          const active = o.key === value;
          return (
            <button key={o.key} type="button" role="tab" aria-selected={active} onClick={() => onChange(o.key)}
              className={`relative whitespace-nowrap py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${active ? 'text-ink dark:text-white' : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
              {o.label}
              {o.count !== undefined && o.count !== null && <span className="ml-1.5 text-xs font-medium text-slate-400">{o.count.toLocaleString('en-IN')}</span>}
              {active && <motion.span layoutId="underline" transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.8 }} className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-ink dark:bg-white" />}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
};

export default UnderlineTabs;
