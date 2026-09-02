import React, { useState, useEffect, useMemo } from 'react';
import { PlusIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import Modal from '../components/common/Modal';
import { leaveAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatDate } from '../utils/dateUtils';
import toast from 'react-hot-toast';

const countBusinessDays = (startDate, endDate) => {
  if (!startDate || !endDate) return 0;
  const start = new Date(startDate); start.setHours(0, 0, 0, 0);
  const end = new Date(endDate); end.setHours(0, 0, 0, 0);
  if (end < start) return 0;
  let count = 0;
  const cur = new Date(start);
  while (cur <= end) {
    if (cur.getDay() !== 0) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
};

const leaveTypeLabel = (type) => (type === 'monthly_paid' ? 'Monthly Paid' : 'Longer Leave');

const statusClasses = {
  Pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  Approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  Rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  Expired: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
};

const emptyForm = {
  leaveType: 'monthly_paid',
  startDate: '',
  endDate: '',
  reason: ''
};

const Leave = () => {
  const { user } = useAuth();
  const canManage = user?.role === 'superadmin' || (user?.permissions || []).includes('leaves.manage');

  const [leaves, setLeaves] = useState([]);
  const [balance, setBalance] = useState({ month: '', allowance: 2, usedApproved: 0, remaining: 2 });
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [counts, setCounts] = useState({ pending: 0, approved: 0, total: 0 });

  const [showApply, setShowApply] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);

  const [reviewLeave, setReviewLeave] = useState(null);
  const [reviewStatus, setReviewStatus] = useState('Approved');
  const [adminComments, setAdminComments] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [reviewBalance, setReviewBalance] = useState(null);
  const [detailLeave, setDetailLeave] = useState(null);

  const computedDays = useMemo(
    () => countBusinessDays(formData.startDate, formData.endDate),
    [formData.startDate, formData.endDate]
  );

  const exceedsPaidBalance =
    formData.leaveType === 'monthly_paid' && computedDays > 0 && computedDays > balance.remaining;

  useEffect(() => {
    fetchBalance();
  }, []);

  useEffect(() => {
    fetchLeaves();
    fetchCounts();
  }, [pagination.page, statusFilter, canManage]);

  const fetchBalance = async () => {
    try {
      const response = await leaveAPI.getBalance();
      setBalance(response.data.data);
    } catch (error) {
      console.error('Error fetching leave balance:', error);
    }
  };

  const fetchLeaves = async () => {
    try {
      setLoading(true);
      const params = {
        page: pagination.page,
        limit: pagination.limit,
        search,
        status: statusFilter
      };
      const response = await leaveAPI.getAll(params);
      setLeaves(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching leaves:', error);
      toast.error(error.response?.data?.message || 'Failed to load leave requests');
    } finally {
      setLoading(false);
    }
  };

  const fetchCounts = async () => {
    try {
      const [pendingRes, approvedRes, totalRes] = await Promise.all([
        leaveAPI.getAll({ status: 'Pending', limit: 1 }),
        leaveAPI.getAll({ status: 'Approved', limit: 1 }),
        leaveAPI.getAll({ limit: 1 })
      ]);
      setCounts({
        pending: pendingRes.data.pagination?.total || 0,
        approved: approvedRes.data.pagination?.total || 0,
        total: totalRes.data.pagination?.total || 0
      });
    } catch (error) {
      console.error('Error fetching leave counts:', error);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    setPagination(prev => ({ ...prev, page: 1 }));
    fetchLeaves();
    fetchCounts();
  };

  const handleApply = async (e) => {
    e.preventDefault();
    if (exceedsPaidBalance) return;
    setSubmitting(true);
    try {
      await leaveAPI.apply({
        leaveType: formData.leaveType,
        startDate: formData.startDate,
        endDate: formData.endDate,
        reason: formData.reason
      });
      toast.success('Leave request submitted');
      setShowApply(false);
      setFormData(emptyForm);
      await Promise.all([fetchLeaves(), fetchCounts(), fetchBalance()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to submit leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const openReview = async (leave, status) => {
    setReviewLeave(leave);
    setReviewStatus(status);
    setAdminComments('');
    setReviewBalance(null);
    if (leave.leaveType === 'monthly_paid' && leave.user?._id) {
      try {
        const response = await leaveAPI.getBalance({ userId: leave.user._id });
        setReviewBalance(response.data.data);
      } catch (error) {
        console.error('Error fetching applicant balance:', error);
      }
    }
  };

  const handleReview = async (e) => {
    e.preventDefault();
    if (!reviewLeave) return;
    setReviewing(true);
    try {
      await leaveAPI.updateStatus(reviewLeave._id, {
        status: reviewStatus,
        adminComments
      });
      toast.success(`Leave ${reviewStatus.toLowerCase()}`);
      setReviewLeave(null);
      await Promise.all([fetchLeaves(), fetchCounts(), fetchBalance()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update leave status');
    } finally {
      setReviewing(false);
    }
  };

  const applicantName = (leave) =>
    leave.user ? `${leave.user.firstName} ${leave.user.lastName}` : 'Unknown';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Leave</h2>
          <p className="text-gray-500 dark:text-gray-400">
            {canManage ? 'Review and manage leave requests' : 'Apply for leave and track your requests'}
          </p>
        </div>
        <button onClick={() => { setFormData(emptyForm); setShowApply(true); }} className="btn btn-primary mt-4 sm:mt-0">
          <PlusIcon className="h-5 w-5 mr-2" />
          Apply for leave
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {canManage ? (
          <>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Pending</p>
                <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{counts.pending}</p>
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Approved</p>
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{counts.approved}</p>
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Total</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{counts.total}</p>
              </CardBody>
            </Card>
          </>
        ) : (
          <>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Paid days left this month</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{balance.remaining}</p>
                <p className="text-xs text-gray-400 mt-1">of {balance.allowance} · {balance.month}</p>
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Pending</p>
                <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{counts.pending}</p>
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <p className="text-sm text-gray-500 dark:text-gray-400">Approved</p>
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{counts.approved}</p>
              </CardBody>
            </Card>
          </>
        )}
      </div>

      <Card>
        <CardBody>
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1 max-w-md">
              <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={canManage ? 'Search by applicant or type...' : 'Search requests...'}
                className="input pl-10"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPagination(prev => ({ ...prev, page: 1 })); }}
              className="input w-auto"
            >
              <option value="">All statuses</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
              <option value="Expired">Expired</option>
            </select>
            <button type="submit" className="btn btn-secondary">Search</button>
          </form>
        </CardBody>
      </Card>

      <Card>
        <Table>
          <TableHead>
            <TableRow>
              {canManage && <TableHeader>Applicant</TableHeader>}
              <TableHeader>Type</TableHeader>
              <TableHeader>Dates</TableHeader>
              <TableHeader>Days</TableHeader>
              <TableHeader>Reason</TableHeader>
              <TableHeader>Status</TableHeader>
              {canManage && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={canManage ? 7 : 5} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : leaves.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canManage ? 7 : 5} className="text-center py-8 text-gray-500">
                  No leave requests found. Click "Apply for leave" to get started.
                </TableCell>
              </TableRow>
            ) : (
              leaves.map((leave) => (
                <TableRow
                  key={leave._id}
                  onClick={() => setDetailLeave(leave)}
                  className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40"
                >
                  {canManage && (
                    <TableCell>
                      <p className="font-medium text-gray-900 dark:text-white">{applicantName(leave)}</p>
                      <p className="text-xs text-gray-500 capitalize">{leave.user?.role?.replace('_', ' ')}</p>
                    </TableCell>
                  )}
                  <TableCell>{leaveTypeLabel(leave.leaveType)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(leave.startDate, 'MMM d, yyyy')} – {formatDate(leave.endDate, 'MMM d, yyyy')}
                  </TableCell>
                  <TableCell>{leave.days}</TableCell>
                  <TableCell className="max-w-[220px] truncate text-gray-500 dark:text-gray-400 text-sm">
                    {leave.reason}
                  </TableCell>
                  <TableCell>
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${statusClasses[leave.status] || ''}`}>
                      {leave.status}
                    </span>
                  </TableCell>
                  {canManage && (
                    <TableCell>
                      <div onClick={(e) => e.stopPropagation()}>
                      {leave.status === 'Pending' ? (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => openReview(leave, 'Approved')}
                            className="btn btn-success text-xs px-3 py-1"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => openReview(leave, 'Rejected')}
                            className="btn btn-danger text-xs px-3 py-1"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400 block text-center">—</span>
                      )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {pagination.totalPages > 1 && (
          <Pagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalItems={pagination.total}
            itemsPerPage={pagination.limit}
            onPageChange={(page) => setPagination(prev => ({ ...prev, page }))}
          />
        )}
      </Card>

      <Modal isOpen={showApply} onClose={() => setShowApply(false)} title="Apply for leave">
        <form onSubmit={handleApply} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Leave type <span className="text-red-500">*</span>
            </label>
            <select
              className="input"
              value={formData.leaveType}
              onChange={(e) => setFormData(prev => ({ ...prev, leaveType: e.target.value }))}
              required
            >
              <option value="monthly_paid">Monthly Paid</option>
              <option value="longer">Longer Leave</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Start date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                className="input"
                value={formData.startDate}
                onChange={(e) => setFormData(prev => ({ ...prev, startDate: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                End date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                className="input"
                value={formData.endDate}
                onChange={(e) => setFormData(prev => ({ ...prev, endDate: e.target.value }))}
                required
              />
            </div>
          </div>
          {computedDays > 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {computedDays} working day{computedDays === 1 ? '' : 's'} (Sundays excluded)
            </p>
          )}
          {formData.leaveType === 'monthly_paid' && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Paid days remaining this month: {balance.remaining} of {balance.allowance}
            </p>
          )}
          {exceedsPaidBalance && (
            <p className="text-sm text-red-600 dark:text-red-400">
              This exceeds your remaining paid days for this month.
            </p>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Reason <span className="text-red-500">*</span>
            </label>
            <textarea
              className="input"
              rows={3}
              maxLength={500}
              value={formData.reason}
              onChange={(e) => setFormData(prev => ({ ...prev, reason: e.target.value }))}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowApply(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={submitting || exceedsPaidBalance || computedDays < 1} className="btn btn-primary disabled:opacity-50">
              {submitting ? 'Submitting...' : 'Submit'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={!!reviewLeave}
        onClose={() => setReviewLeave(null)}
        title={reviewStatus === 'Approved' ? 'Approve leave' : 'Reject leave'}
        size="sm"
      >
        {reviewLeave && (
          <form onSubmit={handleReview} className="space-y-4">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {applicantName(reviewLeave)} · {leaveTypeLabel(reviewLeave.leaveType)} · {reviewLeave.days} day{reviewLeave.days === 1 ? '' : 's'}
            </p>
            {reviewLeave.leaveType === 'monthly_paid' && reviewBalance && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Applicant paid days remaining: {reviewBalance.remaining} of {reviewBalance.allowance}
              </p>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Comment (optional)
              </label>
              <textarea
                className="input"
                rows={3}
                maxLength={500}
                value={adminComments}
                onChange={(e) => setAdminComments(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReviewLeave(null)} className="btn btn-secondary">Cancel</button>
              <button
                type="submit"
                disabled={reviewing}
                className={reviewStatus === 'Approved' ? 'btn btn-primary' : 'btn btn-danger'}
              >
                {reviewing ? 'Saving...' : reviewStatus === 'Approved' ? 'Approve' : 'Reject'}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <Modal
        isOpen={!!detailLeave}
        onClose={() => setDetailLeave(null)}
        title="Leave application"
      >
        {detailLeave && (
          <div className="space-y-3 text-sm">
            {canManage && (
              <div>
                <p className="text-gray-500">Applicant</p>
                <p className="font-medium text-gray-900 dark:text-white">
                  {applicantName(detailLeave)}
                  <span className="ml-2 text-xs text-gray-500 capitalize">
                    {detailLeave.user?.role?.replace('_', ' ')}
                  </span>
                </p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-gray-500">Type</p>
                <p className="font-medium">{leaveTypeLabel(detailLeave.leaveType)}</p>
              </div>
              <div>
                <p className="text-gray-500">Days</p>
                <p className="font-medium">{detailLeave.days}</p>
              </div>
              <div>
                <p className="text-gray-500">From</p>
                <p className="font-medium">{formatDate(detailLeave.startDate, 'MMM d, yyyy')}</p>
              </div>
              <div>
                <p className="text-gray-500">To</p>
                <p className="font-medium">{formatDate(detailLeave.endDate, 'MMM d, yyyy')}</p>
              </div>
            </div>
            <div>
              <p className="text-gray-500">Status</p>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${statusClasses[detailLeave.status] || ''}`}>
                {detailLeave.status}
              </span>
            </div>
            <div>
              <p className="text-gray-500">Reason</p>
              <p className="text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
                {detailLeave.reason}
              </p>
            </div>
            {detailLeave.adminComments && (
              <div>
                <p className="text-gray-500">Admin comments</p>
                <p className="text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
                  {detailLeave.adminComments}
                </p>
              </div>
            )}
            {detailLeave.reviewedBy && (
              <div>
                <p className="text-gray-500">Reviewed by</p>
                <p className="font-medium">
                  {detailLeave.reviewedBy.firstName} {detailLeave.reviewedBy.lastName}
                  {detailLeave.reviewedAt && (
                    <span className="ml-2 text-xs text-gray-500">
                      {formatDate(detailLeave.reviewedAt, 'MMM d, yyyy')}
                    </span>
                  )}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Leave;
