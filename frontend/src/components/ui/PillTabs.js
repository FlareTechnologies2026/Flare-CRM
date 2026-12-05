import React, { useId } from 'react';
import { LayoutGroup, motion } from 'framer-motion';

// Segmented pill tabs; the active pill slides between options. options: [{ key, label, count? }]
// Renders role="tablist" buttons; the caller shows the matching panel.
const PillTabs = ({ options, value, onChange, label, size = 'md', className = '' }) => {
  const id = useId();
  const pad = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm';
  return (
    <LayoutGroup id={id}>
      <div role="tablist" aria-label={label} className={`pill-tabs max-w-full overflow-x-auto [scrollbar-width:none] ${className}`}>
        {options.map((o) => {
          const active = o.key === value;
          return (
            <button key={o.key} type="button" role="tab" aria-selected={active} onClick={() => onChange(o.key)}
              className={`relative z-10 whitespace-nowrap rounded-full font-medium transition-colors ${pad} ${active ? 'text-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
              {active && <motion.span layoutId="pill" transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.8 }} className="absolute inset-0 -z-10 rounded-full bg-ink shadow-pill dark:bg-white" />}
              {o.label}
              {o.count !== undefined && o.count !== null && <span className={`ml-1.5 text-xs ${active ? 'opacity-70' : 'text-slate-400'}`}>{o.count}</span>}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
};

export default PillTabs;
