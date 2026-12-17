import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRightIcon, ClockIcon, TrophyIcon } from '@heroicons/react/24/outline';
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
  <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
    <div>
      <h2 className="text-lg font-semibold tracking-tight text-ink dark:text-white">{title}</h2>
      {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
    {action}
  </div>
);

const MoreLink = ({ to, children = 'Open' }) => (
  <Link to={to} className="inline-flex items-center gap-1 rounded-full border border-white/70 bg-white/60 px-3 py-1.5 text-xs font-medium text-ink backdrop-blur transition-all hover:bg-white hover:shadow-glass dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white">
    {children} <ArrowUpRightIcon className="h-3.5 w-3.5" />
  </Link>
);

export const Greeting = ({ user, subtitle }) => {
  const h = new Date().getHours();
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight text-ink dark:text-white">{h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}, {user?.firstName}</h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
    </div>
  );
};

// stats: [{ title, value, sub, icon, to, tone? }]
export const StatTiles = ({ stats }) => (
  <div className={`stagger-children grid grid-cols-2 gap-3 sm:gap-4 ${stats.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
    {stats.map((s) => (
      <Link key={s.title} to={s.to} className="group glass rounded-3xl p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-lift sm:p-5">
        <div className="flex items-center justify-between">
          <span className={`flex h-10 w-10 items-center justify-center rounded-full border ${s.tone === 'bad' && s.value ? 'border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-900/20 dark:text-rose-300' : 'border-white/70 bg-white/80 text-ink dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-white'}`}>
            <s.icon className="h-5 w-5" />
          </span>
          <ArrowUpRightIcon className="h-4 w-4 text-slate-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink dark:group-hover:text-white" />
        </div>
        <p className="mt-4 text-3xl font-semibold tracking-tight text-ink dark:text-white">{s.value}</p>
        <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{s.title}</p>
        {s.sub && <p className="mt-1 truncate text-xs text-slate-400">{s.sub}</p>}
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
    <Link to={`/boards/${b._id}`} className="group glass flex flex-col rounded-3xl p-5 transition-all duration-300 hover:-translate-y-1 hover:shadow-lift">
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
      {!data ? <div className="h-64 animate-pulse rounded-3xl bg-white/50 dark:bg-white/[0.04]" /> : (
        <div className="stagger-children grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {boards.map((b) => <ProjectCard key={b._id} b={b} />)}
        </div>
      )}
    </section>
  );
};

// Open leads as pipeline columns (the video's "case pipelines")
export const PipelineColumns = () => {
  const { data, failed } = useLoad(() => leadAPI.getAll({ limit: 100 }).then(listOf));
  if (failed) return null;
  const leads = data || [];
  const today = new Date().toISOString().slice(0, 10);
  const columns = OPEN_STAGES.map((stage) => ({ stage, items: leads.filter((l) => normalizeStage(l.stage) === stage) }));
  return (
    <section>
      <SectionTitle title="Lead pipeline" hint={`${leads.filter((l) => OPEN_STAGES.includes(normalizeStage(l.stage))).length} open leads by stage`} action={<MoreLink to="/leads">All leads</MoreLink>} />
      <div className="glass rounded-3xl p-3 sm:p-4">
        <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:thin]">
          {columns.map((c) => (
            <div key={c.stage} className="w-60 flex-shrink-0 sm:w-auto sm:flex-1 sm:min-w-[11rem]">
              <div className="mb-2 flex items-center justify-between rounded-full border border-white/80 bg-white/70 px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
                {stageLabel(c.stage)} <span className="rounded-full bg-ink px-1.5 text-[10px] text-white dark:bg-white dark:text-ink">{c.items.length}</span>
              </div>
              <ul className="stagger-children space-y-2">
                {c.items.slice(0, 4).map((l) => {
                  const due = l.nextFollowUpDate ? String(l.nextFollowUpDate).slice(0, 10) : null;
                  const late = due && due < today;
                  return (
                    <li key={l._id}>
                      <Link to={`/leads/${l._id}`} className="flex items-center gap-2.5 rounded-2xl border border-white/80 bg-white/80 p-2.5 transition-all hover:-translate-y-0.5 hover:shadow-glass dark:border-white/[0.06] dark:bg-white/[0.05]">
                        <AvatarStack people={[{ _id: l._id, firstName: l.firstName || l.company, lastName: l.lastName }]} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink dark:text-white">{l.company || `${l.firstName} ${l.lastName}`}</span>
                          <span className={`block truncate text-[11px] ${late ? 'text-rose-600 dark:text-rose-300' : 'text-slate-500'}`}>
                            {due ? `${late ? 'Follow-up overdue' : 'Follow up'} · ${formatDate(due, 'd MMM')}` : 'No follow-up date'}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
                {c.items.length > 4 && <li className="px-2 text-xs text-slate-400">+{c.items.length - 4} more</li>}
                {data && c.items.length === 0 && <li className="rounded-2xl border border-dashed border-slate-300/80 p-3 text-center text-xs text-slate-400 dark:border-white/10">Empty</li>}
              </ul>
            </div>
          ))}
        </div>
      </div>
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
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <div className="glass rounded-3xl p-5 lg:col-span-2">
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-2 font-semibold text-ink dark:text-white"><TrophyIcon className="h-5 w-5 text-amber-500" /> {lb ? lb.month.label : 'This month'}</p>
          <MoreLink to="/kpis?tab=leaderboard">Leaderboard</MoreLink>
        </div>
        {personal && me && (
          <div className="mb-4 flex items-center gap-4 rounded-2xl bg-white/70 p-3 dark:bg-white/[0.04]">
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
              <li key={p.user} className="flex items-center gap-3 rounded-2xl bg-white/60 px-3 py-2 dark:bg-white/[0.03]">
                <span className="w-6 text-center text-lg">{['🥇', '🥈', '🥉'][p.rank - 1] || `#${p.rank}`}</span>
                <AvatarStack people={[{ _id: p.user, firstName: p.firstName, lastName: p.lastName }]} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink dark:text-white">{p.firstName} {p.lastName}</span>
                <span className="text-sm font-semibold text-ink dark:text-white">{p.score}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="glass rounded-3xl p-5 lg:col-span-3">
        <div className="mb-3 flex items-center justify-between">
          <p className="font-semibold text-ink dark:text-white">Goals</p>
          <MoreLink to="/kpis?tab=goals">All goals</MoreLink>
        </div>
        {goalList.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">{goals.data ? 'No active goals.' : 'Loading…'}</p> : (
          <div className="stagger-children grid grid-cols-2 gap-3 md:grid-cols-4">
            {goalList.map((g) => (
              <Link key={g.id} to={`/kpis/goals/${g.id}`} className="flex flex-col items-center gap-2 rounded-2xl bg-white/60 p-3 text-center transition-all hover:-translate-y-0.5 hover:shadow-glass dark:bg-white/[0.03]">
                <RingGauge pct={g.rollup.progressPct || 0} value={g.rollup.progressPct === null ? '—' : `${g.rollup.progressPct}%`} label="on target" size={80}
                  tone={g.rollup.progressPct === null ? 'accent' : g.rollup.progressPct >= 70 ? 'good' : g.rollup.progressPct >= 40 ? 'warn' : 'bad'} />
                <span className="line-clamp-2 text-xs font-medium text-ink dark:text-white">{g.title}</span>
                <Pill meta={goalState(g)} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export const ActivityList = ({ items = [], title = 'Recent activity' }) => (
  <section className="glass rounded-3xl p-5">
    <p className="mb-3 flex items-center gap-2 font-semibold text-ink dark:text-white"><ClockIcon className="h-5 w-5 text-slate-400" /> {title}</p>
    {items.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No recent activity</p> : (
      <ul className="stagger-children divide-y divide-white/70 dark:divide-white/[0.05]">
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
    <section className="glass rounded-3xl p-5">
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
              <Row {...target} className="flex items-center justify-between gap-3 rounded-2xl bg-white/70 p-3 transition-all hover:-translate-y-0.5 hover:shadow-glass dark:bg-white/[0.04]">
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
