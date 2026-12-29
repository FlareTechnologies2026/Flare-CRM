import React from 'react';
import PeriodPicker from '../kpis/PeriodPicker';
import { FREQUENCY_LABEL } from '../kpis/kpiStatus';

const segment = (active) => `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${active ? 'bg-white text-gray-900 shadow-sm dark:bg-[#0d0d0d] dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`;

/**
 * "Now" (each KPI in its own current period) | Weekly | Monthly | Quarterly, plus the existing PeriodPicker's previous /
 * next arrows once a length is chosen. The browser never works out period boundaries: it asks the server for the period
 * containing an instant just before the start (previous) or at the end (next).
 *
 * value: { mode: 'now'|'period', frequency, date }   period: the server's period object ({label,start,end,live})
 * onChange(patch) receives { mode, frequency, date }.
 */
const PeriodModeControl = ({ value, period, onChange, allowNow = true }) => {
  const { mode, frequency } = value;

  if (mode === 'now' && allowNow) {
    return (
      <div role="group" aria-label="Reporting period" className="inline-flex rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700">
        <button type="button" aria-pressed="true" className={segment(true)}>Now</button>
        {['weekly', 'monthly', 'quarterly'].map((f) => (
          <button key={f} type="button" aria-pressed="false" className={segment(false)} onClick={() => onChange({ mode: 'period', frequency: f, date: '' })}>
            {FREQUENCY_LABEL[f]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {allowNow && <button type="button" onClick={() => onChange({ mode: 'now', frequency: '', date: '' })} className="btn btn-secondary !py-1.5 text-sm">Now</button>}
      <PeriodPicker
        frequency={frequency}
        onFrequencyChange={(f) => onChange({ mode: 'period', frequency: f, date: '' })}
        period={period}
        isCurrent={Boolean(period && period.live)}
        onPrev={() => period && onChange({ mode: 'period', frequency, date: new Date(new Date(period.start).getTime() - 1).toISOString() })}
        onNext={() => period && onChange({ mode: 'period', frequency, date: new Date(period.end).toISOString() })}
        onCurrent={() => onChange({ mode: 'period', frequency, date: '' })}
      />
    </div>
  );
};

export default PeriodModeControl;
