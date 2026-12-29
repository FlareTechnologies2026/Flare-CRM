import React, { useEffect, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card, CardBody, CardHeader } from '../common/Card';
import StatusChips from './StatusChips';
import { attendanceAPI } from '../../services/api';
import { errorMessage, formatKey, monthLabel, todayKey } from '../leaves/leaveUtils';
import { AUTO_CHECK_OUT, STATUS, TAG, WEEKDAYS, extraText, formatMinutes, formatTime, punchResult, shiftDay, shiftMonth, weekdayIndex } from './attendanceUtils';

// The days a correction can still be asked for, and the ones that clearly need it
const canCorrect = (day, { today, startDate, windowDays }) => day.date >= startDate && day.date <= today && day.date >= shiftDay(today, -windowDays) && day.status !== 'upcoming';
const needsCorrection = (day) => day.status === 'absent' || day.tags.includes('auto_checked_out');

const LEGEND = ['present', 'absent', 'on_leave', 'day_off'];

const Total = ({ label, value }) => (
  <div>
    <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-white">{value}</dd>
  </div>
);

const PunchDetail = ({ label, punch, mode, auto = false }) => (
  <p className="text-gray-600 dark:text-gray-400">
    <span className="font-medium text-gray-900 dark:text-white">{label} {auto ? AUTO_CHECK_OUT : formatTime(punch?.at)}</span>
    {punch && <> · {punchResult(punch, mode)}</>}
    {punch?.note && <> · “{punch.note}”</>}
  </p>
);

// My month: a calendar coloured by status, the month's totals, and the chosen day in full. `onCorrect(date)` (only for people
// who can check in) opens a correction request.
const MyMonth = ({ refreshKey, startDate, windowDays, onCorrect }) => {
  const today = todayKey();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [selected, setSelected] = useState(today);
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getMonth({ month })
      .then((res) => { if (current) setState({ data: res.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setState({ data: null, loading: false, error: errorMessage(e, 'Could not load this month') }); });
    return () => { current = false; };
  }, [month, refreshKey, retry]);

  const go = (next) => { setMonth(next); setSelected(next === thisMonth ? today : null); };
  const data = state.data?.month ? state.data : null;
  const totals = data?.totals;
  const day = data?.days.find((d) => d.date === selected);

  return (
    <Card className="!rounded-md">
      <CardHeader
        action={(
          <div className="flex items-center gap-1">
            <button type="button" className="btn btn-ghost !p-1.5" onClick={() => go(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeftIcon className="h-5 w-5" aria-hidden="true" /></button>
            <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={() => go(thisMonth)} disabled={month === thisMonth}>This month</button>
            <button type="button" className="btn btn-ghost !p-1.5" onClick={() => go(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="Next month"><ChevronRightIcon className="h-5 w-5" aria-hidden="true" /></button>
          </div>
        )}
      >
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">My month</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">{monthLabel(month)}</p>
      </CardHeader>
      <CardBody className="!p-4">
        {state.loading && !data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading your month…</p>}
        {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
        {data && (
          <div className={`space-y-4 transition-opacity ${state.loading ? 'opacity-60' : ''}`}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-8">
              <Total label="Hours worked" value={formatMinutes(totals.minutes)} />
              <Total label="Extra time (not counted)" value={formatMinutes(totals.extraMinutes)} />
              <Total label="Days present" value={totals.present} />
              <Total label="Late" value={totals.late} />
              <Total label="Left early" value={totals.leftEarly} />
              <Total label="Auto check-outs" value={totals.autoCheckedOut} />
              <Total label="Absent" value={totals.absent} />
              <Total label="On leave" value={totals.onLeave} />
            </dl>

            <div>
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-gray-500 dark:text-gray-400" aria-hidden="true">
                {WEEKDAYS.map((w) => <div key={w}>{w.slice(0, 3)}</div>)}
              </div>
              <div className="mt-1 grid grid-cols-7 gap-1">
                {data.days.map((d, i) => {
                  const s = STATUS[d.status];
                  const quiet = (d.status === 'upcoming' || d.status === 'not_tracked') && !d.tags.length;
                  const words = [d.holiday || s.label, ...d.tags.map((t) => TAG[t]?.label || t)].join(', ');
                  return (
                    <button key={d.date} type="button" onClick={() => setSelected(d.date)} aria-pressed={selected === d.date}
                      aria-label={`${WEEKDAYS[weekdayIndex(d.date)]} ${formatKey(d.date)}: ${words}${d.minutes != null ? `, ${formatMinutes(d.minutes)}` : ''}`}
                      style={i === 0 ? { gridColumnStart: weekdayIndex(d.date) + 1 } : undefined}
                      className={`flex min-h-[3.25rem] min-w-0 flex-col items-start rounded-md border p-1.5 text-left text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:min-h-[4.5rem] sm:p-2 ${s.cell} ${selected === d.date ? 'border-ink dark:border-white' : 'border-gray-200 hover:border-gray-400 dark:border-white/10 dark:hover:border-white/30'}`}>
                      <span className={`font-semibold ${quiet ? 'text-gray-400 dark:text-gray-500' : 'text-gray-900 dark:text-white'} ${d.date === today ? 'underline decoration-2 underline-offset-2' : ''}`}>{Number(d.date.slice(8))}</span>
                      {!quiet && (
                        <>
                          <span aria-hidden="true" className="text-gray-700 dark:text-gray-300 sm:hidden">{s.mark}{d.tags.length > 0 && ' !'}</span>
                          <span aria-hidden="true" className="hidden w-full truncate text-gray-600 dark:text-gray-300 sm:block">{d.holiday || s.label}</span>
                          <span aria-hidden="true" className="hidden w-full truncate text-gray-500 dark:text-gray-400 sm:block">{d.tags.length ? d.tags.map((t) => TAG[t]?.label || t).join(', ') : d.minutes != null ? formatMinutes(d.minutes) : ''}</span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400" aria-label="Legend">
                {LEGEND.map((k) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden="true" className={`flex h-4 w-4 items-center justify-center rounded border border-gray-200 text-[10px] dark:border-white/10 ${STATUS[k].cell}`}>{STATUS[k].mark}</span>{STATUS[k].label}</li>)}
                <li className="sm:hidden"><span aria-hidden="true">! </span>Late, left early or other note</li>
              </ul>
            </div>

            <div className="border-t border-gray-200 pt-3 text-sm dark:border-white/10" aria-live="polite">
              {!day ? <p className="text-gray-500 dark:text-gray-400">Choose a day to see its details.</p> : (
                <div className="space-y-1.5">
                  <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-gray-900 dark:text-white">{WEEKDAYS[weekdayIndex(day.date)]}, {formatKey(day.date)}</span> <StatusChips day={day} /></p>
                  {day.checkIn && (
                    <>
                      <PunchDetail label="In" punch={day.checkIn} mode={day.mode} />
                      <PunchDetail label="Out" punch={day.checkOut} mode={day.mode} auto={day.autoCheckOut && !day.checkOut} />
                      <p className="text-gray-600 dark:text-gray-400">{day.status === 'on_leave' || day.status === 'day_off' ? 'Hours are not counted on a day off or leave.' : day.autoCheckOut ? `${formatMinutes(day.minutes)} counted, with an automatic check-out.` : day.minutes != null ? `${formatMinutes(day.minutes)} worked${extraText(day) ? `, ${extraText(day)}` : ''}` : day.date < today ? 'No check-out was recorded, so the hours are unknown.' : 'Still checked in.'}</p>
                    </>
                  )}
                  {onCorrect && canCorrect(day, { today, startDate, windowDays }) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
                      {needsCorrection(day) && <p className="text-gray-700 dark:text-gray-300">{day.status === 'absent' ? 'Did you work on this day? Send the times.' : 'Did you forget to check out? Send the time you left.'}</p>}
                      <button type="button" className={needsCorrection(day) ? 'btn btn-secondary !px-3 !py-1.5 text-xs' : 'text-xs text-gray-500 underline-offset-2 hover:underline dark:text-gray-400'} onClick={() => onCorrect(day.date)}>Request a correction</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
};

export default MyMonth;
