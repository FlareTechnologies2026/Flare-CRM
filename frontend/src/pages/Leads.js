import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  PlusIcon,
  ArrowUpTrayIcon,
  MagnifyingGlassIcon,
  FunnelIcon,
  UserGroupIcon,
  StarIcon,
  TrophyIcon,
  ArrowTrendingUpIcon,
  ChevronDownIcon,
  XMarkIcon,
  TrashIcon,
  BanknotesIcon,
  BuildingOffice2Icon
} from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import ImportLeadsModal from '../components/ImportLeadsModal';
import ImportInvestorsModal from '../components/leads/ImportInvestorsModal';
import EntityTypeSwitch, { EntityBadge } from '../components/leads/EntityTypeSwitch';
import InvestorsPanel from '../components/leads/InvestorsPanel';
import { CategoryBadge, CategoryRadio } from '../components/leads/CategoryBadge';
import { LEAD_CATEGORIES } from '../utils/leadCategories';
import { leadAPI, investorAPI, serviceAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const hasPerm = (user, p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const Leads = () => {
  const navigate = useNavigate();
  const { user, isSuperAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'investors' ? 'investors' : 'leads';
  const [counts, setCounts] = useState({ leads: null, investors: null });
  const [uncategorized, setUncategorized] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [investorCreateRequest, setInvestorCreateRequest] = useState(0);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ stage: '', source: '', priority: '', entityType: '', category: '' });
  const [showFilters, setShowFilters] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showInvestorImport, setShowInvestorImport] = useState(false);
  const [investorReloadKey, setInvestorReloadKey] = useState(0);
  const [services, setServices] = useState([]);
  const [salesReps, setSalesReps] = useState([]);
  const [formData, setFormData] = useState({
    entityType: 'individual', category: '', firstName: '', lastName: '', email: '', phone: '', company: '',
    jobTitle: '', source: 'website', priority: 'medium', servicesInterested: [],
    assignedTo: ''
  });

  useEffect(() => {
    if (tab === 'leads') fetchLeads();
    fetchServices();
    fetchSalesReps();
  }, [pagination.page, filters, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshCounts = async () => {
    try {
      const [l, i, u] = await Promise.all([leadAPI.getAll({ limit: 1 }), investorAPI.getAll({ limit: 1 }), leadAPI.getAll({ limit: 1, category: 'uncategorized' })]);
      setCounts({ leads: l.data.pagination?.total ?? 0, investors: i.data.pagination?.total ?? 0 });
      setUncategorized(u.data.pagination?.total ?? 0);
    } catch (e) { /* counts are decoration; the lists report their own errors */ }
  };
  useEffect(() => { refreshCounts(); }, []);

  const switchTab = (next) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'investors') params.set('tab', 'investors'); else params.delete('tab');
    setSearchParams(params, { replace: true });
  };

  const fetchLeads = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search, ...filters };
      const response = await leadAPI.getAll(params);
      setLeads(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching leads:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchServices = async () => {
    try {
      const response = await serviceAPI.getActive();
      setServices(response.data.data);
    } catch (error) {
      console.error('Error fetching services:', error);
    }
  };

  const fetchSalesReps = async () => {
    try {
      const response = await userAPI.getAssignable();
      setSalesReps(response.data.data || []);
    } catch (error) {
      console.error('Error fetching team members:', error);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    setPagination(prev => ({ ...prev, page: 1 }));
    fetchLeads();
  };

  const handleCreateLead = async (e) => {
    e.preventDefault();
    // The server enforces this too; checking here just keeps the user on the form with everything they typed.
    if (!LEAD_CATEGORIES.some((c) => c.value === formData.category)) {
      setFormErrors({ category: 'Choose a lead category: Custom Development or General Marketing' });
      return;
    }
    setFormErrors({});
    try {
      const { entityType } = formData;
      const body = entityType === 'company'
        ? { ...formData, firstName: undefined, lastName: undefined, jobTitle: undefined }
        : formData;
      await leadAPI.create(body);
      toast.success(formData.entityType === 'company' ? 'Company lead created successfully' : 'Lead created successfully');
      setShowModal(false);
      refreshCounts();
      setFormData({
        entityType: 'individual', category: '', firstName: '', lastName: '', email: '', phone: '', company: '',
        jobTitle: '', source: 'website', priority: 'medium', servicesInterested: [],
        assignedTo: ''
      });
      setFormErrors({});
      fetchLeads();
    } catch (error) {
      const fieldErrors = {};
      (error.response?.data?.errors || []).forEach((x) => { fieldErrors[x.field] = x.message; });
      if (fieldErrors.category) setFormErrors({ category: fieldErrors.category });
      toast.error(error.response?.data?.message || 'Failed to create lead');
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleServiceToggle = (serviceId) => {
    setFormData(prev => ({
      ...prev,
      servicesInterested: prev.servicesInterested.includes(serviceId)
        ? prev.servicesInterested.filter(id => id !== serviceId)
        : [...prev.servicesInterested, serviceId]
    }));
  };

  const clearFilters = () => {
    setFilters({ stage: '', source: '', priority: '', entityType: '', category: '' });
  };

  const hasActiveFilters = filters.stage || filters.source || filters.priority || filters.entityType || filters.category;

  // Stats calculations
  const stats = {
    total: pagination.total || leads.length,
    new: leads.filter(l => l.stage === 'new').length,
    qualified: leads.filter(l => l.stage === 'qualified' || l.stage === 'proposal' || l.stage === 'negotiation').length,
    avgScore: leads.length > 0 ? Math.round(leads.reduce((sum, l) => sum + (l.score || 0), 0) / leads.length) : 0
  };

  const getScoreColor = (score) => {
    if (score >= 70) return 'text-green-600 bg-green-100 dark:bg-green-900/30 dark:text-green-400';
    if (score >= 40) return 'text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30 dark:text-yellow-400';
    return 'text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400';
  };

  const getPriorityColor = (priority) => {
    const colors = {
      urgent: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
      high: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
      medium: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
      low: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-400'
    };
    return colors[priority] || colors.medium;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Leads and Investors</h1>
          <p className="text-gray-500 dark:text-gray-400">Track your sales pipeline and the investors you keep in touch with</p>
        </div>
        <div className="flex items-center gap-3 mt-4 sm:mt-0">
          {tab === 'leads' && (
          <button
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm font-medium rounded-lg shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-all duration-200"
          >
            <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
            Import CSV
          </button>
          )}
          {tab === 'investors' && hasPerm(user, 'leads.create') && (
          <button
            onClick={() => setShowInvestorImport(true)}
            className="inline-flex items-center px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm font-medium rounded-lg shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-all duration-200"
          >
            <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
            Import CSV
          </button>
          )}
          {tab === 'leads' ? (
            hasPerm(user, 'leads.create') && (
            <button
              onClick={() => setShowModal(true)}
              className="inline-flex items-center px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
            >
              <PlusIcon className="h-4 w-4 mr-2" />
              Add Lead
            </button>
            )
          ) : (
            hasPerm(user, 'leads.create') && (
            <button
              onClick={() => setInvestorCreateRequest((n) => n + 1)}
              className="inline-flex items-center px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
            >
              <PlusIcon className="h-4 w-4 mr-2" />
              Add Investor
            </button>
            )
          )}
        </div>
      </div>

      {/* Leads / Investors */}
      <div role="tablist" aria-label="Record type" className="inline-flex rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1">
        {[
          { key: 'leads', label: 'Leads', Icon: UserGroupIcon, count: counts.leads },
          { key: 'investors', label: 'Investors', Icon: BanknotesIcon, count: counts.investors },
        ].map(({ key, label, Icon, count }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => switchTab(key)}
            className={`inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
              tab === key ? 'bg-primary-600 text-white shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
            {count != null && (
              <span className={`px-2 py-0.5 rounded-full text-xs ${tab === key ? 'bg-white/20' : 'bg-gray-100 dark:bg-gray-700'}`}>{count.toLocaleString()}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'investors' ? (
        <InvestorsPanel
          canCreate={hasPerm(user, 'leads.create')}
          canEdit={hasPerm(user, 'leads.edit')}
          canDelete={hasPerm(user, 'leads.delete')}
          createRequest={investorCreateRequest}
          reloadKey={investorReloadKey}
          onChanged={refreshCounts}
        />
      ) : (
      <>

      {uncategorized > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <span>
            <strong>{uncategorized.toLocaleString()}</strong> {uncategorized === 1 ? 'lead needs' : 'leads need'} a category. They won't be included in category-based broadcast selections until one is assigned.
          </span>
          {filters.category !== 'uncategorized' && (
            <button type="button" onClick={() => { setShowFilters(true); setFilters((prev) => ({ ...prev, category: 'uncategorized' })); setPagination((p) => ({ ...p, page: 1 })); }}
              className="px-3 py-1.5 text-sm font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700">Review them</button>
          )}
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-l-4 border-l-primary-500">
          <CardBody className="flex items-center">
            <div className="p-3 rounded-xl bg-primary-100 dark:bg-primary-900/30">
              <UserGroupIcon className="h-6 w-6 text-primary-600 dark:text-primary-400" />
            </div>
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Total Leads</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.total}</p>
            </div>
          </CardBody>
        </Card>
        <Card className="border-l-4 border-l-blue-500">
          <CardBody className="flex items-center">
            <div className="p-3 rounded-xl bg-blue-100 dark:bg-blue-900/30">
              <StarIcon className="h-6 w-6 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">New Leads</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.new}</p>
            </div>
          </CardBody>
        </Card>
        <Card className="border-l-4 border-l-green-500">
          <CardBody className="flex items-center">
            <div className="p-3 rounded-xl bg-green-100 dark:bg-green-900/30">
              <TrophyIcon className="h-6 w-6 text-green-600 dark:text-green-400" />
            </div>
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Qualified</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.qualified}</p>
            </div>
          </CardBody>
        </Card>
        <Card className="border-l-4 border-l-purple-500">
          <CardBody className="flex items-center">
            <div className="p-3 rounded-xl bg-purple-100 dark:bg-purple-900/30">
              <ArrowTrendingUpIcon className="h-6 w-6 text-purple-600 dark:text-purple-400" />
            </div>
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Avg. Score</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.avgScore}</p>
            </div>
          </CardBody>
        </Card>
      </div>

      {/* Search and Filters */}
      <Card>
        <CardBody>
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <form onSubmit={handleSearch} className="flex-1 min-w-[14rem] max-w-md">
              <div className="relative">
                <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name, email or company..."
                  className="input pl-10"
                />
              </div>
            </form>
            <div className="flex flex-wrap items-center gap-3">
              <EntityTypeSwitch allowAll value={filters.entityType} onChange={(v) => setFilters((prev) => ({ ...prev, entityType: v }))} label="Show" />
              {hasActiveFilters && (
                <button
                  onClick={clearFilters}
                  className="inline-flex items-center px-3 py-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                >
                  <XMarkIcon className="h-4 w-4 mr-1" />
                  Clear
                </button>
              )}
              <button
                onClick={() => setShowFilters(!showFilters)}
                className={`inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg transition-all duration-200 ${
                  showFilters
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                }`}
              >
                <FunnelIcon className="h-4 w-4 mr-2" />
                Filters
                {hasActiveFilters && (
                  <span className="ml-2 px-1.5 py-0.5 text-xs bg-white/20 rounded-full">
                    {[filters.stage, filters.source, filters.priority, filters.entityType, filters.category].filter(Boolean).length}
                  </span>
                )}
                <ChevronDownIcon className={`h-4 w-4 ml-2 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>

          {showFilters && (
            <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Category</label>
                <select
                  value={filters.category}
                  onChange={(e) => { setFilters(prev => ({ ...prev, category: e.target.value })); setPagination(p => ({ ...p, page: 1 })); }}
                  className="input"
                >
                  <option value="">All categories</option>
                  {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  <option value="uncategorized">Needs categorization</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Stage</label>
                <select
                  value={filters.stage}
                  onChange={(e) => setFilters(prev => ({ ...prev, stage: e.target.value }))}
                  className="input"
                >
                  <option value="">All Stages</option>
                  <option value="new">New</option>
                  <option value="qualified">Qualified</option>
                  <option value="proposal">Proposal</option>
                  <option value="negotiation">Negotiation</option>
                  <option value="won">Won</option>
                  <option value="lost">Lost</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Source</label>
                <select
                  value={filters.source}
                  onChange={(e) => setFilters(prev => ({ ...prev, source: e.target.value }))}
                  className="input"
                >
                  <option value="">All Sources</option>
                  <option value="website">Website</option>
                  <option value="referral">Referral</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="cold_call">Cold Call</option>
                  <option value="conference">Conference</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Priority</label>
                <select
                  value={filters.priority}
                  onChange={(e) => setFilters(prev => ({ ...prev, priority: e.target.value }))}
                  className="input"
                >
                  <option value="">All Priorities</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-900/20 px-4 py-3 text-sm">
          <span className="font-medium text-gray-900 dark:text-white">{selectedIds.length} selected</span>
          <label className="flex items-center gap-2 text-gray-700 dark:text-gray-300">
            Assign category
            <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)} className="input !w-auto !py-1.5 text-sm" aria-label="Category to assign">
              <option value="">Choose…</option>
              {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <button
            type="button"
            disabled={!bulkCategory || bulkSaving}
            onClick={async () => {
              setBulkSaving(true);
              try {
                const res = await leadAPI.bulkCategory({ ids: selectedIds, category: bulkCategory });
                toast.success(`Category set on ${res.data.data.modified} ${res.data.data.modified === 1 ? 'lead' : 'leads'}`);
                setSelectedIds([]);
                setBulkCategory('');
                fetchLeads();
                refreshCounts();
              } catch (err) {
                toast.error(err.response?.data?.message || 'Could not assign the category');
              } finally {
                setBulkSaving(false);
              }
            }}
            className="px-3 py-1.5 text-sm font-medium rounded-lg bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50"
          >
            {bulkSaving ? 'Saving…' : 'Apply'}
          </button>
          <button type="button" onClick={() => setSelectedIds([])} className="text-gray-600 dark:text-gray-300 hover:underline">Clear selection</button>
        </div>
      )}

      {/* Leads Table */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-800/50">
              <tr>
                <th className="pl-6 pr-2 py-4 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all leads on this page"
                    checked={leads.length > 0 && leads.every((l) => selectedIds.includes(l._id))}
                    onChange={(e) => setSelectedIds(e.target.checked ? [...new Set([...selectedIds, ...leads.map((l) => l._id)])] : selectedIds.filter((x) => !leads.some((l) => l._id === x)))}
                    className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                  />
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Lead</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Category</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Company</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Stage</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Priority</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Score</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Assigned To</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Created</th>
                {isSuperAdmin && <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>}
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-100 dark:divide-gray-800">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center">
                      <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mb-3"></div>
                      <p className="text-gray-500 dark:text-gray-400">Loading leads...</p>
                    </div>
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center">
                      <UserGroupIcon className="h-12 w-12 text-gray-300 dark:text-gray-600 mb-3" />
                      <p className="text-gray-900 dark:text-white font-medium mb-1">No leads found</p>
                      <p className="text-gray-500 dark:text-gray-400 text-sm mb-4">Get started by adding your first lead</p>
                      <button
                        onClick={() => setShowModal(true)}
                        className="inline-flex items-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors"
                      >
                        <PlusIcon className="h-4 w-4 mr-2" />
                        Add Lead
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                leads.map((lead) => (
                  <tr
                    key={lead._id}
                    onClick={() => navigate(`/leads/${lead._id}`)}
                    className="hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors"
                  >
                    <td className="pl-6 pr-2 py-4" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.fullName}`}
                        checked={selectedIds.includes(lead._id)}
                        onChange={(e) => setSelectedIds((prev) => (e.target.checked ? [...prev, lead._id] : prev.filter((x) => x !== lead._id)))}
                        className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                      />
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center">
                        <div className={`h-10 w-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                          lead.entityType === 'company' ? 'bg-gradient-to-br from-indigo-500 to-indigo-700' : 'bg-gradient-to-br from-primary-500 to-primary-700'
                        }`}>
                          {lead.entityType === 'company' ? (
                            <BuildingOffice2Icon className="h-5 w-5 text-white" aria-hidden="true" />
                          ) : (
                            <span className="text-sm font-medium text-white">
                              {lead.firstName?.[0]}{lead.lastName?.[0]}
                            </span>
                          )}
                        </div>
                        <div className="ml-3 min-w-0">
                          <p className="font-medium text-gray-900 dark:text-white truncate max-w-[16rem]">{lead.fullName}</p>
                          <p className="text-sm text-gray-500 dark:text-gray-400 break-words">{lead.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4"><CategoryBadge value={lead.category} /></td>
                    <td className="px-6 py-4">
                      {lead.entityType === 'company' ? (
                        <EntityBadge type="company" />
                      ) : (
                        <p className="text-gray-900 dark:text-white">{lead.company}</p>
                      )}
                      {lead.jobTitle && (
                        <p className="text-sm text-gray-500 dark:text-gray-400">{lead.jobTitle}</p>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <StatusBadge status={lead.stage} />
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${getPriorityColor(lead.priority)}`}>
                        {lead.priority}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center">
                        <div className="w-20 h-2 bg-gray-200 dark:bg-gray-700 rounded-full mr-3">
                          <div
                            className={`h-2 rounded-full transition-all ${
                              lead.score >= 70 ? 'bg-green-500' :
                              lead.score >= 40 ? 'bg-yellow-500' : 'bg-red-500'
                            }`}
                            style={{ width: `${lead.score}%` }}
                          />
                        </div>
                        <span className={`text-sm font-semibold px-2 py-0.5 rounded ${getScoreColor(lead.score)}`}>
                          {lead.score}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {lead.assignedTo ? (
                        <div className="flex items-center">
                          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center mr-2">
                            <span className="text-xs font-medium text-white">
                              {lead.assignedTo.firstName?.[0]}{lead.assignedTo.lastName?.[0]}
                            </span>
                          </div>
                          <span className="text-sm text-gray-900 dark:text-white">{lead.assignedTo.firstName}</span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
                          Unassigned
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm text-gray-900 dark:text-white">{formatDate(lead.createdAt, 'MMM d, yyyy')}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{formatDate(lead.createdAt, 'h:mm a')}</p>
                    </td>
                    {isSuperAdmin && (
                      <td className="px-6 py-4">
                        <button
                          onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete "${lead.fullName}"?`)) { leadAPI.delete(lead._id).then(() => { toast.success('Lead deleted'); fetchLeads(); refreshCounts(); }).catch(() => toast.error('Failed to delete')); } }}
                          className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                          title="Delete lead"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Showing <span className="font-medium">{((pagination.page - 1) * pagination.limit) + 1}</span> to{' '}
              <span className="font-medium">{Math.min(pagination.page * pagination.limit, pagination.total)}</span> of{' '}
              <span className="font-medium">{pagination.total}</span> leads
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
                disabled={pagination.page === 1}
                className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Previous
              </button>
              <span className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
                disabled={pagination.page === pagination.totalPages}
                className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </Card>

      </>
      )}

      {/* Create Lead Modal */}
      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title="Add New Lead" size="lg">
        <form onSubmit={handleCreateLead} className="space-y-4">
          <div>
            <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">This lead is a</span>
            <EntityTypeSwitch value={formData.entityType} onChange={(v) => setFormData((prev) => ({ ...prev, entityType: v }))} label="Lead is an individual or a company" />
            {formData.entityType === 'company' && (
              <p className="mt-1 text-xs text-gray-500">A company lead is just the organisation — no contact person needed. Email goes to the address below.</p>
            )}
          </div>
          <CategoryRadio value={formData.category} onChange={(v) => { setFormData((prev) => ({ ...prev, category: v })); setFormErrors({}); }} error={formErrors.category} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {formData.entityType !== 'company' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">First Name *</label>
                  <input type="text" name="firstName" value={formData.firstName} onChange={handleInputChange} className="input" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Last Name *</label>
                  <input type="text" name="lastName" value={formData.lastName} onChange={handleInputChange} className="input" required />
                </div>
              </>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email *</label>
              <input type="email" name="email" value={formData.email} onChange={handleInputChange} className="input" required />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Phone</label>
              <input type="text" name="phone" value={formData.phone} onChange={handleInputChange} className="input" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{formData.entityType === 'company' ? 'Company name *' : 'Company *'}</label>
              <input type="text" name="company" value={formData.company} onChange={handleInputChange} className="input" required />
            </div>
            {formData.entityType !== 'company' && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Job Title</label>
                <input type="text" name="jobTitle" value={formData.jobTitle} onChange={handleInputChange} className="input" />
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Source</label>
              <select name="source" value={formData.source} onChange={handleInputChange} className="input">
                <option value="website">Website</option>
                <option value="referral">Referral</option>
                <option value="linkedin">LinkedIn</option>
                <option value="cold_call">Cold Call</option>
                <option value="conference">Conference</option>
                <option value="advertisement">Advertisement</option>
                <option value="partner">Partner</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Priority</label>
              <select name="priority" value={formData.priority} onChange={handleInputChange} className="input">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Assign To</label>
              <select name="assignedTo" value={formData.assignedTo} onChange={handleInputChange} className="input">
                <option value="">Select Team Member</option>
                {salesReps.map((rep) => (
                  <option key={rep._id} value={rep._id}>
                    {rep.firstName} {rep.lastName} ({rep.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Services Interested</label>
            <div className="flex flex-wrap gap-2">
              {services.map((service) => (
                <button
                  key={service._id}
                  type="button"
                  onClick={() => handleServiceToggle(service._id)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all duration-200 ${
                    formData.servicesInterested.includes(service._id)
                      ? 'bg-primary-600 text-white shadow-sm'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                  }`}
                >
                  {service.name}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
            >
              Create Lead
            </button>
          </div>
        </form>
      </Modal>
      <ImportLeadsModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onComplete={fetchLeads}
      />
      <ImportInvestorsModal
        isOpen={showInvestorImport}
        onClose={() => setShowInvestorImport(false)}
        onComplete={() => { setInvestorReloadKey((n) => n + 1); refreshCounts(); }}
      />
    </div>
  );
};

export default Leads;
