import React, { useRef, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';

// Same rule the server uses (backend/utils/broadcastEmail.js isValidEmail); the server re-checks everything.
const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/;
export const normalizeEmail = (e) => String(e || '').trim().toLowerCase();
export const isValidEmail = (e) => e.length <= 254 && EMAIL_RE.test(e);

const tokenize = (text) =>
  String(text)
    .split(/[\s,;]+/)
    .map((t) => normalizeEmail(t.replace(/^[<"']+|[>"']+$/g, '')))
    .filter(Boolean);

// Gmail-style multi-address input: type or paste addresses, they become removable chips.
// Props: emails (normalised, unique), onChange(emails), max, existing (Set of addresses already in Leads/Investors).
const ManualEmailInput = ({ emails, onChange, max = 10, existing = new Set(), id = 'manual-emails' }) => {
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState(null); // { tone: 'error' | 'info', text }
  const inputRef = useRef(null);
  const full = emails.length >= max;

  // Adds as many valid, new addresses as fit; reports exactly what was and wasn't added.
  const addTokens = (tokens, { fromPaste = false } = {}) => {
    const next = [...emails];
    const invalid = [];
    const duplicates = [];
    const overLimit = [];
    for (const t of tokens) {
      if (!isValidEmail(t)) invalid.push(t);
      else if (next.includes(t)) duplicates.push(t);
      else if (next.length >= max) overLimit.push(t);
      else next.push(t);
    }
    const added = next.length - emails.length;
    if (added) onChange(next);

    const notes = [];
    if (invalid.length) notes.push(`${invalid.length === 1 ? `"${invalid[0]}" isn't` : `${invalid.length} entries aren't`} a valid email address`);
    if (overLimit.length) notes.push(`${overLimit.length} not added — the limit is ${max} (${overLimit.slice(0, 3).join(', ')}${overLimit.length > 3 ? '…' : ''}). Select the rest from Leads and Investors below`);
    if (duplicates.length && fromPaste) notes.push(`${duplicates.length} already added`);
    if (duplicates.length && !fromPaste && !added && !invalid.length) notes.push(`${duplicates[0]} is already added`);

    if (notes.length) {
      setMessage({ tone: 'error', text: `${added ? `Added ${added}. ` : ''}${notes.join('. ')}.` });
    } else {
      setMessage(null);
    }
    return { added, invalid, overLimit, duplicates };
  };

  const commit = () => {
    if (!draft.trim()) return;
    const result = addTokens(tokenize(draft));
    // Keep what couldn't be added in the box so the user can fix it instead of losing it.
    setDraft(result.invalid.concat(result.overLimit).join(' '));
  };

  const onKeyDown = (e) => {
    if (['Enter', ',', ';', ' ', 'Tab'].includes(e.key) && draft.trim()) {
      e.preventDefault();
      commit();
    } else if (e.key === 'Backspace' && !draft && emails.length) {
      onChange(emails.slice(0, -1));
    }
  };

  const onPaste = (e) => {
    const text = e.clipboardData.getData('text');
    if (!/[\s,;]/.test(text.trim())) return; // single token: let it land in the box, it commits on Enter/blur
    e.preventDefault();
    const result = addTokens(tokenize(`${draft} ${text}`), { fromPaste: true });
    setDraft(result.invalid.concat(result.overLimit).join(' '));
  };

  const remove = (email) => {
    onChange(emails.filter((x) => x !== email));
    setMessage(null);
    inputRef.current?.focus();
  };

  const existingChips = emails.filter((e) => existing.has(e));

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label htmlFor={id} className="label !mb-0">Add email addresses</label>
        <span className={`text-xs ${full ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-slate-500'}`} aria-live="polite">
          {emails.length} of {max}
        </span>
      </div>
      <div
        onClick={() => inputRef.current?.focus()}
        className={`flex flex-wrap items-center gap-1.5 rounded-xl border bg-white dark:bg-slate-800 px-2.5 py-2 max-h-36 overflow-y-auto focus-within:ring-2 focus-within:ring-blue-500 ${
          message?.tone === 'error' ? 'border-red-400' : 'border-slate-300 dark:border-slate-600'
        }`}
      >
        {emails.map((email) => (
          <span
            key={email}
            className="inline-flex items-center gap-1 max-w-full rounded-full bg-slate-100 dark:bg-slate-700 pl-2.5 pr-1 py-0.5 text-sm text-slate-800 dark:text-slate-100"
          >
            {existing.has(email) && <span className="h-1.5 w-1.5 rounded-full bg-amber-500 flex-shrink-0" title="Already in Leads or Investors" aria-hidden="true" />}
            <span className="truncate">{email}</span>
            <button
              type="button"
              aria-label={`Remove ${email}`}
              onClick={(e) => { e.stopPropagation(); remove(email); }}
              className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-600 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <XMarkIcon className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <input
          id={id}
          ref={inputRef}
          type="text"
          inputMode="email"
          autoComplete="off"
          value={draft}
          disabled={full}
          onChange={(e) => {
            const v = e.target.value;
            // Soft keyboards / IMEs don't always fire keydown for "," or space, so completed tokens are also
            // committed here: everything up to the last separator is an address, the rest is still being typed.
            const complete = v.match(/^[\s\S]*[,;\s]/);
            if (complete && complete[0].trim().replace(/[,;]/g, '')) {
              const result = addTokens(tokenize(complete[0]));
              const kept = result.invalid.concat(result.overLimit).join(' ');
              const rest = v.slice(complete[0].length);
              setDraft(kept && rest ? `${kept} ${rest}` : kept + rest);
            } else {
              setDraft(v);
              if (message) setMessage(null);
            }
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={commit}
          placeholder={full ? 'Limit reached' : emails.length ? 'Add another…' : 'name@company.com'}
          aria-describedby={`${id}-help`}
          aria-invalid={message?.tone === 'error'}
          className="flex-1 min-w-[10rem] bg-transparent py-1 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none disabled:cursor-not-allowed"
        />
      </div>
      <p id={`${id}-help`} className="mt-1 text-xs text-slate-500">
        {full
          ? `You've added the maximum of ${max}. For more recipients, select them from Leads and Investors below.`
          : `You can add up to ${max} email addresses here. For more recipients, select them from Leads and Investors below.`}
      </p>
      {message && <p role="alert" className="mt-1 text-sm text-red-600">{message.text}</p>}
      {existingChips.length > 0 && (
        <p role="status" className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-500 flex-shrink-0" aria-hidden="true" />
          <span>
            {existingChips.length === 1 ? <strong className="font-medium">{existingChips[0]}</strong> : <strong className="font-medium">{existingChips.length} of these addresses</strong>}{' '}
            {existingChips.length === 1 ? 'is' : 'are'} already in your Leads or Investors list. No worries — they'll only receive one email.
          </span>
        </p>
      )}
    </div>
  );
};

export default ManualEmailInput;
