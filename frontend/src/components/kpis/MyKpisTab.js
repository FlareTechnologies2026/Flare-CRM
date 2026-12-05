import React, { useCallback, useEffect, useState } from 'react';
import { kpiAPI } from '../../services/api';
import PeriodPicker from './PeriodPicker';
import KpiRow from './KpiRow';
import KpiUpdateModal from './KpiUpdateModal';
import useKpiMeta from './useKpiMeta';
import { isGood, isOffTrack, needsUpdate } from './kpiStatus';

const SkeletonRows = () => (
  <div className="space-y-3" aria-hidden="true">
    {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" />)}
  </div>
);

const Chip = ({ active, count, label, onClick, tone }) => (
  <button type="button" onClick={onClick} aria-pressed={active}
    className={`rounded-xl border px-4 py-2 text-left transition-colors ${active ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-200 bg-white hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:hover:bg-gray-700/50'}`}>
    <span className={`text-lg font-semibold ${tone}`}>{count}</span>
    <span className="ml-2 text-sm text-gray-600 dark:text-gray-300">{label}</span>
  </button>
);

// The signed-in person's own KPIs for one reporting period. What am I expected to achieve, how am I doing,
// and what needs my attention: the chips and the sort order put the answer to the last one first.
const MyKpisTab = ({ user }) => {
  const [frequency, setFrequency] = useState('monthly');
  const [date, setDate] = useState(() => new Date());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [chip, setChip] = useState(null); // 'update' | 'off' | 'ok' | null
  const [updating, setUpdating] = useState(null);
  const { metric } = useKpiMeta();

  useEffect(() => {
    let cancelled = false;
    // a quiet refresh (after saving a value) keeps the list on screen instead of flashing a skeleton
    if (tick === 0 || !data) setLoading(true);
    setError('');
    kpiAPI.getMy({ frequency, date: date.toISOString() })
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load your KPIs.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frequency, date, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  const onSaved = (saved) => {
    setData((d) => (d ? { ...d, rows: d.rows.map((r) => (r.id === saved.id ? saved : r)) } : d));
    reload(); // refresh the chips and the order
  };

  const period = data?.periods?.[frequency];
  const progress = data?.progress;
  const rows = (data?.rows || []).filter((r) => (chip === 'update' ? needsUpdate(r) : chip === 'off' ? isOffTrack(r) : chip === 'ok' ? isGood(r) : true));

  return (
    <div className="space-y-5">
      <PeriodPicker
        frequency={frequency}
        onFrequencyChange={(f) => { setFrequency(f); setChip(null); }}
        period={period}
        isCurrent={Boolean(progress?.isCurrent)}
        onPrev={() => period && setDate(new Date(new Date(period.start).getTime() - 1))}
        onNext={() => period && setDate(new Date(period.end))}
        onCurrent={() => setDate(new Date())}
      />

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">
          {error} <button type="button" onClick={reload} className="font-medium underline">Retry</button>
        </div>
      )}

      {loading && !data ? <SkeletonRows /> : data && (
        <>
          {data.rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <Chip active={chip === 'update'} count={data.counts.needsUpdate} label={data.counts.needsUpdate === 1 ? 'needs your update' : 'need your update'} tone="text-amber-600 dark:text-amber-400" onClick={() => setChip(chip === 'update' ? null : 'update')} />
              <Chip active={chip === 'off'} count={data.counts.offTrack} label="off track" tone="text-red-600 dark:text-red-400" onClick={() => setChip(chip === 'off' ? null : 'off')} />
              <Chip active={chip === 'ok'} count={data.counts.onTrack} label="on track / achieved" tone="text-green-600 dark:text-green-400" onClick={() => setChip(chip === 'ok' ? null : 'ok')} />
              {chip && <button type="button" onClick={() => setChip(null)} className="text-sm text-gray-500 underline">Show all</button>}
            </div>
          )}

          {progress && progress.isCurrent && <p className="text-sm text-gray-500 dark:text-gray-400">Day {progress.day} of {progress.total}</p>}
          {progress && !progress.isCurrent && <p className="text-sm text-gray-500 dark:text-gray-400">This period has ended.</p>}

          {data.rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 p-10 text-center dark:border-gray-600">
              <p className="font-medium text-gray-900 dark:text-white">
                {data.hasJobRole ? 'No KPIs are assigned to you yet.' : "Your job role isn't set yet."}
              </p>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                {data.hasJobRole ? 'Your manager sets KPIs for your role.' : 'Ask an admin to set it in User Management so your role’s KPIs reach you.'}
              </p>
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-500">Nothing matches that filter.</p>
          ) : (
            <div className="space-y-3">
              {rows.map((r) => (
                <KpiRow key={r.id} row={r} onUpdate={setUpdating} metricDescription={metric(r.definition.metricKey)?.description} />
              ))}
            </div>
          )}
        </>
      )}

      {updating && <KpiUpdateModal isOpen row={updating} onClose={() => setUpdating(null)} onSaved={onSaved} />}
    </div>
  );
};

export default MyKpisTab;
