import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, PencilIcon, TrashIcon, ArrowUpIcon, ArrowDownIcon, ArrowLeftIcon, BanknotesIcon } from '@heroicons/react/24/outline';
import { Card, CardBody, CardHeader } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import Modal from '../components/common/Modal';
import { expenseAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import { format } from 'date-fns';
import { formatDate } from '../utils/dateUtils';
import toast from 'react-hot-toast';

const CATEGORIES = ['Travel', 'Food', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'];

const categoryColors = {
  'Travel': 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  'Food': 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300',
  'Office Supplies': 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  'Software': 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-300',
  'Marketing': 'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300',
  'Miscellaneous': 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300',
};

const Expenses = () => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { formatCurrency } = useCurrency();
  const [expenses, setExpenses] = useState([]);
  const [settlement, setSettlement] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const emptyForm = {
    description: '',
    amount: '',
    category: 'Miscellaneous',
    remarks: '',
    paidBy: '',
    splitBetween: [],
    date: format(new Date(), 'yyyy-MM-dd'),
  };
  const [formData, setFormData] = useState(emptyForm);

  useEffect(() => {
    fetchUsers();
  }, []);

  useEffect(() => {
    fetchExpenses();
    fetchSettlement();
  }, [pagination.page, categoryFilter]);

  const fetchUsers = async () => {
    try {
      const response = await userAPI.getAll({ limit: 100 });
      setUsers(response.data.data);
    } catch (error) {
      console.error('Error fetching users:', error);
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

  const fetchSettlement = async () => {
    try {
      const response = await expenseAPI.getSettlement();
      setSettlement(response.data.data);
    } catch (error) {
      console.error('Error fetching settlement:', error);
    }
  };

  const handleOpenModal = (expense = null) => {
    if (expense) {
      setEditingExpense(expense);
      setFormData({
        description: expense.description,
        amount: expense.amount,
        category: expense.category,
        remarks: expense.remarks || '',
        paidBy: expense.paidBy._id,
        splitBetween: expense.splitBetween.map(u => u._id),
        date: formatDate(expense.date, 'yyyy-MM-dd'),
      });
    } else {
      setEditingExpense(null);
      setFormData(emptyForm);
    }
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingExpense(null);
    setFormData(emptyForm);
  };

  const handleToggleSplitUser = (userId) => {
    setFormData(prev => ({
      ...prev,
      splitBetween: prev.splitBetween.includes(userId)
        ? prev.splitBetween.filter(id => id !== userId)
        : [...prev.splitBetween, userId]
    }));
  };

  const handleSelectAllUsers = () => {
    if (formData.splitBetween.length === users.length) {
      setFormData(prev => ({ ...prev, splitBetween: [] }));
    } else {
      setFormData(prev => ({ ...prev, splitBetween: users.map(u => u._id) }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.description || !formData.amount || !formData.paidBy || formData.splitBetween.length === 0) {
      toast.error('Please fill in all required fields and select at least one person to split with');
      return;
    }

    try {
      setSubmitting(true);
      const payload = {
        ...formData,
        amount: parseFloat(formData.amount),
      };

      if (editingExpense) {
        await expenseAPI.update(editingExpense._id, payload);
        toast.success('Expense updated successfully');
      } else {
        await expenseAPI.create(payload);
        toast.success('Expense added successfully');
      }

      handleCloseModal();
      fetchExpenses();
      fetchSettlement();
    } catch (error) {
      console.error('Error saving expense:', error);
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
      fetchSettlement();
    } catch (error) {
      console.error('Error deleting expense:', error);
    }
  };

  const getUserName = (user) => `${user.firstName} ${user.lastName}`;

  const formatAmount = (amount) => {
    return formatCurrency(amount || 0);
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
        <button onClick={() => handleOpenModal()} className="btn btn-primary mt-4 sm:mt-0">
          <PlusIcon className="h-5 w-5 mr-2" />
          Add Expense
        </button>
      </div>

      {/* Settlement Summary */}
      {settlement.length > 0 && (
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">Settlement Summary</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {settlement.map((entry) => (
              <Card key={entry.user._id}>
                <CardBody>
                  <div className="flex items-center gap-3 mb-3">
                    <div className="h-10 w-10 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-semibold text-sm">
                      {entry.user.firstName?.[0]}{entry.user.lastName?.[0]}
                    </div>
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white">{getUserName(entry.user)}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{entry.user.email}</p>
                    </div>
                  </div>
                  <div className="space-y-1 text-sm">
                    <div className="flex justify-between">
                      <span className="text-gray-500 dark:text-gray-400">Total Paid</span>
                      <span className="font-medium text-gray-900 dark:text-white">{formatAmount(entry.totalPaid)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500 dark:text-gray-400">Total Share</span>
                      <span className="font-medium text-gray-900 dark:text-white">{formatAmount(entry.totalOwed)}</span>
                    </div>
                    <hr className="border-gray-200 dark:border-gray-700" />
                    <div className="flex justify-between items-center pt-1">
                      <span className="text-gray-500 dark:text-gray-400">Net Balance</span>
                      <div className="flex items-center gap-1">
                        {entry.netBalance > 0 ? (
                          <ArrowUpIcon className="h-4 w-4 text-green-500" />
                        ) : entry.netBalance < 0 ? (
                          <ArrowDownIcon className="h-4 w-4 text-red-500" />
                        ) : null}
                        <span className={`font-bold text-lg ${
                          entry.netBalance > 0 ? 'text-green-600 dark:text-green-400' :
                          entry.netBalance < 0 ? 'text-red-600 dark:text-red-400' :
                          'text-gray-600 dark:text-gray-400'
                        }`}>
                          {formatAmount(Math.abs(entry.netBalance))}
                        </span>
                      </div>
                    </div>
                    <p className={`text-xs text-right ${
                      entry.netBalance > 0 ? 'text-green-600 dark:text-green-400' :
                      entry.netBalance < 0 ? 'text-red-600 dark:text-red-400' :
                      'text-gray-500 dark:text-gray-400'
                    }`}>
                      {entry.netBalance > 0 ? 'Receivable' : entry.netBalance < 0 ? 'Payable' : 'Settled'}
                    </p>
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        </div>
      )}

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
              <TableHeader>Split Between</TableHeader>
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
                    <div className="flex flex-wrap gap-1">
                      {expense.splitBetween.map((user) => (
                        <span key={user._id} className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300">
                          {user.firstName}
                        </span>
                      ))}
                    </div>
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
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Split Between <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={handleSelectAllUsers}
                  className="text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400"
                >
                  {formData.splitBetween.length === users.length ? 'Deselect All' : 'Select All'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {users.map(user => (
                  <label
                    key={user._id}
                    className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                      formData.splitBetween.includes(user._id)
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 dark:border-blue-500'
                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={formData.splitBetween.includes(user._id)}
                      onChange={() => handleToggleSplitUser(user._id)}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm text-gray-700 dark:text-gray-300">{getUserName(user)}</span>
                  </label>
                ))}
              </div>
              {formData.splitBetween.length > 0 && formData.amount && (
                <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                  Each person's share: <span className="font-medium text-gray-900 dark:text-white">{formatAmount(parseFloat(formData.amount) / formData.splitBetween.length)}</span>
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
      </main>
    </div>
  );
};

export default Expenses;

