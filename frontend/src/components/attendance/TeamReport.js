import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownTrayIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card } from '../common/Card';
import Modal from '../common/Modal';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../common/Table';
import { Avatar } from '../leads/LeadUi';
import { downloadBlob } from '../expenses/expenseUtils';
import FlaggedPunches from './FlaggedPunches';
import StatusChips from './StatusChips';
import { attendanceAPI } from '../../services/api';
import { formatKey, monthLabel, personName, todayKey } from '../leaves/leaveUtils';
import { WEEKDAYS, formatMinutes, formatTime, punchResult, requestError, shiftMonth, weekdayIndex } from './attendanceUtils';

const COLUMNS = [
  ['present', 'Present'], ['wfh', 'WFH'], ['late', 'Late'], ['leftEarly', 'Left early'], ['missedCheckOut', 'Missed check-out'],
  ['absent', 'Absent'], ['onLeave', 'On leave'], ['unverified', 'Unverified']
];
const about = (p) => [p.workMode === 'remote' && 'Remote', !p.user.isActive && 'No longer active'].filter(Boolean).join(' · ');
const punchText = (label, punch, mode) => punch && `${label} ${formatTime(punch.at)} (${punchResult(punch, mode)})${punch.note ? ` “${punch.note}”` : ''}`;

// One person's month, day by day. `person` is null (closed) or a row of the report.
const PersonMonth = ({ person, month, onClose }) => {
  const [shown, setShown] = useState(person); // keeps the content while the dialog fades out
  const [state, setState] = useState({ days: null, error: null });
  const id = person?.user._id;
  useEffect(() => {
    if (!id) return undefined;
    let current = true;
    setShown(person);
    setState({ days: null, error: null });
    attendanceAPI.getReport({ month, user: id })
      .then((res) => { if (current) setState({ days: res.data.data.people[0].days, error: null }); })
      .catch((e) => { if (current) setState({ days: null, error: requestError(e, 'Could not load this person') }); });
    return () => { current = false; };
  }, [id, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = (state.days || []).filter((d) => d.status !== 'not_tracked' && (d.status !== 'upcoming' || d.tags.length));
  return (
    <Modal isOpen={!!person} onClose={onClose} title={shown ? `${personName(shown.user)}, ${monthLabel(month)}` : ''} size="lg">
      {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error}</p>}
      {!state.error && !state.days && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading…</p>}
      {state.days && days.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show for this month.</p>}
      <ul className="divide-y divide-gray-200 dark:divide-white/10">
        {days.map((d) => (
          <li key={d.date} className="space-y-1 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-gray-900 dark:text-white">{WEEKDAYS[weekdayIndex(d.date)].slice(0, 3)}, {formatKey(d.date)}</span>
              <StatusChips day={d} />
              {d.minutes != null && <span className="ml-auto tabular-nums text-gray-700 dark:text-gray-300">{formatMinutes(d.minutes)}</span>}
            </div>
            {d.checkIn && <p className="break-words text-xs text-gray-500 dark:text-gray-400">{[punchText('In', d.checkIn, d.mode), punchText('Out', d.checkOut, d.mode)].filter(Boolean).join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </Modal>
  );
};

// The month's totals per person, with the CSV, and the punches of that month that could not be verified.
const TeamReport = ({ startDate, canExport }) => {
  const thisMonth = todayKey().slice(0, 7);
  const firstMonth = startDate.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [person, setPerson] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getReport({ month })
      .then((res) => { if (current) setState({ data: res.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setState({ data: null, loading: false, error: requestError(e, 'Could not load the report') }); });
    return () => { current = false; };
  }, [month, retry]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      downloadBlob((await attendanceAPI.exportReport({ month })).data, `attendance-${month}.csv`);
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
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= firstMonth} aria-label="Previous month"><ChevronLeftIcon className="h-5 w-5" aria-hidden="true" /></button>
          <h2 id="report-title" className="min-w-[8.5rem] text-center text-sm font-semibold text-gray-900 dark:text-white" aria-live="polite">{monthLabel(month)}</h2>
          <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="Next month"><ChevronRightIcon className="h-5 w-5" aria-hidden="true" /></button>
          {canExport && <button type="button" className="btn btn-secondary ml-auto !py-1.5" onClick={exportCsv} disabled={exporting || !people.length}><ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />{exporting ? 'Exporting…' : 'Export CSV'}</button>}
        </div>
        {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
        {state.loading && !state.data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading the report…</p>}
        {state.data && (
          <Card className={`!rounded-md transition-opacity ${state.loading ? 'opacity-60' : ''}`}>
            {people.length === 0 ? <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Nobody can check in yet. Give people the attendance permissions in User Management.</p> : (
              <>
                <div className="hidden overflow-x-auto xl:block">
                  <Table>
                    <TableHead><TableRow>{['Person', ...COLUMNS.map(([, label]) => label), 'Hours'].map((h) => <TableHeader key={h} className="!whitespace-normal !px-3">{h}</TableHeader>)}</TableRow></TableHead>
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
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400">Present includes WFH days. Hours include work on days off and on leave, and leave out days with a missed check-out. Choose a person to see their days.</p>
      </section>
      <FlaggedPunches month={month} />
      <PersonMonth person={person} month={month} onClose={() => setPerson(null)} />
    </div>
  );
};

export default TeamReport;
