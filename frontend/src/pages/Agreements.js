import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { agreementAPI } from '../services/api';
import { Card, CardBody } from '../components/common/Card';
import Badge from '../components/common/Badge';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import GenerateAgreementModal, { LegalReviewBanner } from '../components/agreements/GenerateAgreementModal';
import ViewAgreementModal from '../components/agreements/ViewAgreementModal';
import VoidAgreementModal from '../components/agreements/VoidAgreementModal';
import CompanyProfilePanel from '../components/agreements/CompanyProfilePanel';
import FormatBadge from '../components/agreements/FormatBadge';
import { can, downloadBlob, errorMessage } from '../components/agreements/agreementUtils';

const PAGE_SIZE = 20;
const ARRANGEMENT = { 'one-time': 'One-time', recurring: 'Recurring', milestone: 'Milestones' };
const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || '-' : '-');
const day = (key) => { try { return format(new Date(`${key}T00:00:00`), 'd MMM yyyy'); } catch (e) { return key || '-'; } };

// Vendor agreements: generate one from a form with a live PDF preview, and keep a register of everything generated.
// The text of the agreement, its numbering and every rule live on the server; this page only shows them.
const Agreements = () => {
  const { user } = useAuth();
  const canCreate = can(user, 'agreements.create');
  const canVoid = can(user, 'agreements.delete');
  const isSuperadmin = user?.role === 'superadmin';

  const [config, setConfig] = useState(null);
  const [filters, setFilters] = useState({ search: '', status: '' });
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ rows: [], pagination: null, loading: true, error: null });
  const [generating, setGenerating] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [voiding, setVoiding] = useState(null);

  const loadConfig = useCallback(() => {
    agreementAPI.getConfig().then((res) => setConfig(res.data.data)).catch((e) => toast.error(errorMessage(e, 'Could not load the agreements settings')));
  }, []);

  const load = useCallback(() => {
    setList((l) => ({ ...l, loading: true, error: null }));
    const params = { page, limit: PAGE_SIZE };
    if (filters.search.trim()) params.search = filters.search.trim();
    if (filters.status) params.status = filters.status;
    agreementAPI.getAll(params)
      .then((res) => setList({ rows: res.data.data, pagination: res.data.pagination, loading: false, error: null }))
      .catch((e) => setList((l) => ({ ...l, loading: false, error: errorMessage(e, 'Could not load the agreements') })));
  }, [page, filters]);

  useEffect(loadConfig, [loadConfig]);
  useEffect(() => { const t = setTimeout(load, filters.search ? 300 : 0); return () => clearTimeout(t); }, [load, filters.search]);

  const setFilter = (key) => (e) => { setPage(1); setFilters({ ...filters, [key]: e.target.value }); };

  const download = async (a) => {
    try {
      const res = await agreementAPI.getPdf(a._id);
      downloadBlob(res.data, `${a.referenceNumber.replace(/\//g, '-')}.pdf`);
    } catch (e) {
      toast.error(errorMessage(e, 'Could not download the PDF'));
    }
  };

  const profileReady = !!config?.profile?.verified;
  const blockedReason = config && !profileReady
    ? (config.profile.exists ? 'The company details are not verified yet.' : 'The company details have not been set up yet.')
    : '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-medium text-gray-900 dark:text-white">Agreements</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">Vendor agreements generated as PDFs. Each one is saved here and cannot be edited, only replaced or voided.</p>
        </div>
        {canCreate && (
          <div className="text-right">
            <button type="button" className="btn btn-primary" onClick={() => setGenerating(true)} disabled={!config || !profileReady} aria-describedby={blockedReason ? 'generate-blocked' : undefined}>Generate Agreement</button>
            {blockedReason && (
              <p id="generate-blocked" className="mt-1 max-w-xs text-xs text-amber-700 dark:text-amber-400">
                {blockedReason} {isSuperadmin ? 'Open Company details below to enter and verify them.' : 'Ask a superadmin to set them up.'}
              </p>
            )}
          </div>
        )}
      </div>

      <LegalReviewBanner config={config} />
      {isSuperadmin && <CompanyProfilePanel onChanged={loadConfig} />}

      <Card>
        <CardBody className="!p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12rem]">
            <div>
              <label htmlFor="agr-search" className="label !mb-1 !text-xs">Search</label>
              <input id="agr-search" type="search" className="input !py-2 !text-sm" value={filters.search} onChange={setFilter('search')} placeholder="Vendor name or reference number" maxLength={100} />
            </div>
            <div>
              <label htmlFor="agr-status" className="label !mb-1 !text-xs">Status</label>
              <select id="agr-status" className="input !py-2 !text-sm" value={filters.status} onChange={setFilter('status')}>
                <option value="">All</option>
                <option value="generated">Generated</option>
                <option value="void">Void</option>
              </select>
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        {list.error && <p className="p-4 text-sm text-red-600 dark:text-red-400" role="alert">{list.error} <button type="button" className="underline" onClick={load}>Try again</button></p>}
        {!list.error && !list.loading && list.rows.length === 0 && (
          <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">{filters.search || filters.status ? 'No agreements match.' : 'No agreements yet. Generate the first one.'}</p>
        )}
        {(list.rows.length > 0 || list.loading) && !list.error && (
          <Table className={list.loading ? 'opacity-60' : ''}>
            <TableHead>
              <TableRow>
                <TableHeader>Reference</TableHeader><TableHeader>Vendor</TableHeader><TableHeader>Agreement date</TableHeader>
                <TableHeader>Amount</TableHeader><TableHeader>Payment</TableHeader><TableHeader>Status</TableHeader>
                <TableHeader>Created by</TableHeader><TableHeader>Created</TableHeader><TableHeader>Actions</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.rows.map((a) => (
                <TableRow key={a._id}>
                  <TableCell className="font-medium">{a.referenceNumber}{a.version > 1 && <span className="ml-1 text-xs text-gray-500">v{a.version}</span>}</TableCell>
                  <TableCell><span className="flex items-center gap-2"><span className="max-w-[14rem] truncate">{a.vendorName}</span><FormatBadge format={a.agreementFormat} /></span></TableCell>
                  <TableCell>{day(a.effectiveDate)}</TableCell>
                  <TableCell>{a.amountSummary}</TableCell>
                  <TableCell>{ARRANGEMENT[a.paymentArrangement] || a.paymentArrangement}</TableCell>
                  <TableCell>{a.status === 'void' ? <Badge variant="danger" size="sm">✕ Void</Badge> : <Badge variant="success" size="sm">✓ Generated</Badge>}</TableCell>
                  <TableCell>{personName(a.createdBy)}</TableCell>
                  <TableCell>{format(new Date(a.createdAt), 'd MMM yyyy, h:mm a')}</TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      <button type="button" className="text-sm font-medium text-primary-700 hover:underline dark:text-primary-300" onClick={() => setViewing(a)} aria-label={`View ${a.referenceNumber}`}>View</button>
                      <button type="button" className="text-sm font-medium text-primary-700 hover:underline dark:text-primary-300" onClick={() => download(a)} aria-label={`Download ${a.referenceNumber}`}>Download</button>
                      {canVoid && a.status !== 'void' && <button type="button" className="text-sm font-medium text-red-700 hover:underline dark:text-red-400" onClick={() => setVoiding(a)} aria-label={`Void ${a.referenceNumber}`}>Void</button>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {list.pagination && list.pagination.pages > 1 && (
          <Pagination currentPage={page} totalPages={list.pagination.pages} onPageChange={setPage} totalItems={list.pagination.total} itemsPerPage={PAGE_SIZE} />
        )}
      </Card>

      {canCreate && <GenerateAgreementModal isOpen={generating} onClose={() => setGenerating(false)} onCreated={() => { setPage(1); load(); }} config={config} canEditProfile={isSuperadmin} />}
      <ViewAgreementModal agreement={viewing} onClose={() => setViewing(null)} />
      <VoidAgreementModal agreement={voiding} onClose={() => setVoiding(null)} onVoided={() => { setVoiding(null); load(); }} />
    </div>
  );
};

export default Agreements;
