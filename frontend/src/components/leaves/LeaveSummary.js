import React from 'react';
import { Card, CardBody } from '../common/Card';
import { dayWord, formatKey, monthLabel } from './leaveUtils';

// "Your leave": this month's balance for the signed-in person, plus what is waiting. From the paid sick leave rules on it is the
// monthly paid sick balance (it resets, nothing carries); before that it is the leave balance it has always been.
const LeaveSummary = ({ summary, loading, error, onRetry }) => {
  if (loading && !summary) return <Card><CardBody className="!p-4"><p className="text-sm text-gray-500" role="status">Loading your leave…</p></CardBody></Card>;
  if (error) return <Card><CardBody className="!p-4"><p className="text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p></CardBody></Card>;
  if (!summary) return null;
  const { month, mine, review } = summary;
  const sick = month.sick;
  const bankOn = !!month.bankActive;
  const total = month.allowance;
  const pct = (n) => (total > 0 ? Math.min(100, (n / total) * 100) : 0);
  const waiting = mine.Pending || 0;

  const heading = sick ? 'Paid sick leave' : bankOn ? 'Your leave balance' : 'Regular leave';

  return (
    <Card className="h-full">
      <CardBody className="!p-4 space-y-4">
        <div>
          <p className="text-sm font-medium text-gray-900 dark:text-white">
            {heading} <span className="font-normal text-gray-500 dark:text-gray-400">in {monthLabel(month.month)}</span>
          </p>
          {sick && (
            <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{sick.remaining} of {dayWord(sick.monthlyDays)} left</p>
          )}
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
      </CardBody>
    </Card>
  );
};

export default LeaveSummary;
