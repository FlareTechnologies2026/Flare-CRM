import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownTrayIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card } from '../common/Card';
import Modal from '../common/Modal';
import PillTabs from '../ui/PillTabs';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../common/Table';
import { Avatar } from '../leads/LeadUi';
import { downloadBlob } from '../expenses/expenseUtils';
import FlaggedPunches from './FlaggedPunches';
import StatusChips from './StatusChips';
import { attendanceAPI } from '../../services/api';
import { formatKey, monthLabel, personName, todayKey } from '../leaves/leaveUtils';
import { AUTO_CHECK_OUT, WEEKDAYS, extraText, formatMinutes, formatTime, punchResult, requestError, shiftDay, shiftMonth, weekdayIndex } from './attendanceUtils';

const COLUMNS = [
  ['present', 'Present'], ['wfh', 'WFH'], ['late', 'Late'], ['leftEarly', 'Left early'], ['autoCheckedOut', 'Auto check-outs'],
  ['absent', 'Absent'], ['onLeave', 'On leave'], ['unverified', 'Unverified']
];
const about = (p) => [p.workMode === 'remote' && 'Remote', !p.user.isActive && 'No longer active'].filter(Boolean).join(' · ');
const punchText = (label, punch, mode) => punch && `${label} ${formatTime(punch.at)} (${punchResult(punch, mode)})${punch.note ? ` “${punch.note}”` : ''}`;

const MAX_RANGE_DAYS = 366;
const FLAGS_MAX_DAYS = 92; // the server lists unverified punches for up to this long at a time
const daysIn = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

const rangeProblem = ({ from, to }) => {
  if (!from || !to) return 'Choose both a From and a To date.';
  if (from > to) return 'The From date must not be after the To date.';
  if (daysIn(from, to) > MAX_RANGE_DAYS) return `Choose a range of up to ${MAX_RANGE_DAYS} days.`;
  return '';
};

const presets = () => {
  const today = todayKey();
  const last = shiftDay(`${today.slice(0, 7)}-01`, -1);
  return [
    ['This week', { from: shiftDay(today, -weekdayIndex(today)), to: today }],
    ['Last 7 days', { from: shiftDay(today, -6), to: today }],
    ['Last month', { from: `${last.slice(0, 7)}-01`, to: last }]
  ];
};

// `period` is what the server is asked for: { month } or { from, to }
const periodLabel = (period) => (period.month ? monthLabel(period.month) : `${formatKey(period.from)} – ${formatKey(period.to)}`);
const fileName = (period) => `attendance-${period.month || `${period.from}_${period.to}`}.csv`;

// One person's days in the period. `person` is null (closed) or a row of the report.
const PersonDays = ({ person, period, onClose }) => {
  const [shown, setShown] = useState(person); // keeps the content while the dialog fades out
  const [state, setState] = useState({ days: null, error: null });
  const id = person?.user._id;
  useEffect(() => {
    if (!id) return undefined;
    let current = true;
    setShown(person);
    setState({ days: null, error: null });
    attendanceAPI.getReport({ ...period, user: id })
      .then((res) => { if (current) setState({ days: res.data.data.people[0].days, error: null }); })
      .catch((e) => { if (current) setState({ days: null, error: requestError(e, 'Could not load this person') }); });
    return () => { current = false; };
  }, [id, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = (state.days || []).filter((d) => d.status !== 'not_tracked' && (d.status !== 'upcoming' || d.tags.some((t) => t !== 'wfh_day' || weekdayIndex(d.date) !== 5)));
  return (
    <Modal isOpen={!!person} onClose={onClose} title={shown ? `${personName(shown.user)}, ${periodLabel(period)}` : ''} size="lg">
      {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error}</p>}
      {!state.error && !state.days && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading…</p>}
      {state.days && days.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show for this {period.month ? 'month' : 'date range'}.</p>}
      <ul className="divide-y divide-gray-200 dark:divide-white/10">
        {days.map((d) => (
          <li key={d.date} className="space-y-1 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-gray-900 dark:text-white">{WEEKDAYS[weekdayIndex(d.date)].slice(0, 3)}, {formatKey(d.date)}</span>
              <StatusChips day={d} />
              {d.minutes != null && <span className="ml-auto tabular-nums text-gray-700 dark:text-gray-300">{formatMinutes(d.minutes)}</span>}
            </div>
            {d.checkIn && <p className="break-words text-xs text-gray-500 dark:text-gray-400">{[punchText('In', d.checkIn, d.mode), d.autoCheckOut && !d.checkOut ? `Out ${AUTO_CHECK_OUT}` : punchText('Out', d.checkOut, d.mode), extraText(d)].filter(Boolean).join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </Modal>
  );
};

// The totals per person for a month or a date range, with the CSV, and the punches that could not be verified.
const TeamReport = ({ startDate, canExport }) => {
  const thisMonth = todayKey().slice(0, 7);
  const firstMonth = startDate.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [view, setView] = useState('month'); // 'month' | 'range'
  const [range, setRange] = useState(() => {
    const today = todayKey();
    const first = `${today.slice(0, 7)}-01`;
    return { from: first < startDate && startDate <= today ? startDate : first, to: today };
  });
  const problem = view === 'range' ? rangeProblem(range) : '';
  // Kept as one object, so the table, the person dialog and the CSV can never ask for different periods
  const period = useMemo(() => (view === 'month' ? { month } : { from: range.from, to: range.to }), [view, month, range]);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [person, setPerson] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (problem) return undefined;
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getReport(period)
      .then((res) => { if (current) setState({ data: res.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setState({ data: null, loading: false, error: requestError(e, 'Could not load the report') }); });
    return () => { current = false; };
  }, [period, problem, retry]);

  // The unverified list follows the report, but only for the last FLAGS_MAX_DAYS of a longer range
  const shortened = view === 'range' && !problem && daysIn(range.from, range.to) > FLAGS_MAX_DAYS;
  const flags = view === 'month'
    ? { from: `${month}-01`, to: shiftDay(`${shiftMonth(month, 1)}-01`, -1) }
    : { from: shortened ? shiftDay(range.to, 1 - FLAGS_MAX_DAYS) : range.from, to: range.to };
  const setDate = (key) => (e) => { const { value } = e.target; setRange((r) => ({ ...r, [key]: value })); };

  const exportCsv = async () => {
    setExporting(true);
    try {
      downloadBlob((await attendanceAPI.exportReport(period)).data, fileName(period));
    } catch {
      toast.error('Could not export the report'); // the error arrives as a file, so it has no message to show
    } finally {
      setExporting(false);
    }
  };

  const people = state.data?.people || [];
  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-labelledby="report-title">
        <PillTabs label="Report period" size="sm" value={view} onChange={setView} options={[{ key: 'month', label: 'Month' }, { key: 'range', label: 'Date range' }]} />
        <div className={`flex flex-wrap gap-1 sm:gap-2 ${view === 'month' ? 'items-center' : 'items-end'}`}>
          {view === 'range' ? (
            <>
              {presets().map(([label, value]) => <button key={label} type="button" className="btn btn-secondary !py-1.5" onClick={() => setRange({ from: value.from < startDate && startDate <= value.to ? startDate : value.from, to: value.to })}>{label}</button>)}
              <h2 id="report-title" className="sr-only" aria-live="polite">{problem ? 'Date range' : periodLabel(period)}</h2>
              {[['from', 'From'], ['to', 'To']].map(([key, label]) => (
                <div key={key}>
                  <label htmlFor={`report-${key}`} className="label">{label}</label>
                  <input id={`report-${key}`} type="date" className="input !w-auto !py-1.5" min={startDate} max={todayKey()} value={range[key]} onChange={setDate(key)} />
                </div>
              ))}
            </>
          ) : (
            <>
          <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= firstMonth} aria-label="Previous month"><ChevronLeftIcon className="h-5 w-5" aria-hidden="true" /></button>
          <h2 id="report-title" className="min-w-[8.5rem] text-center text-sm font-semibold text-gray-900 dark:text-white" aria-live="polite">{monthLabel(month)}</h2>
          <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="Next month"><ChevronRightIcon className="h-5 w-5" aria-hidden="true" /></button>
            </>
          )}
          {canExport && <button type="button" className="btn btn-secondary ml-auto !py-1.5" onClick={exportCsv} disabled={exporting || !!problem || state.loading || !people.length}><ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />{exporting ? 'Exporting…' : 'Export CSV'}</button>}
        </div>
        {problem && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{problem}</p>}
        {!problem && state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
        {!problem && state.loading && !state.data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading the report…</p>}
        {!problem && state.data && (
          <Card className={`!rounded-md transition-opacity ${state.loading ? 'opacity-60' : ''}`}>
            {people.length === 0 ? <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Nobody can check in yet. Give people the attendance permissions in User Management.</p> : (
              <>
                <div className="hidden overflow-x-auto xl:block">
                  <Table>
                    <TableHead><TableRow>{['Person', ...COLUMNS.map(([, label]) => label), 'Hours', 'Extra time (not counted)'].map((h) => <TableHeader key={h} className="!whitespace-normal !px-3">{h}</TableHeader>)}</TableRow></TableHead>
                    <TableBody>
                      {people.map((p) => (
                        <TableRow key={p.user._id}>
                          <TableCell className="!px-3">
                            <button type="button" className="flex items-center gap-3 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500" onClick={() => setPerson(p)}>
                              <Avatar user={p.user} />
                              <span><span className="block font-medium underline-offset-2 hover:underline">{personName(p.user)}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{about(p)}</span></span>
                            </button>
                          </TableCell>
                          {COLUMNS.map(([key]) => <TableCell key={key} className={`!px-3 tabular-nums ${p.totals[key] ? '' : 'text-gray-400 dark:text-gray-500'}`}>{p.totals[key]}</TableCell>)}
                          <TableCell className="!px-3 font-medium tabular-nums">{formatMinutes(p.totals.minutes)}</TableCell>
                          <TableCell className={`!px-3 tabular-nums ${p.totals.extraMinutes ? '' : 'text-gray-400 dark:text-gray-500'}`}>{formatMinutes(p.totals.extraMinutes)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <ul className="divide-y divide-gray-200 dark:divide-white/10 xl:hidden">
                  {people.map((p) => (
                    <li key={p.user._id}>
                      <button type="button" className="w-full space-y-3 p-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500" onClick={() => setPerson(p)}>
                        <span className="flex items-center gap-3">
                          <Avatar user={p.user} />
                          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-gray-900 dark:text-white">{personName(p.user)}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{about(p)}</span></span>
                          <span className="flex-shrink-0 text-sm font-medium tabular-nums text-gray-900 dark:text-white">{formatMinutes(p.totals.minutes)}</span>
                        </span>
                        <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
                          {COLUMNS.filter(([key]) => key === 'present' || p.totals[key] > 0).map(([key, label]) => <span key={key}>{label} <strong className="font-semibold tabular-nums text-gray-900 dark:text-white">{p.totals[key]}</strong></span>)}
                          {p.totals.extraMinutes > 0 && <span>Extra time <strong className="font-semibold tabular-nums text-gray-900 dark:text-white">{formatMinutes(p.totals.extraMinutes)}</strong></span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400">Present includes WFH days. Days off and leave count no hours. Someone who does not check out is checked out automatically when the working day ends. A day counts up to the daily limit; extra time is anything beyond it and is not added to the hours. Choose a person to see their days.</p>
      </section>
      {!problem && (
        <FlaggedPunches from={flags.from} to={flags.to}
          note={shortened ? `This list covers only the last ${FLAGS_MAX_DAYS} days of the range: ${formatKey(flags.from)} to ${formatKey(flags.to)}.` : ''}
          emptyText={view === 'month' ? 'None this month.' : 'None in these dates.'} />
      )}
      <PersonDays person={person} period={period} onClose={() => setPerson(null)} />
    </div>
  );
};

export default TeamReport;
