import React, { useState } from 'react';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { reportAPI } from '../../services/api';
import { BILLING_ENABLED } from '../../config/features';
import { downloadBlob } from './reportUtils';

const EXPORTS = [
  { type: 'leads', label: 'Leads', description: 'Every active lead with stage, source and owner' },
  { type: 'clients', label: 'Clients', description: 'Every active client with contact and status' },
  { type: 'boards', label: 'Boards', description: 'Every active board with its client and member count' },
  { type: 'cards', label: 'Cards', description: 'Every card that is not archived, with board, list, members and dates' },
  ...(BILLING_ENABLED ? [{ type: 'invoices', label: 'Invoices', description: 'Every invoice with totals and status' }] : []),
];

// Plain CSV downloads of the main records (the existing exports, unchanged)
const ExportsPanel = () => {
  const [busy, setBusy] = useState('');

  const run = async (type) => {
    setBusy(type);
    try {
      const response = await reportAPI.export(type);
      downloadBlob(new Blob([response.data], { type: 'text/csv' }), `${type}-report-${new Date().toISOString().split('T')[0]}.csv`);
    } catch (error) {
      console.error('Export failed:', error);
      toast.error('Export failed. Please try again.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500 dark:text-gray-400">Download the current records as a CSV file. The KPI review has its own download in the KPI review report.</p>
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
        {EXPORTS.map((e) => (
          <li key={e.type} className="flex items-center justify-between gap-3 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-gray-900 dark:text-white">{e.label}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">{e.description}</p>
            </div>
            <button type="button" onClick={() => run(e.type)} disabled={busy === e.type} className="btn btn-secondary text-sm">
              <ArrowDownTrayIcon className="mr-1 inline h-4 w-4" aria-hidden="true" />{busy === e.type ? 'Preparing…' : 'Download CSV'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ExportsPanel;
