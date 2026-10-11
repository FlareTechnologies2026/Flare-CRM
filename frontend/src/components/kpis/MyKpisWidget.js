import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { kpiAPI } from '../../services/api';
import KpiStatusPill from './KpiStatusPill';
import KpiValue from './KpiValue';
import { needsUpdate } from './kpiStatus';

// Compact "My KPIs" card for the employee dashboards: up to 5 rows (needs-update first, the server sorts by attention).
// Hidden while loading, on failure and when the person has no KPIs, so it never leaves an empty box on the dashboard.
const MyKpisWidget = ({ theme }) => {
  const [data, setData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    kpiAPI.getMy()
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (!data || data.rows.length === 0) return null;
  const rows = data.rows.slice(0, 5);
  const labels = [...new Set(data.rows.map((r) => r.period.label))];
  const needing = data.counts.needsUpdate;

  return (
    <div className="rounded-2xl p-5" style={{ background: theme.cardBg, border: `1px solid ${theme.cardBorder}` }}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold" style={{ color: theme.textPrimary }}>My KPIs · {labels.slice(0, 2).join(' · ')}</p>
          {needing > 0 && <p className="mt-0.5 text-xs" style={{ color: theme.accent }}>{needing} {needing === 1 ? 'needs' : 'need'} your update</p>}
        </div>
        <Link to="/kpis" className="text-xs font-medium hover:underline" style={{ color: theme.accent }}>View all</Link>
      </div>
      <div className="space-y-2">
        {rows.map((r) => (
          <Link key={r.id} to={`/kpis/${r.assignmentId}`} className="flex items-center justify-between gap-3 rounded-xl p-2.5 transition-opacity hover:opacity-80" style={{ background: theme.rowBg }}>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" style={{ color: theme.textPrimary }}>{r.definition.name}</p>
              <p className="truncate text-xs" style={{ color: theme.textMuted }}>
                <KpiValue value={r.actual} unit={r.definition.unit} /> / <KpiValue value={r.target} unit={r.definition.unit} />
                {needsUpdate(r) && <span style={{ color: theme.accent }}> · update due</span>}
              </p>
            </div>
            <KpiStatusPill status={r.status} />
          </Link>
        ))}
      </div>
    </div>
  );
};

export default MyKpisWidget;
