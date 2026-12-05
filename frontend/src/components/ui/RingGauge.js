import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';

// A ring gauge (0-100%) that draws itself in. `value` is the big number in the middle (any text), `pct` fills the ring.
const TONES = { accent: 'stroke-primary-500', good: 'stroke-emerald-500', warn: 'stroke-amber-400', bad: 'stroke-rose-500', ink: 'stroke-ink dark:stroke-white' };

const RingGauge = ({ pct, value, label, size = 96, stroke = 7, tone = 'accent' }) => {
  const reduce = useReducedMotion();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-ink-line dark:stroke-white/10" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" className={TONES[tone] || TONES.accent}
          strokeDasharray={c} initial={{ strokeDashoffset: reduce ? c * (1 - p / 100) : c }} animate={{ strokeDashoffset: c * (1 - p / 100) }}
          transition={{ duration: reduce ? 0 : 1.1, ease: [0.2, 0.8, 0.2, 1], delay: 0.15 }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="text-lg font-semibold tracking-tight text-ink dark:text-white">{value}</span>
        {label && <span className="mt-0.5 max-w-[80%] text-[10px] text-slate-500 dark:text-slate-400">{label}</span>}
      </div>
    </div>
  );
};

export default RingGauge;
