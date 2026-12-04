import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { clientKpiAPI } from '../../services/api';
import KpiStatusPill from '../kpis/KpiStatusPill';
import { formatKpiValue } from '../kpis/KpiValue';

// Reports -> Client KPIs: every client's agreed KPIs for the current period, with last period's outcome.
const ClientKpisReport = () => {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    clientKpiAPI.overview().then((res) => setRows(res.data.data)).catch((err) => setError(err.response?.data?.message || 'Could not load client KPIs.'));
  }, []);
  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{error}</p>;
  if (!rows) return <div className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" aria-hidden="true" />;
  if (!rows.length) return <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">No client has KPIs yet. Add them on a client&apos;s page.</p>;
  const all = rows.flatMap((c) => c.kpis);
  const good = all.filter((k) => k.current && ['achieved', 'on_track'].includes(k.current.status)).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">{good} of {all.length} client KPIs are on target this period. Live; a finished period is frozen by the daily KPI job.</p>
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
            <tr><th className="px-4 py-2">Client</th><th className="px-4 py-2">KPI</th><th className="px-4 py-2">This period</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Last period</th></tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.flatMap((c) => c.kpis.map((k, i) => (
              <tr key={k.id}>
                <td className="px-4 py-2">{i === 0 ? <Link to={`/clients/${c.client.id}`} className="font-medium text-gray-900 hover:underline dark:text-white">{c.client.name}</Link> : ''}</td>
                <td className="px-4 py-2 text-gray-800 dark:text-gray-200">{k.name}</td>
                <td className="px-4 py-2 text-gray-600 dark:text-gray-300">{k.current ? `${formatKpiValue(k.current.actual, k.unit)} / ${k.target === null ? 'no target' : formatKpiValue(k.target, k.unit)}` : '—'}</td>
                <td className="px-4 py-2">{k.current ? <KpiStatusPill status={k.current.status} /> : '—'}</td>
                <td className="px-4 py-2">{k.previous ? <KpiStatusPill status={k.previous.status} /> : <span className="text-gray-400">—</span>}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ClientKpisReport;
