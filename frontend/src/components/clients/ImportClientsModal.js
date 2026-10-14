import React, { useRef, useState } from 'react';
import { ArrowUpTrayIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { clientAPI } from '../../services/api';
import { parseCsv, mapClientRow, CLIENT_CSV_TEMPLATE } from '../../utils/csvImport';

const MAX_ROWS = 1000;

// Import clients from a CSV: parse in the browser, preview, then create them one by one through the normal create
// endpoint (so the usual validation and permission rules apply). Rows with errors (no company name, duplicate name) are
// shown in the preview and skipped. Existing company names are read first so re-running a file is safe; the server's
// unique-name check is still the real guard and shows up as a failed row.
const ImportClientsModal = ({ isOpen, onClose, onComplete }) => {
  const fileRef = useRef(null);
  const [stage, setStage] = useState('select'); // select | loading | preview | importing | done
  const [fileName, setFileName] = useState('');
  const [mapped, setMapped] = useState([]); // [{ payload, errors, warnings, rawName }]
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
    if (stage === 'importing' || stage === 'loading') return; // don't allow closing mid-import
    reset();
    onClose();
  };

  // Lower-cased company names of every client the user can already see
  const fetchExistingNames = async () => {
    const names = new Set();
    let page = 1;
    let totalPages = 1;
    do {
      const res = await clientAPI.getAll({ limit: 100, page });
      (res.data.data || []).forEach((c) => c.companyName && names.add(String(c.companyName).trim().replace(/\s+/g, ' ').toLowerCase()));
      totalPages = res.data.pagination?.totalPages || 1;
      page += 1;
    } while (page <= totalPages);
    return names;
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const rows = parseCsv(String(reader.result));
        if (!rows.length) { toast.error('No data rows found in that CSV.'); reset(); return; }
        if (rows.length > MAX_ROWS) { toast.error(`That file has ${rows.length} rows. Import at most ${MAX_ROWS} at a time.`); reset(); return; }
        setStage('loading');
        let existing;
        try {
          existing = await fetchExistingNames();
        } catch (err) {
          toast.error('Could not load existing clients to check for duplicates.');
          reset();
          return;
        }
        setMapped(rows.map((r) => mapClientRow(r, existing)));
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
  const warned = importable.filter((m) => m.warnings.length > 0).length;

  const errorText = (err) => {
    const first = err.response?.data?.errors?.[0];
    if (first) return `${first.field}: ${first.message}`;
    if (err.response?.status === 409) return 'Already exists';
    const msg = err.response?.data?.message || 'Request failed';
    return /duplicate|E11000|already exists/i.test(msg) ? 'Already exists' : msg;
  };

  const runImport = async () => {
    setStage('importing');
    setProgress({ done: 0, total: importable.length });
    let success = 0;
    const failed = [];
    for (let i = 0; i < importable.length; i++) {
      const { payload, rawName } = importable[i];
      try {
        await clientAPI.create(payload);
        success += 1;
      } catch (err) {
        failed.push({ name: rawName, error: errorText(err) });
      }
      setProgress({ done: i + 1, total: importable.length });
    }
    setResults({ success, failed });
    setStage('done');
    if (success) toast.success(`Imported ${success} client${success === 1 ? '' : 's'}.`);
    if (failed.length) toast.error(`${failed.length} row${failed.length === 1 ? '' : 's'} failed.`);
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CLIENT_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'clients-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const btn = 'px-4 py-2 text-sm font-medium rounded-lg';

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Import Clients from CSV" size="xl">
      {stage === 'select' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Upload a CSV with a header row. Recognised columns:{' '}
            <span className="font-mono text-xs">Company Name, Display Name, Industry, Website, Company Size, Contact First Name, Contact Last Name, Contact Email, Contact Phone, Contact Job Title, Tier, Monthly Retainer, Allocated Budget, Payment Terms (Days), Tax ID, Street, City, State, Country, Zip Code, Notes, Tags</span>.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-300">
            <li><strong>Company Name is required.</strong> Rows without one, or whose company already exists, are skipped.</li>
            <li>The contact on a row is only created when it has a first name, last name and valid email; otherwise the client is created without it and the details go into the notes.</li>
            <li>Company Size must be one of 1-10, 11-50, 51-200, 201-500, 501-1000, 1000+. Excel may turn values like 1-10 into a date, so format that column as text.</li>
            <li>Status, currency and source can't be set by import; new clients are active, USD, direct.</li>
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

      {stage === 'loading' && (
        <p className="py-4 text-sm text-gray-700 dark:text-gray-200">Checking existing clients for duplicates…</p>
      )}

      {stage === 'preview' && (
        <div className="space-y-4">
          <div className="text-sm text-gray-700 dark:text-gray-200">
            <span className="font-semibold">{mapped.length}</span> rows parsed from <span className="font-mono text-xs">{fileName}</span>:{' '}
            <span className="font-semibold text-green-600 dark:text-green-400">{importable.length}</span> will import
            {warned > 0 && <>, <span className="font-semibold text-amber-600 dark:text-amber-400">{warned}</span> with warnings</>}
            {skipped > 0 && <>, <span className="font-semibold text-red-600 dark:text-red-400">{skipped}</span> will be skipped</>}.
          </div>
          <div className="max-h-80 overflow-auto border border-gray-200 dark:border-gray-700 rounded-lg">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700/50 sticky top-0">
                <tr className="text-left text-gray-500 dark:text-gray-300">
                  <th className="px-3 py-2 font-medium">Company</th>
                  <th className="px-3 py-2 font-medium">Contact</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Phone</th>
                  <th className="px-3 py-2 font-medium">Industry</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {mapped.map((m, i) => {
                  const c = m.payload.contacts?.[0];
                  const skippedRow = m.errors.length > 0;
                  const warnRow = !skippedRow && m.warnings.length > 0;
                  return (
                    <tr key={i} className={`text-gray-800 dark:text-gray-100 ${skippedRow ? 'bg-red-50/60 dark:bg-red-900/10' : warnRow ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}`}>
                      <td className="px-3 py-1.5">{m.rawName || '—'}</td>
                      <td className="px-3 py-1.5">{c ? `${c.firstName} ${c.lastName}` : '—'}</td>
                      <td className="px-3 py-1.5">{c?.email || '—'}</td>
                      <td className="px-3 py-1.5">{c?.phone || '—'}</td>
                      <td className="px-3 py-1.5">{m.payload.industry || '—'}</td>
                      <td className={`px-3 py-1.5 ${skippedRow ? 'text-red-700 dark:text-red-400' : warnRow ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}`}>
                        {skippedRow ? `Skipped: ${m.errors.join(', ')}` : warnRow ? `Warning: ${m.warnings.join('; ')}` : 'OK'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={reset} className={`${btn} text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700`}>
              Choose different file
            </button>
            <button type="button" onClick={runImport} disabled={importable.length === 0} className={`${btn} text-white bg-primary-600 hover:bg-primary-700 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed`}>
              Import {importable.length} client{importable.length === 1 ? '' : 's'}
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
                  <tr className="text-left text-red-700 dark:text-red-300"><th className="px-3 py-2 font-medium">Company</th><th className="px-3 py-2 font-medium">Reason</th></tr>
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

export default ImportClientsModal;
