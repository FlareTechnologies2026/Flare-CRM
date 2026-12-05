import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';

// The scene behind the public pages (Welcome, Login): soft accent glows and a few floating glass pills that echo the
// pipeline cards inside the app. Purely decorative (aria-hidden); the pills hide on small screens. `pick` limits them to
// some of the four corners (by index), so they stay clear of a page's own content.
const PILLS = [
  { mark: 'NB', title: 'New brief', sub: 'Waiting for review', pos: 'left-[6%] top-[16%]', delay: 0 },
  { mark: 'PS', title: 'Proposal sent', sub: 'Follow-up in 2 days', pos: 'right-[7%] top-[12%]', delay: 0.5 },
  { mark: 'KP', title: 'KPI check-in', sub: '92% of target', pos: 'right-[9%] bottom-[16%]', delay: 1 },
  { mark: 'DW', title: 'Deal won', sub: 'Client created', pos: 'left-[9%] bottom-[12%]', delay: 1.5 }
];

const PortalBackdrop = ({ pick = null }) => {
  const reduce = useReducedMotion();
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <div className="absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-primary-300/30 blur-3xl dark:bg-primary-500/15" />
      <div className="absolute -bottom-48 -right-32 h-[30rem] w-[30rem] rounded-full bg-white/80 blur-3xl dark:bg-primary-900/30" />
      <div className="absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-primary-200/40 blur-3xl dark:bg-primary-700/10" />
      {PILLS.filter((_, i) => !pick || pick.includes(i)).map((p) => (
        <motion.div
          key={p.title}
          className={`absolute hidden items-center gap-3 rounded-full border border-white/80 bg-white/60 py-2 pl-2 pr-5 shadow-glass backdrop-blur-xl md:flex dark:border-white/[0.08] dark:bg-white/[0.04] dark:shadow-glass-dark ${p.pos}`}
          initial={reduce ? false : { opacity: 0, y: 16 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: [0, -8, 0] }}
          transition={reduce ? { duration: 0 } : { opacity: { duration: 0.8, delay: 0.4 + p.delay * 0.3 }, y: { duration: 6, delay: p.delay, repeat: Infinity, ease: 'easeInOut' } }}
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-primary-100 text-[11px] font-bold text-primary-800 dark:bg-primary-500/20 dark:text-primary-100">{p.mark}</span>
          <span>
            <span className="block text-sm font-semibold text-ink dark:text-white">{p.title}</span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">{p.sub}</span>
          </span>
        </motion.div>
      ))}
    </div>
  );
};

export default PortalBackdrop;
