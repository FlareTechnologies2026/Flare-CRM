import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  const [videoConfigured, setVideoConfigured] = useState(true);
  const [monthLoading, setMonthLoading] = useState(true);
  const [monthError, setMonthError] = useState(null);
  const [dayItems, setDayItems] = useState([]);
  const [dayLoading, setDayLoading] = useState(true);
  const [dayError, setDayError] = useState(null);
  const [adding, setAdding] = useState(null);     // Date | null
  const [editing, setEditing] = useState(null);   // meeting (detailed) | null
  const [cancelling, setCancelling] = useState(null);
  const [busy, setBusy] = useState(false);
  const monthReq = useRef(0);
  const dayReq = useRef(0);

  const loadMonth = useCallback(async () => {
    const my = ++monthReq.current;
    setMonthLoading(true); setMonthError(null);
    try {
      const res = await calendarAPI.month({ year: month.getFullYear(), month: month.getMonth() + 1, tz: TZ });
      if (my !== monthReq.current) return;
      setDays(res.data.data.days);
      setVideoConfigured(res.data.data.videoConfigured);
    } catch (e) {
      if (my === monthReq.current) setMonthError(e.response?.data?.message || 'Could not load the calendar.');
    } finally { if (my === monthReq.current) setMonthLoading(false); }
  }, [month]);

  const loadDay = useCallback(async () => {
    const my = ++dayReq.current;
    setDayLoading(true); setDayError(null);
    try {
      const res = await calendarAPI.day({ date: key(selected), tz: TZ });
      if (my !== dayReq.current) return;
      setDayItems(res.data.data.items);
    } catch (e) {
      if (my === dayReq.current) setDayError(e.response?.data?.message || 'Could not load this day.');
    } finally { if (my === dayReq.current) setDayLoading(false); }
  }, [selected]);

  useEffect(() => { loadMonth(); }, [loadMonth]);
  useEffect(() => { loadDay(); }, [loadDay]);

  const cells = eachDayOfInterval({ start: startOfWeek(startOfMonth(month)), end: endOfWeek(endOfMonth(month)) });

  const pick = (d) => { setSelected(d); if (!isSameMonth(d, month)) setMonth(startOfMonth(d)); };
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
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Calendar</h1>
          <p className="text-gray-500 dark:text-gray-400">Team meetings with video links and calendar invites</p>
        </div>
        {can('calendar.create') && (
          <button type="button" onClick={() => setAdding(selected)} className="inline-flex items-center px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm">
            <PlusIcon className="h-4 w-4 mr-2" />Add event
          </button>
        )}
      </div>

      <Card>
        <CardBody className="!p-4 sm:!p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white" aria-live="polite">{format(month, 'MMMM yyyy')}</h2>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Previous month" onClick={() => setMonth(subMonths(month, 1))} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"><ChevronLeftIcon className="h-5 w-5" /></button>
              <button type="button" onClick={goToday} className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700">Today</button>
              <button type="button" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"><ChevronRightIcon className="h-5 w-5" /></button>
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
          <div className={`grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-gray-200 dark:bg-gray-700 ${monthLoading ? 'opacity-60' : ''}`} role="grid" aria-label={format(month, 'MMMM yyyy')} aria-busy={monthLoading}>
            {cells.map((d) => {
              const events = days[key(d)] || [];
              const inMonth = isSameMonth(d, month);
              const sel = isSameDay(d, selected);
              return (
                <div
                  key={d.toISOString()}
                  role="gridcell"
                  className={`group relative min-h-[4.5rem] sm:min-h-[6.5rem] p-1 sm:p-1.5 bg-white dark:bg-gray-800 ${sel ? 'ring-2 ring-inset ring-primary-500' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => pick(d)}
                    aria-label={`${format(d, 'EEEE, MMMM d')}${events.length ? `, ${events.length} meeting${events.length === 1 ? '' : 's'}` : ''}`}
                    aria-pressed={sel}
                    className="absolute inset-0 w-full h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  />
                  <div className="relative pointer-events-none flex items-center justify-between">
                    <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs sm:text-sm ${isToday(d) ? 'bg-primary-600 text-white font-semibold' : inMonth ? 'text-gray-900 dark:text-gray-100' : 'text-gray-400 dark:text-gray-600'}`}>{format(d, 'd')}</span>
                  </div>
                  {can('calendar.create') && (
                    <button type="button" aria-label={`Add event on ${format(d, 'MMMM d')}`} onClick={() => setAdding(d)}
                      className="absolute top-1 right-1 z-10 hidden group-hover:inline-flex focus:inline-flex p-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-primary-100">
                      <PlusIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ul className="relative pointer-events-none mt-0.5 space-y-0.5">
                    {events.slice(0, 2).map((m) => (
                      <li key={m.id} className="truncate rounded px-1 py-0.5 text-[11px] sm:text-xs bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200" title={`${time(m.startTime)} ${m.title}`}>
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
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">
            {isToday(selected) ? 'Today' : format(selected, 'EEEE')}, {format(selected, 'MMMM d, yyyy')}
          </h2>
          {dayLoading ? (
            <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-16 rounded-lg bg-gray-100 dark:bg-gray-700 animate-pulse" />)}</div>
          ) : dayError ? (
            <div role="alert" className="text-center py-6">
              <p className="text-sm text-red-600 mb-2">{dayError}</p>
              <button type="button" onClick={loadDay} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg">Try again</button>
            </div>
          ) : dayItems.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-sm font-medium text-gray-900 dark:text-white">No meetings on this day</p>
              {can('calendar.create') && <button type="button" onClick={() => setAdding(selected)} className="mt-2 text-sm text-primary-600 hover:underline">Add an event</button>}
            </div>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {dayItems.map((m) => {
                const people = [...m.internalParticipants.map((p) => ({ ...p, kind: 'Team' })), ...m.externalParticipants.map((p) => ({ ...p, kind: p.sourceType }))];
                return (
                  <li key={m.id} className="py-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-semibold text-gray-900 dark:text-white">{m.title}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-300">{time(m.startTime)} – {time(m.endTime)}{m.createdBy?.name ? <span className="text-gray-400"> · organised by {m.createdBy.name}</span> : null}</p>
                      {m.dailyRoomUrl ? (
                        <p className="flex items-center gap-2 text-sm">
                          <VideoCameraIcon className="h-4 w-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
                          <a href={m.dailyRoomUrl} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline truncate">{m.dailyRoomUrl}</a>
                          <button type="button" aria-label="Copy meeting link" onClick={() => copy(m.dailyRoomUrl)} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><ClipboardIcon className="h-4 w-4" /></button>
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
                      <button type="button" onClick={() => setEditing(m)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
                        <PencilSquareIcon className="h-4 w-4" aria-hidden="true" />Edit
                      </button>
                    )}
                    {can('calendar.delete') && (
                      <button type="button" onClick={() => setCancelling(m)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-red-600 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20">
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
        <MeetingModal isOpen key={key(adding)} date={adding} videoConfigured={videoConfigured} onClose={() => setAdding(null)} onCreated={created} />
      )}

      {editing && (
        <MeetingModal isOpen key={`edit-${editing.id}`} meeting={editing} date={new Date(editing.startTime)} videoConfigured={videoConfigured} onClose={() => setEditing(null)} onCreated={created} />
      )}

      <Modal isOpen={!!cancelling} onClose={busy ? () => {} : () => setCancelling(null)} title="Cancel this meeting?" size="sm">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          “{cancelling?.title}” will be removed from the calendar, its video link will stop working, and everyone invited gets a cancellation email.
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
