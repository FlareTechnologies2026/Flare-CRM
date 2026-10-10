import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BuildingOffice2Icon, MagnifyingGlassIcon, UserIcon } from '@heroicons/react/24/outline';
import { broadcastAPI } from '../../services/api';
import { CategoryBadge } from '../leads/CategoryBadge';
import { LEAD_CATEGORIES } from '../../utils/leadCategories';

const TABS = [
  { kind: 'lead', label: 'Leads' },
  { kind: 'investor', label: 'Investors' },
];
const PAGE = 50;

// Lead sub-filters. Investors have no categories and never show these.
const CATEGORY_FILTERS = [
  { value: 'all', label: 'All' },
  ...LEAD_CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
  { value: 'uncategorized', label: 'Needs categorization' },
];

// Select all with an indeterminate state (only settable through the DOM property).
const TriCheckbox = ({ checked, indeterminate, onChange, label, disabled }) => {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate && !checked; }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
    />
  );
};

/**
 * Pick existing Leads and Investors. `selected` is { lead: {id: item|true}, investor: {...} } and lives in the
 * parent, so it survives searching, switching tabs, and going Back/Next in the wizard.
 * "Select all" is scoped to what the user is looking at: every selectable record matching the current tab and
 * search (not just the loaded page, and never the whole CRM when a search is active).
 */
const RecipientPicker = ({ selected, onSelect, onUnselect }) => {
  const [kind, setKind] = useState('lead');
  const [category, setCategory] = useState('all');
  const [categoryCounts, setCategoryCounts] = useState(null);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [matching, setMatching] = useState({ ids: [], items: [], total: 0, truncated: false, cap: 0 });
  const [busyAll, setBusyAll] = useState(false);
  const [tabTotals, setTabTotals] = useState({ lead: null, investor: null });
  const reqId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchFirst = useCallback(async () => {
    const my = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const cat = kind === 'lead' ? category : undefined;
      const [list, all] = await Promise.all([
        broadcastAPI.searchRecipients({ kind, search: debounced, category: cat, page: 1, limit: PAGE }),
        broadcastAPI.matchingRecipients({ kind, search: debounced, category: cat }),
      ]);
      if (my !== reqId.current) return; // a newer search/tab superseded this response
      setItems(list.data.data.items);
      setTotal(list.data.data.total);
      setHasMore(list.data.data.hasMore);
      setPage(1);
      setMatching(all.data.data);
      if (list.data.data.categoryCounts) setCategoryCounts(list.data.data.categoryCounts);
      if (!debounced && (kind !== 'lead' || category === 'all')) setTabTotals((t) => ({ ...t, [kind]: list.data.data.total }));
    } catch (e) {
      if (my === reqId.current) setError(e.response?.data?.message || 'Could not load contacts');
    } finally {
      if (my === reqId.current) setLoading(false);
    }
  }, [kind, debounced, category]);

  useEffect(() => { fetchFirst(); }, [fetchFirst]);

  // Know the other tab's size too, so both tabs can show a count.
  useEffect(() => {
    const other = kind === 'lead' ? 'investor' : 'lead';
    if (tabTotals[other] == null) {
      broadcastAPI.searchRecipients({ kind: other, page: 1, limit: 1 })
        .then((r) => setTabTotals((t) => ({ ...t, [other]: r.data.data.total })))
        .catch(() => {});
    }
  }, [kind, tabTotals]);

  const loadMore = async () => {
    const my = reqId.current;
    setLoadingMore(true);
    try {
      const res = await broadcastAPI.searchRecipients({ kind, search: debounced, category: kind === 'lead' ? category : undefined, page: page + 1, limit: PAGE });
      if (my !== reqId.current) return;
      setItems((prev) => [...prev, ...res.data.data.items.filter((n) => !prev.some((p) => p.id === n.id))]);
      setPage(page + 1);
      setHasMore(res.data.data.hasMore);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not load more');
    } finally {
      setLoadingMore(false);
    }
  };

  const isSel = (id) => Boolean(selected[kind] && selected[kind][id]);
  const selectedHere = useMemo(() => matching.items.filter((i) => isSel(i.id)).length, [matching, selected, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const allChecked = matching.items.length > 0 && selectedHere === matching.items.length;
  const someChecked = selectedHere > 0 && !allChecked;
  const counts = { lead: Object.keys(selected.lead || {}).length, investor: Object.keys(selected.investor || {}).length };

  const toggleAll = () => {
    setBusyAll(true);
    if (allChecked) onUnselect(kind, matching.items.map((i) => i.id));
    else onSelect(kind, matching.items);
    setBusyAll(false);
  };

  const n = matching.items.length.toLocaleString();
  const catLabel = (CATEGORY_FILTERS.find((c) => c.value === category) || {}).label;
  const scopeLabel = kind === 'investor'
    ? (debounced ? `all ${n} matching "${debounced}"` : `all ${n} investors`)
    : category === 'all'
      ? (debounced ? `all ${n} categorized leads matching "${debounced}"` : `all ${n} categorized leads`)
      : (debounced ? `all ${n} in ${catLabel} matching "${debounced}"` : `all ${n} in ${catLabel}`);
  // On the "All" lead view, records without a category are not swept in by Select all (see note below);
  // on other views, anything not selectable has no valid email.
  const unselectable = kind === 'lead' && category === 'all' ? 0 : matching.truncated ? 0 : Math.max(0, total - matching.items.length);
  const unclassifiedHere = kind === 'lead' && category === 'all' && categoryCounts ? categoryCounts.uncategorized : 0;
  const kindLabel = kind === 'lead' ? 'leads' : 'investors';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 px-3 pt-2">
        <div role="tablist" aria-label="Choose from" className="flex gap-1">
          {TABS.map((t) => (
            <button
              key={t.kind}
              type="button"
              role="tab"
              aria-selected={kind === t.kind}
              onClick={() => setKind(t.kind)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-t ${
                kind === t.kind ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
              {tabTotals[t.kind] != null && <span className="text-xs text-slate-500">{tabTotals[t.kind].toLocaleString()}</span>}
              {counts[t.kind] > 0 && <span className="rounded-full bg-blue-600 px-1.5 text-xs font-semibold text-white" title={`${counts[t.kind]} selected`}>{counts[t.kind]}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="p-3 space-y-2">
        <div className="relative">
          <MagnifyingGlassIcon className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${kindLabel} by name or email`}
            aria-label={`Search ${kindLabel}`}
            className="input !py-2 pl-9 text-sm"
          />
        </div>

        {kind === 'lead' && (
          <div role="radiogroup" aria-label="Lead category" className="flex flex-wrap gap-1.5">
            {CATEGORY_FILTERS.map((c) => {
              const active = category === c.value;
              const count = categoryCounts ? categoryCounts[c.value] : null;
              const warn = c.value === 'uncategorized';
              return (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setCategory(c.value)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active
                      ? warn ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200' : 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {c.label}
                  {count != null && <span className={active && !warn ? 'text-white/80' : 'text-slate-500'}>{count.toLocaleString()}</span>}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 dark:bg-slate-700/40 px-3 py-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 cursor-pointer min-w-0">
            <TriCheckbox
              checked={allChecked}
              indeterminate={someChecked}
              onChange={toggleAll}
              disabled={loading || busyAll || matching.items.length === 0}
              label={`Select ${scopeLabel}`}
            />
            <span className="truncate">{allChecked ? 'Deselect' : 'Select'} {loading ? '…' : scopeLabel}</span>
          </label>
          <span className="text-xs text-slate-500 flex-shrink-0" aria-live="polite">
            {counts[kind].toLocaleString()} {kindLabel} selected
          </span>
        </div>
        {matching.truncated && (
          <p className="text-xs text-amber-700 dark:text-amber-300">Only the first {matching.cap.toLocaleString()} matches can be selected at once. Narrow the search to select the rest.</p>
        )}
        {!loading && unclassifiedHere > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {unclassifiedHere.toLocaleString()} {unclassifiedHere === 1 ? 'lead has' : 'leads have'} no category and {unclassifiedHere === 1 ? "isn't" : "aren't"} included in Select all. Open <button type="button" className="underline font-medium" onClick={() => setCategory('uncategorized')}>Needs categorization</button> to choose them deliberately.
          </p>
        )}
        {!loading && unselectable > 0 && (
          <p className="text-xs text-slate-500">{unselectable} {unselectable === 1 ? 'record has' : 'records have'} no valid email address and can't be selected.</p>
        )}

        <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-700" role="group" aria-label={`${kindLabel} list`}>
          {loading ? (
            <div className="p-3 space-y-2" aria-busy="true" aria-label="Loading contacts">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-9 rounded-md bg-slate-100 dark:bg-slate-700 animate-pulse" />)}
            </div>
          ) : error ? (
            <div role="alert" className="p-4 text-center text-sm">
              <p className="text-red-600 mb-2">{error}</p>
              <button type="button" onClick={fetchFirst} className="btn btn-secondary !py-1.5">Try again</button>
            </div>
          ) : items.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">
              {debounced
                ? `No ${kindLabel} match "${debounced}"${kind === 'lead' && category !== 'all' ? ` in ${catLabel}` : ''}.`
                : kind === 'lead' && category !== 'all'
                  ? (category === 'uncategorized' ? 'Every lead has a category. Nothing needs categorizing.' : `No ${catLabel} leads yet. Add a lead and choose ${catLabel} as its category.`)
                  : `You don't have any ${kindLabel} yet.`}
            </p>
          ) : (
            <>
              {items.map((it) => {
                const checked = isSel(it.id);
                const Icon = it.entityType === 'company' ? BuildingOffice2Icon : UserIcon;
                return (
                  <label
                    key={it.id}
                    className={`flex items-center gap-3 px-3 py-2 text-sm ${it.hasValidEmail ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40' : 'opacity-60 cursor-not-allowed'} ${checked ? 'bg-blue-50/60 dark:bg-blue-900/20' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!it.hasValidEmail}
                      onChange={() => (checked ? onUnselect(kind, [it.id]) : onSelect(kind, [it]))}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      aria-label={`${it.name}${it.hasValidEmail ? `, ${it.email}` : ', no valid email'}`}
                    />
                    <Icon className="h-4 w-4 flex-shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900 dark:text-white">{it.name}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {it.hasValidEmail ? it.email : <span className="text-red-600">{it.email ? `"${it.email}" isn't a valid email` : 'No email address'}</span>}
                        {it.entityType !== 'company' && it.company ? ` · ${it.company}` : ''}
                      </span>
                    </span>
                    {kind === 'lead' && <CategoryBadge value={it.category} className="flex-shrink-0" />}
                    {it.entityType === 'company' && <span className="flex-shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-900/30 px-2 py-0.5 text-xs text-indigo-700 dark:text-indigo-300">Company</span>}
                  </label>
                );
              })}
              {hasMore && (
                <div className="p-2 text-center">
                  <button type="button" onClick={loadMore} disabled={loadingMore} className="btn btn-ghost !py-1.5 text-sm">
                    {loadingMore ? 'Loading…' : `Load more (${(total - items.length).toLocaleString()} left)`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default RecipientPicker;
