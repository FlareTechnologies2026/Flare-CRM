import React, { useCallback, useEffect, useState } from 'react';
import { PlusIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card, CardBody } from '../components/common/Card';
import { expenseAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import BudgetStrip from '../components/expenses/BudgetStrip';
import BudgetsTab from '../components/expenses/BudgetsTab';
import ExpenseFormModal from '../components/expenses/ExpenseFormModal';
import ExpensesTab from '../components/expenses/ExpensesTab';
import SettlementsTab from '../components/expenses/SettlementsTab';
import { can, formatINR, monthOf, personName, todayInput, useBudgets } from '../components/expenses/expenseUtils';

const CATEGORIES_FALLBACK = ['Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'];

const Stat = ({ label, value, note }) => (
  <Card>
    <CardBody className="!p-4">
      <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{label}</p>
      <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{value}</p>
      {note && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{note}</p>}
    </CardBody>
  </Card>
);

const Expenses = () => {
  const { user } = useAuth();
  const isSuperadmin = user?.role === 'superadmin';
  const [tab, setTab] = useState('expenses');
  const [month, setMonth] = useState(monthOf(todayInput()));
  const [refreshKey, setRefreshKey] = useState(0);
  const [users, setUsers] = useState([]);
  const [summary, setSummary] = useState({ rows: [], period: null });
  const [form, setForm] = useState({ open: false, expense: null });
  const budgets = useBudgets(month, refreshKey);
  const categories = budgets.data ? budgets.data.categories.map((c) => c.category) : CATEGORIES_FALLBACK;

  useEffect(() => {
    userAPI.getAssignable().then((res) => setUsers(res.data.data)).catch(() => setUsers([]));
  }, []);

  useEffect(() => {
    expenseAPI.getCurrentCycleSummary()
      .then((res) => setSummary({ rows: res.data.data || [], period: res.data.period }))
      .catch(() => setSummary({ rows: [], period: null }));
  }, [refreshKey]);

  const changed = useCallback(() => setRefreshKey((n) => n + 1), []);
  const spentThisMonth = budgets.data ? budgets.data.categories.reduce((s, c) => s + c.spent, 0) : null;
  const outstanding = summary.rows.reduce((s, r) => s + r.total, 0);

  const tabs = [
    { id: 'expenses', label: 'Expenses' },
    ...(isSuperadmin ? [{ id: 'budgets', label: 'Budgets' }, { id: 'settlements', label: 'Settlements' }] : [])
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Expenses</h1>
          <p className="text-gray-500 dark:text-gray-400">Shared company expenses, with a monthly limit for every category</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="exp-month" className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">Budget month</label>
            <input id="exp-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="input !py-2 !text-sm" />
          </div>
          {can(user, 'expenses.create') && (
            <button type="button" onClick={() => setForm({ open: true, expense: null })} className="btn btn-primary inline-flex items-center">
              <PlusIcon className="h-5 w-5 mr-2" aria-hidden="true" />Add expense
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="space-y-4">
          <Stat label={`Spent in ${month}`} value={spentThisMonth == null ? '…' : formatINR(spentThisMonth)} note="All categories, everyone" />
          <Stat label="Outstanding this period" value={formatINR(outstanding)} note={summary.period ? `${summary.period.startKey} to ${summary.period.endKey}, not yet settled` : undefined} />
          {summary.rows.length > 0 && (
            <Card>
              <CardBody className="!p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">By employee</p>
                <ul className="space-y-1 text-sm">
                  {summary.rows.map((r) => (
                    <li key={r.user._id} className="flex justify-between"><span className="text-gray-700 dark:text-gray-300">{personName(r.user)}</span><span className="font-medium text-gray-900 dark:text-white">{formatINR(r.total)}</span></li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </div>
        <div className="lg:col-span-2">
          <BudgetStrip budgets={budgets} isSuperadmin={isSuperadmin} onEditLimits={() => setTab('budgets')} />
        </div>
      </div>

      <div>
        <div role="tablist" aria-label="Expenses sections" className="flex gap-1 border-b border-gray-200 dark:border-gray-700 mb-4">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === t.id ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'expenses' && (
            <ExpensesTab user={user} users={users} categories={categories} refreshKey={refreshKey} onEdit={(expense) => setForm({ open: true, expense })} onChanged={changed} />
          )}
          {tab === 'budgets' && isSuperadmin && <BudgetsTab budgets={budgets} onSaved={changed} />}
          {tab === 'settlements' && isSuperadmin && <SettlementsTab onChanged={changed} />}
        </div>
      </div>

      <ExpenseFormModal
        isOpen={form.open}
        expense={form.expense}
        user={user}
        users={users}
        categories={categories}
        onClose={() => setForm({ open: false, expense: null })}
        onSaved={(message) => { toast.success(message); setForm({ open: false, expense: null }); changed(); }}
      />
    </div>
  );
};

export default Expenses;
