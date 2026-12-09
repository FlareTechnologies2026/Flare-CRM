import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PlusIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../components/common/Card';
import { expenseAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import BudgetStrip from '../components/expenses/BudgetStrip';
import BudgetsTab from '../components/expenses/BudgetsTab';
import ExpenseFormModal from '../components/expenses/ExpenseFormModal';
import ExpensesTab from '../components/expenses/ExpensesTab';
import SettlementsTab from '../components/expenses/SettlementsTab';
import { can, formatINR, monthOf, todayInput, useBudgets } from '../components/expenses/expenseUtils';

const CATEGORIES_FALLBACK = ['Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'];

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

  const tabRefs = useRef({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const isSuper = isSuperadmin;
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabRefs.current[tab];
      if (el) setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [tab, isSuper]);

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
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">Expenses</h1>
        <div className="flex flex-row items-center gap-3">
          <input id="exp-month" type="month" aria-label="Budget month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="input !w-44 !py-2 !text-sm" />
          {can(user, 'expenses.create') && (
            <button type="button" onClick={() => setForm({ open: true, expense: null })} className="inline-flex items-center rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-slate-100">
              <PlusIcon className="h-5 w-5 mr-2" aria-hidden="true" />Add expense
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card className="!rounded-md flex flex-1 flex-col">
            <CardHeader className="!px-5 border-b border-gray-200 dark:border-white/10">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-gray-900 dark:text-white">Summary</h3>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white">Amount</h3>
              </div>
            </CardHeader>
            <CardBody className="!p-0 flex-1">
              <table className="h-full w-full text-left text-sm">
                <tbody className="divide-y divide-gray-200 dark:divide-white/10">
                  <tr>
                    <td className="px-5 py-5 pr-3">
                      <p className="font-medium text-gray-900 dark:text-white">Spent in {month}</p>
                      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">All categories, everyone</p>
                    </td>
                    <td className="px-5 py-5 text-right text-lg font-bold text-gray-900 dark:text-white">{spentThisMonth == null ? '…' : formatINR(spentThisMonth)}</td>
                  </tr>
                  <tr>
                    <td className="px-5 py-5 pr-3">
                      <p className="font-medium text-gray-900 dark:text-white">Outstanding this period</p>
                      {summary.period && <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{`${summary.period.startKey} to ${summary.period.endKey}, not yet settled`}</p>}
                    </td>
                    <td className="px-5 py-5 text-right text-lg font-bold text-gray-900 dark:text-white">{formatINR(outstanding)}</td>
                  </tr>
                </tbody>
              </table>
            </CardBody>
          </Card>
        </div>
        <div className="lg:col-span-3">
          <BudgetStrip budgets={budgets} isSuperadmin={isSuperadmin} onEditLimits={() => setTab('budgets')} />
        </div>
      </div>

      <div>
        <div role="tablist" aria-label="Expenses sections" className="relative mb-4 flex max-w-full gap-6 overflow-x-auto border-b border-gray-200 [scrollbar-width:none] dark:border-white/10">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 h-0.5 rounded-full bg-ink transition-all duration-300 ease-out dark:bg-white"
            style={{ left: indicator.left, width: indicator.width }}
          />
          {tabs.map((t) => (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap px-1 py-2.5 text-sm font-medium transition-colors ${tab === t.id ? 'text-ink dark:text-white' : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}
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
