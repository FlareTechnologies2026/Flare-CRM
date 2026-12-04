import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useDraggable, useDroppable, useSensor, useSensors
} from '@dnd-kit/core';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CheckCircleIcon, XCircleIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import StageDialog from './StageDialog';
import AvatarStack from '../ui/AvatarStack';
import { DragTrail, PillAvatar, ProcessOverlay } from '../ui/DragProcess';
import { OPEN_STAGES, normalizeStage, stageLabel } from '../../utils/leadStages';
import { canEditLead, followUpInfo, personName } from '../../utils/leadFormat';
import { leadAPI } from '../../services/api';

// Open leads as stage columns. Drag a lead to another stage (or to Won / Lost) and the stage dialog opens with that
// stage chosen: the move happens only when it is confirmed there, with whatever that stage needs (proposal, reason).
const LIMIT = 200;
const ORDER = [...OPEN_STAGES, 'won', 'lost'];
const zoneId = (stage) => `stage:${stage}`;
const leadName = (l) => (l.entityType === 'company' ? l.company : personName(l)) || l.company || 'Lead';
const leadInitials = (l) => (l.entityType === 'company'
  ? (l.company || '?').slice(0, 2)
  : `${l.firstName?.[0] || ''}${l.lastName?.[0] || ''}`).toUpperCase() || '?';
const moveLabel = (stage) => (stage === 'won' ? 'Mark as Won' : stage === 'lost' ? 'Mark as Lost' : `Move to ${stageLabel(stage)}`);
const FOLLOW_TONE = { overdue: 'text-rose-600 dark:text-rose-300', due_today: 'text-amber-700 dark:text-amber-300', upcoming: 'text-slate-500 dark:text-slate-400', missing: 'text-slate-400' };

// Arrow keys jump the picked-up lead from column to column (Right/Down = next stage, Left/Up = previous)
const columnJump = (event, { context: { active, collisionRect, droppableRects } }) => {
  const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.code];
  if (!dir || !active || !collisionRect) return undefined;
  event.preventDefault();
  const centreX = collisionRect.left + collisionRect.width / 2;
  const centreY = collisionRect.top + collisionRect.height / 2;
  const zones = ORDER.map((s) => ({ stage: s, rect: droppableRects.get(zoneId(s)) })).filter((z) => z.rect);
  if (!zones.length) return undefined;
  const dist = ({ rect: r }) => Math.hypot(r.left + r.width / 2 - centreX, r.top + Math.min(r.height / 2, 40) - centreY);
  const here = zones.reduce((best, z, i) => (dist(z) < dist(zones[best]) ? i : best), 0);
  const { stage, rect: next } = zones[Math.min(zones.length - 1, Math.max(0, here + dir))];
  // Land just below a column's header pill, or in the middle of the short Won / Lost zones
  const y = stage === 'won' || stage === 'lost' ? next.top + (next.height - collisionRect.height) / 2 : next.top + 52;
  return { x: next.left + next.width / 2 - collisionRect.width / 2, y };
};

// The pill: avatar, name, follow-up; the owner's initials on the right
const LeadFace = ({ lead, dragging = false, pending = false, landed = false, overlay = false }) => {
  const info = followUpInfo(lead);
  const owner = lead.assignedTo && typeof lead.assignedTo === 'object' ? lead.assignedTo : null;
  return (
    <div className={`relative flex items-center gap-2.5 rounded-full border py-1.5 pl-1.5 pr-2 transition-[box-shadow,transform,background-color] duration-200 ${
      dragging ? 'border-dashed border-primary-300 bg-primary-50/50 shadow-none dark:border-primary-400/40 dark:bg-primary-500/10 [&>*]:opacity-30'
        : pending ? 'border-primary-300 bg-white shadow-glass ring-2 ring-primary-200 dark:bg-white/[0.08] dark:ring-primary-400/30'
          : 'border-white/80 bg-white/90 shadow-[0_1px_0_rgba(255,255,255,0.7)_inset,0_6px_16px_-10px_rgba(31,41,72,0.3)] hover:-translate-y-0.5 hover:shadow-glass dark:border-white/[0.06] dark:bg-white/[0.06]'
    } ${overlay ? 'shadow-lift' : ''} ${landed ? 'animate-landed' : ''}`}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-100 text-[11px] font-bold text-primary-800 dark:bg-primary-500/20 dark:text-primary-100">{leadInitials(lead)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink dark:text-white">
          {leadName(lead)}
          {lead.entityType !== 'company' && lead.company && <span className="font-normal text-slate-400"> · {lead.company}</span>}
        </span>
        <span className={`block truncate text-[11px] ${pending ? 'text-primary-700 dark:text-primary-200' : FOLLOW_TONE[info.state] || 'text-slate-500'}`}>
          {pending ? 'Waiting for you to confirm…' : info.state === 'missing' ? 'No follow-up date' : info.state === 'none' ? '' : `Follow-up ${info.label.charAt(0).toLowerCase()}${info.label.slice(1)}`}
        </span>
      </span>
      {pending
        ? <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" aria-hidden="true" />
        : owner && <AvatarStack people={[owner]} size="sm" />}
    </div>
  );
};

const LeadCard = ({ lead, canDrag, pending, landed, onOpen }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: lead._id, data: { stage: normalizeStage(lead.stage) }, disabled: !canDrag || pending });
  const describeIt = `${leadName(lead)}${lead.entityType !== 'company' && lead.company ? `, ${lead.company}` : ''}`;
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...(canDrag && !pending ? listeners : {})}
      role="button"
      tabIndex={0}
      aria-label={pending ? `${describeIt}, waiting for the stage change to be confirmed` : describeIt}
      aria-roledescription={canDrag ? 'draggable lead' : 'lead'}
      onClick={() => onOpen(lead)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen(lead); return; }
        if (canDrag && !pending && listeners?.onKeyDown) listeners.onKeyDown(e);
      }}
      className={`relative z-10 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
    >
      <LeadFace lead={lead} dragging={isDragging} pending={pending} landed={landed} />
    </div>
  );
};

// One animated list of cards (they glide when one leaves or arrives)
const CardList = ({ items, render }) => {
  const reduce = useReducedMotion();
  const t = reduce ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 38 };
  return (
    <ul className="relative space-y-2">
      {items.length > 1 && <span aria-hidden="true" className="pointer-events-none absolute bottom-6 left-[24px] top-6 border-l border-dashed border-primary-300/70 dark:border-primary-400/30" />}
      <AnimatePresence initial={false} mode="popLayout">
        {items.map((lead) => (
          <motion.li key={lead._id} layout={!reduce} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={t}>
            {render(lead)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
};

const PillHeader = ({ label, count, lit }) => (
  <div className={`mb-2.5 flex items-center justify-between rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors duration-300 ${
    lit ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-white/80 bg-white/75 text-ink dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-white'
  }`}>
    <span className="truncate">{label}</span>
    {count !== undefined && <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${lit ? 'bg-white/20' : 'bg-slate-900/[0.06] text-slate-600 dark:bg-white/10 dark:text-slate-300'}`}>{count}</span>}
  </div>
);

const StageColumn = ({ stage, items, lit, children }) => {
  const { setNodeRef } = useDroppable({ id: zoneId(stage) });
  return (
    <section ref={setNodeRef} aria-label={`${stageLabel(stage)}, ${items.length} lead${items.length === 1 ? '' : 's'}`}
      className={`w-[80vw] shrink-0 snap-center rounded-[26px] border p-2 backdrop-blur-md transition-[background-color,box-shadow,border-color] duration-300 sm:w-64 ${
        lit ? 'border-primary-200 bg-primary-50/70 shadow-lift ring-2 ring-primary-300/70 dark:border-primary-400/30 dark:bg-primary-500/10'
          : 'border-white/70 bg-white/45 shadow-glass dark:border-white/[0.06] dark:bg-white/[0.03] dark:shadow-glass-dark'
      }`}>
      <PillHeader label={stageLabel(stage)} count={items.length} lit={lit} />
      {children}
      {items.length === 0 && <p className="rounded-full border border-dashed border-slate-300/80 py-3 text-center text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">{lit ? 'Drop to move here' : 'No leads'}</p>}
    </section>
  );
};

// Won and Lost: drop targets only (closed leads are not listed here)
const CloseZone = ({ stage, lit, children }) => {
  const { setNodeRef } = useDroppable({ id: zoneId(stage) });
  const won = stage === 'won';
  const Icon = won ? CheckCircleIcon : XCircleIcon;
  return (
    <div ref={setNodeRef} className={`rounded-[22px] border border-dashed p-3 transition-all duration-300 ${
      lit ? (won ? 'border-emerald-500 bg-emerald-50 shadow-lift dark:bg-emerald-500/10' : 'border-rose-500 bg-rose-50 shadow-lift dark:bg-rose-500/10')
        : 'border-slate-300/90 bg-white/40 dark:border-white/10 dark:bg-white/[0.02]'
    }`}>
      <div className="flex items-center gap-2.5">
        <span className={`grid h-9 w-9 place-items-center rounded-full ${won ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200' : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200'}`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <span>
          <span className="block text-sm font-semibold text-ink dark:text-white">{won ? 'Won' : 'Lost'}</span>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">{won ? 'Creates the client' : 'Asks for the reason'}</span>
        </span>
      </div>
      {children}
    </div>
  );
};

const Skeletons = () => (
  <div className="flex gap-3 overflow-hidden" aria-busy="true" aria-label="Loading the pipeline">
    {OPEN_STAGES.map((s) => (
      <div key={s} className="w-[80vw] shrink-0 space-y-2 rounded-[26px] border border-white/70 bg-white/40 p-2 sm:w-64">
        <div className="h-9 animate-pulse rounded-full bg-white/80 dark:bg-white/[0.06]" />
        {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-full bg-white/70 dark:bg-white/[0.05]" />)}
      </div>
    ))}
  </div>
);

export default function LeadPipeline({ user, query, reloadKey = 0, onChanged }) {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [state, setState] = useState({ leads: null, total: 0, error: '' });
  const [activeId, setActiveId] = useState(null);
  const [overStage, setOverStage] = useState(null);
  const [pending, setPending] = useState(null); // { lead, to } while the stage dialog is open
  const [landedId, setLandedId] = useState(null);
  const landedTimer = useRef(0);
  const queryKey = JSON.stringify(query || {});

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setState((s) => ({ ...s, error: '' }));
    try {
      const res = await leadAPI.getAll({ ...JSON.parse(queryKey), view: 'open', limit: LIMIT, sort: 'followUp', order: 'asc' });
      setState({ leads: res.data.data || [], total: res.data.pagination?.total ?? (res.data.data || []).length, error: '' });
    } catch (err) {
      if (!silent) setState({ leads: null, total: 0, error: err.response?.data?.message || 'Could not load the pipeline' });
    }
  }, [queryKey]);

  useEffect(() => { setState((s) => ({ ...s, leads: null })); load(); }, [load, reloadKey]);
  useEffect(() => () => clearTimeout(landedTimer.current), []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnJump, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } })
  );
  const collisionDetection = useCallback((args) => {
    if (args.pointerCoordinates) {
      const within = pointerWithin(args);
      if (within.length) return within;
    }
    return closestCenter(args);
  }, []);

  const leads = state.leads || [];
  const byId = useMemo(() => new Map(leads.map((l) => [l._id, l])), [leads]);
  const active = activeId ? byId.get(activeId) : null;
  const activeStage = active ? normalizeStage(active.stage) : null;
  const target = active && overStage && overStage !== activeStage ? overStage : null;

  // Where each lead shows: a pending move shows the lead in its new column until it is confirmed or cancelled
  const placeOf = (l) => (pending && pending.lead._id === l._id ? pending.to : normalizeStage(l.stage));
  const columns = OPEN_STAGES.map((stage) => ({ stage, items: leads.filter((l) => placeOf(l) === stage) }));
  const closing = pending && (pending.to === 'won' || pending.to === 'lost') ? pending : null;

  const onDragStart = ({ active: a }) => { setActiveId(a.id); setOverStage(null); };
  const onDragOver = ({ over }) => setOverStage(over ? String(over.id).replace('stage:', '') : null);
  const onDragCancel = () => { setActiveId(null); setOverStage(null); };
  const onDragEnd = ({ active: a, over }) => {
    const lead = byId.get(a.id);
    const to = over ? String(over.id).replace('stage:', '') : null;
    setOverStage(null);
    if (lead && to && to !== normalizeStage(lead.stage)) setPending({ lead, to }); // same render: no fly-back animation
    setActiveId(null);
  };

  const finish = (data) => {
    const { lead, to } = pending;
    setPending(null);
    if (data?.converted) {
      toast.success((t) => (
        <span className="text-sm">
          {leadName(lead)} is Won and the client was created.{' '}
          {data.data?.client?._id && <button type="button" className="ml-1 font-semibold underline" onClick={() => { toast.dismiss(t.id); navigate(`/clients/${data.data.client._id}`); }}>View client</button>}
        </span>
      ), { duration: 8000 });
    } else {
      toast.success(to === 'lost' ? `${leadName(lead)} marked as Lost` : `${leadName(lead)} moved to ${stageLabel(to)}`);
    }
    setState((s) => ({
      ...s,
      leads: (to === 'won' || to === 'lost') ? s.leads.filter((l) => l._id !== lead._id) : s.leads.map((l) => (l._id === lead._id ? { ...l, stage: to } : l))
    }));
    if (to !== 'won' && to !== 'lost') {
      clearTimeout(landedTimer.current);
      setLandedId(lead._id);
      landedTimer.current = setTimeout(() => setLandedId(null), 1200);
    }
    load({ silent: true });
    if (onChanged) onChanged();
  };

  const announcements = {
    onDragStart: ({ active: a }) => `Picked up ${leadName(byId.get(a.id) || {})}. Use the arrow keys to choose a stage, then Space to drop it or Escape to cancel.`,
    onDragOver: ({ over }) => (over ? `Over ${stageLabel(String(over.id).replace('stage:', ''))}.` : 'Not over a stage.'),
    onDragEnd: ({ over }) => (over ? `Dropped on ${stageLabel(String(over.id).replace('stage:', ''))}. Confirm the move in the dialog.` : 'Dropped outside the stages. Nothing changed.'),
    onDragCancel: () => 'Move cancelled. Nothing changed.'
  };

  if (state.error) {
    return (
      <div role="alert" className="rounded-3xl border border-dashed border-slate-300 bg-white/50 p-10 text-center dark:border-white/10 dark:bg-white/[0.03]">
        <p className="font-medium text-ink dark:text-white">{state.error}</p>
        <button type="button" onClick={() => load()} className="btn btn-primary mt-4">Try again</button>
      </div>
    );
  }
  if (!state.leads) return <Skeletons />;

  const card = (lead) => (
    <LeadCard lead={lead} canDrag={canEditLead(user, lead) && !pending} pending={pending?.lead._id === lead._id} landed={landedId === lead._id} onOpen={(l) => navigate(`/leads/${l._id}`)} />
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {leads.length ? 'Drag a lead to another stage to move it; you confirm the move before it is saved. Only leads you own can be moved.' : 'No open leads match. Clear a filter, or add a lead to start the pipeline.'}
        {state.total > leads.length && <> Showing the first {leads.length} of {state.total.toLocaleString('en-IN')} open leads; use the filters to narrow it down.</>}
      </p>
      <DndContext sensors={sensors} collisionDetection={collisionDetection} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={onDragCancel} accessibility={{ announcements }}>
        <div className="board-scrollbar -mx-1 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-1 pb-3 md:snap-none">
          {columns.map((c) => (
            <StageColumn key={c.stage} stage={c.stage} items={c.items} lit={target === c.stage}>
              <CardList items={c.items} render={card} />
            </StageColumn>
          ))}
          <section aria-label="Close a lead" className="w-[80vw] shrink-0 snap-center space-y-2 rounded-[26px] border border-white/70 bg-white/45 p-2 shadow-glass backdrop-blur-md dark:border-white/[0.06] dark:bg-white/[0.03] sm:w-64">
            <PillHeader label="Closed" lit={target === 'won' || target === 'lost'} />
            {['won', 'lost'].map((s) => (
              <CloseZone key={s} stage={s} lit={target === s}>
                {closing?.to === s && <div className="mt-2.5"><CardList items={[closing.lead]} render={card} /></div>}
              </CloseZone>
            ))}
          </section>
        </div>
        <DragTrail />
        <DragOverlay className="no-stagger" dropAnimation={pending || reduce ? null : undefined}>
          {active ? (
            <ProcessOverlay target={target ? moveLabel(target) : null} avatar={<PillAvatar text={leadInitials(active)} />}>
              <LeadFace lead={active} overlay />
            </ProcessOverlay>
          ) : null}
        </DragOverlay>
      </DndContext>

      {pending && (
        <StageDialog key={`${pending.lead._id}:${pending.to}`} lead={pending.lead} user={user} isOpen initialTarget={pending.to} onClose={() => setPending(null)} onDone={finish} />
      )}
    </div>
  );
}
