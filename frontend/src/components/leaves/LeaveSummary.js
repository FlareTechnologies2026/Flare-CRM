import React from 'react';
import { motion } from 'framer-motion';
import { Card, CardBody } from '../common/Card';
import { STATUS, TYPE_LABEL, dayWord, formatKey, formatRange, monthLabel } from './leaveUtils';

// "Your leave": this month's balance for the signed-in person, plus what is waiting. From the paid sick leave rules on it is the
// monthly paid sick balance (it resets, nothing carries); before that it is the leave balance it has always been.
const statusColor = { Pending: 'text-amber-600 dark:text-amber-400', Approved: 'text-emerald-600 dark:text-emerald-400', Rejected: 'text-red-700 dark:text-red-400' };

const LeaveSummary = ({ summary, monthData, loading, error, onRetry }) => {
  if (loading && !summary) return <Card className="!rounded-md"><CardBody className="!p-4"><p className="text-sm text-gray-500" role="status">Loading your leave…</p></CardBody></Card>;
  if (error) return <Card className="!rounded-md"><CardBody className="!p-4"><p className="text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p></CardBody></Card>;
  if (!summary) return null;
  const { mine, review } = summary;
  // Until the first month request answers, the summary's current month is shown
  const month = monthData.balance || summary.month;
  const sick = month.sick;
  const bankOn = !!month.bankActive;
  const total = month.allowance;
  const pct = (n) => (total > 0 ? Math.min(100, (n / total) * 100) : 0);
  const waiting = mine.Pending || 0;

  const heading = sick ? 'Paid sick leave' : bankOn ? 'Your leave balance' : 'Regular leave';

  return (
    <Card className="h-full !rounded-md">
      <CardBody className="!p-4">
        <motion.div key={month.month} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35, ease: 'easeOut' }} className="space-y-4">
        <div>
          <p className="text-sm font-medium text-gray-900 dark:text-white">
            {heading} <span className="font-normal text-gray-500 dark:text-gray-400">in {monthLabel(month.month)}</span>
          </p>
          {sick && (
            <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{sick.remaining} of {dayWord(sick.monthlyDays)} left</p>
          )}
          <p className="mt-2 text-sm font-semibold text-gray-900 dark:text-white">{dayWord(sick ? sick.monthlyDays : month.allowance)} of paid sick leave</p>
          <div
            className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-ink-line/80 dark:bg-white/10"
            role="img"
            aria-label={`${month.usedApproved} used, ${month.reserved} waiting for a decision, ${month.remaining} left of ${dayWord(total)}`}
          >
            <div className="bg-emerald-500" style={{ width: `${pct(month.usedApproved)}%` }} />
            <div className="bg-amber-400" style={{ width: `${pct(month.reserved)}%` }} />
          </div>
          {sick ? (
            <>
              <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
                {sick.used} used · {sick.reserved} waiting for a decision · resets on {formatKey(sick.resetsOn)}
              </p>
              <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Unused days don't carry forward. Any other leave is unpaid (loss of pay).</p>
            </>
          ) : bankOn ? (
            <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
              <strong className="text-gray-900 dark:text-white">{dayWord(month.remaining)} available</strong> · {month.carriedForward} carried forward · {month.creditedThisMonth} earned this month · {month.usedApproved} approved · {month.reserved} waiting for a decision
            </p>
          ) : (
            <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
              {month.usedApproved} approved · {month.reserved} waiting for a decision · <strong className="text-gray-900 dark:text-white">{month.remaining} left</strong> of {dayWord(total)}
            </p>
          )}
        </div>
        <dl className="flex gap-6 text-sm">
          <div>
            <dt className="text-gray-500 dark:text-gray-400">Your requests waiting</dt>
            <dd className="text-xl font-semibold text-gray-900 dark:text-white">{waiting}</dd>
          </div>
          {review && (
            <div>
              <dt className="text-gray-500 dark:text-gray-400">Waiting for your decision</dt>
              <dd className="text-xl font-semibold text-gray-900 dark:text-white">
                {review.pending}{review.pendingLonger > 0 && <span className="ml-1 text-xs font-normal text-gray-500 dark:text-gray-400">({review.pendingLonger} longer)</span>}
              </dd>
            </div>
          )}
        </dl>
        {monthData.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{monthData.error}</p>}
        {monthData.month && (
          <div className="border-t border-gray-200 pt-3 dark:border-white/10">
            <p className="text-sm font-medium text-gray-900 dark:text-white">Your leave in {monthLabel(monthData.month)}</p>
            {monthData.rows.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No leave requests in this month.</p>
            ) : (
              <ul className="mt-1 max-h-48 divide-y divide-gray-200 overflow-y-auto text-sm dark:divide-white/10">
                {monthData.rows.map((l) => (
                  <li key={l._id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-gray-900 dark:text-white">{formatRange(l)} <span className="text-gray-500 dark:text-gray-400">· {TYPE_LABEL[l.leaveType]}</span></span>
                    <span className={`font-medium ${statusColor[l.status] || 'text-gray-500 dark:text-gray-400'}`}>{STATUS[l.status]?.label || l.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        </motion.div>
      </CardBody>
    </Card>
  );
};

export default LeaveSummary;
