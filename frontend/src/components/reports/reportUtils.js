import { formatKpiValue } from '../kpis/KpiValue';

// Month and year of an instant in IST ("October 2026"), used for "KPI tracking began in …"
export const monthYear = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric' }) : '');

// Save a blob the way the old export did
export function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}

// The "what does this KPI add up to" text for one definition group. Values are only ever combined within one KPI,
// and only when that is meaningful, so some KPIs deliberately show no combined figure.
export function aggregateText(g) {
  const unit = g.definition.unit;
  const note = g.excluded && g.excluded.n > 0 ? ` · ${g.excluded.n} without a value` : '';
  switch (g.method) {
    case 'sum':
      if (g.value == null) return 'No values yet';
      return g.targetTotal != null
        ? `Team total ${formatKpiValue(g.value, unit)} of ${formatKpiValue(g.targetTotal, unit)} target${note}`
        : `Team total ${formatKpiValue(g.value, unit)}${note}`;
    case 'pooled_rate':
      return g.value == null ? `No cards with deadlines${note}` : `Pooled ${formatKpiValue(g.value, 'percent')} (${g.numerator} of ${g.denominator} cards)${note}`;
    case 'team_outcome':
      return g.value == null ? 'Team outcome · no value' : `Team outcome · ${formatKpiValue(g.value, unit)}`;
    default:
      return null; // 'none': values aren't combined for this KPI
  }
}

export const onTargetText = (s) => (s && s.onTarget.of > 0
  ? `${s.onTarget.n} of ${s.onTarget.of}${s.onTarget.pct != null ? ` (${s.onTarget.pct}%)` : ''}`
  : '—');

// The Chart.js look shared by the report charts: bars start at zero, readable ticks in light and dark mode
export function chartColors(isDarkMode) {
  return {
    tick: isDarkMode ? '#9ca3af' : '#6b7280',
    grid: isDarkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    legend: isDarkMode ? '#d1d5db' : '#374151',
    line: isDarkMode ? '#e5e7eb' : '#111827',
  };
}

export const selectClass = 'input w-auto';
