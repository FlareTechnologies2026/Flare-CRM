import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExclamationTriangleIcon, ClockIcon, CalendarDaysIcon, PlusCircleIcon, UserPlusIcon, DocumentDuplicateIcon,
  EnvelopeIcon, TagIcon, CheckCircleIcon, XCircleIcon
} from '@heroicons/react/24/outline';
import Badge, { statusConfig } from '../common/Badge';
import { userAPI } from '../../services/api';
import { followUpInfo, QUICK_PICKS, addDays, todayKey, shortDate, personName, FLAG_LABELS } from '../../utils/leadFormat';
import { stageLabel } from '../../utils/leadStages';

// Stage as a coloured pill (icon-free: the word is the signal, the colour only reinforces it)
export const StageBadge = ({ stage, size, className }) => {
  const cfg = statusConfig[stage] || { label: stageLabel(stage), variant: 'gray' };
  return <Badge variant={cfg.variant} size={size} className={className}>{cfg.label}</Badge>;
};

// Next follow-up as a chip. Every state has an icon AND text, never colour alone.
const CHIP = {
  overdue: { Icon: ExclamationTriangleIcon, cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
  due_today: { Icon: ClockIcon, cls: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200' },
  upcoming: { Icon: CalendarDaysIcon, cls: 'border border-white/80 bg-white/80 text-slate-700 dark:border-white/[0.06] dark:bg-white/[0.06] dark:text-slate-200' },
  missing: { Icon: PlusCircleIcon, cls: 'border border-dashed border-gray-400 text-gray-700 dark:border-gray-500 dark:text-gray-300' },
};
export const FollowUpChip = ({ lead, onClick, className = '' }) => {
  const info = followUpInfo(lead);
  if (info.state === 'none') return <span className="text-sm text-gray-400" aria-label="No follow-up needed">&mdash;</span>;
  const { Icon, cls } = CHIP[info.state];
  const body = (
    <>
      <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <span>{info.label}</span>
    </>
  );
  const base = `inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${cls} ${className}`;
  return onClick
    ? <button type="button" onClick={onClick} className={`${base} focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500`}>{body}</button>
    : <span className={base}>{body}</span>;
};

const FLAG_ICON = {
  needs_owner: UserPlusIcon,
  needs_category: TagIcon,
  needs_real_email: EnvelopeIcon,
  needs_follow_up_date: CalendarDaysIcon,
  possible_duplicate: DocumentDuplicateIcon,
};
const FLAG_STYLE = 'bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-900/20 dark:text-amber-200 dark:border-amber-800';

// One data-quality flag as a chip (also used as a filter button with a count)
export const FlagChip = ({ flag, count, active, onClick, plain }) => {
  const Icon = FLAG_ICON[flag] || ExclamationTriangleIcon;
  const label = FLAG_LABELS[flag] || flag;
  const body = (
    <>
      <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <span>{label}</span>
      {count !== undefined && <span className="font-semibold">{count}</span>}
    </>
  );
  const base = `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${FLAG_STYLE} ${active ? 'ring-2 ring-primary-500' : ''}`;
  if (plain) {
    return <button type="button" onClick={onClick} aria-pressed={!!active} className={`inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-amber-800 underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-amber-200 ${active ? 'underline' : ''}`}>{body}</button>;
  }
  return onClick
    ? <button type="button" onClick={onClick} aria-pressed={!!active} className={`${base} min-h-[32px] hover:bg-amber-100 dark:hover:bg-amber-900/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500`}>{body}</button>
    : <span className={base}>{body}</span>;
};

// Which flags a lead carries, from the same rules the server uses. Possible duplicates come from the server (create/detail).
export function leadFlags(lead, { duplicates = false } = {}) {
  const flags = [];
  if (!lead.assignedTo) flags.push('needs_owner');
  if (!['custom_development', 'general_marketing', 'cosmo'].includes(lead.category)) flags.push('needs_category');
  if (isPlaceholderEmail(lead.email, lead.tags)) flags.push('needs_real_email');
  const open = lead.stage !== 'won' && lead.stage !== 'lost';
  if (open && !lead.nextFollowUpDate) flags.push('needs_follow_up_date');
  if (duplicates) flags.push('possible_duplicate');
  return flags;
}

// Mirrors backend/utils/placeholderEmail.js (the server is authoritative; this only decides whether to show the chip)
const PLACEHOLDER_DOMAINS = ['placeholder.example.com', 'example.com', 'example.org', 'example.net', 'test.com'];
const PLACEHOLDER_LOCALS = ['noemail', 'no-email', 'nomail', 'none', 'na', 'test', 'dummy'];
export function isPlaceholderEmail(email, tags = []) {
  if ((tags || []).includes('placeholder-email')) return true;
  if (typeof email !== 'string') return false;
  const v = email.trim().toLowerCase();
  const at = v.lastIndexOf('@');
  if (at < 1) return false;
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  if (PLACEHOLDER_DOMAINS.includes(domain)) return true;
  if (['example.com', 'example.org', 'example.net'].some((d) => domain.endsWith(`.${d}`))) return true;
  return PLACEHOLDER_LOCALS.includes(local) || local.startsWith('noemail.') || local.startsWith('noemail-');
}

export const LeadFlags = ({ lead, duplicates }) => {
  const flags = leadFlags(lead, { duplicates });
  if (!flags.length) return null;
  return <div className="flex flex-wrap gap-1.5">{flags.map((f) => <FlagChip key={f} flag={f} />)}</div>;
};

// Round avatar with initials
const AVATAR_SIZES = { sm: 'h-6 w-6 text-[10px]', md: 'h-8 w-8 text-xs', lg: 'h-10 w-10 text-sm' };
export const Avatar = ({ user, size = 'md' }) => {
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}` || '?';
  return (
    <span className={`inline-flex ${AVATAR_SIZES[size]} flex-shrink-0 items-center justify-center rounded-full bg-primary-700 font-semibold text-white`} aria-hidden="true">
      {initials}
    </span>
  );
};

export const OwnerCell = ({ owner }) => (owner ? (
  <span className="inline-flex items-center gap-2">
    <Avatar user={owner} />
    <span className="text-sm text-gray-900 dark:text-white">{personName(owner)}</span>
  </span>
) : (
  <FlagChip flag="needs_owner" />
));

// ---- form building blocks ---------------------------------------------------------------------------------------

export const inputCls = 'input';

// Visible label above the field, with hint and error linked by id (errors are announced)
export const Field = ({ id, label, required, hint, error, children, className = '' }) => (
  <div className={className}>
    <label htmlFor={id} className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">
      {label}{required && <span className="text-red-600 dark:text-red-400" aria-hidden="true"> *</span>}
      {required && <span className="sr-only"> (required)</span>}
    </label>
    {children}
    {hint && !error && <p id={`${id}-hint`} className="ml-3 mt-1 text-xs text-gray-600 dark:text-gray-400">{hint}</p>}
    {error && <p id={`${id}-error`} role="alert" className="ml-3 mt-1 text-sm text-red-700 dark:text-red-400">{error}</p>}
  </div>
);

// aria props for an input that has a hint and/or error rendered by Field
export const describe = (id, { hint, error } = {}) => ({
  id,
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
});

export const CharCounter = ({ value, max, id }) => (
  <p id={id} className={`mt-1 text-xs text-right ${value.length >= max ? 'text-amber-700 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`} aria-live="polite">
    {value.length} / {max}
  </p>
);

// Amount + a rupee / dollar switch. The currency belongs to the proposal; it ignores the header currency toggle.
export const MoneyInput = ({ id, amount, currency, onChange, error, hint }) => (
  <div>
    <div className="flex gap-2">
      <div role="radiogroup" aria-label="Currency" className="inline-flex flex-shrink-0 gap-0.5 rounded-full border border-ink-line bg-white/80 p-1 dark:border-white/10 dark:bg-white/[0.04]">
        {[['INR', '₹'], ['USD', '$']].map(([value, symbol]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={currency === value}
            aria-label={value === 'INR' ? 'Indian rupees' : 'US dollars'}
            onClick={() => onChange({ amount, currency: value })}
            className={`min-w-[40px] rounded-full px-3 py-1.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
              currency === value ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {symbol}
          </button>
        ))}
      </div>
      <input
        {...describe(id, { hint, error })}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        value={amount}
        onChange={(e) => onChange({ amount: e.target.value, currency })}
        className="input flex-1"
      />
    </div>
  </div>
);

// Date plus the quick picks (Tomorrow / In 3 days / Next week / In 2 weeks / Pick a date)
export const FollowUpPicker = ({ id, value, onChange, error, hint, label = 'Next follow-up date', required = true }) => {
  const today = todayKey();
  const [custom, setCustom] = useState(false);
  const picked = QUICK_PICKS.find((p) => addDays(today, p.days) === value);
  const dateRef = useRef(null);
  useEffect(() => { if (custom && dateRef.current) dateRef.current.focus(); }, [custom]);
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      <div className="flex flex-wrap gap-2 mb-2" role="group" aria-label="Quick picks">
        {QUICK_PICKS.map((p) => {
          const date = addDays(today, p.days);
          const on = value === date;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={on}
              onClick={() => { setCustom(false); onChange(date); }}
              className={`min-h-[36px] rounded-full border px-3.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                on ? 'border-ink bg-ink text-white shadow-pill dark:border-white dark:bg-white dark:text-ink' : 'border-ink-line bg-white/80 text-ink hover:-translate-y-0.5 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
              }`}
            >
              {p.label}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={custom || (!!value && !picked)}
          onClick={() => setCustom(true)}
          className={`min-h-[36px] rounded-full border px-3.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
            custom || (value && !picked) ? 'border-ink bg-ink text-white shadow-pill dark:border-white dark:bg-white dark:text-ink' : 'border-ink-line bg-white/80 text-ink hover:-translate-y-0.5 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
          }`}
        >
          Pick a date
        </button>
      </div>
      <input
        {...describe(id, { hint, error })}
        ref={dateRef}
        type="date"
        min={today}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className="input"
      />
      {value && <p className="ml-3 mt-1 text-xs text-gray-600 dark:text-gray-400">{shortDate(value, true)}</p>}
    </Field>
  );
};

// Searchable list of active team members, with an "Assign to me" shortcut
export const OwnerPicker = ({ id, value, onChange, error, me, allowEmpty = false, disabled, label = 'Owner', required = true, hint }) => {
  const [members, setMembers] = useState([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    userAPI.getAssignable().then((r) => setMembers(r.data.data || [])).catch(() => {});
  }, []);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? members.filter((m) => personName(m).toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q)) : members;
  }, [members, query]);
  const selected = members.find((m) => m._id === value);
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      <div className="flex gap-2 mb-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search team members"
          aria-label="Search team members"
          disabled={disabled}
          className="input flex-1"
        />
        {me && (
          <button type="button" disabled={disabled} onClick={() => onChange(me._id || me.id)} className="btn btn-secondary !px-3 !py-2 whitespace-nowrap">
            Assign to me
          </button>
        )}
      </div>
      <select {...describe(id, { hint, error })} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="input">
        <option value="">{allowEmpty ? 'No owner' : 'Choose an owner'}</option>
        {value && !selected && <option value={value}>Current owner</option>}
        {filtered.map((m) => (
          <option key={m._id} value={m._id}>{personName(m)}</option>
        ))}
      </select>
    </Field>
  );
};

// Heading used by multi-section forms and cards
export const SectionHeading = ({ children, id }) => (
  <h3 id={id} className="mb-3 border-b border-ink-line/70 pb-2 text-sm font-semibold tracking-tight text-ink dark:border-white/[0.06] dark:text-white">{children}</h3>
);

// Summary of server/client validation problems at the top of a long form
export const ErrorSummary = ({ errors, labels = {} }) => {
  const entries = Object.entries(errors || {}).filter(([, m]) => m);
  const ref = useRef(null);
  useEffect(() => { if (entries.length && ref.current) ref.current.focus(); }, [entries.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!entries.length) return null;
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="rounded-3xl border border-red-200 bg-red-50/90 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
      <p className="font-semibold">Please fix {entries.length === 1 ? 'this' : 'these'} before saving:</p>
      <ul className="list-disc pl-5 mt-1">
        {entries.map(([field, message]) => (
          <li key={field}><a href={`#${field}`} className="underline">{labels[field] || field}</a>: {message}</li>
        ))}
      </ul>
    </div>
  );
};

export const StatusLine = ({ ok, children }) => (
  <p className={`inline-flex items-center gap-1 text-sm ${ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
    {ok ? <CheckCircleIcon className="h-4 w-4" aria-hidden="true" /> : <XCircleIcon className="h-4 w-4" aria-hidden="true" />}
    {children}
  </p>
);
