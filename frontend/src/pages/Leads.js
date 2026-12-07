import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  PlusIcon, ArrowUpTrayIcon, MagnifyingGlassIcon, FunnelIcon, UserGroupIcon, BanknotesIcon, BuildingOffice2Icon,
  XMarkIcon
} from '@heroicons/react/24/outline';
import Modal from '../components/common/Modal';
import ImportLeadsModal from '../components/ImportLeadsModal';
import ImportInvestorsModal from '../components/leads/ImportInvestorsModal';
import EntityTypeSwitch from '../components/leads/EntityTypeSwitch';
import InvestorsPanel from '../components/leads/InvestorsPanel';
import LeadPipeline from '../components/leads/LeadPipeline';
import BusinessLineLogos from '../components/leads/BusinessLineLogos';
import PillTabs from '../components/ui/PillTabs';
import { CategoryBadge } from '../components/leads/CategoryBadge';
import LeadForm, { emptyLead } from '../components/leads/LeadForm';
import { StageBadge, FollowUpChip, FlagChip, OwnerCell } from '../components/leads/LeadUi';
import { LEAD_CATEGORIES } from '../utils/leadCategories';
import { LEAD_STAGES } from '../utils/leadStages';
import { LEAD_SOURCES, formatMoney, shortDate, hasPerm, personName } from '../utils/leadFormat';
import { leadAPI, investorAPI, serviceAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

const VIEWS = [
  { key: 'open', label: 'Open' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'all', label: 'All' },
];
const FLAG_ORDER = ['needs_owner', 'needs_category', 'needs_real_email', 'needs_follow_up_date', 'possible_duplicate'];
const FOLLOW_UPS = [
  { value: '', label: 'Any follow-up' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'due_today', label: 'Due today' },
  { value: 'this_week', label: 'This week' },
  { value: 'missing', label: 'Missing date' },
];
const FILTER_KEYS = ['category', 'stage', 'source', 'priority', 'entityType', 'assignedTo', 'followUp', 'flag'];
const LIMIT = 10;

const th = 'px-3 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap';
const filterLabel = 'text-sm font-medium text-gray-800 dark:text-gray-200';

const Leads = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'investors' ? 'investors' : 'leads';
  const view = VIEWS.some((v) => v.key === searchParams.get('view')) ? searchParams.get('view') : 'open';
  const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1);
  const defaultSort = view === 'open' ? 'followUp' : 'createdAt';
  const sort = searchParams.get('sort') || defaultSort;
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, searchParams.get(k) || '']));
  const urlSearch = searchParams.get('search') || '';
  const layout = searchParams.get('layout') === 'pipeline' ? 'pipeline' : 'list';

  const [counts, setCounts] = useState({ leads: null, investors: null });
  const [cards, setCards] = useState({ open: null, overdue: null, dueToday: null, won: null });
  const [flagCounts, setFlagCounts] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [investorCreateRequest, setInvestorCreateRequest] = useState(0);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [searchText, setSearchText] = useState(urlSearch);
  const [showFilters, setShowFilters] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showInvestorImport, setShowInvestorImport] = useState(false);
  const [investorReloadKey, setInvestorReloadKey] = useState(0);
  const [pipelineKey, setPipelineKey] = useState(0);
  const [services, setServices] = useState([]);
  const [team, setTeam] = useState([]);
  const [duplicates, setDuplicates] = useState(null); // { name, items } after a create
  const [titleSlot, setTitleSlot] = useState(null); // header slot; it doesn't exist during the first render
  useEffect(() => { setTitleSlot(document.getElementById('header-page-title')); }, []);
  const canCreate = hasPerm(user, 'leads.create');

  const setParams = useCallback((patch, { keepPage = false } = {}) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    if (!keepPage) next.delete('page');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, limit: LIMIT, view, sort, order: sort === 'createdAt' ? 'desc' : 'asc', search: urlSearch || undefined };
      FILTER_KEYS.forEach((k) => { if (filters[k]) params[k] = filters[k]; });
      if (sort === 'expectedCloseDate') params.order = 'asc';
      const response = await leadAPI.getAll(params);
      setLeads(response.data.data);
      setPagination({ total: response.data.pagination?.total ?? 0, totalPages: response.data.pagination?.totalPages ?? 1 });
    } catch (e) {
      setError(e.response?.data?.message || 'Could not load leads');
    } finally {
      setLoading(false);
    }
  }, [page, view, sort, urlSearch, searchParams.toString()]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshSide = useCallback(async () => {
    const category = filters.category || undefined; // the summary follows the selected business line
    try {
      const [l, i, open, overdue, today, won, flags] = await Promise.all([
        leadAPI.getAll({ limit: 1, view: 'all' }), investorAPI.getAll({ limit: 1 }),
        leadAPI.getAll({ limit: 1, view: 'open', category }), leadAPI.getAll({ limit: 1, followUp: 'overdue', category }),
        leadAPI.getAll({ limit: 1, followUp: 'due_today', category }), leadAPI.getAll({ limit: 1, view: 'won', category }),
        leadAPI.getFlagCounts({ view })
      ]);
      const total = (r) => r.data.pagination?.total ?? 0;
      setCounts({ leads: total(l), investors: total(i) });
      setCards({ open: total(open), overdue: total(overdue), dueToday: total(today), won: total(won) });
      setFlagCounts(flags.data.data);
    } catch (e) { /* decoration; the list reports its own errors */ }
  }, [view, filters.category]);

  useEffect(() => { if (tab === 'leads' && layout === 'list') fetchLeads(); }, [tab, layout, fetchLeads]);
  useEffect(() => { refreshSide(); }, [refreshSide]);
  useEffect(() => { setSearchText(urlSearch); }, [urlSearch]);
  useEffect(() => {
    serviceAPI.getActive().then((r) => setServices(r.data.data || [])).catch(() => {});
    userAPI.getAssignable().then((r) => setTeam(r.data.data || [])).catch(() => {});
  }, []);

  const switchTab = (next) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'investors') params.set('tab', 'investors'); else params.delete('tab');
    setSearchParams(params, { replace: true });
  };

  const handleCreate = async (body) => {
    const res = await leadAPI.create(body);
    toast.success(body.entityType === 'company' ? 'Company lead created' : 'Lead created');
    setShowModal(false);
    const dup = res.data.possibleDuplicates || [];
    setDuplicates(dup.length ? { name: res.data.data.fullName || res.data.data.company, items: dup } : null);
    refreshSide();
    if (layout === 'list') fetchLeads(); else setPipelineKey((n) => n + 1);
  };

  const clearFilters = () => setParams({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])), view: '', sort: '' });
  const urlSort = searchParams.get('sort');
  const activeFilters = FILTER_KEYS.filter((k) => filters[k]).length
    + (view !== 'open' ? 1 : 0)
    + (urlSort && urlSort !== defaultSort ? 1 : 0);
  // The pipeline lists open leads in every stage, so it uses the search and filters but not Status, Stage or Sort
  const pipelineQuery = { search: urlSearch || undefined, ...Object.fromEntries(FILTER_KEYS.filter((k) => k !== 'stage' && filters[k]).map((k) => [k, filters[k]])) };
  const stageOptions = LEAD_STAGES.filter((s) => (view === 'open' ? s.open : view === 'won' ? s.value === 'won' : view === 'lost' ? s.value === 'lost' : true));

  const applyBulk = async () => {
    setBulkSaving(true);
    try {
      const res = await leadAPI.bulkCategory({ ids: selectedIds, category: bulkCategory });
      const { modified, skipped } = res.data.data;
      toast.success(`${modified} updated${skipped ? `, ${skipped} skipped (they belong to other owners)` : ''}`);
      setSelectedIds([]);
      setBulkCategory('');
      fetchLeads();
      refreshSide();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not assign the category');
    } finally {
      setBulkSaving(false);
    }
  };

  const summary = [
    { label: 'Open leads', value: cards.open, tone: 'text-gray-900 dark:text-white', onClick: () => setParams({ view: 'open', followUp: '' }) },
    { label: 'Overdue follow-ups', value: cards.overdue, tone: 'text-red-700 dark:text-red-400', onClick: () => setParams({ view: 'open', followUp: 'overdue' }) },
    { label: 'Due today', value: cards.dueToday, tone: 'text-amber-700 dark:text-amber-400', onClick: () => setParams({ view: 'open', followUp: 'due_today' }) },
    { label: 'Won', value: cards.won, tone: 'text-green-700 dark:text-green-400', onClick: () => setParams({ view: 'won', followUp: '' }) },
  ];

  return (
    <div className="space-y-6">
      {titleSlot && createPortal(
        <div className="min-w-0">
          <h1 className="text-lg font-bold leading-tight truncate text-gray-900 dark:text-white">Leads and Investors</h1>
          <p className="text-xs truncate text-gray-600 dark:text-gray-400">What needs doing today, and for which lead</p>
        </div>,
        titleSlot
      )}

      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div role="tablist" aria-label="Record type" className="pill-tabs self-start lg:self-auto">
          {[
            { key: 'leads', label: 'Leads', Icon: UserGroupIcon, count: counts.leads },
            { key: 'investors', label: 'Investors', Icon: BanknotesIcon, count: counts.investors },
          ].map(({ key, label, Icon, count }) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => switchTab(key)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                tab === key ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
              {count != null && <span className={`px-2 py-0.5 rounded-full text-xs ${tab === key ? 'bg-white/20 dark:bg-ink/10' : 'bg-slate-900/[0.06] dark:bg-white/10'}`}>{count.toLocaleString('en-IN')}</span>}
            </button>
          ))}
        </div>

        {tab === 'leads' ? (
          <div className="flex-1 flex flex-wrap items-center justify-center gap-2">
            <form onSubmit={(e) => { e.preventDefault(); setParams({ search: searchText.trim() }); }} className="flex-1 min-w-[14rem] max-w-md" role="search">
              <label htmlFor="lead-search" className="sr-only">Search leads</label>
              <div className="relative">
                <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
                <input id="lead-search" type="search" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search name, email, company or phone" className="input pl-10" />
              </div>
            </form>
            <button
              type="button" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} aria-controls="lead-filters"
              className={`btn !px-4 !py-2 ${showFilters ? 'btn-primary' : 'btn-secondary'}`}
            >
              <FunnelIcon className="h-4 w-4" aria-hidden="true" /> Filters{activeFilters > 0 && <span className="ml-1 rounded-full bg-slate-900/10 px-1.5 py-0.5 text-xs dark:bg-white/20">{activeFilters}</span>}
            </button>
            {activeFilters > 0 && <button type="button" onClick={clearFilters} className="btn btn-ghost !px-3 !py-2">Clear</button>}
            <PillTabs size="sm" label="Show leads as" value={layout} onChange={(v) => setParams({ layout: v === 'pipeline' ? 'pipeline' : '' }, { keepPage: true })}
              options={[{ key: 'list', label: 'List' }, { key: 'pipeline', label: 'Pipeline' }]} />
          </div>
        ) : (
          <div className="flex-1" />
        )}

        <div className="flex flex-wrap items-center gap-3">
          {tab === 'leads' && canCreate && (
            <button type="button" onClick={() => setShowImportModal(true)} className="btn btn-secondary inline-flex items-center">
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" aria-hidden="true" /> Import CSV
            </button>
          )}
          {tab === 'investors' && canCreate && (
            <button type="button" onClick={() => setShowInvestorImport(true)} className="btn btn-secondary inline-flex items-center">
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" aria-hidden="true" /> Import CSV
            </button>
          )}
          {canCreate && (
            <button type="button" onClick={() => (tab === 'leads' ? setShowModal(true) : setInvestorCreateRequest((n) => n + 1))} className="btn btn-primary inline-flex items-center">
              <PlusIcon className="h-4 w-4 mr-2" aria-hidden="true" /> {tab === 'leads' ? 'Add lead' : 'Add investor'}
            </button>
          )}
        </div>
      </div>

      {tab === 'investors' ? (
        <InvestorsPanel
          canCreate={canCreate}
          canEdit={hasPerm(user, 'leads.edit')}
          canDelete={hasPerm(user, 'leads.delete')}
          createRequest={investorCreateRequest}
          reloadKey={investorReloadKey}
          onChanged={refreshSide}
        />
      ) : (
        <>
          {duplicates && (
            <div role="status" className="flex items-start justify-between gap-3 rounded-3xl border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
              <div>
                <p className="font-semibold">{duplicates.name} was saved, but it may already be in the CRM:</p>
                <ul className="list-disc pl-5 mt-1">
                  {duplicates.items.map((d) => (
                    <li key={d.id}>Possible duplicate of <Link className="underline font-medium" to={`/leads/${d.id}`}>{d.name}</Link> (same {d.matching === 'linkedin' ? 'LinkedIn profile' : d.matching})</li>
                  ))}
                </ul>
              </div>
              <button type="button" onClick={() => setDuplicates(null)} aria-label="Dismiss notice" className="rounded-full p-1 hover:bg-amber-100 dark:hover:bg-amber-900/40"><XMarkIcon className="h-5 w-5" /></button>
            </div>
          )}

          <div className="glass overflow-x-auto rounded-3xl">
            <table className="w-full table-fixed">
              <caption className="sr-only">Lead summary</caption>
              <thead>
                <tr>
                  {summary.map(({ label }) => (
                    <th key={label} scope="col" className="px-5 pb-1 pt-4 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {summary.map(({ label, value, tone, onClick }) => (
                    <td key={label} className="px-5 pb-4">
                      <button type="button" onClick={onClick} aria-label={`${label}: show these leads`} className={`text-2xl font-semibold tracking-tight hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${tone}`}>
                        {value == null ? <span className="inline-block h-7 w-10 rounded bg-gray-200 dark:bg-gray-700 animate-pulse align-middle" /> : value.toLocaleString('en-IN')}
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <BusinessLineLogos value={filters.category} onSelect={(category) => setParams({ category })} />

          {flagCounts && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Data quality filters">
              {FLAG_ORDER.filter((f) => flagCounts[f] > 0 || filters.flag === f).map((f) => (
                <FlagChip key={f} flag={f} count={flagCounts[f]} active={filters.flag === f} onClick={() => setParams({ flag: filters.flag === f ? '' : f })} />
              ))}
              {FLAG_ORDER.every((f) => !flagCounts[f]) && <p className="text-sm text-green-700 dark:text-green-400">No data-quality problems in this view.</p>}
            </div>
          )}

          {showFilters && (
            <div id="lead-filters" className="glass rounded-3xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className={filterLabel}>Status
                <select value={view} onChange={(e) => { const v = e.target.value; setParams({ view: v === 'open' ? '' : v, stage: '' }); }} className="input mt-1">
                  {VIEWS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
                </select>
              </label>
              <label className={filterLabel}>Sort by
                <select value={sort} onChange={(e) => setParams({ sort: e.target.value })} className="input mt-1">
                  <option value="followUp">Follow-up (soonest)</option>
                  <option value="createdAt">Newest</option>
                  <option value="expectedCloseDate">Expected close</option>
                </select>
              </label>
              <label className={filterLabel}>Category
                <select value={filters.category} onChange={(e) => setParams({ category: e.target.value })} className="input mt-1">
                  <option value="">All categories</option>
                  {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  <option value="uncategorized">Needs category</option>
                </select>
              </label>
              <label className={filterLabel}>Stage
                <select value={filters.stage} onChange={(e) => setParams({ stage: e.target.value })} className="input mt-1">
                  <option value="">{view === 'open' ? 'All open stages' : 'All stages'}</option>
                  {stageOptions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
              <label className={filterLabel}>Owner
                <select value={filters.assignedTo} onChange={(e) => setParams({ assignedTo: e.target.value })} className="input mt-1">
                  <option value="">Everyone</option>
                  <option value="unassigned">Unassigned</option>
                  {team.map((m) => <option key={m._id} value={m._id}>{personName(m)}</option>)}
                </select>
              </label>
              <label className={filterLabel}>Follow-up
                <select value={filters.followUp} onChange={(e) => setParams({ followUp: e.target.value })} className="input mt-1">
                  {FOLLOW_UPS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </label>
              <label className={filterLabel}>Source
                <select value={filters.source} onChange={(e) => setParams({ source: e.target.value })} className="input mt-1">
                  <option value="">All sources</option>
                  {LEAD_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
              <label className={filterLabel}>Priority
                <select value={filters.priority} onChange={(e) => setParams({ priority: e.target.value })} className="input mt-1">
                  <option value="">All priorities</option>
                  {['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
                </select>
              </label>
              <div className={filterLabel}>Show
                <div className="mt-1"><EntityTypeSwitch allowAll value={filters.entityType} onChange={(v) => setParams({ entityType: v })} label="Show" /></div>
              </div>
            </div>
          )}

          {layout === 'pipeline' && (
            <>
              {(view !== 'open' || filters.stage) && (
                <p role="status" className="text-sm text-amber-800 dark:text-amber-300">The pipeline shows every open stage, so the Status and Stage filters apply to the List view only.</p>
              )}
              <LeadPipeline user={user} query={pipelineQuery} reloadKey={pipelineKey} onChanged={refreshSide} />
            </>
          )}

          {layout === 'list' && selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-full border border-primary-200 bg-primary-50/90 py-2 pl-5 pr-2 text-sm backdrop-blur dark:border-primary-800 dark:bg-primary-900/20">
              <span className="font-medium text-gray-900 dark:text-white">{selectedIds.length} selected</span>
              <label className="flex items-center gap-2 text-gray-800 dark:text-gray-200">
                Assign category
                <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)} className="input !w-auto !py-1.5 text-sm">
                  <option value="">Choose...</option>
                  {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </label>
              <button type="button" disabled={!bulkCategory || bulkSaving} onClick={applyBulk} className="btn btn-primary !py-1.5">{bulkSaving ? 'Saving...' : 'Apply'}</button>
              <button type="button" onClick={() => setSelectedIds([])} className="btn btn-ghost !px-3 !py-1.5">Clear selection</button>
              <span className="text-xs text-gray-600 dark:text-gray-400">Only your own and unowned leads are changed; the rest are skipped.</span>
            </div>
          )}

          {layout === 'list' && <div className="glass overflow-hidden rounded-3xl">
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">Leads</caption>
                <thead className="bg-white/40 dark:bg-white/[0.02]">
                  <tr className="border-b border-ink-line/70 dark:border-white/[0.06]">
                    <th scope="col" className="pl-3 pr-2 py-2 w-8">
                      <input
                        type="checkbox" aria-label="Select all leads on this page"
                        checked={leads.length > 0 && leads.every((l) => selectedIds.includes(l._id))}
                        onChange={(e) => setSelectedIds(e.target.checked ? [...new Set([...selectedIds, ...leads.map((l) => l._id)])] : selectedIds.filter((x) => !leads.some((l) => l._id === x)))}
                        className="h-4 w-4 rounded border-gray-400 text-primary-700 focus:ring-primary-500"
                      />
                    </th>
                    <th scope="col" className={th}>Lead</th>
                    <th scope="col" className={th}>Category</th>
                    <th scope="col" className={th}>Stage</th>
                    <th scope="col" className={th}>Owner</th>
                    <th scope="col" className={th}>Next follow-up</th>
                    <th scope="col" className={th}>Proposal</th>
                    <th scope="col" className={th}>Expected close</th>
                    <th scope="col" className={th}>Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-line/60 dark:divide-white/[0.05]">
                  {loading ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <tr key={i} aria-hidden="true">
                        <td colSpan={9} className="px-3 py-3"><div className="h-8 animate-pulse rounded-full bg-white/70 dark:bg-white/[0.05]" /></td>
                      </tr>
                    ))
                  ) : error ? (
                    <tr>
                      <td colSpan={9} className="px-6 py-14 text-center" role="alert">
                        <p className="text-gray-900 dark:text-white font-medium mb-1">{error}</p>
                        <button type="button" onClick={fetchLeads} className="btn btn-primary mt-3">Try again</button>
                      </td>
                    </tr>
                  ) : leads.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-6 py-14 text-center">
                        <UserGroupIcon className="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" aria-hidden="true" />
                        <p className="text-gray-900 dark:text-white font-medium mb-1">
                          {activeFilters || urlSearch ? 'No leads match these filters' : view === 'won' ? 'No won leads yet' : view === 'lost' ? 'No lost leads' : 'No open leads'}
                        </p>
                        <p className="text-gray-600 dark:text-gray-400 text-sm mb-4">
                          {activeFilters || urlSearch ? 'Try clearing a filter or searching for something else.' : 'Add a lead, or import a CSV, to start the pipeline.'}
                        </p>
                        {activeFilters || urlSearch
                          ? <button type="button" onClick={() => { clearFilters(); setParams({ search: '' }); }} className="btn btn-secondary">Clear filters</button>
                          : canCreate && <button type="button" onClick={() => setShowModal(true)} className="btn btn-primary">Add lead</button>}
                      </td>
                    </tr>
                  ) : (
                    leads.map((lead) => (
                      <tr key={lead._id} onClick={() => navigate(`/leads/${lead._id}`)} className="cursor-pointer transition-colors hover:bg-white/60 dark:hover:bg-white/[0.04]">
                        <td className="pl-3 pr-2 py-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox" aria-label={`Select ${lead.fullName}`} checked={selectedIds.includes(lead._id)}
                            onChange={(e) => setSelectedIds((prev) => (e.target.checked ? [...prev, lead._id] : prev.filter((x) => x !== lead._id)))}
                            className="h-4 w-4 rounded border-gray-400 text-primary-700 focus:ring-primary-500"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Link to={`/leads/${lead._id}`} onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-gray-900 dark:text-white hover:underline focus:outline-none focus-visible:underline">
                            {lead.entityType === 'company' && <BuildingOffice2Icon className="inline h-4 w-4 mr-1 -mt-0.5 text-indigo-600" aria-label="Company" />}
                            {lead.fullName}
                          </Link>
                          <p className="text-xs text-gray-500 dark:text-gray-400">{lead.entityType === 'company' ? lead.email : lead.company}</p>
                        </td>
                        <td className="px-3 py-2"><CategoryBadge value={lead.category} /></td>
                        <td className="px-3 py-2"><StageBadge stage={lead.stage} /></td>
                        <td className="px-3 py-2"><OwnerCell owner={lead.assignedTo} /></td>
                        <td className="px-3 py-2"><FollowUpChip lead={lead} /></td>
                        <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{lead.proposal?.amount ? formatMoney(lead.proposal.amount, lead.proposal.currency) : <span className="text-gray-500">&mdash;</span>}</td>
                        <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{lead.expectedCloseDate ? shortDate(lead.expectedCloseDate, true) : <span className="text-gray-500">&mdash;</span>}</td>
                        <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{LEAD_SOURCES.find((s) => s.value === lead.source)?.label || lead.source}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {pagination.totalPages > 1 && (
              <nav aria-label="Pagination" className="px-4 py-3 border-t border-ink-line/70 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-700 dark:text-gray-300">
                  Showing {((page - 1) * LIMIT) + 1} to {Math.min(page * LIMIT, pagination.total)} of {pagination.total.toLocaleString('en-IN')}
                </p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setParams({ page: String(page - 1) }, { keepPage: true })} disabled={page === 1} className="btn btn-secondary !py-1.5">Previous</button>
                  <span className="text-sm text-gray-700 dark:text-gray-300">Page {page} of {pagination.totalPages}</span>
                  <button type="button" onClick={() => setParams({ page: String(page + 1) }, { keepPage: true })} disabled={page >= pagination.totalPages} className="btn btn-secondary !py-1.5">Next</button>
                </div>
              </nav>
            )}
          </div>}
        </>
      )}

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title="Add new lead" size="xl">
        <LeadForm mode="create" initial={emptyLead(user)} services={services} me={user} onSubmit={handleCreate} onCancel={() => setShowModal(false)} />
      </Modal>
      <ImportLeadsModal isOpen={showImportModal} onClose={() => setShowImportModal(false)} onComplete={() => { if (layout === 'list') fetchLeads(); else setPipelineKey((n) => n + 1); refreshSide(); }} services={services} me={user} />
      <ImportInvestorsModal isOpen={showInvestorImport} onClose={() => setShowInvestorImport(false)} onComplete={() => { setInvestorReloadKey((n) => n + 1); refreshSide(); }} />
    </div>
  );
};

export default Leads;
