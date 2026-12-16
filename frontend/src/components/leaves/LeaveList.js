import React from 'react';
import { Card } from '../common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../common/Table';
import Badge from '../common/Badge';
import StatusChip from './StatusChip';
import { CATEGORY_LABEL, TYPE_LABEL, dayWord, formatRange, monthLabel, personName, waitingFor } from './leaveUtils';

const TypeTag = ({ type, category }) => (
  <>
    {type === 'longer'
      ? <Badge variant="purple" size="sm">Longer leave</Badge>
      : <span className="text-sm text-gray-700 dark:text-gray-300">{TYPE_LABEL[type]}</span>}
    {category && <span className="ml-1.5 text-xs text-gray-500 dark:text-gray-400">· {CATEGORY_LABEL[category]}</span>}
  </>
);

const Allowance = ({ a }) => (a ? <span className="block text-xs text-gray-500 dark:text-gray-400">{monthLabel(a.month)}: {a.remaining} of {a.allowance} left</span> : null);

// Requests as a table on wide screens and as cards on phones. `queue` adds waiting time and the applicant's allowance.
const LeaveList = ({ rows, pagination, loading, error, showApplicant, queue, emptyText, onOpen, onReview, onRetry, onPage }) => {
  const actions = (leave) => (leave.abilities?.canReview ? (
    <span className="flex gap-2">
      <button type="button" className="btn btn-secondary !py-1 !px-2.5 text-xs" onClick={(e) => { e.stopPropagation(); onReview(leave, 'Rejected'); }}><span aria-hidden="true">✕ </span>Reject</button>
      <button type="button" className="btn btn-primary !py-1 !px-2.5 text-xs" onClick={(e) => { e.stopPropagation(); onReview(leave, 'Approved'); }}><span aria-hidden="true">✓ </span>Approve</button>
    </span>
  ) : null);

  if (error) {
    return <Card className="!rounded-md"><p className="p-6 text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p></Card>;
  }
  if (loading && rows.length === 0) {
    return <Card className="!rounded-md"><div className="p-8 text-center" role="status"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto" /><span className="sr-only">Loading</span></div></Card>;
  }
  if (rows.length === 0) {
    return <Card className="!rounded-md"><p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">{emptyText}</p></Card>;
  }

  return (
    <Card className={`!rounded-md ${loading ? 'opacity-70' : ''}`}>
      <div className="hidden xl:block">
        <Table>
          <TableHead>
            <TableRow>
              {showApplicant && <TableHeader>Applicant</TableHeader>}
              <TableHeader>Type</TableHeader>
              <TableHeader>Dates</TableHeader>
              <TableHeader>Days</TableHeader>
              <TableHeader>{queue ? 'Waiting' : 'Reason'}</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader><span className="sr-only">Actions</span></TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((leave) => (
              <TableRow key={leave._id} onClick={() => onOpen(leave)}>
                {showApplicant && <TableCell><span className="font-medium">{personName(leave.user)}</span></TableCell>}
                <TableCell><TypeTag type={leave.leaveType} category={leave.category} /></TableCell>
                <TableCell>{formatRange(leave)}</TableCell>
                <TableCell>{leave.days}</TableCell>
                <TableCell className={`max-w-[260px] !whitespace-normal text-gray-600 dark:text-gray-400`}>
                  {queue ? <>{waitingFor(leave.createdAt)}<Allowance a={leave.applicantAllowance} /><span className="block truncate text-xs">{leave.reason}</span></> : <span className="line-clamp-2">{leave.reason}</span>}
                </TableCell>
                <TableCell><StatusChip status={leave.status} /></TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    {actions(leave)}
                    <button type="button" className="btn btn-ghost !py-1 !px-2 text-xs" onClick={(e) => { e.stopPropagation(); onOpen(leave); }} aria-label={`Open ${TYPE_LABEL[leave.leaveType]} request for ${formatRange(leave)}`}>Details</button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="xl:hidden divide-y divide-gray-200 dark:divide-gray-700">
        {rows.map((leave) => (
          <li key={leave._id} className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                {showApplicant && <p className="font-medium text-gray-900 dark:text-white">{personName(leave.user)}</p>}
                <p className="text-sm text-gray-900 dark:text-white">{formatRange(leave)} · {dayWord(leave.days)}</p>
                <div className="mt-0.5"><TypeTag type={leave.leaveType} category={leave.category} /></div>
              </div>
              <StatusChip status={leave.status} />
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-2">{leave.reason}</p>
            {queue && <p className="text-xs text-gray-500 dark:text-gray-400">Waiting {waitingFor(leave.createdAt)}<Allowance a={leave.applicantAllowance} /></p>}
            <div className="flex items-center gap-2 pt-1">
              {actions(leave)}
              <button type="button" className="btn btn-ghost !py-1 !px-2 text-xs" onClick={() => onOpen(leave)}>Details</button>
            </div>
          </li>
        ))}
      </ul>

      {pagination && pagination.totalPages > 1 && (
        <Pagination currentPage={pagination.page} totalPages={pagination.totalPages} totalItems={pagination.total} itemsPerPage={pagination.limit} onPageChange={onPage} />
      )}
    </Card>
  );
};

export default LeaveList;
