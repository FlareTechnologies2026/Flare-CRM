import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { useAuth } from '../../context/AuthContext';
import { canEditLead } from '../../utils/leadFormat';
import { ArrowUpRightIcon, ClockIcon } from '@heroicons/react/24/outline';
import RingGauge from '../ui/RingGauge';
import AvatarStack from '../ui/AvatarStack';
import { boardAPI, leadAPI, kpiAPI, goalAPI } from '../../services/api';
import { OPEN_STAGES, normalizeStage, stageLabel } from '../../utils/leadStages';
import { formatDate } from '../../utils/dateUtils';
import { goalState, Pill } from '../goals/goalMeta';

// Dashboard building blocks in the glass style: stat tiles, project cards with ring gauges, the lead pipeline as
// columns, the KPI pulse (leaderboard + goals), and recent activity. Each loads its own data and hides itself when
// there is nothing to show or the person may not see it.
const useLoad = (load, deps = []) => {
  const [state, setState] = useState({ data: null, failed: false });
  useEffect(() => {
    let cancelled = false;
    load().then((data) => { if (!cancelled) setState({ data, failed: false }); }).catch(() => { if (!cancelled) setState({ data: null, failed: true }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
};
const listOf = (res) => { const d = res.data.data; return Array.isArray(d) ? d : (d && (d.items || d.boards || d.leads)) || []; };

export const SectionTitle = ({ title, hint, action }) => (
  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
    <div>
      <h2 className="text-lg font-semibold tracking-tight text-ink dark:text-white">{title}</h2>
      {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
    {action}
  </div>
);

const MoreLink = ({ to, children = 'Open' }) => (
  <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition-colors hover:text-ink dark:text-slate-400 dark:hover:text-white">
    {children} <ArrowUpRightIcon className="h-3.5 w-3.5" />
  </Link>
);

export const Greeting = ({ user, subtitle }) => {
  const h = new Date().getHours();
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight text-ink dark:text-white">{h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}, {user?.firstName}</h1>
      {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
    </div>
  );
};

// stats: [{ title, value, sub, to, tone? }]  Flat columns split by thin rules, centred: title, a large value, one line of context
export const StatTiles = ({ stats }) => (
  <div className={`grid grid-cols-2 gap-y-5 ${stats.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
    {stats.map((s, i) => (
      <Link key={s.title} to={s.to} className={`group block min-w-0 border-black/20 px-4 text-center dark:border-white/40 ${i % 2 === 0 ? 'border-l-0' : 'border-l'} ${stats.length >= 4 ? (i === 0 ? 'xl:border-l-0' : 'xl:border-l') : 'lg:border-l lg:first:border-l-0'}`}>
        <p className="text-base font-semibold text-ink dark:text-white">{s.title}</p>
        <p className={`mt-3 truncate text-4xl font-bold tracking-tight ${s.tone === 'bad' && s.value ? 'text-rose-600 dark:text-rose-300' : 'text-ink dark:text-white'}`}>{s.value}</p>
        {s.sub && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{s.sub}</p>}
      </Link>
    ))}
  </div>
);

// Boards as project cards (the video's "cases in progress"): open cards, team, and two rings
const ProjectCard = ({ b }) => {
  const people = (b.members || []).map((m) => m.user).filter((u) => u && typeof u === 'object');
  const open = b.openCards || 0;
  const overdue = b.overdueCards || 0;
  const onSchedule = open ? Math.round(((open - overdue) / open) * 100) : 100;
  return (
    <Link to={`/boards/${b._id}`} className="group glass flex flex-col !rounded-md p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-lift">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink dark:text-white">{b.name}</p>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{b.client?.companyName || 'Internal'}</p>
        </div>
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-white/70 bg-white/70 text-slate-500 transition-colors group-hover:bg-ink group-hover:text-white dark:border-white/[0.08] dark:bg-white/[0.06] dark:group-hover:bg-white dark:group-hover:text-ink">
          <ArrowUpRightIcon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <div><p className="text-xl font-semibold text-ink dark:text-white">{open}</p><p className="text-xs text-slate-500">Open cards</p></div>
        <div><p className="text-xl font-semibold text-ink dark:text-white">{people.length}</p><p className="text-xs text-slate-500">Team members</p></div>
      </div>
      <div className="mt-4 flex items-center justify-around">
        <RingGauge pct={onSchedule} value={`${onSchedule}%`} label="On schedule" size={88} tone={onSchedule >= 80 ? 'good' : onSchedule >= 50 ? 'warn' : 'bad'} />
        <RingGauge pct={open ? (overdue / open) * 100 : 0} value={overdue} label="Overdue" size={88} tone={overdue ? 'bad' : 'accent'} />
      </div>
      <div className="mt-4 border-t border-white/70 pt-3 dark:border-white/[0.06]">
        {people.length ? <AvatarStack people={people} max={5} size="sm" /> : <p className="text-xs text-slate-400">No members yet</p>}
      </div>
    </Link>
  );
};

export const ProjectsGrid = ({ scope = null, limit = 8, title = 'Projects in progress', hint = 'Boards with open work' }) => {
  const { data, failed } = useLoad(() => boardAPI.getAll(scope ? { scope } : undefined).then(listOf), [scope]);
  if (failed || (data && data.length === 0)) return null;
  const boards = (data || []).filter((b) => !b.archivedAt).sort((a, b) => (b.overdueCards || 0) - (a.overdueCards || 0) || (b.openCards || 0) - (a.openCards || 0)).slice(0, limit);
  return (
    <section>
      <SectionTitle title={title} hint={hint} action={<MoreLink to="/boards">All boards</MoreLink>} />
      {!data ? <div className="h-64 animate-pulse rounded-lg bg-white/50 dark:bg-white/[0.04]" /> : (
        <div className="stagger-children grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {boards.map((b) => <ProjectCard key={b._id} b={b} />)}
        </div>
      )}
    </section>
  );
};

// Open leads as pipeline columns. Drag a lead into another stage and it moves straight away (no dialog); if the server
// refuses, e.g. Proposal Sent needs an amount, the card goes back and the reason is shown.
const leadTitle = (l) => l.company || `${l.firstName || ''} ${l.lastName || ''}`.trim() || 'Lead';

const PipelineCard = ({ l, today, canDrag, onOpen }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: l._id, disabled: !canDrag });
  const due = l.nextFollowUpDate ? String(l.nextFollowUpDate).slice(0, 10) : null;
  const late = due && due < today;
  return (
    <div ref={setNodeRef} {...attributes} {...(canDrag ? listeners : {})} role="button" tabIndex={0} aria-label={leadTitle(l)}
      onClick={() => onOpen(l)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(l); else if (canDrag && listeners?.onKeyDown) listeners.onKeyDown(e); }}
      className={`rounded-md border border-slate-200 bg-white px-3 py-2.5 transition-colors hover:border-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-white/10 dark:bg-[#0d0d0d] dark:hover:border-white/30 ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${isDragging ? 'opacity-30' : ''}`}>
      <p className="truncate text-sm font-semibold text-ink dark:text-white">{leadTitle(l)}</p>
      <p className={`mt-1 truncate text-xs ${late ? 'text-rose-600 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400'}`}>
        {due ? `${late ? 'Follow-up overdue' : 'Follow up'} · ${formatDate(due, 'd MMM')}` : 'No follow-up date'}
      </p>
    </div>
  );
};

const PipelineColumn = ({ stage, items, loaded, lit, children }) => {
  const { setNodeRef } = useDroppable({ id: `stage:${stage}` });
  return (
    <div ref={setNodeRef} className="group flex min-h-[10rem] w-60 flex-shrink-0 flex-col sm:w-auto sm:min-w-[11rem] sm:flex-1 sm:basis-0">
      <div className={`flex items-center justify-center gap-2 border-l border-black/20 px-3 py-0.5 group-first:border-l-0 dark:border-white/40 ${lit ? 'underline underline-offset-4' : ''}`}>
        <span className="truncate text-sm font-semibold text-ink dark:text-white">{stageLabel(stage)}</span>
        <span className="text-sm tabular-nums text-slate-500 dark:text-slate-400">{items.length}</span>
      </div>
      <div className="flex-1 p-3">
        {children}
        {loaded && items.length === 0 && <p className={`rounded-md border border-dashed py-4 text-center text-xs ${lit ? 'border-ink text-ink dark:border-white dark:text-white' : 'border-transparent text-slate-400 dark:text-slate-500'}`}>{lit ? 'Drop here' : 'No leads'}</p>}
      </div>
    </div>
  );
};

export const PipelineColumns = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [leads, setLeads] = useState(null);
  const [failed, setFailed] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [overStage, setOverStage] = useState(null);

  const load = () => leadAPI.getAll({ limit: 100 }).then(listOf).then((d) => { setLeads(d); setFailed(false); }).catch(() => setFailed(true));
  useEffect(() => { load(); }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  );
  const collision = (args) => { const within = args.pointerCoordinates ? pointerWithin(args) : []; return within.length ? within : closestCenter(args); };

  if (failed) return null;
  const all = leads || [];
  const today = new Date().toISOString().slice(0, 10);
  const columns = OPEN_STAGES.map((stage) => ({ stage, items: all.filter((l) => normalizeStage(l.stage) === stage) }));
  const active = activeId ? all.find((l) => l._id === activeId) : null;
  const target = active && overStage && overStage !== normalizeStage(active.stage) ? overStage : null;

  const move = async (lead, to) => {
    const from = lead.stage;
    setLeads((cur) => (cur || []).map((l) => (l._id === lead._id ? { ...l, stage: to } : l)));
    try {
      const body = { stage: to };
      if (to === 'proposal_sent' && lead.proposal?.amount) body.proposal = { amount: lead.proposal.amount, currency: lead.proposal.currency || 'INR', date: lead.proposal.date || today };
      await leadAPI.updateStage(lead._id, body);
      toast.success(`${leadTitle(lead)} moved to ${stageLabel(to)}`);
    } catch (err) {
      setLeads((cur) => (cur || []).map((l) => (l._id === lead._id ? { ...l, stage: from } : l)));
      const detail = err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not move the lead';
      toast.error(`${leadTitle(lead)} was not moved: ${detail}. Open the lead to change this stage.`);
    }
  };
  const onDragEnd = ({ active: a, over }) => {
    const lead = all.find((l) => l._id === a.id);
    const to = over ? String(over.id).replace('stage:', '') : null;
    setOverStage(null);
    setActiveId(null);
    if (lead && to && OPEN_STAGES.includes(to) && to !== normalizeStage(lead.stage)) move(lead, to);
  };

  return (
    <section>
      <SectionTitle title="Lead pipeline" action={<MoreLink to="/leads">All leads</MoreLink>} />
      <DndContext sensors={sensors} collisionDetection={collision}
        onDragStart={({ active: a }) => { setActiveId(a.id); setOverStage(null); }}
        onDragOver={({ over }) => setOverStage(over ? String(over.id).replace('stage:', '') : null)}
        onDragCancel={() => { setActiveId(null); setOverStage(null); }}
        onDragEnd={onDragEnd}>
        <div className="flex overflow-x-auto pt-1 [scrollbar-width:thin]">
          {columns.map((c) => (
            <PipelineColumn key={c.stage} stage={c.stage} items={c.items} loaded={!!leads} lit={target === c.stage}>
              <ul className="space-y-2">
                {c.items.slice(0, 4).map((l) => (
                  <li key={l._id}><PipelineCard l={l} today={today} canDrag={canEditLead(user, l)} onOpen={(x) => navigate(`/leads/${x._id}`)} /></li>
                ))}
                {c.items.length > 4 && <li className="px-2 text-xs text-slate-400">+{c.items.length - 4} more</li>}
              </ul>
            </PipelineColumn>
          ))}
        </div>
        <DragOverlay>
          {active ? <div className="rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-ink shadow-lift dark:border-white/20 dark:bg-[#111111] dark:text-white">{leadTitle(active)}</div> : null}
        </DragOverlay>
      </DndContext>
    </section>
  );
};

// KPI pulse: this month's leaderboard (top 3 or your own standing) and the active goals' progress rings
export const KpiPulse = ({ personal = false }) => {
  const board = useLoad(() => kpiAPI.getLeaderboard().then((r) => r.data.data));
  const goals = useLoad(() => goalAPI.list({ status: 'active' }).then((r) => r.data.data));
  const lb = board.data;
  const top = lb ? lb.rows.slice(0, 3) : [];
  const me = lb && lb.me;
  const goalList = (goals.data || []).slice(0, 4);
  if (board.failed && goals.failed) return null;
  return (
    <section className="grid grid-cols-1 gap-6 lg:grid-cols-5 lg:gap-0">
      <div className="lg:col-span-2 lg:pr-6">
        <SectionTitle title={lb ? lb.month.label : 'This month'} action={<MoreLink to="/kpis?tab=leaderboard">Leaderboard</MoreLink>} />
        <div>
        {personal && me && (
          <div className="mb-4 flex items-center gap-4 rounded-md bg-white/70 p-3 dark:bg-white/[0.04]">
            <RingGauge pct={me.score == null ? 0 : Math.min(100, me.score)} value={me.score == null ? '—' : me.score} label="Your score" size={84} tone={me.score >= 100 ? 'good' : me.score >= 80 ? 'accent' : 'warn'} />
            <div className="text-sm">
              <p className="text-2xl font-semibold text-ink dark:text-white">{me.rank ? `#${me.rank}` : 'Not ranked'}</p>
              <p className="text-slate-500">{me.rank ? `of ${lb.totalRanked} people` : me.reason}</p>
            </div>
          </div>
        )}
        {top.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">{lb ? 'Nobody is ranked yet this month.' : 'Loading…'}</p> : (
          <ol className="stagger-children space-y-2">
            {top.map((p) => (
              <li key={p.user} className="flex items-center gap-3 rounded-md bg-white/60 px-3 py-2 dark:bg-white/[0.03]">
                <span className="w-6 text-center text-lg">{['🥇', '🥈', '🥉'][p.rank - 1] || `#${p.rank}`}</span>
                <AvatarStack people={[{ _id: p.user, firstName: p.firstName, lastName: p.lastName }]} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink dark:text-white">{p.firstName} {p.lastName}</span>
                <span className="text-sm font-semibold text-ink dark:text-white">{p.score}</span>
              </li>
            ))}
          </ol>
        )}
        </div>
      </div>
      <div className="border-black/20 dark:border-white/40 lg:col-span-3 lg:border-l lg:pl-6">
        <SectionTitle title="Goals" action={<MoreLink to="/kpis?tab=goals">All goals</MoreLink>} />
        <div>
        {goalList.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">{goals.data ? 'No active goals.' : 'Loading…'}</p> : (
          <div className="stagger-children grid grid-cols-2 gap-3 md:grid-cols-4">
            {goalList.map((g) => (
              <Link key={g.id} to={`/kpis/goals/${g.id}`} className="flex flex-col items-center gap-2 rounded-md bg-white/60 p-3 text-center transition-all hover:-translate-y-0.5 hover:shadow-glass dark:bg-white/[0.03]">
                <RingGauge pct={g.rollup.progressPct || 0} value={g.rollup.progressPct === null ? '—' : `${g.rollup.progressPct}%`} label="on target" size={80}
                  tone={g.rollup.progressPct === null ? 'accent' : g.rollup.progressPct >= 70 ? 'good' : g.rollup.progressPct >= 40 ? 'warn' : 'bad'} />
                <span className="line-clamp-2 text-xs font-medium text-ink dark:text-white">{g.title}</span>
                <Pill meta={goalState(g)} />
              </Link>
            ))}
          </div>
        )}
        </div>
      </div>
    </section>
  );
};

export const ActivityList = ({ items = [], title = 'Recent activity' }) => (
  <section>
    <p className="mb-3 flex items-center gap-2 font-semibold text-ink dark:text-white"><ClockIcon className="h-5 w-5 text-slate-400" /> {title}</p>
    {items.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No recent activity</p> : (
      <ul className="stagger-children divide-y divide-black/20 dark:divide-white/40">
        {items.slice(0, 6).map((a, i) => (
          <li key={a._id || i} className="flex items-start gap-3 py-2.5">
            <AvatarStack people={[{ _id: a.user?._id || i, firstName: a.user?.firstName || '•', lastName: a.user?.lastName }]} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-ink dark:text-slate-100">{a.description}</p>
              <p className="text-xs text-slate-400">{a.user?.firstName ? `${a.user.firstName} · ` : ''}{formatDate(a.createdAt, 'd MMM, h:mm a')}</p>
            </div>
          </li>
        ))}
      </ul>
    )}
  </section>
);

// The cards assigned to you, soonest due first (from /dashboard/my-work)
export const MyCardsList = ({ DueBadge, load }) => {
  const { data, failed } = useLoad(load);
  if (failed) return null;
  const cards = (data && data.cards) || [];
  const now = new Date();
  return (
    <section className="glass !rounded-md p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold text-ink dark:text-white">Your cards</p>
        <MoreLink to="/boards">Boards</MoreLink>
      </div>
      {!data ? <p className="py-6 text-center text-sm text-slate-400">Loading…</p> : cards.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No cards assigned to you.</p> : (
        <ul className="stagger-children max-h-80 space-y-2 overflow-y-auto pr-1">
          {cards.map((card) => {
            const trello = card.source === 'trello';
            const Row = trello ? 'a' : Link; // a Trello card opens in Trello
            const target = trello ? { href: card.url, target: '_blank', rel: 'noopener noreferrer' } : { to: `/boards/${card.board._id}/cards/${card._id}` };
            return (
            <li key={card._id}>
              <Row {...target} className="flex items-center justify-between gap-3 rounded-md bg-white/70 p-3 transition-all hover:-translate-y-0.5 hover:shadow-glass dark:bg-white/[0.04]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink dark:text-white">{card.title}</span>
                  <span className="block truncate text-xs text-slate-500">{card.board.name}{trello ? ' · Trello' : card.list ? ` · ${card.list.name}` : ''}</span>
                </span>
                <span className="flex-shrink-0"><DueBadge card={card} now={now} /></span>
              </Row>
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
