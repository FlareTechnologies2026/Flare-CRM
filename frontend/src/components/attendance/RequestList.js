import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card } from '../common/Card';
import Modal from '../common/Modal';
import { Pagination } from '../common/Table';
import StatusChip from '../leaves/StatusChip';
import { attendanceAPI } from '../../services/api';
import { formatKey, formatWhen, personName } from '../leaves/leaveUtils';
import { REQUEST_LABEL, formatTime, requestError } from './attendanceUtils';

const times = (r) => [r.checkInAt && `in ${formatTime(r.checkInAt)}`, r.checkOutAt && `out ${formatTime(r.checkOutAt)}`].filter(Boolean).join(', ');
const recorded = (r) => `Recorded now: ${r.recorded.checkInAt ? `in ${formatTime(r.recorded.checkInAt)}` : 'no check-in'}, ${r.recorded.checkOutAt ? `out ${formatTime(r.recorded.checkOutAt)}` : 'no check-out'}`;

const Summary = ({ r }) => (
  <>
    <p className="text-sm text-gray-900 dark:text-white"><span className="font-medium">{REQUEST_LABEL[r.type]}</span> · {formatKey(r.date)}{r.type === 'correction' && ` · ${times(r)}`}</p>
    {r.recorded && <p className="text-xs text-gray-500 dark:text-gray-400">{recorded(r)}</p>}
    <p className="whitespace-pre-wrap break-words text-sm text-gray-600 dark:text-gray-400">{r.reason}</p>
  </>
);

// Approve or reject. `review` is null (closed) or { request, status }.
const ReviewModal = ({ review, onClose, onDone }) => {
  const [shown, setShown] = useState(review); // keeps the wording while the dialog fades out
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (review) { setShown(review); setComment(''); setError(''); } }, [review]);
  if (!shown) return null;
  const reject = shown.status === 'Rejected';
  const ok = !reject || comment.trim().length >= 5;

  const submit = async (e) => {
    e.preventDefault();
    if (!ok || busy || !review) return;
    setBusy(true);
    setError('');
    try {
      await attendanceAPI.decideRequest(shown.request._id, { status: shown.status, comment: comment.trim() });
      toast.success(reject ? 'Request rejected' : 'Request approved');
      onClose();
      onDone();
    } catch (err) {
      setError(requestError(err, 'Could not save the decision'));
      if (err.response?.status === 409) onDone(); // it changed in the meantime: show the current state behind the dialog
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!review} onClose={busy ? () => {} : onClose} title={reject ? '✕ Reject this request' : '✓ Approve this request'} size="md">
      <form onSubmit={submit} className="sharp-controls space-y-4">
        <div className="space-y-1 rounded-2xl border border-white/80 bg-white/70 p-3 dark:border-white/[0.06] dark:bg-white/[0.04]">
          <p className="text-sm font-medium text-gray-900 dark:text-white">{personName(shown.request.user)}</p>
          <Summary r={shown.request} />
        </div>
        <div>
          <label htmlFor="request-comment" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{reject ? 'Reason for rejecting' : 'Comment (optional)'}</label>
          <textarea id="request-comment" rows={3} maxLength={500} className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{reject && 'At least 5 characters. '}The person receives this by email.</p>
        </div>
        {error && <p className="rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300" role="alert">{error}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Back</button>
          <button type="submit" className={`btn ${reject ? 'btn-danger' : 'btn-primary'}`} disabled={!ok || busy}>{busy ? 'Saving…' : reject ? 'Reject request' : 'Approve request'}</button>
        </div>
      </form>
    </Modal>
  );
};

// WFH and correction requests: your own (`mine`), or everyone's for the people who decide them.
const RequestList = ({ mine = false, status = '', refreshKey, onChanged, emptyText }) => {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ rows: [], pagination: null, loading: true, error: null });
  const [review, setReview] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  useEffect(() => { setPage(1); }, [status]);
  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getRequests({ page, ...(mine ? { mine: 1 } : {}), ...(status ? { status } : {}) })
      .then(({ data }) => {
        if (!current) return;
        if (page > data.pagination.pages) setPage(data.pagination.pages); // the last one on this page was just decided
        setState({ rows: data.data, pagination: data.pagination, loading: false, error: null });
      })
      .catch((e) => { if (current) setState({ rows: [], pagination: null, loading: false, error: requestError(e, 'Could not load the requests') }); });
    return () => { current = false; };
  }, [mine, status, page, refreshKey, reload]);

  const changed = () => { setReload((n) => n + 1); if (onChanged) onChanged(); };
  const cancel = async (r) => {
    setCancelling(r._id);
    try {
      await attendanceAPI.cancelRequest(r._id);
      toast.success('Request cancelled');
    } catch (e) {
      toast.error(requestError(e, 'Could not cancel the request'));
    } finally {
      setCancelling(null);
      changed();
    }
  };

  const { rows, pagination, loading, error } = state;
  return (
    <Card className={`!rounded-md ${loading && rows.length ? 'opacity-70' : ''}`}>
      {error && <p className="p-6 text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>Retry</button></p>}
      {!error && rows.length === 0 && <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400" role="status">{loading ? 'Loading requests…' : emptyText}</p>}
      <ul className="divide-y divide-gray-200 dark:divide-white/10">
        {rows.map((r) => (
          <li key={r._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              {!mine && <p className="text-sm font-medium text-gray-900 dark:text-white">{personName(r.user)}</p>}
              <Summary r={r} />
              {r.reviewedAt && (
                <p className="break-words text-xs text-gray-500 dark:text-gray-400">{r.status} by {personName(r.reviewedBy)}, {formatWhen(r.reviewedAt)}{r.reviewComment && `: “${r.reviewComment}”`}</p>
              )}
            </div>
            <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
              <StatusChip status={r.status} />
              {r.canReview && (
                <>
                  <button type="button" className="btn btn-secondary !px-2.5 !py-1 text-xs" onClick={() => setReview({ request: r, status: 'Rejected' })}><span aria-hidden="true">✕ </span>Reject</button>
                  <button type="button" className="btn btn-primary !px-2.5 !py-1 text-xs" onClick={() => setReview({ request: r, status: 'Approved' })}><span aria-hidden="true">✓ </span>Approve</button>
                </>
              )}
              {r.canCancel && mine && <button type="button" className="btn btn-secondary !px-2.5 !py-1 text-xs" disabled={cancelling === r._id} onClick={() => cancel(r)}>Cancel request</button>}
              {r.canCancel && !mine && <span className="text-xs text-gray-500 dark:text-gray-400">Yours: someone else decides it</span>}
            </div>
          </li>
        ))}
      </ul>
      {pagination && pagination.pages > 1 && <Pagination currentPage={page} totalPages={pagination.pages} totalItems={pagination.total} itemsPerPage={pagination.limit} onPageChange={setPage} />}
      <ReviewModal review={review} onClose={() => setReview(null)} onDone={changed} />
    </Card>
  );
};

export default RequestList;
