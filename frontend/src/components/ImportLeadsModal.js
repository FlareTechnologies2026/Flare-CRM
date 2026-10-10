import React, { useRef, useState } from 'react';
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline';
import Modal from './common/Modal';
import { leadAPI } from '../services/api';
import { parseCsv, mapLeadRow } from '../utils/csvImport';
import { CategoryRadio } from './leads/CategoryBadge';
import toast from 'react-hot-toast';

const ImportLeadsModal = ({ isOpen, onClose, onComplete }) => {
  const fileRef = useRef(null);
  const [stage, setStage] = useState('select'); // select | preview | importing | done
  const [fileName, setFileName] = useState('');
  const [mapped, setMapped] = useState([]); // [{ payload, flags, rawName }]
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState({ success: 0, failed: [] });
  const [category, setCategory] = useState('');
  const [categoryError, setCategoryError] = useState('');

  const reset = () => {
    setStage('select');
    setFileName('');
    setMapped([]);
    setProgress({ done: 0, total: 0 });
    setResults({ success: 0, failed: [] });
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    if (stage === 'importing') return; // don't allow closing mid-import
    reset();
    onClose();
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const rows = parseCsv(String(reader.result));
        if (!rows.length) {
          toast.error('No data rows found in that CSV.');
          reset();
          return;
        }
        setMapped(rows.map((r, i) => mapLeadRow(r, i)));
        setStage('preview');
      } catch (err) {
        toast.error('Could not parse that file as CSV.');
        reset();
      }
    };
    reader.onerror = () => { toast.error('Could not read that file.'); reset(); };
    reader.readAsText(file);
  };

  const runImport = async () => {
    if (!category) { setCategoryError('Choose the category these leads belong to'); return; }
    setStage('importing');
    setProgress({ done: 0, total: mapped.length });
    let success = 0;
    const failed = [];
    for (let i = 0; i < mapped.length; i++) {
      const { payload, rawName } = mapped[i];
      try {
        await leadAPI.create({ ...payload, category });
        success += 1;
      } catch (err) {
        failed.push({ name: rawName || payload.email, error: err.response?.data?.message || 'Request failed' });
      }
      setProgress({ done: i + 1, total: mapped.length });
    }
    setResults({ success, failed });
    setStage('done');
    if (success) toast.success(`Imported ${success} lead${success === 1 ? '' : 's'}.`);
    if (failed.length) toast.error(`${failed.length} row${failed.length === 1 ? '' : 's'} failed.`);
  };

  const placeholderEmailCount = mapped.filter((m) => m.flags.placeholderEmail).length;

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Import Leads from CSV" size="xl">
      {stage === 'select' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Upload a CSV with columns: <span className="font-mono text-xs">Lead Name, Company, Email, Phone, Lead Source</span>.
            Rows with no email get a clearly-tagged placeholder address you can fix later.
          </p>
          <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={handleFile} className="hidden" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm transition-all"
          >
            <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
            Choose CSV file
          </button>
        </div>
      )}

      {stage === 'preview' && (
        <div className="space-y-4">
          <div className="text-sm text-gray-700 dark:text-gray-200">
            <span className="font-semibold">{mapped.length}</span> rows parsed from{' '}
            <span className="font-mono text-xs">{fileName}</span>.
            {placeholderEmailCount > 0 && (
              <span className="ml-1 text-amber-600 dark:text-amber-400">
                {placeholderEmailCount} will get a placeholder email (tagged <span className="font-mono">placeholder-email</span>).
              </span>
            )}
          </div>
          <div>
            <CategoryRadio value={category} onChange={(v) => { setCategory(v); setCategoryError(''); }} error={categoryError} name="import-category" />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Applies to every lead in this file. Import separate files for each category.</p>
          </div>
          <div className="max-h-80 overflow-auto border border-gray-200 dark:border-gray-700 rounded-lg">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700/50 sticky top-0">
                <tr className="text-left text-gray-500 dark:text-gray-300">
                  <th className="px-3 py-2 font-medium">First</th>
                  <th className="px-3 py-2 font-medium">Last</th>
                  <th className="px-3 py-2 font-medium">Company</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {mapped.map((m, i) => (
                  <tr key={i} className="text-gray-800 dark:text-gray-100">
                    <td className="px-3 py-1.5">{m.payload.firstName}</td>
                    <td className="px-3 py-1.5">{m.payload.lastName}</td>
                    <td className="px-3 py-1.5">{m.payload.company}</td>
                    <td className={`px-3 py-1.5 ${m.flags.placeholderEmail ? 'text-amber-600 dark:text-amber-400' : ''}`}>{m.payload.email}</td>
                    <td className="px-3 py-1.5">{m.payload.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={reset} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
              Choose different file
            </button>
            <button type="button" onClick={runImport} className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg shadow-sm">
              Import {mapped.length} lead{mapped.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}

      {stage === 'importing' && (
        <div className="space-y-3 py-4">
          <p className="text-sm text-gray-700 dark:text-gray-200">Importing {progress.done} / {progress.total}…</p>
          <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
            <div className="bg-primary-600 h-2 rounded-full transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
          </div>
        </div>
      )}

      {stage === 'done' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-800 dark:text-gray-100">
            <span className="font-semibold text-green-600 dark:text-green-400">{results.success}</span> imported
            {results.failed.length > 0 && (
              <>, <span className="font-semibold text-red-600 dark:text-red-400">{results.failed.length}</span> failed</>
            )}.
          </p>
          {results.failed.length > 0 && (
            <div className="max-h-64 overflow-auto border border-red-200 dark:border-red-800 rounded-lg">
              <table className="min-w-full text-sm">
                <thead className="bg-red-50 dark:bg-red-900/20 sticky top-0">
                  <tr className="text-left text-red-700 dark:text-red-300">
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-red-100 dark:divide-red-900/40">
                  {results.failed.map((f, i) => (
                    <tr key={i} className="text-gray-800 dark:text-gray-100">
                      <td className="px-3 py-1.5">{f.name}</td>
                      <td className="px-3 py-1.5">{f.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={() => { onComplete?.(); handleClose(); }} className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg shadow-sm">
              Done
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ImportLeadsModal;
