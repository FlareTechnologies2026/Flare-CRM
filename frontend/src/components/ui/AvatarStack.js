import React from 'react';

// Overlapping round avatars (initials; the CRM keeps no photos), with "+n" when there are more than `max`.
// people: [{ _id, firstName, lastName }]
const SHADES = ['bg-[#dfe6f6] text-[#3a4a7d]', 'bg-[#f6e3df] text-[#8a3b2e]', 'bg-[#e1f1e8] text-[#2d6a4a]', 'bg-[#f3ecd8] text-[#7a5a14]', 'bg-[#ece3f5] text-[#5b3a86]'];
const initials = (p) => `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase() || '?';
const shadeOf = (p) => SHADES[[...String(p._id || p.firstName || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0) % SHADES.length];

const AvatarStack = ({ people = [], max = 4, size = 'md' }) => {
  const dim = size === 'sm' ? 'h-7 w-7 text-[10px]' : 'h-9 w-9 text-xs';
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <div className="flex items-center">
      {shown.map((p, i) => (
        <span key={p._id || i} title={`${p.firstName || ''} ${p.lastName || ''}`.trim()}
          className={`${dim} ${shadeOf(p)} ${i ? (size === 'sm' ? '-ml-1.5' : '-ml-2.5') : ''} inline-flex items-center justify-center rounded-full border-2 border-white font-semibold shadow-sm dark:border-[#15171d]`}>
          {initials(p)}
        </span>
      ))}
      {more > 0 && <span className={`${dim} ${size === 'sm' ? '-ml-1.5' : '-ml-2.5'} inline-flex items-center justify-center rounded-full border-2 border-white bg-white/90 font-semibold text-slate-600 dark:border-[#15171d] dark:bg-white/10 dark:text-slate-300`}>+{more}</span>}
    </div>
  );
};

export default AvatarStack;
