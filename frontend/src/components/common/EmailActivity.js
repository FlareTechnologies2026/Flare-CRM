import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDownIcon, EnvelopeIcon, FunnelIcon } from '@heroicons/react/24/outline';
import { format } from 'date-fns';
import { leadAPI, investorAPI } from '../../services/api';

// Status -> look. "Sent" is deliberately neutral: it means the email service accepted it, not that it arrived.
// Only Delivered (a confirmation from the email service) is green.
const STATUS_STYLES = {
  scheduled: { pill: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300', dot: 'bg-indigo-500' },
  queued: { pill: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300', dot: 'bg-gray-400' },
  sent: { pill: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300', dot: 'bg-blue-500' },
  delivered: { pill: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300', dot: 'bg-green-500' },
  delayed: { pill: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300', dot: 'bg-amber-500' },
  bounced: { pill: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300', dot: 'bg-red-500' },
  complained: { pill: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300', dot: 'bg-orange-500' },
  failed: { pill: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300', dot: 'bg-red-500' },
  not_sent: { pill: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300', dot: 'bg-gray-400' },
};

const FILTER_STATUSES = [
  ['', 'All statuses'], ['scheduled', 'Scheduled'], ['sent', 'Sent'], ['delivered', 'Delivered'], ['delayed', 'Delayed'],
  ['bounced', 'Bounced'], ['complained', 'Marked as spam'], ['failed', 'Failed'], ['queued', 'Queued'],
];

const fmt = (iso, pattern) => { const d = new Date(iso); return isNaN(d) ? '—' : format(d, pattern); };

const StatusPill = ({ status, label }) => (
  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${(STATUS_STYLES[status] || STATUS_STYLES.sent).pill}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${(STATUS_STYLES[status] || STATUS_STYLES.sent).dot}`} aria-hidden="true" />
    {label}
  </span>
);

// One email. Collapsed: subject, status, from -> to, time. Expanded: broadcast, trail, explanation.
const ActivityRow = ({ item }) => {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full text-left flex items-start gap-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      >
        <span className={`mt-1.5 h-2.5 w-2.5 rounded-full flex-shrink-0 ${(STATUS_STYLES[item.status] || STATUS_STYLES.sent).dot}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-3">
            <span className="font-medium text-gray-900 dark:text-white truncate">{item.subject}</span>
            <StatusPill status={item.status} label={item.statusLabel} />
          </span>
          <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400 truncate">
            {item.from ? `From ${item.from}` : 'Sender not recorded'}{item.to ? ` → ${item.to}` : ''} · {fmt(item.at, 'MMM d, yyyy h:mm a')}
          </span>
        </span>
        <ChevronDownIcon className={`h-4 w-4 mt-1 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="ml-6 mt-2 pl-3 border-l-2 border-gray-200 dark:border-gray-700 space-y-2 text-sm">
          {item.explanation && (
            <p className={item.status === 'failed' || item.status === 'bounced' ? 'text-red-700 dark:text-red-300' : 'text-gray-600 dark:text-gray-300'}>{item.explanation}</p>
          )}
          {item.status === 'sent' && (
            <p className="text-gray-500 dark:text-gray-400">Accepted by the email service. A delivery confirmation hasn't been received.</p>
          )}
          {item.broadcast && (
            <p className="text-gray-600 dark:text-gray-300">
              Part of broadcast{' '}
              <Link to="/broadcasts" className="text-primary-600 hover:underline font-medium">{item.broadcast.subject}</Link>
            </p>
          )}
          {item.timeline.length > 0 && (
            <ol className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
              {item.timeline.map((t, i) => <li key={i}>{fmt(t.at, 'MMM d, h:mm a')} · {t.label}</li>)}
            </ol>
          )}
        </div>
      )}
    </li>
  );
};

/**
 * Email history for one Lead or Investor. Reads from the server (which only returns emails that were really sent
 * or scheduled through the CRM), newest first, 20 at a time, with optional filters.
 * Props: kind = 'lead' | 'investor', id = the record id.
 */
const EmailActivity = ({ kind, id }) => {
  const api = kind === 'investor' ? investorAPI : leadAPI;
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ total: 0, hasMore: false, broadcasts: [] });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({ status: '', broadcast: '', from: '', to: '' });
  const reqId = useRef(0);
  const hasFilters = Object.values(filters).some(Boolean);

  const load = useCallback(async (pageToLoad) => {
    const my = ++reqId.current;
    const append = pageToLoad > 1;
    append ? setLoadingMore(true) : setLoading(true);
    setError(null);
    try {
      const res = await api.getEmailActivity(id, { ...filters, page: pageToLoad, limit: 20 });
      if (my !== reqId.current) return;
      const d = res.data.data;
      setItems((prev) => (append ? [...prev, ...d.items] : d.items));
      setMeta((m) => ({ total: d.total, hasMore: d.hasMore, broadcasts: d.broadcasts || m.broadcasts }));
      setPage(pageToLoad);
    } catch (e) {
      if (my === reqId.current) setError(e.response?.data?.message || 'Could not load email activity.');
    } finally {
      if (my === reqId.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [api, id, filters]);

  useEffect(() => { load(1); }, [load]);

  // Group by month so a long history stays scannable
  const groups = [];
  items.forEach((it) => {
    const key = it.status === 'scheduled' ? 'Upcoming' : fmt(it.at, 'MMMM yyyy');
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(it); else groups.push({ key, items: [it] });
  });

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {loading ? 'Loading…' : error ? '' : `${meta.total} ${meta.total === 1 ? 'email' : 'emails'}${hasFilters ? ' match' : ''}`}
        </p>
        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          aria-expanded={showFilters}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border transition-colors ${hasFilters ? 'border-primary-500 text-primary-700 dark:text-primary-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300'} hover:bg-gray-50 dark:hover:bg-gray-700`}
        >
          <FunnelIcon className="h-4 w-4" aria-hidden="true" />Filters{hasFilters ? ' •' : ''}
        </button>
      </div>

      {showFilters && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/60">
          <label className="text-xs text-gray-600 dark:text-gray-300">Status
            <select value={filters.status} onChange={set('status')} className="input !py-1.5 text-sm mt-1">
              {FILTER_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-600 dark:text-gray-300">Broadcast
            <select value={filters.broadcast} onChange={set('broadcast')} className="input !py-1.5 text-sm mt-1">
              <option value="">All broadcasts</option>
              {meta.broadcasts.map((b) => <option key={b.id} value={b.id}>{b.subject}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-600 dark:text-gray-300">From
            <input type="date" value={filters.from} onChange={set('from')} className="input !py-1.5 text-sm mt-1" />
          </label>
          <label className="text-xs text-gray-600 dark:text-gray-300">To
            <input type="date" value={filters.to} onChange={set('to')} className="input !py-1.5 text-sm mt-1" />
          </label>
          {hasFilters && (
            <button type="button" onClick={() => setFilters({ status: '', broadcast: '', from: '', to: '' })} className="text-sm text-primary-600 hover:underline sm:col-span-2 justify-self-start">Clear filters</button>
          )}
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading email activity">
          {[0, 1, 2].map((i) => <div key={i} className="h-12 rounded-lg bg-gray-100 dark:bg-gray-700 animate-pulse" />)}
        </div>
      ) : error ? (
        <div role="alert" className="text-center py-8">
          <p className="text-sm text-red-600 mb-2">{error}</p>
          <button type="button" onClick={() => load(1)} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Try again</button>
        </div>
      ) : items.length === 0 ? (
        <div className="text-center py-10">
          <EnvelopeIcon className="h-10 w-10 mx-auto text-gray-300 dark:text-gray-600" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-gray-900 dark:text-white">{hasFilters ? 'No emails match these filters' : 'No email activity yet'}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {hasFilters ? 'Try different filters.' : 'Emails sent to this contact through the CRM will appear here.'}
          </p>
        </div>
      ) : (
        <>
          {groups.map((g) => (
            <section key={g.key} aria-label={g.key} className="mb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1">{g.key}</h4>
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {g.items.map((it) => <ActivityRow key={it.id} item={it} />)}
              </ul>
            </section>
          ))}
          {meta.hasMore && (
            <div className="text-center pt-2">
              <button type="button" onClick={() => load(page + 1)} disabled={loadingMore} className="px-4 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
          <p className="mt-3 text-xs text-gray-400">“Sent” means the email service accepted the email. “Delivered” appears only when the email service confirms it.</p>
        </>
      )}
    </div>
  );
};

export default EmailActivity;
