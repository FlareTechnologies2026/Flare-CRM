import React, { useMemo, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend } from 'chart.js';
import { Chart } from 'react-chartjs-2';
import { reportAPI } from '../../services/api';
import { useTheme } from '../../context/ThemeContext';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import PeriodModeControl from '../analytics/PeriodModeControl';
import useReport from '../analytics/useReport';
import { formatKpiValue } from '../kpis/KpiValue';
import { statusMeta } from '../kpis/kpiStatus';
import { chartColors, monthYear, onTargetText } from './reportUtils';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend);

const FREQ = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly' };

// A bar chart plus the table of the same numbers beneath it (so the chart is never the only way to read them)
const BarWithTable = ({ title, ariaLabel, labels, values, tooltips, target, percentAxis, valueLabel, unit, colors, skipNote }) => {
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: target != null, position: 'bottom', labels: { color: colors.legend } },
      tooltip: { callbacks: { label: (c) => (tooltips && tooltips[c.dataIndex]) || `${c.dataset.label}: ${formatKpiValue(c.parsed.y, unit)}` } },
    },
    scales: {
      x: { ticks: { color: colors.tick }, grid: { display: false } },
      y: { beginAtZero: true, ...(percentAxis ? { min: 0, max: 100 } : {}), ticks: { color: colors.tick }, grid: { color: colors.grid }, title: { display: true, text: percentAxis ? 'Percent' : valueLabel, color: colors.tick } },
    },
  };
  const data = {
    labels,
    datasets: [
      { type: 'bar', label: valueLabel, data: values, backgroundColor: '#3b82f6', borderRadius: 4, order: 2 },
      ...(target ? [{ type: 'line', label: 'Target', data: target, borderColor: colors.line, backgroundColor: colors.line, borderWidth: 2, pointRadius: 3, spanGaps: true, order: 1 }] : []),
    ],
  };
  return (
    <figure className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      <figcaption className="text-sm font-semibold text-gray-900 dark:text-white">{title}</figcaption>
      <div className="h-56" role="img" aria-label={ariaLabel}><Chart type="bar" data={data} options={options} /></div>
      {skipNote && <p className="text-xs text-gray-500 dark:text-gray-400">{skipNote}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr><th scope="col" className="py-1 pr-3 text-left font-medium text-gray-500">Period</th>{labels.map((l) => <th key={l} scope="col" className="px-2 py-1 text-left font-medium text-gray-500">{l}</th>)}</tr></thead>
          <tbody>
            <tr><th scope="row" className="py-1 pr-3 text-left font-normal text-gray-500">{valueLabel}</th>{values.map((v, i) => <td key={i} className="px-2 py-1 text-gray-800 dark:text-gray-200">{v == null ? '—' : percentAxis ? `${v}%` : formatKpiValue(v, unit)}</td>)}</tr>
            {target && <tr><th scope="row" className="py-1 pr-3 text-left font-normal text-gray-500">Target</th>{target.map((v, i) => <td key={i} className="px-2 py-1 text-gray-800 dark:text-gray-200">{v == null ? '—' : formatKpiValue(v, unit)}</td>)}</tr>}
          </tbody>
        </table>
      </div>
    </figure>
  );
};

// KPI trends: is a result a one-off or a pattern? One KPI across people, or one person across KPIs, over 6 or 12 periods.
const TrendsReport = ({ state, setState }) => {
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  const { isDarkMode } = useTheme();
  const colors = chartColors(isDarkMode);
  const seenPeople = useRef(new Map());

  const params = useMemo(() => ({
    frequency: state.frequency,
    periods: state.periods || 6,
    ...(state.date ? { date: state.date } : {}),
    ...(state.definition ? { definition: state.definition } : {}),
    ...(state.owner ? { owner: state.owner } : {}),
    ...(state.jobRole ? { jobRole: state.jobRole } : {}),
  }), [state.frequency, state.periods, state.date, state.definition, state.owner, state.jobRole]);
  const { data, loading, error, reload } = useReport(reportAPI.getKpiTrends, params);

  if (data && data.grid && data.applied.definition && !state.owner) {
    data.grid.rows.forEach((r) => seenPeople.current.set(r.id, r.label));
  }
  const people = [...seenPeople.current.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const per = data ? data.perPeriod : [];
  const labels = per.map((p) => p.period.label);
  const lastPeriod = per.length ? per[per.length - 1].period : null;
  const agg = ([...per].reverse().find((p) => p.aggregate) || {}).aggregate || null;
  const method = agg ? agg.method : null;
  const unit = agg ? agg.definition.unit : 'count';
  const chosen = data && data.availableDefinitions.find((d) => d._id === data.applied.definition);
  const evaluablePeriods = per.filter((p) => p.summary.onTarget.of > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodModeControl allowNow={false} value={{ mode: 'period', frequency: state.frequency }} period={lastPeriod}
          onChange={(p) => setState({ frequency: p.frequency, date: p.date, definition: p.frequency !== state.frequency ? '' : state.definition })} />
        <select value={state.periods || '6'} onChange={(e) => setState({ periods: e.target.value })} aria-label="Number of periods" className="input w-auto">
          <option value="6">Last 6 periods</option>
          <option value="12">Last 12 periods</option>
        </select>
        <select value={data && data.applied.definition ? data.applied.definition : state.definition} onChange={(e) => setState({ definition: e.target.value })} aria-label="KPI" className="input w-auto">
          {state.owner && <option value="">All of this person's KPIs</option>}
          {(data ? data.availableDefinitions : []).map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
        </select>
        <select value={state.owner} onChange={(e) => setState({ owner: e.target.value })} aria-label="Person" className="input w-auto">
          <option value="">Everyone</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3}
        empty={data && data.availableDefinitions.length === 0 && !state.owner} emptyMessage={`No ${FREQ[state.frequency].toLowerCase()} KPIs yet.`}>
        {data && (
          <div className={`space-y-4 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{chosen ? chosen.name : "A person's KPIs"} · {FREQ[state.frequency]}</h2>
              {data.applied.defaulted && chosen && <p className="text-sm text-gray-500 dark:text-gray-400">Showing the first {FREQ[state.frequency].toLowerCase()} KPI. Pick another above.</p>}
              <FreshnessNote live={Boolean(lastPeriod && lastPeriod.live)} generatedAt={data.generatedAt} historyStartLabel={data.historyStart && per.length && new Date(per[0].period.start) < new Date(data.historyStart) ? monthYear(data.historyStart) : ''} />
            </div>

            <BarWithTable
              title={`Share of KPIs on target, ${FREQ[state.frequency].toLowerCase()} (%)`}
              ariaLabel={`Bar chart of the percentage of KPIs on target in each ${state.frequency} period: ${per.map((p) => `${p.period.label} ${p.summary.onTarget.pct == null ? 'no evaluable results' : `${p.summary.onTarget.pct}%`}`).join(', ')}`}
              labels={labels} values={per.map((p) => p.summary.onTarget.pct)} percentAxis valueLabel="On target" unit="percent" colors={colors}
              tooltips={per.map((p) => `On target: ${onTargetText(p.summary)}`)}
              skipNote={evaluablePeriods.length < per.length ? 'Periods with no evaluable results show no bar.' : null} />

            {(method === 'sum' || method === 'pooled_rate') && (
              <BarWithTable
                title={method === 'sum' ? `Team total vs target (${chosen ? chosen.name : ''})` : `Pooled on-time rate (${chosen ? chosen.name : ''})`}
                ariaLabel={`Bar chart of ${method === 'sum' ? 'team total' : 'pooled on-time percentage'} per period`}
                labels={labels} values={per.map((p) => (p.aggregate ? p.aggregate.value : null))}
                target={method === 'sum' ? per.map((p) => (p.aggregate ? p.aggregate.targetTotal : null)) : null}
                percentAxis={method === 'pooled_rate'} valueLabel={method === 'sum' ? 'Team total' : 'Pooled'} unit={unit} colors={colors}
                tooltips={method === 'pooled_rate' ? per.map((p) => (p.aggregate && p.aggregate.denominator != null ? `${p.aggregate.numerator} of ${p.aggregate.denominator} cards` : 'No cards with deadlines')) : null} />
            )}

            <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
              <table className="w-full min-w-[32rem] text-sm">
                <thead className="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th scope="col" className="sticky left-0 bg-gray-50 px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:bg-gray-700">{data.applied.definition ? 'Person' : 'KPI'}</th>
                    {data.grid.periods.map((p) => <th key={p.key} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{p.label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
                  {data.grid.rows.length === 0 && <tr><td colSpan={data.grid.periods.length + 1} className="px-3 py-6 text-center text-gray-500">No results in these periods.</td></tr>}
                  {data.grid.rows.map((r) => (
                    <tr key={r.id}>
                      <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left font-medium text-gray-900 dark:bg-gray-800 dark:text-white">
                        {data.applied.definition ? <Link to={`/team/${r.id}`} className="hover:underline">{r.label}</Link> : r.label}
                      </th>
                      {r.cells.map((c) => (
                        <td key={c.periodKey} className="px-3 py-2">
                          {c.kind === 'result' ? (() => { const { Icon, label } = statusMeta(c.status); return (
                            <Link to={`/kpis/${c.assignmentId}?period=${encodeURIComponent(c.periodKey)}&from=${encodeURIComponent(here)}`} className="inline-flex items-center gap-1 text-gray-800 hover:underline dark:text-gray-100" title={label}>
                              <Icon className="h-4 w-4" aria-hidden="true" />{formatKpiValue(c.actual, c.unit)}<span className="sr-only"> {label}</span>
                            </Link>); })()
                            : c.kind === 'before_history' ? <span className="text-xs text-gray-400">Before tracking</span>
                              : <span className="text-xs text-gray-400">Not assigned</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </DataState>
    </div>
  );
};

export default TrendsReport;
