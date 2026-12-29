import React, { useEffect, useState } from 'react';
import { Card } from '../common/Card';
import { Pagination } from '../common/Table';
import { attendanceAPI } from '../../services/api';
import { formatKey, personName } from '../leaves/leaveUtils';
import { formatTime, punchResult, requestError } from './attendanceUtils';

// The check-ins and check-outs of a period (`from` to `to`) that could not be verified, with the person's explanation. To read, not to decide:
// a wrong time is changed by a correction request.
const FlaggedPunches = ({ from, to, note = '', emptyText }) => {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ flags: null, pagination: null, loading: true, error: null });

  useEffect(() => { setPage(1); }, [from, to]);
  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    attendanceAPI.getFlags({ from, to, page })
      .then((res) => { if (current) setState({ ...res.data.data, loading: false, error: null }); })
      .catch((e) => { if (current) setState({ flags: null, pagination: null, loading: false, error: requestError(e, 'Could not load the unverified check-ins') }); });
    return () => { current = false; };
  }, [from, to, page, retry]);

  const { flags, pagination, loading, error } = state;
  return (
    <section className="space-y-3" aria-labelledby="flags-title">
      <div>
        <h2 id="flags-title" className="text-sm font-semibold text-gray-900 dark:text-white">Unverified check-ins and check-outs{pagination ? ` (${pagination.total})` : ''}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400">Saved, but not confirmed at the office. Poor indoor GPS is a common reason.</p>
        {note && <p className="text-xs text-gray-700 dark:text-gray-300">{note}</p>}
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
      {!error && (
        <Card className={`!rounded-md transition-opacity ${loading && flags ? 'opacity-60' : ''}`}>
          {!flags?.length ? <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400" role="status">{loading ? 'Loading…' : emptyText}</p> : (
            <ul className="divide-y divide-gray-200 dark:divide-white/10">
              {flags.map((f) => (
                <li key={f.id} className="flex flex-col gap-1 p-4 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 dark:text-white">{personName(f.user)}</p>
                    <p className="text-gray-600 dark:text-gray-400">{formatKey(f.date)} · {f.kind === 'checkIn' ? 'In' : 'Out'} {formatTime(f.punch.at)}</p>
                  </div>
                  <div className="min-w-0 sm:max-w-[60%] sm:text-right">
                    <p className="text-amber-700 dark:text-amber-300">{punchResult(f.punch, f.mode)}</p>
                    <p className="break-words text-gray-600 dark:text-gray-400">{f.punch.note ? `“${f.punch.note}”` : 'No note'}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {pagination && pagination.pages > 1 && <Pagination currentPage={page} totalPages={pagination.pages} totalItems={pagination.total} itemsPerPage={pagination.limit} onPageChange={setPage} />}
        </Card>
      )}
    </section>
  );
};

export default FlaggedPunches;
