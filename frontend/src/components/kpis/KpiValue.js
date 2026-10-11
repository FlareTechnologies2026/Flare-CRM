import React from 'react';

// Formats a KPI number by its unit. null/undefined shows an em dash.
export const formatKpiValue = (value, unit) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  switch (unit) {
    case 'currency': return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    case 'percent': return `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
    case 'hours': return `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
    case 'count': return Math.round(n).toLocaleString('en-IN');
    default: return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
};

const KpiValue = ({ value, unit, className = '' }) => <span className={className}>{formatKpiValue(value, unit)}</span>;

export default KpiValue;
