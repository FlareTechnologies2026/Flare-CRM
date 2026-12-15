import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { leaveAPI } from '../services/api';
import LeaveSummary from '../components/leaves/LeaveSummary';
import HolidayCalendar from '../components/leaves/HolidayCalendar';
import LeaveList from '../components/leaves/LeaveList';
import LeaveDetailModal from '../components/leaves/LeaveDetailModal';
import ApplyLeaveModal from '../components/leaves/ApplyLeaveModal';
import ReviewDialog from '../components/leaves/ReviewDialog';
import PolicyPanel from '../components/leaves/PolicyPanel';
import NotificationProblems from '../components/leaves/NotificationProblems';
import ConfirmModal from '../components/expenses/ConfirmModal';
import UnderlineTabs from '../components/ui/UnderlineTabs';
import { RULES, STATUS, can, errorMessage, todayKey } from '../components/leaves/leaveUtils';

const PAGE_SIZE = 20;
const emptyFilters = { status: '', leaveType: '', search: '', from: '', to: '' };

// Leave: employees apply and follow their requests; reviewers work the "Needs review" queue. The rules, day counts and
// permissions all come from the server; this page only shows them.
const Leave = () => {
  const { user } = useAuth();
  const manage = can(user, 'leaves.manage');
  const isSuperadmin = user?.role === 'superadmin';
  const canCreate = can(user, 'leaves.create');
  const myId = user?._id || user?.id;

  const [tab, setTab] = useState(manage ? 'review' : 'mine');
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ rows: [], pagination: null, loading: true, error: null });
  const [summary, setSummary] = useState({ data: null, loading: true, error: null });
  const [policy, setPolicy] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // The calendar's month also drives the balance box; `past` holds the data of any month other than the current one
  const [month, setMonth] = useState(() => todayKey().slice(0, 7));
  const [monthData, setMonthData] = useState({ month: null, balance: null, rows: [], loading: false, error: null });

  const [applyType, setApplyType] = useState(null);
  const [detail, setDetail] = useState(null);
  const [review, setReview] = useState({ leave: null, mode: null, busy: false, error: '' });
  const [confirm, setConfirm] = useState({ kind: null, leave: null, busy: false });

  const changed = useCallback(() => setRefreshKey((n) => n + 1), []);

  const loadSummary = useCallback(async () => {
    setSummary((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await leaveAPI.getSummary();
      setSummary({ data: res.data.data, loading: false, error: null });
    } catch (e) {
      setSummary({ data: null, loading: false, error: errorMessage(e, 'Could not load your leave summary') });
    }
  }, []);

  const loadPolicy = useCallback(() => {
    leaveAPI.getPolicy().then((res) => setPolicy(res.data.data)).catch(() => setPolicy(null));
  }, []);

  useEffect(() => { loadSummary(); loadPolicy(); }, [loadSummary, loadPolicy, refreshKey]);

  useEffect(() => {
    let current = true;
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    // The month already on screen stays until the new one has arrived, so the box never blanks in between
    setMonthData((d) => ({ ...d, loading: true, error: null }));
    Promise.all([
      leaveAPI.getBalance({ month }),
      leaveAPI.getAll({ ...(manage ? { user: myId } : {}), from: `${month}-01`, to: `${month}-${lastDay}`, limit: 50 })
    ])
      .then(([balance, list]) => { if (current) setMonthData({ month, balance: balance.data.data, rows: list.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setMonthData((d) => ({ ...d, loading: false, error: errorMessage(e, 'Could not load that month') })); });
    return () => { current = false; };
  }, [month, manage, myId, refreshKey]);

  const params = useMemo(() => {
    const p = { page, limit: PAGE_SIZE };
    if (tab === 'review') p.queue = 'needs_review';
    if (tab === 'mine' && manage) p.user = myId; // reviewers see everyone's by default; this tab is only their own
    if (tab !== 'review') {
      if (filters.status) p.status = filters.status;
      if (filters.leaveType) p.leaveType = filters.leaveType;
    }
    if (tab === 'all') {
      if (filters.search.trim()) p.search = filters.search.trim();
      if (filters.from) p.from = filters.from;
      if (filters.to) p.to = filters.to;
    }
    return p;
  }, [tab, page, filters, manage, myId]);

  useEffect(() => {
    if (tab === 'policy') return undefined;
    let current = true;
    setList((l) => ({ ...l, loading: true, error: null }));
    leaveAPI.getAll(params)
      .then((res) => { if (current) setList({ rows: res.data.data, pagination: res.data.pagination, loading: false, error: null }); })
      .catch((e) => { if (current) setList({ rows: [], pagination: null, loading: false, error: errorMessage(e, 'Could not load leave requests') }); });
    return () => { current = false; };
  }, [params, tab, refreshKey]);

  const switchTab = (id) => { setTab(id); setPage(1); setFilters(emptyFilters); };
  const setFilter = (key) => (e) => { setFilters((f) => ({ ...f, [key]: e.target.value })); setPage(1); };

  const tabs = [
    ...(manage ? [{ id: 'review', label: `Needs review${summary.data?.review ? ` (${summary.data.review.pending})` : ''}` }] : []),
    { id: 'mine', label: 'My requests' },
    ...(manage ? [{ id: 'all', label: 'All leave' }] : []),
    ...(isSuperadmin ? [{ id: 'policy', label: 'Policy' }] : [])
  ];

  // ---- actions ----------------------------------------------------------------------------------------------------
  const closeAll = () => { setDetail(null); setReview({ leave: null, mode: null, busy: false, error: '' }); setConfirm({ kind: null, leave: null, busy: false }); };

  const submitReview = async (comment) => {
    setReview((r) => ({ ...r, busy: true, error: '' }));
    try {
      await leaveAPI.updateStatus(review.leave._id, { status: review.mode, adminComments: comment });
      toast.success(review.mode === 'Approved' ? 'Leave approved' : 'Leave rejected');
      closeAll();
      changed();
    } catch (e) {
      setReview((r) => ({ ...r, busy: false, error: errorMessage(e, 'Could not save the decision') }));
      if (e.response?.status === 409) changed(); // someone else got there first: show the current state
    }
  };

  const runConfirm = async (reason) => {
    const { kind, leave } = confirm;
    setConfirm((c) => ({ ...c, busy: true }));
    try {
      if (kind === 'cancel') await leaveAPI.cancel(leave._id, { reason });
      if (kind === 'adminCancel') await leaveAPI.adminCancel(leave._id, { reason });
      if (kind === 'delete') await leaveAPI.remove(leave._id, { reason });
      toast.success(kind === 'delete' ? 'Record deleted' : 'Leave cancelled');
      closeAll();
      changed();
    } catch (e) {
      toast.error(errorMessage(e, 'That did not work'));
      setConfirm((c) => ({ ...c, busy: false }));
      if (e.response?.status === 409) { closeAll(); changed(); }
    }
  };

  const openReview = (leave, mode) => { setDetail(null); setReview({ leave, mode, busy: false, error: '' }); };
  const ask = (kind) => (leave) => { setDetail(null); setConfirm({ kind, leave, busy: false }); };

  // ---- view -------------------------------------------------------------------------------------------------------
  const filterBar = tab !== 'review' && tab !== 'policy' && (
    <div className="flex flex-wrap items-end gap-3">
      {tab === 'all' && (
        <div className="min-w-[12rem] flex-1">
          <label htmlFor="leave-search" className="sr-only">Employee or reason</label>
          <input id="leave-search" type="search" className="input !py-2 !text-sm" value={filters.search} onChange={setFilter('search')} placeholder="Search employee or reason" />
        </div>
      )}
      <div>
        <label htmlFor="leave-status" className="sr-only">Status</label>
        <select id="leave-status" className="input !py-2 !text-sm" value={filters.status} onChange={setFilter('status')}>
          <option value="">All statuses</option>
          {Object.keys(STATUS).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="leave-type" className="sr-only">Type</label>
        <select id="leave-type" className="input !py-2 !text-sm" value={filters.leaveType} onChange={setFilter('leaveType')}>
          <option value="">All types</option>
          <option value="monthly_paid">Regular leave</option>
          <option value="longer">Longer leave</option>
        </select>
      </div>
      {tab === 'all' && (
        <>
          <div>
            <label htmlFor="leave-from" className="sr-only">From</label>
            <input id="leave-from" title="From date" type="date" className="input !py-2 !text-sm" value={filters.from} onChange={setFilter('from')} />
          </div>
          <span aria-hidden="true" className="self-center text-sm text-gray-500 dark:text-gray-400">to</span>
          <div>
            <label htmlFor="leave-to" className="sr-only">To</label>
            <input id="leave-to" title="To date" type="date" className="input !py-2 !text-sm" min={filters.from || undefined} value={filters.to} onChange={setFilter('to')} />
          </div>
        </>
      )}
    </div>
  );

  const emptyText = tab === 'review'
    ? 'Nothing is waiting for your decision.'
    : tab === 'mine' ? 'You have no leave requests yet. Use the buttons above when you need leave.' : 'No leave requests match these filters.';

  return (
    <div className="sharp-controls space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">Leave</h1>
        {canCreate && (
          <div className="flex flex-wrap gap-6">
            <button type="button" onClick={() => setApplyType('monthly_paid')} className="btn btn-plain" title={RULES.regular(policy)}>Request regular leave</button>
            <button type="button" onClick={() => setApplyType('longer')} className="btn btn-plain" title={RULES.longer(policy)}>Apply for longer leave</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <LeaveSummary summary={summary.data} monthData={monthData} loading={summary.loading} error={summary.error} onRetry={loadSummary} />
        </div>
        <div className="xl:col-span-2"><HolidayCalendar month={month} onMonthChange={setMonth} /></div>
      </div>

      <div>
        <UnderlineTabs label="Leave sections" value={tab} onChange={switchTab} options={tabs.map((t) => ({ key: t.id, label: t.label }))}
          className="mb-4 max-w-full overflow-x-auto border-b border-gray-200 [scrollbar-width:none] dark:border-white/10" />

        <div role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label} className="space-y-4">
          {filterBar}
          {tab === 'policy'
            ? <PolicyPanel policy={policy} onSaved={changed} />
            : (
              <LeaveList
                rows={list.rows}
                pagination={list.pagination}
                loading={list.loading}
                error={list.error}
                showApplicant={tab !== 'mine'}
                queue={tab === 'review'}
                emptyText={emptyText}
                onOpen={setDetail}
                onReview={openReview}
                onRetry={changed}
                onPage={setPage}
              />
            )}
          {tab === 'review' && manage && <NotificationProblems isSuperadmin={isSuperadmin} refreshKey={refreshKey} />}
        </div>
      </div>

      <ApplyLeaveModal
        isOpen={!!applyType}
        leaveType={applyType || 'monthly_paid'}
        policy={policy}
        onClose={() => setApplyType(null)}
        onSwitchToLonger={() => setApplyType('longer')}
        onDone={() => { changed(); setTab('mine'); setPage(1); setFilters(emptyFilters); }}
      />

      <LeaveDetailModal
        leave={detail}
        showApplicant={tab !== 'mine'}
        onClose={() => setDetail(null)}
        onReview={openReview}
        onCancel={ask('cancel')}
        onAdminCancel={ask('adminCancel')}
        onDelete={ask('delete')}
      />

      <ReviewDialog
        isOpen={!!review.leave}
        leave={review.leave}
        mode={review.mode}
        busy={review.busy}
        error={review.error}
        onSubmit={submitReview}
        onClose={() => setReview({ leave: null, mode: null, busy: false, error: '' })}
      />

      <ConfirmModal
        isOpen={confirm.kind === 'cancel'}
        title="Cancel this request?"
        confirmLabel="Cancel request"
        busy={confirm.busy}
        reasonLabel="Reason (optional)"
        onConfirm={runConfirm}
        onClose={() => setConfirm({ kind: null, leave: null, busy: false })}
      >
        <p>The days are released and the people who need to know are told. This cannot be undone; you can submit a new request.</p>
      </ConfirmModal>
      <ConfirmModal
        isOpen={confirm.kind === 'adminCancel'}
        title="Cancel approved leave?"
        confirmLabel="Cancel leave"
        danger
        busy={confirm.busy}
        reasonLabel="Reason"
        reasonRequired
        onConfirm={runConfirm}
        onClose={() => setConfirm({ kind: null, leave: null, busy: false })}
      >
        <p>The approval stays on the record, but the leave is cancelled and the applicant is told. Use this only when the leave really cannot go ahead.</p>
      </ConfirmModal>
      <ConfirmModal
        isOpen={confirm.kind === 'delete'}
        title="Delete this record?"
        confirmLabel="Delete record"
        danger
        busy={confirm.busy}
        reasonLabel="Reason"
        reasonRequired
        onConfirm={runConfirm}
        onClose={() => setConfirm({ kind: null, leave: null, busy: false })}
      >
        <p>This hides the record from lists and balances, as if it had never been entered. It is not the same as rejecting or cancelling, and nobody is emailed. It is kept in the audit log.</p>
      </ConfirmModal>
    </div>
  );
};

export default Leave;
