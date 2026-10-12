import React, { useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDownIcon, ChevronRightIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { reportAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import BucketCounts from '../analytics/BucketCounts';
import ComparisonLine from '../analytics/ComparisonLine';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import PeriodModeControl from '../analytics/PeriodModeControl';
import useReport from '../analytics/useReport';
import KpiStatusPill from '../kpis/KpiStatusPill';
import KpiValue, { formatKpiValue } from '../kpis/KpiValue';
import { aggregateText, downloadBlob, monthYear, onTargetText } from './reportUtils';

const STATUS_OPTIONS = [['all', 'All statuses'], ['good', 'On target'], ['below', 'Below target'], ['awaiting', 'Awaiting update'], ['not_evaluable', 'Not evaluable'], ['unavailable', 'Unavailable']];
const unitLabel = { count: 'count', percent: '%', currency: '₹', hours: 'hours', number: 'number' };

// KPI review: how did we do in a period, compared with the one before. Grouped by KPI; values are only combined within
// a KPI (see the server's aggregate rules). There is no overall score and no ranking.
const ReviewReport = ({ state, setState, can }) => {
  const { jobRoles: JOB_ROLES } = useJobRoles();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  const [open, setOpen] = useState({});
  const seenPeople = useRef(new Map());

  const params = useMemo(() => ({
    frequency: state.frequency,
    ...(state.date ? { date: state.date } : {}),
    ...(state.jobRole ? { jobRole: state.jobRole } : {}),
    ...(state.owner ? { owner: state.owner } : {}),
    ...(state.definition ? { definition: state.definition } : {}),
    ...(state.status !== 'all' ? { status: state.status } : {}),
  }), [state.frequency, state.date, state.jobRole, state.owner, state.definition, state.status]);
  const { data, loading, error, reload } = useReport(reportAPI.getKpiReview, params);

  // remember who has appeared so the person filter keeps its options after you pick one
  if (data && !state.owner) {
    data.groups.forEach((g) => g.rows.forEach(({ row }) => { if (row.owner && row.owner._id) seenPeople.current.set(String(row.owner._id), `${row.owner.firstName} ${row.owner.lastName}`); }));
  }
  const people = [...seenPeople.current.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const exportCsv = async () => {
    try {
      const res = await reportAPI.getKpiReviewCsv(params);
      downloadBlob(new Blob([res.data], { type: 'text/csv' }), `kpi-review_${data.period.key}.csv`);
    } catch (err) {
      toast.error('Download failed. Please try again.');
    }
  };

  const beforeHistory = data && (!data.historyStart || new Date(data.period.end) <= new Date(data.historyStart));
  const s = data && data.summary;
  const ps = data && data.previousSummary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodModeControl allowNow={false} value={{ mode: 'period', frequency: state.frequency }} period={data && data.period}
          onChange={(p) => setState({ frequency: p.frequency, date: p.date })} />
        <select value={state.jobRole} onChange={(e) => setState({ jobRole: e.target.value })} aria-label="Job role" className="input w-auto">
          <option value="">All job roles</option>
          {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <select value={state.owner} onChange={(e) => setState({ owner: e.target.value })} aria-label="Person" className="input w-auto">
          <option value="">Everyone</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select value={state.definition} onChange={(e) => setState({ definition: e.target.value })} aria-label="KPI" className="input w-auto">
          <option value="">All KPIs</option>
          {(data ? data.availableDefinitions : []).map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
        </select>
        <select value={state.status} onChange={(e) => setState({ status: e.target.value })} aria-label="Status" className="input w-auto">
          {STATUS_OPTIONS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        {can('reports.export') && data && <button type="button" onClick={exportCsv} className="btn btn-secondary text-sm"><ArrowDownTrayIcon className="mr-1 inline h-4 w-4" />Download CSV</button>}
      </div>

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3}>
        {data && (
          <div className={`space-y-4 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{data.live ? 'Live' : 'Final'} · {data.period.label} vs {data.previousPeriod.label}</h2>
              <FreshnessNote live={data.live} generatedAt={data.generatedAt} historyStartLabel={beforeHistory || data.period.start < data.historyStart ? monthYear(data.historyStart) : ''} />
            </div>

            {beforeHistory ? (
              <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">
                {data.historyStart ? `KPI tracking began in ${monthYear(data.historyStart)}. There is nothing to show before then.` : 'No KPI results exist yet.'}
              </p>
            ) : (
              <>
                <div className="space-y-1 text-sm text-gray-700 dark:text-gray-200">
                  <p>KPIs on target <strong>{onTargetText(s)}</strong> · {data.previousPeriod.label} <strong>{onTargetText(ps)}</strong></p>
                  <p>Improved <strong>{data.change.improved}</strong> · Declined <strong>{data.change.declined}</strong> · Unchanged <strong>{data.change.same}</strong> · Not comparable <strong>{data.change.na}</strong></p>
                  <p className="text-gray-500 dark:text-gray-400">Not evaluable {s.notEvaluable} · Awaiting update {s.awaiting} · Unavailable {s.unavailable}</p>
                </div>

                {data.groups.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">
                    No results match these filters. <button type="button" onClick={() => setState({ status: '', definition: '', owner: '', jobRole: '' })} className="font-medium underline">Clear filters</button>
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
                    <table className="w-full min-w-[40rem] text-sm">
                      <thead className="bg-gray-50 dark:bg-gray-700/50">
                        <tr>{['KPI', 'People', 'Combined', 'Status'].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{h}</th>)}</tr>
                      </thead>
                      {data.groups.map((g) => {
                        const id = String(g.definition._id);
                        const expanded = Boolean(open[id]);
                        const text = aggregateText(g);
                        return (
                          <tbody key={id} className="divide-y divide-gray-100 border-t border-gray-100 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
                            <tr>
                              <th scope="row" className="px-3 py-3 text-left font-medium text-gray-900 dark:text-white">
                                <button type="button" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))} className="inline-flex items-center gap-1 text-left">
                                  {expanded ? <ChevronDownIcon className="h-4 w-4" aria-hidden="true" /> : <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />}
                                  {g.definition.name} <span className="text-xs font-normal text-gray-500">({unitLabel[g.definition.unit] || g.definition.unit})</span>
                                </button>
                              </th>
                              <td className="px-3 py-3 text-gray-700 dark:text-gray-200">{g.counts.total}</td>
                              <td className="px-3 py-3 text-gray-700 dark:text-gray-200">{text || <span className="text-gray-400" title="Values aren't combined for this KPI">—</span>}</td>
                              <td className="px-3 py-3"><BucketCounts counts={g.counts} /></td>
                            </tr>
                            {expanded && (
                              <tr>
                                <td colSpan={4} className="bg-gray-50 p-0 dark:bg-gray-900/30">
                                  <div className="overflow-x-auto">
                                    <table className="w-full min-w-[40rem] text-sm">
                                      <thead>
                                        <tr>{['Person', 'Target', 'Actual', 'Status', 'Previous', 'Change', ''].map((h, i) => <th key={i} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{h || <span className="sr-only">Open</span>}</th>)}</tr>
                                      </thead>
                                      <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                        {g.rows.map(({ row, comparison }) => (
                                          <tr key={row.id}>
                                            <th scope="row" className="px-3 py-2 text-left font-normal">
                                              {row.owner && row.owner._id ? <Link to={`/team/${row.owner._id}`} className="text-gray-900 hover:underline dark:text-white">{row.owner.firstName} {row.owner.lastName}</Link> : 'Deleted user'}
                                            </th>
                                            <td className="px-3 py-2 text-gray-700 dark:text-gray-200">
                                              {row.target == null ? 'No target' : formatKpiValue(row.target, row.definition.unit)}
                                              {comparison && comparison.targetChanged && comparison.prev && <div className="text-xs text-gray-500">was {comparison.prev.target == null ? 'none' : formatKpiValue(comparison.prev.target, row.definition.unit)}</div>}
                                            </td>
                                            <td className="px-3 py-2"><KpiValue value={row.actual} unit={row.definition.unit} className="font-semibold text-gray-900 dark:text-white" /></td>
                                            <td className="px-3 py-2"><KpiStatusPill status={row.status} /></td>
                                            <td className="px-3 py-2 text-gray-700 dark:text-gray-200">
                                              {comparison && comparison.prev ? <span className="inline-flex flex-wrap items-center gap-2"><KpiValue value={comparison.prev.actual} unit={row.definition.unit} /><KpiStatusPill status={comparison.prev.status} /></span> : <span className="text-xs text-gray-400">Not assigned</span>}
                                            </td>
                                            <td className="px-3 py-2"><ComparisonLine compact comparison={comparison} unit={row.definition.unit} /></td>
                                            <td className="px-3 py-2 text-right">
                                              <Link to={`/kpis/${row.assignmentId}?period=${encodeURIComponent(row.period.key)}&from=${encodeURIComponent(here)}`} aria-label={`Open ${row.definition.name} for ${row.owner ? row.owner.firstName : 'this person'}`} className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><ChevronRightIcon className="inline h-5 w-5" /></Link>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </tbody>
                        );
                      })}
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </DataState>
    </div>
  );
};

export default ReviewReport;
