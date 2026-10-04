import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, PencilIcon, TrashIcon, ArrowLeftIcon, BanknotesIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import Modal from '../components/common/Modal';
import { expenseAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { format } from 'date-fns';
import { formatDate } from '../utils/dateUtils';
import toast from 'react-hot-toast';

const CATEGORIES = ['Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'];

const categoryColors = {
  'Travel': 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  'Snacks': 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300',
  'Office Supplies': 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  'Software': 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-300',
  'Marketing': 'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300',
  'Miscellaneous': 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300',
};

const Expenses = () => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [expenses, setExpenses] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [receiptFile, setReceiptFile] = useState(null);
  const [cycleSummary, setCycleSummary] = useState([]);
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearPreview, setClearPreview] = useState(null);
  const [clearPreviewLoading, setClearPreviewLoading] = useState(false);
  const [clearConfirmText, setClearConfirmText] = useState('');
  const [clearing, setClearing] = useState(false);
  const [snacksBudget, setSnacksBudget] = useState(null);
  const [limitWarning, setLimitWarning] = useState('');
  const MAX_RECEIPT_BYTES = 300 * 1024;

  const emptyForm = {
    description: '',
    amount: '',
    category: 'Miscellaneous',
    remarks: '',
    paidBy: '',
    date: format(new Date(), 'yyyy-MM-dd'),
  };
  const [formData, setFormData] = useState(emptyForm);

  useEffect(() => {
    fetchUsers();
    fetchCycleSummary();
  }, []);

  useEffect(() => {
    fetchExpenses();
  }, [pagination.page, categoryFilter]);

  const fetchUsers = async () => {
    try {
      const response = await userAPI.getAssignable();
      setUsers(response.data.data);
    } catch (error) {
      console.error('Error fetching users:', error);
    }
  };

  const fetchCycleSummary = async () => {
    try {
      const response = await expenseAPI.getCurrentCycleSummary();
      setCycleSummary(response.data.data || []);
    } catch (error) {
      console.error('Error fetching cycle summary:', error);
    }
  };

  const fetchExpenses = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search, category: categoryFilter };
      const response = await expenseAPI.getAll(params);
      setExpenses(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching expenses:', error);
    } finally {
      setLoading(false);
    }
  };

  // Remaining shared Snacks budget for the month of the selected expense date.
  // Informational only — the server enforces the limit at submit time.
  useEffect(() => {
    if (!showModal || formData.category !== 'Snacks') return;
    let cancelled = false;
    expenseAPI.getSnacksBudget({ date: formData.date })
      .then((res) => { if (!cancelled) setSnacksBudget(res.data.data); })
      .catch(() => { if (!cancelled) setSnacksBudget(null); });
    return () => { cancelled = true; };
  }, [showModal, formData.category, formData.date]);

  const handleOpenModal = (expense = null) => {
    if (expense) {
      setEditingExpense(expense);
      setFormData({
        description: expense.description,
        amount: expense.amount,
        category: expense.category,
        remarks: expense.remarks || '',
        paidBy: expense.paidBy?._id || '',
        date: formatDate(expense.date, 'yyyy-MM-dd'),
      });
    } else {
      setEditingExpense(null);
      setFormData(emptyForm);
    }
    setReceiptFile(null);
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingExpense(null);
    setFormData(emptyForm);
    setReceiptFile(null);
  };

  const handleReceiptChange = (e) => {
    const file = e.target.files[0];
    if (!file) { setReceiptFile(null); return; }
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      toast.error('Receipt must be a PDF file');
      e.target.value = '';
      setReceiptFile(null);
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      toast.error('Receipt PDF must be under 300KB.');
      e.target.value = '';
      setReceiptFile(null);
      return;
    }
    setReceiptFile(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.description || !formData.amount || !formData.paidBy) {
      toast.error('Please fill in all required fields');
      return;
    }
    if (!receiptFile && !editingExpense?.receipt?.data) {
      toast.error('Please attach a receipt PDF');
      return;
    }
    try {
      setSubmitting(true);
      const fd = new FormData();
      fd.append('description', formData.description);
      fd.append('amount', parseFloat(formData.amount));
      fd.append('category', formData.category);
      fd.append('remarks', formData.remarks || '');
      fd.append('paidBy', formData.paidBy);
      fd.append('date', formData.date);
      if (receiptFile) fd.append('receipt', receiptFile);
      if (editingExpense) {
        await expenseAPI.update(editingExpense._id, fd);
        toast.success('Expense updated successfully');
      } else {
        await expenseAPI.create(fd);
        toast.success('Expense added successfully');
      }
      handleCloseModal();
      fetchExpenses();
      fetchCycleSummary();
    } catch (error) {
      console.error('Error saving expense:', error);
      if (error.response?.data?.code === 'SNACKS_LIMIT_EXCEEDED') {
        setLimitWarning(error.response.data.message);
        expenseAPI.getSnacksBudget({ date: formData.date })
          .then((res) => setSnacksBudget(res.data.data))
          .catch(() => {});
      } else {
        toast.error(error.response?.data?.message || 'Failed to save expense');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this expense?')) return;

    try {
      await expenseAPI.delete(id);
      toast.success('Expense deleted');
      fetchExpenses();
      fetchCycleSummary();
    } catch (error) {
      console.error('Error deleting expense:', error);
    }
  };

  const handleOpenClearModal = async () => {
    setShowClearModal(true);
    setClearConfirmText('');
    setClearPreview(null);
    setClearPreviewLoading(true);
    try {
      const response = await expenseAPI.getPreviousCycle();
      setClearPreview(response.data.data);
    } catch (error) {
      console.error('Error fetching previous cycle info:', error);
      toast.error(error.response?.data?.message || 'Failed to load previous cycle info');
    } finally {
      setClearPreviewLoading(false);
    }
  };

  const handleCloseClearModal = () => {
    setShowClearModal(false);
    setClearConfirmText('');
    setClearPreview(null);
  };

  const handleConfirmClear = async () => {
    if (!clearPreview) return;
    try {
      setClearing(true);
      const response = await expenseAPI.clearPreviousCycle({
        confirmation: clearConfirmText,
        cycleEnd: clearPreview.end
      });
      toast.success(`Cleared ${response.data.data.deletedCount} expense(s)`);
      handleCloseClearModal();
      setPagination(prev => ({ ...prev, page: 1 }));
      fetchExpenses();
      fetchCycleSummary();
    } catch (error) {
      console.error('Error clearing previous cycle expenses:', error);
      toast.error(error.response?.data?.message || 'Failed to clear expenses');
    } finally {
      setClearing(false);
    }
  };

  const isClearConfirmValid = clearConfirmText.trim().toLowerCase() === 'clear previous expenses';

  // paidBy comes back null if that user was deleted, so don't assume it's populated.
  const getUserName = (user) => (user ? `${user.firstName} ${user.lastName}` : 'Unknown user');

  const formatAmount = (amount) => {
    return '₹' + Math.round(amount || 0).toLocaleString('en-IN');
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      {/* Standalone Header */}
      <header className="bg-gradient-to-r from-slate-900 via-slate-900 to-slate-800 shadow-lg">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate('/dashboard')}
                className="text-slate-400 hover:text-white transition-colors"
                title="Back to CRM"
              >
                <ArrowLeftIcon className="h-5 w-5" />
              </button>
              <div className="flex items-center gap-2">
                <BanknotesIcon className="h-6 w-6 text-blue-400" />
                <h1 className="text-lg font-bold text-white">Flare Technologies Expense Tracker</h1>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-semibold text-xs">
                  {user?.firstName?.[0]}{user?.lastName?.[0]}
                </div>
                <span className="text-sm text-slate-300 hidden sm:inline">{user?.firstName} {user?.lastName}</span>
              </div>
              <button
                onClick={logout}
                className="text-sm text-slate-400 hover:text-white transition-colors"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Common Expenses</h2>
          <p className="text-gray-500 dark:text-gray-400">Track shared expenses between directors</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-4 sm:mt-0">
          {user?.role === 'superadmin' && (
            <button onClick={handleOpenClearModal} className="btn btn-danger">
              <TrashIcon className="h-5 w-5 mr-2" />
              Clear Previous Expenses
            </button>
          )}
          <button onClick={() => handleOpenModal()} className="btn btn-primary">
            <PlusIcon className="h-5 w-5 mr-2" />
            Add Expense
          </button>
        </div>
      </div>

      <div>
        <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Expenses — Current Cycle</h3>
        {cycleSummary.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No expenses logged this cycle yet</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {cycleSummary.map((row) => (
              <Card key={row.user._id}>
                <CardBody className="py-4">
                  <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{getUserName(row.user)}</p>
                  <p className="text-xl font-bold text-gray-900 dark:text-white mt-1">{formatAmount(row.total)}</p>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardBody>
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1 max-w-md">
              <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && fetchExpenses()}
                placeholder="Search expenses..."
                className="input pl-10"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="input w-auto"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        </CardBody>
      </Card>

      {/* Expense List */}
      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Date</TableHeader>
              <TableHeader>Description</TableHeader>
              <TableHeader>Category</TableHeader>
              <TableHeader>Amount</TableHeader>
              <TableHeader>Paid By</TableHeader>
              <TableHeader>Receipt</TableHeader>
              <TableHeader>Remarks</TableHeader>
              <TableHeader>Actions</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : expenses.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-8 text-gray-500">
                  No expenses found. Click "Add Expense" to get started.
                </TableCell>
              </TableRow>
            ) : (
              expenses.map((expense) => (
                <TableRow key={expense._id}>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(expense.date, 'MMM d, yyyy')}
                  </TableCell>
                  <TableCell className="font-medium max-w-[200px] truncate">
                    {expense.description}
                  </TableCell>
                  <TableCell>
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${categoryColors[expense.category] || categoryColors['Miscellaneous']}`}>
                      {expense.category}
                    </span>
                  </TableCell>
                  <TableCell className="font-semibold">{formatAmount(expense.amount)}</TableCell>
                  <TableCell>
                    <span className="text-sm">{getUserName(expense.paidBy)}</span>
                  </TableCell>
                  <TableCell>
                    {expense.receipt?.data ? (
                      <a
                        href={`data:${expense.receipt.contentType};base64,${expense.receipt.data}`}
                        download={expense.receipt.filename || (expense.receipt.contentType === 'application/pdf' ? 'receipt.pdf' : 'receipt')}
                        className="text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400"
                      >
                        View
                      </a>
                    ) : (
                      <span className="text-sm text-gray-400">—</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[150px] truncate text-gray-500 dark:text-gray-400 text-sm">
                    {expense.remarks || '-'}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleOpenModal(expense)}
                        className="p-1 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400"
                        title="Edit"
                      >
                        <PencilIcon className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(expense._id)}
                        className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Delete"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </TableCell>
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

      {/* Add/Edit Expense Modal */}
      <Modal isOpen={showModal} onClose={handleCloseModal} title={editingExpense ? 'Edit Expense' : 'Add Expense'} size="lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Description <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="e.g., Lunch at restaurant"
                className="input"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Amount (₹) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                value={formData.amount}
                onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                placeholder="0"
                min="0"
                step="0.01"
                className="input"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Category <span className="text-red-500">*</span>
              </label>
              <select
                value={formData.category}
                onChange={(e) => setFormData(prev => ({ ...prev, category: e.target.value }))}
                className="input"
              >
                {CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            {formData.category === 'Snacks' && snacksBudget && (
              <p className={`sm:col-span-2 -mt-2 text-xs ${snacksBudget.remaining === 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>
                Snacks budget for {snacksBudget.month} (shared by everyone): {formatAmount(snacksBudget.remaining)} left of {formatAmount(snacksBudget.limit)}
              </p>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Date
              </label>
              <input
                type="date"
                value={formData.date}
                onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
                className="input"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Paid By <span className="text-red-500">*</span>
              </label>
              <select
                value={formData.paidBy}
                onChange={(e) => setFormData(prev => ({ ...prev, paidBy: e.target.value }))}
                className="input"
                required
              >
                <option value="">Select person</option>
                {users.map(user => (
                  <option key={user._id} value={user._id}>{getUserName(user)}</option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Remarks
              </label>
              <textarea
                value={formData.remarks}
                onChange={(e) => setFormData(prev => ({ ...prev, remarks: e.target.value }))}
                placeholder="Additional notes..."
                rows={2}
                className="input"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Receipt / Proof of expense <span className="text-red-500">*</span>
              </label>
              {editingExpense?.receipt?.filename && !receiptFile && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  Current file: {editingExpense.receipt.filename} — choose a new file below to replace it.
                </p>
              )}
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleReceiptChange}
                className="input"
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">PDF only, max 300 KB</p>
              {receiptFile && (
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {receiptFile.name} ({(receiptFile.size / 1024).toFixed(0)} KB)
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={handleCloseModal} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="btn btn-primary">
              {submitting ? 'Saving...' : editingExpense ? 'Update Expense' : 'Add Expense'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Snacks monthly limit warning */}
      <Modal isOpen={!!limitWarning} onClose={() => setLimitWarning('')} title="Monthly Snacks Limit" size="sm">
        <div className="space-y-4">
          <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-900/20 p-3">
            <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            <p className="text-sm text-amber-800 dark:text-amber-300">{limitWarning}</p>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-400">The expense was not saved.</p>
          <div className="flex justify-end">
            <button type="button" onClick={() => setLimitWarning('')} className="btn btn-primary">OK</button>
          </div>
        </div>
      </Modal>

      {/* Clear Previous Cycle Expenses Modal */}
      <Modal isOpen={showClearModal} onClose={handleCloseClearModal} title="Clear Previous Cycle Expenses" size="md">
        {clearPreviewLoading ? (
          <div className="flex justify-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900"></div>
          </div>
        ) : clearPreview ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              You are about to permanently delete the expenses of the previous cycle.
            </p>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Type "clear previous expenses" to confirm
              </label>
              <input
                type="text"
                value={clearConfirmText}
                onChange={(e) => setClearConfirmText(e.target.value)}
                placeholder="clear previous expenses"
                autoComplete="off"
                className="input"
              />
            </div>

            <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-900/20 p-3">
              <ExclamationTriangleIcon className="h-5 w-5 text-red-600 dark:text-red-400 flex-shrink-0" />
              <p className="text-sm text-red-800 dark:text-red-300">
                {clearPreview.clearableCount > 0 ? (
                  <>
                    This will permanently delete {clearPreview.clearableCount} settled expense(s), including
                    their receipts, for the previous cycle: {clearPreview.label} ({formatDate(clearPreview.start, 'dd MMM yyyy')} to{' '}
                    {formatDate(clearPreview.end, 'dd MMM yyyy')}). Today's date: {format(new Date(), 'dd MMM yyyy')}. This action cannot be undone.
                  </>
                ) : (
                  'There are no expenses to clear for this cycle.'
                )}
              </p>
            </div>

            {clearPreview.skippedUnsettledCount > 0 && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                {clearPreview.skippedUnsettledCount} expense(s) in this cycle are not yet settled and will NOT be deleted.
              </p>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
              <button type="button" onClick={handleCloseClearModal} className="btn btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClear}
                disabled={!isClearConfirmValid || clearPreview.clearableCount === 0 || clearing}
                className="btn btn-danger"
              >
                {clearing ? 'Clearing...' : 'Clear Expenses'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
      </main>
    </div>
  );
};

export default Expenses;

