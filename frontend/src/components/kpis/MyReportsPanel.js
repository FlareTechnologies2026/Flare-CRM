import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { kpiAPI } from '../../services/api';
import { downloadBlob } from '../reports/reportUtils';

// The signed-in person's own monthly performance reports (also emailed to them by the monthly job).
const MyReportsPanel = () => {
  const [reports, setReports] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let cancelled = false;
    kpiAPI.getMyReports()
      .then((res) => { if (!cancelled) setReports(res.data.data); })
      .catch(() => { if (!cancelled) setReports([]); });
    return () => { cancelled = true; };
  }, []);

  const download = async (r) => {
    setBusy(r.id);
    try {
      const res = await kpiAPI.getMyReportPdf(r.id);
      downloadBlob(new Blob([res.data], { type: 'application/pdf' }), `performance-report-${r.monthKey}.pdf`);
    } catch (err) {
      toast.error('Could not download the report.');
    } finally { setBusy(''); }
  };

  if (!reports || reports.length === 0) return null;
  return (
    <section aria-labelledby="my-reports" className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
      <h2 id="my-reports" className="text-sm font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">My monthly reports</h2>
      <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
        {reports.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-gray-900 dark:text-white">{r.monthLabel}
              <span className="ml-2 text-gray-500 dark:text-gray-400">{r.summary.rank ? `#${r.summary.rank} of ${r.summary.totalRanked}` : 'Not ranked'} · score {r.summary.score ?? '—'}</span>
            </span>
            <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => download(r)} disabled={busy === r.id}>
              <ArrowDownTrayIcon className="mr-1 inline h-4 w-4" />PDF
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default MyReportsPanel;
