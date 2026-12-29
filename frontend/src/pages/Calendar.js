import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval,
  format, isSameMonth, isSameDay, isToday,
} from 'date-fns';
import {
  ChevronLeftIcon, ChevronRightIcon, ClipboardIcon, PencilSquareIcon, PlusIcon, VideoCameraIcon, UserGroupIcon, XCircleIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card, CardBody } from '../components/common/Card';
import Modal from '../components/common/Modal';
import MeetingModal from '../components/calendar/MeetingModal';
import DayByPerson from '../components/calendar/DayByPerson';
import PillTabs from '../components/ui/PillTabs';
import EmployeePicker from '../components/common/EmployeePicker';
import { personName } from '../components/leaves/leaveUtils';
import { calendarAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return 'UTC'; } })();
const key = (d) => format(d, 'yyyy-MM-dd');
const time = (iso) => format(new Date(iso), 'h:mm a');

const Calendar = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);

  const [month, setMonth] = useState(startOfMonth(new Date()));
  const [selected, setSelected] = useState(new Date());
  const [days, setDays] = useState({});          // 'yyyy-MM-dd' -> [{ id, title, startTime, endTime }]
  const [monthLoading, setMonthLoading] = useState(true);
  const [monthError, setMonthError] = useState(null);
  const [dayItems, setDayItems] = useState([]);
  const [dayLoading, setDayLoading] = useState(true);
  const [dayError, setDayError] = useState(null);
  const [adding, setAdding] = useState(null);     // Date | null
  const [editing, setEditing] = useState(null);   // meeting (detailed) | null
  const [cancelling, setCancelling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState({ list: [], loading: true, error: null });
  const [params, setParams] = useSearchParams(); // ?users=id,id keeps the filter in the address
  const users = params.get('users') || '';         // '' = everyone
  const [view, setView] = useState('list');       // the selected day: 'list' | 'people'
  const [focusId, setFocusId] = useState(null);   // meeting opened from the By person view
  const monthReq = useRef(0);
  const dayReq = useRef(0);
  const peopleReq = useRef(0);

  const loadMonth = useCallback(async () => {
    const my = ++monthReq.current;
    setMonthLoading(true); setMonthError(null);
    try {
      const res = await calendarAPI.month({ year: month.getFullYear(), month: month.getMonth() + 1, tz: TZ, ...(users ? { users } : {}) });
      if (my !== monthReq.current) return;
      setDays(res.data.data.days);
    } catch (e) {
      if (my === monthReq.current) setMonthError(e.response?.data?.message || 'Could not load the calendar.');
    } finally { if (my === monthReq.current) setMonthLoading(false); }
  }, [month, users]);

  const loadDay = useCallback(async () => {
    const my = ++dayReq.current;
    setDayLoading(true); setDayError(null);
    try {
      const res = await calendarAPI.day({ date: key(selected), tz: TZ, ...(users ? { users } : {}) });
      if (my !== dayReq.current) return;
      setDayItems(res.data.data.items);
    } catch (e) {
      if (my === dayReq.current) setDayError(e.response?.data?.message || 'Could not load this day.');
    } finally { if (my === dayReq.current) setDayLoading(false); }
  }, [selected, users]);

  const loadPeople = useCallback(async () => {
    const my = ++peopleReq.current;
    setPeople((p) => ({ ...p, loading: true, error: null }));
    try {
      const res = await calendarAPI.people({ date: key(selected) }); // each person's leave, day off or WFH that day
      if (my === peopleReq.current) setPeople({ list: res.data.data, loading: false, error: null });
    } catch (e) {
      if (my === peopleReq.current) setPeople({ list: [], loading: false, error: e.response?.data?.message || 'Could not load the team.' });
    }
  }, [selected]);

  useEffect(() => { loadMonth(); }, [loadMonth]);
  useEffect(() => { loadDay(); }, [loadDay]);
  useEffect(() => { loadPeople(); }, [loadPeople]);

  // Bring the meeting that was opened from the By person view into sight
  useEffect(() => {
    if (view !== 'list' || !focusId) return;
    const el = document.getElementById(`meeting-${focusId}`);
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }
  }, [view, focusId]);
  const openInList = (m) => { setFocusId(m.id); setView('list'); };
  const chosen = people.list.filter((p) => users.split(',').includes(p._id));
  const setChosen = (list) => {
    setFocusId(null);
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (list.length) next.set('users', list.map((p) => p._id).join(',')); else next.delete('users');
      return next;
    }, { replace: true });
  };

  const cells = eachDayOfInterval({ start: startOfWeek(startOfMonth(month)), end: endOfWeek(endOfMonth(month)) });

  const pick = (d) => { setFocusId(null); setSelected(d); if (!isSameMonth(d, month)) setMonth(startOfMonth(d)); };
  const goToday = () => { const t = new Date(); setSelected(t); setMonth(startOfMonth(t)); };

  const created = (when) => { setAdding(null); setEditing(null); setSelected(when); setMonth(startOfMonth(when)); loadMonth(); loadDay(); };

  const doCancel = async () => {
    setBusy(true);
    try {
      const res = await calendarAPI.cancel(cancelling.id);
      const { notifyFailures } = res.data.data;
      if (notifyFailures > 0) toast.error(`Cancelled, but ${notifyFailures} cancellation email${notifyFailures === 1 ? '' : 's'} could not be sent.`);
      else toast.success('Meeting cancelled and participants notified');
      setCancelling(null);
    } catch (err) {
      if (err.response?.status === 409) { toast('That meeting was already cancelled'); setCancelling(null); }
      else if (err.response?.status !== 403 && (err.response?.status || 500) < 500) toast.error(err.response?.data?.message || 'Could not cancel the meeting');
    } finally { setBusy(false); loadMonth(); loadDay(); }
  };

  const copy = async (url) => { try { await navigator.clipboard.writeText(url); toast.success('Link copied'); } catch (e) { toast.error('Could not copy'); } };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-3xl font-medium text-gray-900 dark:text-white">Calendar</h1>
        </div>
        {can('calendar.create') && (
          <button type="button" onClick={() => setAdding(selected)} className="btn btn-primary">
            <PlusIcon className="h-4 w-4" />Add event
          </button>
        )}
      </div>

      <div className="max-w-md">
        <EmployeePicker label="People (everyone when empty)" options={people.list} value={chosen} onChange={setChosen} />
        {people.error && <span role="alert" className="text-sm text-red-600 dark:text-red-400">{people.error} <button type="button" className="underline" onClick={loadPeople}>Retry</button></span>}
      </div>

      <Card>
        <CardBody className="!p-4 sm:!p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white" aria-live="polite">{format(month, 'MMMM yyyy')}</h2>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Previous month" onClick={() => setMonth(subMonths(month, 1))} className="icon-btn !h-9 !w-9"><ChevronLeftIcon className="h-5 w-5" /></button>
              <button type="button" onClick={goToday} className="btn btn-secondary !px-4 !py-1.5">Today</button>
              <button type="button" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))} className="icon-btn !h-9 !w-9"><ChevronRightIcon className="h-5 w-5" /></button>
            </div>
          </div>

          {monthError && (
            <div role="alert" className="mb-3 flex items-center justify-between rounded-lg bg-red-50 dark:bg-red-900/20 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              <span>{monthError}</span><button type="button" onClick={loadMonth} className="underline font-medium">Try again</button>
            </div>
          )}

          <div className="grid grid-cols-7 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1" aria-hidden="true">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          <div className={`grid grid-cols-7 gap-px rounded-lg overflow-hidden border border-white/80 bg-ink-line/60 dark:border-white/[0.06] dark:bg-white/[0.06] ${monthLoading ? 'opacity-60' : ''}`} role="grid" aria-label={format(month, 'MMMM yyyy')} aria-busy={monthLoading}>
            {cells.map((d) => {
              const events = days[key(d)] || [];
              const inMonth = isSameMonth(d, month);
              const sel = isSameDay(d, selected);
              return (
                <div
                  key={d.toISOString()}
                  role="gridcell"
                  className={`group relative min-h-[4.5rem] sm:min-h-[6.5rem] p-1 sm:p-1.5 bg-white/85 transition-colors hover:bg-white dark:bg-[#15171d]/90 dark:hover:bg-[#1b1d24] ${sel ? 'ring-2 ring-inset ring-ink/70 dark:ring-white/60' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => pick(d)}
                    aria-label={`${format(d, 'EEEE, MMMM d')}${events.length ? `, ${events.length} meeting${events.length === 1 ? '' : 's'}` : ''}`}
                    aria-pressed={sel}
                    className="absolute inset-0 w-full h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  />
                  <div className="relative pointer-events-none flex items-center justify-between">
                    <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs sm:text-sm ${isToday(d) ? 'bg-ink text-white font-semibold dark:bg-white dark:text-ink' : inMonth ? 'text-gray-900 dark:text-gray-100' : 'text-gray-400 dark:text-gray-600'}`}>{format(d, 'd')}</span>
                  </div>
                  {can('calendar.create') && (
                    <button type="button" aria-label={`Add event on ${format(d, 'MMMM d')}`} onClick={() => setAdding(d)}
                      className="absolute top-1 right-1 z-10 hidden group-hover:inline-flex focus:inline-flex p-0.5 rounded-full bg-white text-slate-600 shadow-sm hover:bg-primary-100 dark:bg-white/10 dark:text-slate-300">
                      <PlusIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ul className="relative pointer-events-none mt-0.5 space-y-0.5">
                    {events.slice(0, 2).map((m) => (
                      <li key={m.id} className="truncate rounded-full px-2 py-0.5 text-[11px] sm:text-xs bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200" title={`${time(m.startTime)} ${m.title}`}>
                        <span className="hidden sm:inline">{time(m.startTime)} </span>{m.title}
                      </li>
                    ))}
                    {events.length > 2 && <li className="text-[11px] text-gray-500 px-1">+{events.length - 2} more</li>}
                  </ul>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              {isToday(selected) ? 'Today' : format(selected, 'EEEE')}, {format(selected, 'MMMM d, yyyy')}
            </h2>
            <PillTabs label="Show the day as" size="sm" value={view} onChange={(v) => { setFocusId(null); setView(v); }} options={[{ key: 'list', label: 'List' }, { key: 'people', label: 'By person' }]} />
          </div>
          {dayLoading ? (
            <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-16 rounded-lg bg-white/60 dark:bg-white/[0.05] animate-pulse" />)}</div>
          ) : dayError ? (
            <div role="alert" className="text-center py-6">
              <p className="text-sm text-red-600 mb-2">{dayError}</p>
              <button type="button" onClick={loadDay} className="btn btn-secondary !py-1.5">Try again</button>
            </div>
          ) : view === 'people' ? (
            people.loading && !people.list.length ? <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading the team…</p>
              : people.error ? <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">The team list could not be loaded.</p>
                : <DayByPerson people={chosen.length ? chosen : people.list} items={dayItems} date={selected} onOpen={openInList} />
          ) : dayItems.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-sm font-medium text-gray-900 dark:text-white">No meetings {chosen.length ? `for ${chosen.map(personName).join(', ')} ` : ''}on this day</p>
              {can('calendar.create') && <button type="button" onClick={() => setAdding(selected)} className="mt-2 text-sm text-primary-600 hover:underline">Add an event</button>}
            </div>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {dayItems.map((m) => {
                const people = [...m.internalParticipants.map((p) => ({ ...p, kind: 'Team' })), ...m.externalParticipants.map((p) => ({ ...p, kind: p.sourceType }))];
                return (
                  <li key={m.id} id={`meeting-${m.id}`} tabIndex={-1} aria-current={focusId === m.id ? 'true' : undefined} className={`${focusId === m.id ? '-mx-3 rounded-2xl bg-primary-50 px-3 dark:bg-primary-900/20' : ''} focus:outline-none py-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3`}>
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-semibold text-gray-900 dark:text-white">{m.title}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-300">{time(m.startTime)} – {time(m.endTime)}{m.createdBy?.name ? <span className="text-gray-400"> · organised by {m.createdBy.name}</span> : null}</p>
                      {m.meetingLink ? (
                        <p className="flex items-center gap-2 text-sm">
                          <VideoCameraIcon className="h-4 w-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
                          <a href={m.meetingLink} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline truncate">{m.meetingLink}</a>
                          <button type="button" aria-label="Copy meeting link" onClick={() => copy(m.meetingLink)} className="rounded-full p-1.5 hover:bg-white dark:hover:bg-white/10"><ClipboardIcon className="h-4 w-4" /></button>
                        </p>
                      ) : <p className="text-sm text-gray-400">No video link</p>}
                      <p className="flex items-start gap-2 text-sm text-gray-600 dark:text-gray-300">
                        <UserGroupIcon className="h-4 w-4 mt-0.5 text-gray-400 flex-shrink-0" aria-hidden="true" />
                        <span>{people.map((p) => p.name || p.email).join(', ') || '—'}</span>
                      </p>
                      {m.invites.some((i) => i.status === 'failed') && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">Invite not delivered to: {m.invites.filter((i) => i.status === 'failed').map((i) => i.email).join(', ')}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 self-start">
                    {can('calendar.edit') && (
                      <button type="button" onClick={() => setEditing(m)} className="btn btn-secondary !px-3 !py-1.5">
                        <PencilSquareIcon className="h-4 w-4" aria-hidden="true" />Edit
                      </button>
                    )}
                    {can('calendar.delete') && (
                      <button type="button" onClick={() => setCancelling(m)} className="btn !px-3 !py-1.5 border border-red-200 bg-white/80 text-red-600 hover:bg-red-50 dark:border-red-900 dark:bg-transparent dark:hover:bg-red-900/20">
                        <XCircleIcon className="h-4 w-4" aria-hidden="true" />Cancel meeting
                      </button>
                    )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      {adding && (
        <MeetingModal isOpen key={key(adding)} date={adding} onClose={() => setAdding(null)} onCreated={created} />
      )}

      {editing && (
        <MeetingModal isOpen key={`edit-${editing.id}`} meeting={editing} date={new Date(editing.startTime)} onClose={() => setEditing(null)} onCreated={created} />
      )}

      <Modal isOpen={!!cancelling} onClose={busy ? () => {} : () => setCancelling(null)} title="Cancel this meeting?" size="sm">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          “{cancelling?.title}” will be removed from the calendar, and everyone invited gets a cancellation email.
        </p>
        <div className="flex justify-end gap-3 mt-6">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setCancelling(null)}>Keep meeting</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={doCancel}>{busy ? 'Cancelling…' : 'Cancel meeting'}</button>
        </div>
      </Modal>
    </div>
  );
};

export default Calendar;
