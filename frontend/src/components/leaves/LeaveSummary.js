import React from 'react';
import { Card, CardBody } from '../common/Card';
import { dayWord, monthLabel } from './leaveUtils';

// This month's regular-leave allowance for the signed-in person, plus what is waiting. One strip, not a wall of cards.
const LeaveSummary = ({ summary, loading, error, onRetry }) => {
  if (loading && !summary) return <Card><CardBody className="!p-4"><p className="text-sm text-gray-500" role="status">Loading your leave…</p></CardBody></Card>;
  if (error) return <Card><CardBody className="!p-4"><p className="text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p></CardBody></Card>;
  if (!summary) return null;
  const { month, mine, review } = summary;
  const bankOn = !!month.bankActive;
  const total = month.allowance;
  const pct = (n) => (total > 0 ? Math.min(100, (n / total) * 100) : 0);
  const waiting = mine.Pending || 0;

  return (
    <Card>
      <CardBody className="!p-4 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="md:w-1/2">
          <p className="text-sm font-medium text-gray-900 dark:text-white">{bankOn ? `Your leave balance in ${monthLabel(month.month)}` : `Regular leave in ${monthLabel(month.month)}`}</p>
          <div
            className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
            role="img"
            aria-label={`${month.usedApproved} approved, ${month.reserved} waiting for a decision, ${month.remaining} left of ${dayWord(total)}`}
          >
            <div className="bg-emerald-500" style={{ width: `${pct(month.usedApproved)}%` }} />
            <div className="bg-amber-400" style={{ width: `${pct(month.reserved)}%` }} />
          </div>
          {bankOn ? (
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
