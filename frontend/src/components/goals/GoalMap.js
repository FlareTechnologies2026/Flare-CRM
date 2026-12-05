import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { goalState, Pill, personName } from './goalMeta';
import AvatarStack from '../ui/AvatarStack';

// The goals "work map" (like a journey view): company goals -> the team goals under them -> the KPIs that show how
// each is going, joined by curved lines. A line's colour is the goal's latest check-in (blue on track, amber caution,
// red dashed off track); KPI lines are red dashed when more of that KPI's results are below target than on it.
// Hovering a node highlights its connections. Scrolls sideways on small screens.
const LINE = {
  on_track: { stroke: 'rgb(var(--primary-500))', dash: null },
  caution: { stroke: '#f59e0b', dash: null },
  off_track: { stroke: '#f43f5e', dash: '5 5' },
  none: { stroke: 'rgba(100,116,139,0.45)', dash: null }
};

// One lane per top-level goal: the goal, every goal under it, and the KPIs those goals link to. Lines stay inside
// their lane, so they are short and rarely cross. A KPI linked from two lanes appears in both.
function buildBands(goals) {
  const ids = new Set(goals.map((g) => g.id));
  const roots = goals.filter((g) => !g.parent || !ids.has(g.parent));
  const childrenOf = (id) => goals.filter((g) => g.parent === id);
  return roots.map((root) => {
    const desc = [];
    const seen = new Set([root.id]);
    const walk = (g) => childrenOf(g.id).forEach((c) => { if (seen.has(c.id)) return; seen.add(c.id); desc.push(c); walk(c); });
    walk(root);
    const kpis = new Map();
    [root, ...desc].forEach((g) => (g.kpiSummaries || []).forEach((k) => {
      if (!kpis.has(k.id)) kpis.set(k.id, { ...k, node: `k:${root.id}:${k.id}`, goals: [] });
      kpis.get(k.id).goals.push(g.id);
    }));
    return { root, desc, kpis: [...kpis.values()] };
  });
}

const GoalNode = ({ g, jobRoleLabel, setRef, active, onHover }) => (
  <Link ref={setRef} to={`/kpis/goals/${g.id}`} onMouseEnter={() => onHover(g.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(g.id)} onBlur={() => onHover(null)}
    className={`group relative block rounded-3xl border p-3 transition-all duration-300 ${active === false ? 'opacity-40' : ''} ${active ? 'border-transparent bg-ink text-white shadow-lift dark:bg-white dark:text-ink' : 'border-white bg-white hover:-translate-y-0.5 hover:shadow-glass dark:border-white/[0.06] dark:bg-[#1a1d24]'}`}>
    <div className="flex items-center gap-2.5">
      <AvatarStack people={g.owner ? [{ _id: g.owner._id, firstName: g.owner.firstName, lastName: g.owner.lastName }] : []} size="sm" />
      <div className="min-w-0 flex-1">
        <p className={`line-clamp-2 text-sm font-medium leading-snug ${active ? '' : 'text-ink dark:text-white'}`}>{g.title}</p>
        <p className={`truncate text-[11px] ${active ? 'opacity-70' : 'text-slate-500'}`}>{g.level === 'company' ? 'Company' : `Team${g.jobRole ? ` · ${jobRoleLabel(g.jobRole)}` : ''}`} · {personName(g.owner)}</p>
      </div>
    </div>
    <div className="mt-2 flex items-center justify-between gap-2">
      <Pill meta={goalState(g)} />
      <span className={`text-xs font-semibold ${active ? '' : 'text-ink dark:text-white'}`}>{g.rollup.progressPct === null ? '—' : `${g.rollup.progressPct}%`}</span>
    </div>
  </Link>
);

const KpiNode = ({ k, setRef, active, onHover }) => {
  const judged = k.good + k.below;
  return (
    <div ref={setRef} onMouseEnter={() => onHover(`k:${k.id}`)} onMouseLeave={() => onHover(null)}
      className={`rounded-3xl border px-3 py-2.5 transition-all duration-300 ${active === false ? 'opacity-40' : ''} ${active ? 'border-transparent bg-ink text-white shadow-lift dark:bg-white dark:text-ink' : 'border-white bg-white dark:border-white/[0.06] dark:bg-[#1a1d24]'}`}>
      <p className={`truncate text-sm font-medium ${active ? '' : 'text-ink dark:text-white'}`}>{k.name}</p>
      <p className={`text-[11px] ${active ? 'opacity-70' : 'text-slate-500'}`}>{judged ? `${k.good} of ${judged} on target` : 'Nothing to judge yet'}{k.awaiting ? ` · ${k.awaiting} awaiting` : ''}</p>
    </div>
  );
};

const GoalMap = ({ goals, jobRoleLabel }) => {
  const reduce = useReducedMotion();
  const box = useRef(null);
  const nodes = useRef(new Map());
  const [paths, setPaths] = useState([]);
  const [hover, setHover] = useState(null);
  const bands = useMemo(() => buildBands(goals), [goals]);
  const hasDesc = bands.some((b) => b.desc.length > 0);

  const edges = useMemo(() => {
    const out = [];
    bands.forEach((b) => {
      b.desc.forEach((g) => out.push({ from: g.parent, to: g.id, tone: (g.lastCheckIn && g.lastCheckIn.status) || 'none' }));
      b.kpis.forEach((k) => k.goals.forEach((gid) => out.push({ from: gid, to: k.node, tone: k.below > k.good ? 'off_track' : k.good ? 'on_track' : 'none' })));
    });
    return out;
  }, [bands]);

  const measure = useCallback(() => {
    const root = box.current;
    if (!root) return;
    const r0 = root.getBoundingClientRect();
    setPaths(edges.map((e) => {
      const a = nodes.current.get(e.from);
      const b = nodes.current.get(e.to);
      if (!a || !b) return null;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const x1 = ra.right - r0.left;
      const y1 = ra.top + ra.height / 2 - r0.top;
      const x2 = rb.left - r0.left;
      const y2 = rb.top + rb.height / 2 - r0.top;
      const dx = Math.max(24, (x2 - x1) / 2);
      return { ...e, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`, x1, y1, x2, y2 };
    }).filter(Boolean));
  }, [edges]);

  useLayoutEffect(() => {
    measure();
    const settle = setTimeout(measure, 800); // again once the nodes have finished rising into place
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => { clearTimeout(settle); ro.disconnect(); };
  }, [measure]);

  const linked = (id) => {
    if (!hover) return null;
    if (id === hover) return true;
    return edges.some((e) => (e.from === hover && e.to === id) || (e.to === hover && e.from === id));
  };
  const ref = (id) => (el) => { if (el) nodes.current.set(id, el); else nodes.current.delete(id); };
  const headers = hasDesc ? ['Company goals', 'Goals under them', 'KPIs that show it'] : ['Goals', 'KPIs that show it'];
  const col = 'stagger-children relative flex flex-col justify-start gap-3';

  return (
    <div className="glass overflow-x-auto rounded-3xl p-4 sm:p-6">
      <div ref={box} className="relative grid min-w-[760px] gap-x-16 gap-y-6" style={{ gridTemplateColumns: `repeat(${headers.length}, minmax(0, 1fr))` }}>
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          {paths.map((p, i) => {
            const line = LINE[p.tone] || LINE.none;
            const on = !hover || p.from === hover || p.to === hover;
            return (
              <g key={`${p.from}-${p.to}`} style={{ opacity: on ? 1 : 0.15, transition: 'opacity 200ms' }}>
                <motion.path d={p.d} fill="none" style={{ stroke: line.stroke }} strokeWidth={hover && on ? 2.5 : 1.75} strokeDasharray={line.dash || undefined} strokeLinecap="round"
                  initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, delay: 0.25 + i * 0.04, ease: [0.2, 0.8, 0.2, 1] }} />
                <circle cx={p.x1} cy={p.y1} r="3.5" style={{ fill: line.stroke }} />
                <circle cx={p.x2} cy={p.y2} r="3.5" style={{ fill: line.stroke }} />
              </g>
            );
          })}
        </svg>
        {headers.map((h) => <p key={h} className="text-xs font-medium uppercase tracking-wide text-slate-400">{h}</p>)}
        {bands.map((b, bi) => (
          <React.Fragment key={b.root.id}>
            {bi > 0 && <div className="h-px bg-white/80 dark:bg-white/[0.06]" style={{ gridColumn: '1 / -1' }} />}
            <div className={col}><GoalNode g={b.root} jobRoleLabel={jobRoleLabel} setRef={ref(b.root.id)} active={linked(b.root.id)} onHover={setHover} /></div>
            {hasDesc && (
              <div className={col}>
                {b.desc.length === 0 ? null /* lines pass straight through to the KPIs */
                  : b.desc.map((g) => <GoalNode key={g.id} g={g} jobRoleLabel={jobRoleLabel} setRef={ref(g.id)} active={linked(g.id)} onHover={setHover} />)}
              </div>
            )}
            <div className={col}>
              {b.kpis.length === 0 ? <p className="py-3 text-center text-xs text-slate-400">No KPIs linked yet</p>
                : b.kpis.map((k) => <KpiNode key={k.node} k={k} setRef={ref(k.node)} active={linked(k.node)} onHover={(id) => setHover(id ? k.node : null)} />)}
            </div>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

export default GoalMap;
