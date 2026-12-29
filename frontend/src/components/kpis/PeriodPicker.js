import React from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { FREQUENCY_LABEL } from './kpiStatus';

// Weekly / Monthly / Quarterly + previous / next + "Current". The period label and boundaries come from the server
// (`period`); the browser never works out where a period starts or ends, it only steps to an instant just before the
// start (previous) or at the end (next) and lets the server resolve the period containing it.
const PeriodPicker = ({ frequency, onFrequencyChange, period, isCurrent, onPrev, onNext, onCurrent, frequencies = ['weekly', 'monthly', 'quarterly'] }) => (
  <div className="flex flex-wrap items-center gap-3">
    <div role="group" aria-label="Reporting period length" className="inline-flex rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700">
      {frequencies.map((f) => (
        <button key={f} type="button" onClick={() => onFrequencyChange(f)} aria-pressed={frequency === f}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${frequency === f ? 'bg-white text-gray-900 shadow-sm dark:bg-[#0d0d0d] dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}>
          {FREQUENCY_LABEL[f]}
        </button>
      ))}
    </div>
    <div className="inline-flex items-center gap-1">
      <button type="button" onClick={onPrev} disabled={!period} aria-label="Previous period" className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700">
        <ChevronLeftIcon className="h-5 w-5" />
      </button>
      <span className="min-w-[10rem] text-center text-sm font-semibold text-gray-900 dark:text-white" aria-live="polite">{period ? period.label : '…'}</span>
      <button type="button" onClick={onNext} disabled={!period || isCurrent} aria-label="Next period" className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700">
        <ChevronRightIcon className="h-5 w-5" />
      </button>
    </div>
    {!isCurrent && <button type="button" onClick={onCurrent} className="btn btn-secondary !py-1.5 text-sm">Current</button>}
  </div>
);

export default PeriodPicker;
