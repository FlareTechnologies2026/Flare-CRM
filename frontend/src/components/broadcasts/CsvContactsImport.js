import React, { useRef, useState } from 'react';
import { ArrowUpTrayIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { normalizeEmail, isValidEmail } from './ManualEmailInput';

export const MAX_IMPORTED = 5000; // same limit the server enforces
const MAX_FILE_BYTES = 2 * 1024 * 1024;

// Minimal RFC 4180 parser: quoted fields, escaped quotes ("") and commas/newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text).replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const norm = (h) => String(h || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');

// Turns CSV rows into contacts. Needs a header row with an email column; the name comes from a "name" / "full name"
// column, or from "first name" + "last name".
export function contactsFromRows(rows) {
  if (!rows.length) return { error: 'The file is empty.' };
  const header = rows[0].map(norm);
  const emailCol = header.findIndex((h) => h === 'email' || h === 'e mail' || h === 'email address');
  if (emailCol === -1) return { error: 'The first row must be a header with an "email" column (and a "name" column).' };
  const nameCol = header.findIndex((h) => h === 'name' || h === 'full name');
  const firstCol = header.findIndex((h) => h === 'first name');
  const lastCol = header.findIndex((h) => h === 'last name');

  const seen = new Set();
  const contacts = [];
  let invalid = 0;
  let duplicates = 0;
  for (const r of rows.slice(1)) {
    const email = normalizeEmail(r[emailCol]);
    if (!isValidEmail(email)) { invalid++; continue; }
    if (seen.has(email)) { duplicates++; continue; }
    seen.add(email);
    const name = nameCol !== -1
      ? r[nameCol]
      : [firstCol !== -1 ? r[firstCol] : '', lastCol !== -1 ? r[lastCol] : ''].join(' ');
    contacts.push({ email, name: String(name || '').trim().replace(/\s+/g, ' ').slice(0, 200) });
  }
  const overLimit = Math.max(0, contacts.length - MAX_IMPORTED);
  return { contacts: contacts.slice(0, MAX_IMPORTED), invalid, duplicates, overLimit };
}

// "Import CSV" for the broadcast recipients step: people who are not in the CRM, from a file with name + email.
const CsvContactsImport = ({ contacts, onChange }) => {
  const input = useRef(null);
  const [fileName, setFileName] = useState(null);
  const [message, setMessage] = useState(null); // { tone: 'error' | 'info', text }

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (input.current) input.current.value = '';
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { setMessage({ tone: 'error', text: 'Choose a .csv file.' }); return; }
    if (file.size > MAX_FILE_BYTES) { setMessage({ tone: 'error', text: 'The file is larger than 2 MB.' }); return; }
    let result;
    try {
      result = contactsFromRows(parseCsv(await file.text()));
    } catch {
      setMessage({ tone: 'error', text: 'Could not read that file.' });
      return;
    }
    if (result.error) { setMessage({ tone: 'error', text: result.error }); return; }
    if (!result.contacts.length) { setMessage({ tone: 'error', text: 'No valid email addresses were found in the file.' }); return; }
    onChange(result.contacts);
    setFileName(file.name);
    const notes = [];
    if (result.invalid) notes.push(`${result.invalid} row${result.invalid === 1 ? '' : 's'} skipped (missing or invalid email)`);
    if (result.duplicates) notes.push(`${result.duplicates} duplicate${result.duplicates === 1 ? '' : 's'} removed`);
    if (result.overLimit) notes.push(`${result.overLimit.toLocaleString()} not imported — the limit is ${MAX_IMPORTED.toLocaleString()}`);
    setMessage(notes.length ? { tone: result.overLimit ? 'error' : 'info', text: `${notes.join('. ')}.` } : null);
  };

  const clear = () => { onChange([]); setFileName(null); setMessage(null); };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} aria-label="Import recipients from a CSV file" />
        <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => input.current?.click()}>
          <ArrowUpTrayIcon className="h-4 w-4" aria-hidden="true" />
          {contacts.length ? 'Replace CSV' : 'Import CSV'}
        </button>
        {contacts.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-700 px-2.5 py-1 text-sm text-slate-700 dark:text-slate-200">
            {contacts.length.toLocaleString()} imported {contacts.length === 1 ? 'contact' : 'contacts'}{fileName ? ` from ${fileName}` : ''}
            <button type="button" onClick={clear} className="ml-0.5 rounded-full p-0.5 hover:bg-slate-200 dark:hover:bg-slate-600" aria-label="Remove imported contacts">
              <XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ) : (
          <span className="text-xs text-slate-500">A .csv file with a header row and <strong className="font-medium">name</strong> and <strong className="font-medium">email</strong> columns. They are not added to the CRM.</span>
        )}
      </div>
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-1 text-xs ${message.tone === 'error' ? 'text-red-600' : 'text-slate-500'}`}>{message.text}</p>
      )}
    </div>
  );
};

export default CsvContactsImport;
