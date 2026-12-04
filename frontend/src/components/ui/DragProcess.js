import React, { useEffect, useRef, useState } from 'react';
import { useDndMonitor } from '@dnd-kit/core';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRightIcon } from '@heroicons/react/24/outline';

// Drag-to-process, from the reference video: while a card is dragged, a thin curved line runs from where it started,
// and over another column the card turns into a dark pill that says where it will go. Both render inside a DndContext.

const centre = (r) => (r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);

// The curved line from the drag's starting point to the dragged copy. Draws nothing until the copy has moved a little.
export function DragTrail() {
  const [line, setLine] = useState(null);
  const start = useRef(null);
  const frame = useRef(0);
  const clear = () => { cancelAnimationFrame(frame.current); start.current = null; setLine(null); };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useDndMonitor({
    onDragMove: ({ active }) => {
      if (!start.current) start.current = centre(active.rect.current.initial);
      const to = centre(active.rect.current.translated);
      if (!start.current || !to) return;
      const from = start.current;
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => setLine({ from, to }));
    },
    onDragEnd: clear,
    onDragCancel: clear
  });

  if (!line || Math.hypot(line.to.x - line.from.x, line.to.y - line.from.y) < 36) return null;
  const { from, to } = line;
  const mid = (from.x + to.x) / 2;
  return (
    <svg className="no-stagger pointer-events-none fixed inset-0 z-[998] h-full w-full text-primary-400" aria-hidden="true">
      <path d={`M ${from.x} ${from.y} C ${mid} ${from.y}, ${mid} ${to.y}, ${to.x} ${to.y}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" className="animate-dash-march" />
      <circle cx={from.x} cy={from.y} r="4.5" fill="white" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

// The floating copy of a dragged item. Over its own column it is the lifted card (children); over another column it
// becomes an ink pill naming the destination ("Move to Done"). `avatar` is a small round element shown in the pill.
export function ProcessOverlay({ target, avatar, children }) {
  const reduce = useReducedMotion();
  const swap = reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 34 };
  return (
    <div className="flex h-full items-center">
      <AnimatePresence initial={false} mode="popLayout">
        {target ? (
          <motion.div key="pill" initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }} transition={swap}
            className="flex w-max max-w-[20rem] cursor-grabbing items-center gap-2 rounded-full bg-ink py-1.5 pl-1.5 pr-5 text-sm font-semibold text-white shadow-pill dark:bg-white dark:text-ink">
            {avatar}
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/25 dark:border-ink/20"><ArrowRightIcon className="h-4 w-4" aria-hidden="true" /></span>
            <span className="truncate">{target}</span>
          </motion.div>
        ) : (
          <motion.div key="card" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={swap} className="w-full cursor-grabbing">
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Round initials for the pill (white ring on ink)
export const PillAvatar = ({ text }) => (
  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary-200 text-[11px] font-bold text-primary-900 ring-2 ring-white/30">{text || '?'}</span>
);
