import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card, CardBody, CardHeader } from '../common/Card';
import { leaveAPI } from '../../services/api';
import { errorMessage, formatKey, monthLabel, todayKey } from './leaveUtils';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const pad = (n) => String(n).padStart(2, '0');

// Everything here works on 'YYYY-MM-DD' keys and UTC arithmetic, never on a local Date built from a key, so the browser's
// time zone can never move a holiday to another day.
const weekdayIndex = (key) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday ... 6 = Sunday
const daysIn = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const shiftMonth = (month, n) => {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
};

// A compact month grid of the company holidays. The data comes only from the holidays endpoint.
const HolidayCalendar = ({ month, onMonthChange: setMonth }) => {
  const today = todayKey();
  const [state, setState] = useState({ data: null, loading: true, error: null });

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await leaveAPI.getHolidays();
      setState({ data: res.data.data, loading: false, error: null });
    } catch (e) {
      setState({ data: null, loading: false, error: errorMessage(e, 'Could not load the holidays') });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const byDate = useMemo(() => new Map((state.data?.holidays || []).map((h) => [h.date, h])), [state.data]);
  const inMonth = (state.data?.holidays || []).filter((h) => h.date.startsWith(month));
  const next = (state.data?.holidays || []).find((h) => h.date >= today);

  const lead = weekdayIndex(`${month}-01`);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn(month) }, (_, i) => `${month}-${pad(i + 1)}`)];
  while (cells.length < 42) cells.push(null); // always six rows, so the card keeps its height from month to month
  const weekday = (key) => WEEKDAYS[weekdayIndex(key)];

  return (
    <Card className="!rounded-md">
      <CardHeader
        action={(
          <div className="flex items-center gap-1">
            <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeftIcon className="h-5 w-5" aria-hidden="true" /></button>
            <button type="button" className="btn btn-ghost !py-1 !px-2 text-xs" onClick={() => setMonth(today.slice(0, 7))} disabled={month === today.slice(0, 7)}>Today</button>
            <button type="button" className="btn btn-ghost !p-1.5" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month"><ChevronRightIcon className="h-5 w-5" aria-hidden="true" /></button>
          </div>
        )}
      >
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Company holidays</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">{monthLabel(month)}</p>
      </CardHeader>
      <CardBody className="!p-4">
        {state.loading && !state.data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading holidays…</p>}
        {state.error && (
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={load}>Retry</button></p>
        )}
        {state.data && (
          <div className="space-y-3">
            <div role="grid" aria-label={`Holidays in ${monthLabel(month)}`}>
              <div role="row" className="grid grid-cols-7 text-center text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {WEEKDAYS.map((w) => <div key={w} role="columnheader" aria-label={w}>{w.slice(0, 3)}</div>)}
              </div>
              <motion.div key={month} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35, ease: 'easeOut' }}
                className="grid grid-cols-7 gap-y-1 text-center text-sm">
                {cells.map((key, i) => {
                  if (!key) return <div key={`blank-${i}`} role="gridcell" aria-hidden="true" className="h-8" />;
                  const h = byDate.get(key);
                  const sunday = weekdayIndex(key) === 6;
                  const isToday = key === today;
                  const label = `${formatKey(key)}, ${weekday(key)}${h ? `, holiday: ${h.name}` : sunday ? ', Sunday' : ''}${isToday ? ', today' : ''}`;
                  return (
                    <div key={key} role="gridcell" aria-label={label} aria-current={isToday ? 'date' : undefined}
                      className={`mx-auto flex h-8 w-8 flex-col items-center justify-center rounded-full leading-none ${isToday ? 'ring-2 ring-primary-600 dark:ring-primary-400' : ''} ${sunday ? 'text-gray-400 dark:text-gray-500' : 'text-gray-900 dark:text-white'}`}>
                      <span>{Number(key.slice(8, 10))}</span>
                      <span aria-hidden="true" className={`mt-0.5 h-1.5 w-1.5 rounded-full ${h ? 'bg-amber-500' : 'bg-transparent'}`} />
                    </div>
                  );
                })}
              </motion.div>
            </div>

            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400" aria-label="Legend">
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-500" />Holiday</li>
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full ring-2 ring-primary-600 dark:ring-primary-400" />Today</li>
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="text-gray-400">12</span>Sunday</li>
            </ul>

            <motion.div key={month} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35, ease: 'easeOut' }} className="min-h-[2.5rem]">
            {inMonth.length > 0 ? (
              <ul className="space-y-1 text-sm">
                {inMonth.map((h) => (
                  <li key={h.date} className="text-gray-900 dark:text-white">
                    <span className="font-medium">{h.name}</span>
                    <span className="text-gray-600 dark:text-gray-400"> · {weekday(h.date)} {formatKey(h.date)}</span>
                    {h.note && <span className="block text-xs text-gray-500 dark:text-gray-400">{h.note}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {month < state.data.coverage.from.slice(0, 7) || month > state.data.coverage.to.slice(0, 7)
                  ? `No holidays are listed for ${monthLabel(month)} (the calendar covers ${formatKey(state.data.coverage.from)} to ${formatKey(state.data.coverage.to)}).`
                  : 'No holidays this month.'}
              </p>
            )}
            </motion.div>

            <p className="border-t border-ink-line/70 pt-2 text-xs text-gray-600 dark:border-white/[0.06] dark:text-gray-400">
              {next ? <>Next holiday: <strong className="text-gray-900 dark:text-white">{next.name}</strong>, {weekday(next.date)} {formatKey(next.date)}.</> : 'No more holidays are listed in the calendar.'}
            </p>
          </div>
        )}
      </CardBody>
    </Card>
  );
};

export default HolidayCalendar;
