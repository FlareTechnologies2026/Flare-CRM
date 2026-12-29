import React, { useEffect, useState } from 'react';
import { ArrowPathIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card } from '../common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../common/Table';
import { Avatar } from '../leads/LeadUi';
import StatusChips from './StatusChips';
import { attendanceAPI } from '../../services/api';
import { useAttendance } from '../../context/AttendanceContext';
import { useJobRoles } from '../../context/JobRolesContext';
import { errorMessage, formatKey, personName, todayKey } from '../leaves/leaveUtils';
import { AUTO_CHECK_OUT, WEEKDAYS, extraText, formatMinutes, formatTime, punchResult, shiftDay, weekdayIndex } from './attendanceUtils';

const tagged = (tag) => (p) => p.tags.includes(tag);
// The filters above the list. A person can be in more than one (late and unverified). `always` ones show even at zero.
const GROUPS = [
  { key: 'all', label: 'Everyone', always: true, test: () => true },
  { key: 'in', label: 'Checked in', always: true, test: (p) => !!p.checkIn },
  { key: 'missing', label: 'Not checked in', always: true, test: (p) => p.status === 'not_checked_in_yet' || p.status === 'absent' },
  { key: 'late', label: 'Late', always: true, test: tagged('late') },
  { key: 'leave', label: 'On leave', always: true, test: (p) => p.status === 'on_leave' },
  { key: 'wfh', label: 'WFH', test: (p) => p.status === 'wfh' || p.tags.includes('wfh_day') },
  { key: 'early', label: 'Left early', test: tagged('left_early') },
  { key: 'missed', label: 'Auto check-out', test: tagged('auto_checked_out') },
  { key: 'unverified', label: 'Unverified', test: tagged('unverified') }
];

const Punch = ({ punch, mode, auto = false }) => (punch ? (
  <>
    <span className="font-medium tabular-nums text-gray-900 dark:text-white">{formatTime(punch.at)}</span>
    <span className={`block text-xs ${punch.verified ? 'text-gray-500 dark:text-gray-400' : 'text-amber-700 dark:text-amber-300'}`}>{punchResult(punch, mode)}</span>
    {punch.note && <span className="block text-xs text-gray-500 dark:text-gray-400">“{punch.note}”</span>}
  </>
) : auto ? <span className="font-medium tabular-nums text-gray-900 dark:text-white">{AUTO_CHECK_OUT}</span>
  : <span className="text-gray-400 dark:text-gray-500">—</span>);

// Everyone's day, for people who manage attendance. Statuses come from the server, by the same rules as My month.
const TeamDay = ({ refreshKey }) => {
  const { serverNow } = useAttendance();
  const { jobRoleLabel } = useJobRoles();
  const today = todayKey();
  const [date, setDate] = useState(today);
  const [group, setGroup] = useState('all');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ data: null, loading: true, error: null });

  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getTeam({ date })
      .then((res) => { if (current) setState({ data: res.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setState({ data: null, loading: false, error: errorMessage(e, 'Could not load the team') }); });
    return () => { current = false; };
  }, [date, reload, refreshKey]);

  const data = state.data?.people ? state.data : null;
  const people = data?.people || [];
  const groups = GROUPS.map((g) => ({ ...g, count: people.filter(g.test).length }));
  // A filter with nobody in it on the new day may no longer be shown: fall back to everyone
  const active = groups.find((g) => g.key === group && (g.always || g.count > 0)) || groups[0];
  const rows = people.filter(active.test);

  const hours = (p) => {
    if (p.minutes != null) return formatMinutes(p.minutes);
    if (p.checkIn && !p.checkOut && data.date === data.today) return `${formatMinutes(Math.max(0, Math.floor((serverNow() - new Date(p.checkIn.at)) / 60000)))} so far`;
    return '—';
  };
  const about = (p) => [jobRoleLabel(p.user.jobRole), p.mode === 'remote' && 'Remote', !p.user.isActive && 'No longer active'].filter(Boolean).join(' · ');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
        <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setDate(shiftDay(date, -1))} aria-label="Previous day"><ChevronLeftIcon className="h-5 w-5" aria-hidden="true" /></button>
        <label htmlFor="team-date" className="sr-only">Day</label>
        <input id="team-date" type="date" className="input !w-auto !py-1.5" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />
        <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setDate(shiftDay(date, 1))} aria-label="Next day"><ChevronRightIcon className="h-5 w-5" aria-hidden="true" /></button>
        <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={() => setDate(today)} disabled={date === today}>Today</button>
        <button type="button" className="btn btn-ghost !p-1.5 ml-auto" onClick={() => setReload((n) => n + 1)} disabled={state.loading} aria-label="Refresh"><ArrowPathIcon className="h-5 w-5" aria-hidden="true" /></button>
      </div>

      {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>Retry</button></p>}
      {state.loading && !data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading the team…</p>}

      {data && (
        <div className={`space-y-4 transition-opacity ${state.loading ? 'opacity-60' : ''}`}>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white" aria-live="polite">{WEEKDAYS[weekdayIndex(data.date)]}, {formatKey(data.date)}</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {groups.filter((g) => g.always || g.count > 0).map((g) => (
              <button key={g.key} type="button" aria-pressed={g.key === active.key} onClick={() => setGroup(g.key)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${g.key === active.key ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-gray-200 text-gray-700 hover:border-gray-400 dark:border-white/10 dark:text-gray-300 dark:hover:border-white/30'}`}>
                {g.label} <span className="tabular-nums">{g.count}</span>
              </button>
            ))}
          </div>

          <Card className="!rounded-md">
            {rows.length === 0 ? (
              <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">{people.length ? `${active.label}: nobody on this day.` : 'Nobody can check in yet. Give people the attendance permissions in User Management.'}</p>
            ) : (
              <>
                <div className="hidden lg:block">
                  <Table>
                    <TableHead>
                      <TableRow>{['Person', 'Status', 'In', 'Out', 'Hours'].map((h) => <TableHeader key={h}>{h}</TableHeader>)}</TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.map((p) => (
                        <TableRow key={p.user._id}>
                          <TableCell>
                            <span className="flex items-center gap-3">
                              <Avatar user={p.user} />
                              <span><span className="block font-medium">{personName(p.user)}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{about(p)}</span></span>
                            </span>
                          </TableCell>
                          <TableCell className="!whitespace-normal"><StatusChips day={p} /></TableCell>
                          <TableCell className="max-w-[220px] !whitespace-normal"><Punch punch={p.checkIn} mode={p.mode} /></TableCell>
                          <TableCell className="max-w-[220px] !whitespace-normal"><Punch punch={p.checkOut} mode={p.mode} auto={p.autoCheckOut && !p.checkOut} /></TableCell>
                          <TableCell className="tabular-nums">{hours(p)}{extraText(p) && <span className="block text-xs text-gray-500 dark:text-gray-400">{extraText(p)}</span>}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <ul className="divide-y divide-gray-200 dark:divide-white/10 lg:hidden">
                  {rows.map((p) => (
                    <li key={p.user._id} className="space-y-2 p-4">
                      <div className="flex items-center gap-3">
                        <Avatar user={p.user} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{personName(p.user)}</p>
                          <p className="truncate text-xs text-gray-500 dark:text-gray-400">{about(p)}</p>
                        </div>
                        {p.checkIn && <span className="flex-shrink-0 text-sm tabular-nums text-gray-700 dark:text-gray-300">{hours(p)}</span>}
                      </div>
                      <StatusChips day={p} />
                      {extraText(p) && <p className="text-xs text-gray-500 dark:text-gray-400">Hours: {extraText(p)}</p>}
                      {p.checkIn && (
                        <dl className="grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs text-gray-500 dark:text-gray-400">In</dt><dd><Punch punch={p.checkIn} mode={p.mode} /></dd></div>
                          <div><dt className="text-xs text-gray-500 dark:text-gray-400">Out</dt><dd><Punch punch={p.checkOut} mode={p.mode} auto={p.autoCheckOut && !p.checkOut} /></dd></div>
                        </dl>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
          {data.cannotCheckIn > 0 && people.length > 0 && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {data.cannotCheckIn === 1 ? '1 active person is' : `${data.cannotCheckIn} active people are`} not listed, because they do not have permission to check in. It is given in User Management.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default TeamDay;
