import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  PlusIcon, MagnifyingGlassIcon, BanknotesIcon, TrashIcon, EnvelopeIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card } from '../common/Card';
import Modal from '../common/Modal';
import EntityTypeSwitch, { EntityBadge } from './EntityTypeSwitch';
import EmailActivity from '../common/EmailActivity';
import { investorAPI, userAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../utils/dateUtils';

export const INVESTOR_TYPES = {
  angel: 'Angel', venture_capital: 'Venture capital', private_equity: 'Private equity',
  family_office: 'Family office', corporate: 'Corporate', other: 'Other',
};
export const INVESTOR_STATUSES = {
  prospect: 'Prospect', contacted: 'Contacted', interested: 'Interested', committed: 'Committed', passed: 'Passed',
};
const STATUS_CLASSES = {
  prospect: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
  contacted: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  interested: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  committed: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  passed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
};

const emptyForm = {
  entityType: 'individual', firstName: '', lastName: '', company: '', jobTitle: '', email: '', phone: '', website: '',
  investorType: 'other', status: 'prospect', investmentFocus: '', ticketMin: '', ticketMax: '', source: '', notes: '', assignedTo: '',
};

const labelCls = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

// Module-level (not defined inside the panel) so inputs keep focus while typing.
const Field = ({ name, label, error, children }) => (
  <div>
    <label htmlFor={`inv-${name}`} className={labelCls}>{label}</label>
    {children}
    {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
  </div>
);

const money = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString());
const ticketText = (t) => {
  if (!t || (t.min == null && t.max == null)) return '—';
  const cur = t.currency || 'USD';
  if (t.min != null && t.max != null) return `${cur} ${money(t.min)} – ${money(t.max)}`;
  return `${cur} ${money(t.min ?? t.max)}${t.min != null ? '+' : ' max'}`;
};

// The Investors tab of Leads and Investors: list, filters, and a create/edit modal.
const InvestorsPanel = ({ canCreate, canEdit, canDelete, createRequest, reloadKey, onChanged }) => {
  const { isAdmin } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useState({ entityType: '', status: '', investorType: '' });
  const [modal, setModal] = useState({ open: false, investor: null });
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [team, setTeam] = useState([]);
  const lastCreateRequest = useRef(createRequest);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => { setPagination((p) => ({ ...p, page: 1 })); }, [debounced, filters]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(false);
      const res = await investorAPI.getAll({ page: pagination.page, limit: pagination.limit, search: debounced, ...filters });
      setItems(res.data.data);
      setPagination((p) => ({ ...p, ...res.data.pagination }));
    } catch (e) {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, debounced, filters]);

  useEffect(() => { load(); }, [load]);

  // The page bumps reloadKey after a CSV import
  const lastReloadKey = useRef(reloadKey);
  useEffect(() => {
    if (reloadKey !== lastReloadKey.current) { lastReloadKey.current = reloadKey; load(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  useEffect(() => {
    if (isAdmin) userAPI.getAssignable().then((r) => setTeam(r.data.data || [])).catch(() => {});
  }, [isAdmin]);

  // The page-level "Add Investor" button bumps createRequest
  useEffect(() => {
    if (createRequest !== lastCreateRequest.current) {
      lastCreateRequest.current = createRequest;
      openCreate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequest]);

  const openCreate = () => { setForm(emptyForm); setErrors({}); setModal({ open: true, investor: null }); };
  const openEdit = (inv) => {
    setForm({
      entityType: inv.entityType || 'individual', firstName: inv.firstName || '', lastName: inv.lastName || '',
      company: inv.company || '', jobTitle: inv.jobTitle || '', email: inv.email || '', phone: inv.phone || '',
      website: inv.website || '', investorType: inv.investorType || 'other', status: inv.status || 'prospect',
      investmentFocus: inv.investmentFocus || '', ticketMin: inv.ticketSize?.min ?? '', ticketMax: inv.ticketSize?.max ?? '',
      source: inv.source || '', notes: inv.notes || '', assignedTo: inv.assignedTo?._id || '',
    });
    setErrors({});
    setModal({ open: true, investor: inv });
  };

  const set = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  const isCompany = form.entityType === 'company';
  const editing = !!modal.investor;
  const readOnly = editing ? !canEdit : !canCreate;

  const validate = () => {
    const e = {};
    if (!form.email.trim()) e.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = 'Enter a valid email address';
    if (isCompany) { if (!form.company.trim()) e.company = 'Company name is required'; }
    else {
      if (!form.firstName.trim()) e.firstName = 'First name is required';
      if (!form.lastName.trim()) e.lastName = 'Last name is required';
    }
    if (form.ticketMin !== '' && form.ticketMax !== '' && Number(form.ticketMin) > Number(form.ticketMax)) {
      e.ticket = 'Minimum must not exceed maximum';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const save = async (ev) => {
    ev.preventDefault();
    if (!validate()) return;
    const body = {
      email: form.email.trim(), phone: form.phone, website: form.website, investorType: form.investorType, status: form.status,
      investmentFocus: form.investmentFocus, source: form.source, notes: form.notes,
      ticketSize: { min: form.ticketMin === '' ? undefined : Number(form.ticketMin), max: form.ticketMax === '' ? undefined : Number(form.ticketMax), currency: 'USD' },
      ...(isCompany
        ? { company: form.company.trim() }
        : { firstName: form.firstName.trim(), lastName: form.lastName.trim(), company: form.company.trim() || undefined, jobTitle: form.jobTitle }),
      ...(isAdmin ? { assignedTo: form.assignedTo || null } : {}),
    };
    if (!editing) body.entityType = form.entityType;
    setSaving(true);
    try {
      if (editing) await investorAPI.update(modal.investor._id, body);
      else await investorAPI.create(body);
      toast.success(editing ? 'Investor updated' : 'Investor added');
      setModal({ open: false, investor: null });
      load();
      onChanged && onChanged();
    } catch (err) {
      const fieldErrors = {};
      (err.response?.data?.errors || []).forEach((x) => { fieldErrors[x.field] = x.message; });
      if (Object.keys(fieldErrors).length) setErrors(fieldErrors);
      else toast.error(err.response?.data?.message || 'Could not save the investor');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const inv = modal.investor;
    if (!inv || !window.confirm(`Delete "${inv.fullName}"?`)) return;
    try {
      await investorAPI.delete(inv._id);
      toast.success('Investor deleted');
      setModal({ open: false, investor: null });
      load();
      onChanged && onChanged();
    } catch (e) {
      toast.error('Failed to delete');
    }
  };

  const hasFilters = filters.entityType || filters.status || filters.investorType || debounced;

  return (
    <div className="space-y-4">
      <Card>
        <div className="p-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[14rem] max-w-md">
            <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input
              type="search" value={search} onChange={(e) => setSearch(e.target.value)} className="input pl-10"
              placeholder="Search by name, email or company…" aria-label="Search investors"
            />
          </div>
          <EntityTypeSwitch allowAll value={filters.entityType} onChange={(v) => setFilters((f) => ({ ...f, entityType: v }))} label="Show" />
          <select aria-label="Status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} className="input !w-auto">
            <option value="">All statuses</option>
            {Object.entries(INVESTOR_STATUSES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select aria-label="Investor type" value={filters.investorType} onChange={(e) => setFilters((f) => ({ ...f, investorType: e.target.value }))} className="input !w-auto">
            <option value="">All investor types</option>
            {Object.entries(INVESTOR_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-800/50">
              <tr>
                {['Investor', 'Email', 'Type', 'Status', 'Ticket size', 'Added'].map((h) => (
                  <th key={h} className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-100 dark:divide-gray-800">
              {loading ? (
                <tr><td colSpan={6} className="px-6 py-16 text-center">
                  <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mx-auto mb-3" />
                  <p className="text-gray-500 dark:text-gray-400">Loading investors…</p>
                </td></tr>
              ) : error ? (
                <tr><td colSpan={6} className="px-6 py-16 text-center" role="alert">
                  <p className="text-gray-900 dark:text-white font-medium mb-2">Couldn't load investors</p>
                  <button type="button" onClick={load} className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg">Try again</button>
                </td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="px-6 py-16 text-center">
                  <BanknotesIcon className="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" aria-hidden="true" />
                  <p className="text-gray-900 dark:text-white font-medium mb-1">{hasFilters ? 'No investors match your search' : 'No investors yet'}</p>
                  <p className="text-gray-500 dark:text-gray-400 text-sm mb-4">{hasFilters ? 'Try a different search or clear the filters.' : 'Add investors to keep them in the same place as your leads and include them in broadcasts.'}</p>
                  {canCreate && !hasFilters && (
                    <button type="button" onClick={openCreate} className="inline-flex items-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg">
                      <PlusIcon className="h-4 w-4 mr-2" />Add Investor
                    </button>
                  )}
                </td></tr>
              ) : items.map((inv) => (
                <tr key={inv._id} onClick={() => openEdit(inv)} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors">
                  <td className="px-6 py-4 max-w-xs">
                    <p className="font-medium text-gray-900 dark:text-white truncate">{inv.fullName}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <EntityBadge type={inv.entityType} />
                      {inv.entityType !== 'company' && inv.company && <span className="text-sm text-gray-500 dark:text-gray-400 truncate">{inv.company}</span>}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300 min-w-[12rem] break-words">{inv.email}</td>
                  <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300">{INVESTOR_TYPES[inv.investorType] || '—'}</td>
                  <td className="px-6 py-4"><span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${STATUS_CLASSES[inv.status] || STATUS_CLASSES.prospect}`}>{INVESTOR_STATUSES[inv.status] || inv.status}</span></td>
                  <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">{ticketText(inv.ticketSize)}</td>
                  <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">{formatDate(inv.createdAt, 'MMM d, yyyy')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pagination.totalPages > 1 && (
          <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <p className="text-sm text-gray-500 dark:text-gray-400">{pagination.total} investors · page {pagination.page} of {pagination.totalPages}</p>
            <div className="flex gap-2">
              <button type="button" disabled={pagination.page === 1} onClick={() => setPagination((p) => ({ ...p, page: p.page - 1 }))} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg disabled:opacity-50">Previous</button>
              <button type="button" disabled={pagination.page === pagination.totalPages} onClick={() => setPagination((p) => ({ ...p, page: p.page + 1 }))} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg disabled:opacity-50">Next</button>
            </div>
          </div>
        )}
      </Card>

      <Modal isOpen={modal.open} onClose={() => !saving && setModal({ open: false, investor: null })} title={editing ? (modal.investor.fullName || 'Investor') : 'Add Investor'} size="lg">
        <form onSubmit={save} className="space-y-4" noValidate>
          <div>
            <span className={labelCls}>This investor is a</span>
            <EntityTypeSwitch value={form.entityType} onChange={(v) => setForm((f) => ({ ...f, entityType: v }))} disabled={editing} label="Investor is an individual or a company" />
            {editing && <p className="mt-1 text-xs text-gray-500">The type can't be changed after an investor is created.</p>}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {isCompany ? (
              <div className="md:col-span-2">
                <Field name="company" label="Company name *" error={errors.company}>
                  <input id="inv-company" name="company" value={form.company} onChange={set} className="input" disabled={readOnly} />
                </Field>
              </div>
            ) : (
              <>
                <Field name="firstName" label="First name *" error={errors.firstName}><input id="inv-firstName" name="firstName" value={form.firstName} onChange={set} className="input" disabled={readOnly} /></Field>
                <Field name="lastName" label="Last name *" error={errors.lastName}><input id="inv-lastName" name="lastName" value={form.lastName} onChange={set} className="input" disabled={readOnly} /></Field>
                <Field name="company" label="Firm / company"><input id="inv-company" name="company" value={form.company} onChange={set} className="input" disabled={readOnly} /></Field>
                <Field name="jobTitle" label="Job title"><input id="inv-jobTitle" name="jobTitle" value={form.jobTitle} onChange={set} className="input" disabled={readOnly} /></Field>
              </>
            )}
            <Field name="email" label={isCompany ? 'Email * (broadcasts are sent here)' : 'Email *'} error={errors.email}>
              <input id="inv-email" name="email" type="email" value={form.email} onChange={set} className="input" disabled={readOnly} />
            </Field>
            <Field name="phone" label="Phone"><input id="inv-phone" name="phone" value={form.phone} onChange={set} className="input" disabled={readOnly} /></Field>
            <Field name="investorType" label="Investor type">
              <select id="inv-investorType" name="investorType" value={form.investorType} onChange={set} className="input" disabled={readOnly}>
                {Object.entries(INVESTOR_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field name="status" label="Status">
              <select id="inv-status" name="status" value={form.status} onChange={set} className="input" disabled={readOnly}>
                {Object.entries(INVESTOR_STATUSES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field name="ticketMin" label="Ticket size min (USD)" error={errors.ticket}><input id="inv-ticketMin" name="ticketMin" type="number" min="0" value={form.ticketMin} onChange={set} className="input" disabled={readOnly} /></Field>
            <Field name="ticketMax" label="Ticket size max (USD)"><input id="inv-ticketMax" name="ticketMax" type="number" min="0" value={form.ticketMax} onChange={set} className="input" disabled={readOnly} /></Field>
            <Field name="investmentFocus" label="Investment focus"><input id="inv-investmentFocus" name="investmentFocus" value={form.investmentFocus} onChange={set} className="input" placeholder="e.g. SaaS, seed stage" disabled={readOnly} /></Field>
            <Field name="website" label="Website"><input id="inv-website" name="website" value={form.website} onChange={set} className="input" disabled={readOnly} /></Field>
            {isAdmin && (
              <Field name="assignedTo" label="Relationship owner">
                <select id="inv-assignedTo" name="assignedTo" value={form.assignedTo} onChange={set} className="input" disabled={readOnly}>
                  <option value="">Unassigned</option>
                  {team.map((u) => <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>)}
                </select>
              </Field>
            )}
            <div className="md:col-span-2">
              <Field name="notes" label="Notes"><textarea id="inv-notes" name="notes" rows={3} value={form.notes} onChange={set} className="input" disabled={readOnly} /></Field>
            </div>
          </div>
          <div className="flex items-center justify-between pt-4 border-t border-gray-200 dark:border-gray-700">
            <div>
              {editing && canDelete && (
                <button type="button" onClick={remove} className="inline-flex items-center gap-1.5 text-sm text-red-600 hover:text-red-700"><TrashIcon className="h-4 w-4" />Delete</button>
              )}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => setModal({ open: false, investor: null })} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">{readOnly ? 'Close' : 'Cancel'}</button>
              {!readOnly && (
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:opacity-60">
                  {saving ? 'Saving…' : editing ? 'Save changes' : 'Add Investor'}
                </button>
              )}
            </div>
          </div>
          {editing && (
            <section aria-label="Email activity" className="pt-4 border-t border-gray-200 dark:border-gray-700">
              <h4 className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Email Activity</h4>
              <EmailActivity kind="investor" id={modal.investor._id} />
            </section>
          )}
          {editing && (
            <p className="text-xs text-gray-500 flex items-center gap-1"><EnvelopeIcon className="h-3.5 w-3.5" aria-hidden="true" />Broadcasts to this investor go to {form.email || 'the email above'}.</p>
          )}
        </form>
      </Modal>
    </div>
  );
};

export default InvestorsPanel;
