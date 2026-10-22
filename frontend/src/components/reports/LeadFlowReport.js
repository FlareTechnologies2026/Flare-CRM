import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Legend } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { reportAPI } from '../../services/api';
import { useTheme } from '../../context/ThemeContext';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import PeriodModeControl from '../analytics/PeriodModeControl';
import useReport from '../analytics/useReport';
import { chartColors } from './reportUtils';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const CATEGORY_LABEL = { custom_development: 'Custom Development', general_marketing: 'General Marketing', cosmo: 'Cosmo', uncategorised: 'Uncategorised' };
const pretty = (k, map) => (map && map[k]) || String(k).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2 text-gray-700 dark:text-gray-200';

// current vs previous, by key. Change is absolute; a % is only given when the previous figure was above zero.
function merge(current, previous) {
  const keys = new Set([...current.map((r) => r.key), ...previous.map((r) => r.key)]);
  const cur = new Map(current.map((r) => [r.key, r.count]));
  const prev = new Map(previous.map((r) => [r.key, r.count]));
  return [...keys].map((key) => ({ key, current: cur.get(key) || 0, previous: prev.get(key) || 0 })).sort((a, b) => b.current - a.current || String(a.key).localeCompare(String(b.key)));
}

const changeText = (c, p) => {
  const d = c - p;
  const sign = d > 0 ? '+' : d < 0 ? '−' : '';
  return `${sign}${Math.abs(d)}${p > 0 && d !== 0 ? ` (${sign}${Math.round(Math.abs(d / p) * 100)}%)` : ''}`;
};

const Breakdown = ({ title, rows, labelMap, prevLabel }) => (
  <div>
    <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 dark:bg-gray-700/50"><tr>{['', 'This period', prevLabel, 'Change'].map((h, i) => <th key={i} scope="col" className={th}>{h || <span className="sr-only">Name</span>}</th>)}</tr></thead>
        <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
          {rows.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-500">No leads in either period.</td></tr>}
          {rows.map((r) => (
            <tr key={r.key}><th scope="row" className="px-3 py-2 text-left font-normal text-gray-900 dark:text-white">{pretty(r.key, labelMap)}</th><td className={td}>{r.current}</td><td className={td}>{r.previous}</td><td className={td}>{changeText(r.current, r.previous)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

// Lead flow: leads created (by source and category) and won, against the previous period. Investors are not leads and
// are never counted.
const LeadFlowReport = ({ state, setState }) => {
  const { isDarkMode } = useTheme();
  const colors = chartColors(isDarkMode);
  const params = useMemo(() => ({ frequency: state.frequency, ...(state.date ? { date: state.date } : {}) }), [state.frequency, state.date]);
  const { data, loading, error, reload } = useReport(reportAPI.getLeadFlow, params);

  const bySource = data ? merge(data.created.bySource, data.previous.created.bySource) : [];
  const byCategory = data ? merge(data.created.byCategory, data.previous.created.byCategory) : [];
  const chart = {
    labels: bySource.map((r) => pretty(r.key)),
    datasets: [{ label: 'Leads created', data: bySource.map((r) => r.current), backgroundColor: '#3b82f6', borderRadius: 4 }],
  };

  return (
    <div className="space-y-4">
      <PeriodModeControl allowNow={false} value={{ mode: 'period', frequency: state.frequency }} period={data && data.period} onChange={(p) => setState({ frequency: p.frequency, date: p.date })} />

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3}>
        {data && (
          <div className={`space-y-5 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{data.period.label}</h2>
              <FreshnessNote live={data.period.live} generatedAt={data.generatedAt} />
              <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                Created <strong>{data.created.total}</strong> (before: {data.previous.created.total}, {changeText(data.created.total, data.previous.created.total)})
                {' · '}Won <strong>{data.won.total}</strong> (before: {data.previous.won.total}, {changeText(data.won.total, data.previous.won.total)})
                {' · '}<Link to="/leads" className="underline">Open leads</Link>
              </p>
            </div>

            {bySource.length > 0 && (
              <figure className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                <figcaption className="text-sm font-semibold text-gray-900 dark:text-white">Leads created by source, {data.period.label}</figcaption>
                <div className="h-56" role="img" aria-label={`Bar chart of leads created by source: ${bySource.map((r) => `${pretty(r.key)} ${r.current}`).join(', ')}`}>
                  <Bar data={chart} options={{
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.parsed.y} leads` } } },
                    scales: { x: { ticks: { color: colors.tick }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: colors.tick, precision: 0 }, grid: { color: colors.grid }, title: { display: true, text: 'Leads', color: colors.tick } } },
                  }} />
                </div>
              </figure>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Breakdown title="By source" rows={bySource} prevLabel={data.previousPeriod.label} />
              <Breakdown title="By category" rows={byCategory} labelMap={CATEGORY_LABEL} prevLabel={data.previousPeriod.label} />
            </div>
          </div>
        )}
      </DataState>
    </div>
  );
};

export default LeadFlowReport;
