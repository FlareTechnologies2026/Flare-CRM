import React, { useRef, useState } from 'react';
import { ArrowUpTrayIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { investorAPI } from '../../services/api';
import { parseCsv, mapInvestorRow, INVESTOR_CSV_TEMPLATE } from '../../utils/csvImport';

const MAX_ROWS = 1000;

// Import investors from a CSV, the same way leads are imported: parse in the browser, preview, then create them one by
// one through the normal create endpoint (so the usual validation and ownership rules apply). Rows that can't be
// imported (no email, no name, repeated email) are shown in the preview and skipped.
const ImportInvestorsModal = ({ isOpen, onClose, onComplete }) => {
  const fileRef = useRef(null);
  const [stage, setStage] = useState('select'); // select | preview | importing | done
  const [fileName, setFileName] = useState('');
  const [mapped, setMapped] = useState([]); // [{ payload, errors, flags, rawName }]
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState({ success: 0, failed: [] });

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
        if (!rows.length) { toast.error('No data rows found in that CSV.'); reset(); return; }
        if (rows.length > MAX_ROWS) { toast.error(`That file has ${rows.length} rows. Import at most ${MAX_ROWS} at a time.`); reset(); return; }
        const seen = new Set();
        setMapped(rows.map((r) => {
          const m = mapInvestorRow(r);
          if (!m.errors.length) {
            if (seen.has(m.payload.email)) m.errors.push('Email repeated in this file');
            seen.add(m.payload.email);
          }
          return m;
        }));
        setStage('preview');
      } catch (err) {
        toast.error('Could not parse that file as CSV.');
        reset();
      }
    };
    reader.onerror = () => { toast.error('Could not read that file.'); reset(); };
    reader.readAsText(file);
  };

  const importable = mapped.filter((m) => m.errors.length === 0);
  const skipped = mapped.length - importable.length;

  const runImport = async () => {
    setStage('importing');
    setProgress({ done: 0, total: importable.length });
    let success = 0;
    const failed = [];
    for (let i = 0; i < importable.length; i++) {
      const { payload, rawName } = importable[i];
      try {
        await investorAPI.create(payload);
        success += 1;
      } catch (err) {
        const first = err.response?.data?.errors?.[0];
        failed.push({ name: rawName, error: first ? `${first.field}: ${first.message}` : err.response?.data?.message || 'Request failed' });
      }
      setProgress({ done: i + 1, total: importable.length });
    }
    setResults({ success, failed });
    setStage('done');
    if (success) toast.success(`Imported ${success} investor${success === 1 ? '' : 's'}.`);
    if (failed.length) toast.error(`${failed.length} row${failed.length === 1 ? '' : 's'} failed.`);
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([INVESTOR_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'investors-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const btn = 'px-4 py-2 text-sm font-medium rounded-lg';

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Import Investors from CSV" size="xl">
      {stage === 'select' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Upload a CSV with a header row. Recognised columns:{' '}
            <span className="font-mono text-xs">Name (or First Name, Last Name), Company, Email, Phone, Job Title, Website, Investor Type, Status, Investment Focus, Ticket Min, Ticket Max, Source, Notes</span>.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-300">
            <li><strong>Email is required.</strong> Rows without a valid email, or with no name or company, are skipped (broadcasts are sent to this address).</li>
            <li>A row with only a company becomes a company investor; otherwise it is an individual.</li>
            <li>Investor Type and Status are matched to the existing options; anything else becomes "Other" and "Prospect".</li>
          </ul>
          <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={handleFile} className="hidden" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm transition-all">
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
              Choose CSV file
            </button>
            <button type="button" onClick={downloadTemplate} className="inline-flex items-center text-sm font-medium text-primary-700 hover:underline dark:text-primary-300">
              <ArrowDownTrayIcon className="h-4 w-4 mr-1.5" />
              Download a sample CSV
            </button>
          </div>
        </div>
      )}

      {stage === 'preview' && (
        <div className="space-y-4">
          <div className="text-sm text-gray-700 dark:text-gray-200">
            <span className="font-semibold">{mapped.length}</span> rows parsed from <span className="font-mono text-xs">{fileName}</span>:{' '}
            <span className="font-semibold text-green-600 dark:text-green-400">{importable.length}</span> ready to import
            {skipped > 0 && <>, <span className="font-semibold text-amber-600 dark:text-amber-400">{skipped}</span> will be skipped</>}.
          </div>
          <div className="max-h-80 overflow-auto border border-gray-200 dark:border-gray-700 rounded-lg">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700/50 sticky top-0">
                <tr className="text-left text-gray-500 dark:text-gray-300">
                  <th className="px-3 py-2 font-medium">Name / company</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {mapped.map((m, i) => (
                  <tr key={i} className={`text-gray-800 dark:text-gray-100 ${m.errors.length ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}`}>
                    <td className="px-3 py-1.5">{m.rawName}</td>
                    <td className="px-3 py-1.5">{m.payload.email || '—'}</td>
                    <td className="px-3 py-1.5">{m.payload.investorType.replace(/_/g, ' ')}</td>
                    <td className="px-3 py-1.5">{m.payload.status}</td>
                    <td className={`px-3 py-1.5 ${m.errors.length ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}`}>{m.errors.length ? `Skipped: ${m.errors.join(', ')}` : 'Ready'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={reset} className={`${btn} text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700`}>
              Choose different file
            </button>
            <button type="button" onClick={runImport} disabled={importable.length === 0} className={`${btn} text-white bg-primary-600 hover:bg-primary-700 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed`}>
              Import {importable.length} investor{importable.length === 1 ? '' : 's'}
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
            {results.failed.length > 0 && <>, <span className="font-semibold text-red-600 dark:text-red-400">{results.failed.length}</span> failed</>}
            {skipped > 0 && <>, <span className="font-semibold text-amber-600 dark:text-amber-400">{skipped}</span> skipped</>}.
          </p>
          {results.failed.length > 0 && (
            <div className="max-h-64 overflow-auto border border-red-200 dark:border-red-800 rounded-lg">
              <table className="min-w-full text-sm">
                <thead className="bg-red-50 dark:bg-red-900/20 sticky top-0">
                  <tr className="text-left text-red-700 dark:text-red-300"><th className="px-3 py-2 font-medium">Row</th><th className="px-3 py-2 font-medium">Reason</th></tr>
                </thead>
                <tbody className="divide-y divide-red-100 dark:divide-red-900/40">
                  {results.failed.map((f, i) => (
                    <tr key={i} className="text-gray-800 dark:text-gray-100"><td className="px-3 py-1.5">{f.name}</td><td className="px-3 py-1.5">{f.error}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={() => { onComplete?.(); handleClose(); }} className={`${btn} text-white bg-primary-600 hover:bg-primary-700 shadow-sm`}>
              Done
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ImportInvestorsModal;
