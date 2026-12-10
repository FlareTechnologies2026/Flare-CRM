import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Popover } from '@headlessui/react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  PlusIcon, ArrowUpTrayIcon, FunnelIcon, UserGroupIcon, BuildingOffice2Icon,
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
import UnderlineTabs from '../components/ui/UnderlineTabs';
import FilterSelect from '../components/leads/FilterSelect';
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
const SORTS = [
  { value: 'createdAt', label: 'Newest to oldest' },
  { value: 'oldest', label: 'Oldest to newest' },
  { value: 'followUp', label: 'Follow-up (soonest)' },
  { value: 'expectedCloseDate', label: 'Expected close' },
];

const th = 'px-3 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap';

const Leads = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'investors' ? 'investors' : 'leads';
  const view = VIEWS.some((v) => v.key === searchParams.get('view')) ? searchParams.get('view') : 'open';
  const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1);
  // Newest first everywhere by default; the Filters popup can change it ('oldest' = createdAt ascending).
  const defaultSort = 'createdAt';
  const sort = SORTS.some((o) => o.value === searchParams.get('sort')) ? searchParams.get('sort') : defaultSort;
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, searchParams.get(k) || '']));
  const urlSearch = searchParams.get('search') || '';
  const layout = searchParams.get('layout') === 'pipeline' ? 'pipeline' : 'list';

  const [counts, setCounts] = useState({ leads: null, investors: null });
  const [cards, setCards] = useState({ open: null, overdue: null, dueToday: null, won: null });
  const [flagCounts, setFlagCounts] = useState(null);
  const [investorCreateRequest, setInvestorCreateRequest] = useState(0);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [searchText, setSearchText] = useState(urlSearch);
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
      const params = {
        page, limit: LIMIT, view,
        sort: sort === 'oldest' ? 'createdAt' : sort,
        order: sort === 'createdAt' ? 'desc' : 'asc',
        search: urlSearch || undefined,
      };
      FILTER_KEYS.forEach((k) => { if (filters[k]) params[k] = filters[k]; });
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
          <h1 className="text-3xl font-medium leading-tight truncate text-gray-900 dark:text-white">Leads and Investors</h1>
        </div>,
        titleSlot
      )}

      <div className="flex flex-col lg:flex-row lg:items-end gap-4 lg:gap-8">
        <UnderlineTabs label="Record type" value={tab} onChange={switchTab} className="self-start lg:self-auto"
          options={[{ key: 'leads', label: 'Leads', count: counts.leads }, { key: 'investors', label: 'Investors', count: counts.investors }]} />

        {tab === 'leads' ? (
          <div className="flex-1 flex flex-wrap items-end justify-center gap-x-6 gap-y-3">
            <form onSubmit={(e) => { e.preventDefault(); setParams({ search: searchText.trim() }); }} className="flex-1 min-w-[14rem] max-w-md" role="search">
              <label htmlFor="lead-search" className="sr-only">Search leads</label>
              <input id="lead-search" type="search" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search name, email, company or phone"
                className="w-full border-0 border-b border-slate-300 bg-transparent px-0 py-1.5 text-sm text-ink placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:border-ink focus:outline-none dark:border-white/30 dark:text-white dark:focus:border-white" />
            </form>
            <Popover className="relative">
              {({ open }) => (
                <>
                  <Popover.Button className={`btn btn-plain !py-2 ${open ? 'underline' : ''}`}>
                    <FunnelIcon className="h-4 w-4" aria-hidden="true" /> Filters{activeFilters > 0 && <span className="ml-1 text-xs text-slate-400">{activeFilters}</span>}
                  </Popover.Button>
                  <Popover.Panel className="fixed inset-x-4 top-24 z-40 grid max-h-[70vh] grid-cols-1 gap-4 overflow-y-auto rounded-lg border border-black/15 p-5 text-left shadow-xl before:absolute before:inset-0 before:-z-10 before:rounded-lg before:bg-white/70 before:backdrop-blur-xl dark:border-white/20 dark:before:bg-black/60 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-none sm:w-[32rem] sm:grid-cols-2 sm:overflow-visible">
                    <FilterSelect label="Status" value={view} onChange={(v) => setParams({ view: v === 'open' ? '' : v, stage: '' })}
                      options={VIEWS.map((v) => ({ value: v.key, label: v.label }))} />
                    <FilterSelect label="Sort by" value={sort} onChange={(v) => setParams({ sort: v === defaultSort ? '' : v })} options={SORTS} />
                    <FilterSelect label="Category" value={filters.category} onChange={(v) => setParams({ category: v })}
                      options={[{ value: '', label: 'All categories' }, ...LEAD_CATEGORIES, { value: 'uncategorized', label: 'Needs category' }]} />
                    <FilterSelect label="Stage" value={filters.stage} onChange={(v) => setParams({ stage: v })}
                      options={[{ value: '', label: view === 'open' ? 'All open stages' : 'All stages' }, ...stageOptions]} />
                    <FilterSelect label="Owner" value={filters.assignedTo} onChange={(v) => setParams({ assignedTo: v })}
                      options={[{ value: '', label: 'Everyone' }, { value: 'unassigned', label: 'Unassigned' }, ...team.map((m) => ({ value: m._id, label: personName(m) }))]} />
                    <FilterSelect label="Follow-up" value={filters.followUp} onChange={(v) => setParams({ followUp: v })} options={FOLLOW_UPS} />
                    <FilterSelect label="Source" value={filters.source} onChange={(v) => setParams({ source: v })}
                      options={[{ value: '', label: 'All sources' }, ...LEAD_SOURCES]} />
                    <FilterSelect label="Priority" value={filters.priority} onChange={(v) => setParams({ priority: v })}
                      options={[{ value: '', label: 'All priorities' }, ...['low', 'medium', 'high', 'urgent'].map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))]} />
                    <div className="text-sm font-medium text-black dark:text-white">Show
                      <div className="mt-1"><EntityTypeSwitch allowAll value={filters.entityType} onChange={(v) => setParams({ entityType: v })} label="Show" /></div>
                    </div>
                  </Popover.Panel>
                </>
              )}
            </Popover>
            {activeFilters > 0 && <button type="button" onClick={clearFilters} className="btn btn-plain !py-2">Clear</button>}
            <UnderlineTabs label="Show leads as" value={layout} onChange={(v) => setParams({ layout: v === 'pipeline' ? 'pipeline' : '' }, { keepPage: true })}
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
            <button type="button" onClick={() => (tab === 'leads' ? setShowModal(true) : setInvestorCreateRequest((n) => n + 1))} className="btn btn-plain inline-flex items-center">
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

          <BusinessLineLogos value={filters.category} onSelect={(category) => setParams({ category })} />

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d0d0d]">
            <table className="w-full table-fixed [&_tr>*+*]:border-l [&_tr>*+*]:border-slate-300 dark:[&_tr>*+*]:border-white/15">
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

          {flagCounts && (
            <div className="flex flex-wrap gap-x-6 gap-y-2" role="group" aria-label="Data quality filters">
              {FLAG_ORDER.filter((f) => flagCounts[f] > 0 || filters.flag === f).map((f) => (
                <FlagChip key={f} plain flag={f} count={flagCounts[f]} active={filters.flag === f} onClick={() => setParams({ flag: filters.flag === f ? '' : f })} />
              ))}
              {FLAG_ORDER.every((f) => !flagCounts[f]) && <p className="text-sm text-green-700 dark:text-green-400">No data-quality problems in this view.</p>}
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

          {layout === 'list' && <div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">Leads</caption>
                <thead>
                  <tr className="border-b border-slate-300 dark:border-white/15">
                    <th scope="col" className={th}>Lead</th>
                    <th scope="col" className={th}>Category</th>
                    <th scope="col" className={th}>Stage</th>
                    <th scope="col" className={th}>Owner</th>
                    <th scope="col" className={th}>Next follow-up</th>
                    <th scope="col" className={th}>Proposal</th>
                    <th scope="col" className={th}>Expected close</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300 border-b border-slate-300 dark:divide-white/10 dark:border-white/10">
                  {loading ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <tr key={i} aria-hidden="true">
                        <td colSpan={7} className="px-3 py-3"><div className="h-8 animate-pulse rounded-full bg-white/70 dark:bg-white/[0.05]" /></td>
                      </tr>
                    ))
                  ) : error ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-14 text-center" role="alert">
                        <p className="text-gray-900 dark:text-white font-medium mb-1">{error}</p>
                        <button type="button" onClick={fetchLeads} className="btn btn-plain mt-3">Try again</button>
                      </td>
                    </tr>
                  ) : leads.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-14 text-center">
                        <UserGroupIcon className="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" aria-hidden="true" />
                        <p className="text-gray-900 dark:text-white font-medium mb-1">
                          {activeFilters || urlSearch ? 'No leads match these filters' : view === 'won' ? 'No won leads yet' : view === 'lost' ? 'No lost leads' : 'No open leads'}
                        </p>
                        <p className="text-gray-600 dark:text-gray-400 text-sm mb-4">
                          {activeFilters || urlSearch ? 'Try clearing a filter or searching for something else.' : 'Add a lead, or import a CSV, to start the pipeline.'}
                        </p>
                        {activeFilters || urlSearch
                          ? <button type="button" onClick={() => { clearFilters(); setParams({ search: '' }); }} className="btn btn-plain">Clear filters</button>
                          : canCreate && <button type="button" onClick={() => setShowModal(true)} className="btn btn-plain">Add lead</button>}
                      </td>
                    </tr>
                  ) : (
                    leads.map((lead) => (
                      <tr key={lead._id} onClick={() => navigate(`/leads/${lead._id}`)} className="cursor-pointer transition-colors hover:bg-white/60 dark:hover:bg-white/[0.04]">
                        <td className="px-3 py-2">
                          <Link to={`/leads/${lead._id}`} onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-gray-900 dark:text-white hover:underline focus:outline-none focus-visible:underline">
                            {lead.entityType === 'company' && <BuildingOffice2Icon className="inline h-4 w-4 mr-1 -mt-0.5 text-indigo-600" aria-label="Company" />}
                            {lead.fullName}
                          </Link>
                          <p className="text-xs text-gray-500 dark:text-gray-400">{lead.entityType === 'company' ? lead.email : lead.company}</p>
                        </td>
                        <td className="px-3 py-2"><CategoryBadge value={lead.category} className="!bg-transparent !px-0" /></td>
                        <td className="px-3 py-2"><StageBadge stage={lead.stage} className={`!bg-transparent !px-0 ${lead.stage === 'new' ? '!text-blue-700 dark:!text-blue-400' : ''}`} /></td>
                        <td className="px-3 py-2"><OwnerCell owner={lead.assignedTo} /></td>
                        <td className="px-3 py-2"><FollowUpChip lead={lead} className="!border-0 !bg-transparent !px-0 !text-[#800000] dark:!text-[#e0707f]" /></td>
                        <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{lead.proposal?.amount ? formatMoney(lead.proposal.amount, lead.proposal.currency) : <span className="text-gray-500">&mdash;</span>}</td>
                        <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{lead.expectedCloseDate ? shortDate(lead.expectedCloseDate, true) : <span className="text-gray-500">&mdash;</span>}</td>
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
                  <button type="button" onClick={() => setParams({ page: String(page - 1) }, { keepPage: true })} disabled={page === 1} className="btn btn-plain !py-1.5">Previous</button>
                  <span className="text-sm text-gray-700 dark:text-gray-300">Page {page} of {pagination.totalPages}</span>
                  <button type="button" onClick={() => setParams({ page: String(page + 1) }, { keepPage: true })} disabled={page >= pagination.totalPages} className="btn btn-plain !py-1.5">Next</button>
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
