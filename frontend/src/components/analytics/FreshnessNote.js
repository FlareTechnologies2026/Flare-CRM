import React from 'react';
import { formatIst } from '../kpis/kpiStatus';

// Says how fresh the numbers are: "Live · as of 14:32 IST" for a running period, "Final · closed 1 Nov" for a finished
// one, and (when it applies) "KPI tracking began in October 2026". Open periods are computed on request; closed ones
// are frozen.
const FreshnessNote = ({ live, generatedAt, closedAt, historyStartLabel, className = '' }) => {
  const parts = [];
  if (live) parts.push(`Live · as of ${formatIst(generatedAt, { time: true }).split(', ').pop()} IST`);
  else parts.push(closedAt ? `Final · closed ${formatIst(closedAt)}` : 'Final');
  if (historyStartLabel) parts.push(`KPI tracking began in ${historyStartLabel}`);
  return <p className={`text-sm text-gray-500 dark:text-gray-400 ${className}`}>{parts.join(' · ')}</p>;
};

export default FreshnessNote;
