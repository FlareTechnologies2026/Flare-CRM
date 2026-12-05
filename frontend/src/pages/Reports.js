import React from 'react';
import { useAuth } from '../context/AuthContext';
import useUrlState from '../components/analytics/useUrlState';
import ReviewReport from '../components/reports/ReviewReport';
import TrendsReport from '../components/reports/TrendsReport';
import CompletenessReport from '../components/reports/CompletenessReport';
import DeliveryReport from '../components/reports/DeliveryReport';
import LeadFlowReport from '../components/reports/LeadFlowReport';
import LeadPipelineReport from '../components/reports/LeadPipelineReport';
import ExportsPanel from '../components/reports/ExportsPanel';
import MonthlyReportsPanel from '../components/reports/MonthlyReportsPanel';
import ClientKpisReport from '../components/reports/ClientKpisReport';

// Filter state lives in the URL, so a copied link opens the same report. Switching report keeps the period
// (frequency and date) and clears the filters that only mean something inside the previous report.
const DEFAULTS = { report: 'review', frequency: 'monthly', date: '', jobRole: '', owner: '', definition: '', status: 'all', periods: '', from: '', to: '', leadOwner: '', leadCategory: '' };

const Reports = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);
  const [state, setState] = useUrlState(DEFAULTS);

  // KPI reports need permission to see everyone's KPIs (the server enforces the same rules)
  const viewAllKpis = can('kpis.view_all') || can('kpis.manage');
  const reports = [
    { key: 'review', label: 'KPI review', show: viewAllKpis, Component: ReviewReport },
    { key: 'trends', label: 'KPI trends', show: viewAllKpis, Component: TrendsReport },
    { key: 'completeness', label: 'Update completeness', show: viewAllKpis, Component: CompletenessReport },
    { key: 'delivery', label: 'Delivery', show: can('boards.view'), Component: DeliveryReport },
    { key: 'leads', label: 'Lead flow', show: can('leads.view'), Component: LeadFlowReport },
    { key: 'lead-pipeline', label: 'Lead pipeline', show: can('reports.view') && can('leads.view'), Component: LeadPipelineReport },
    { key: 'client-kpis', label: 'Client KPIs', show: can('reports.view') && can('clients.view'), Component: ClientKpisReport },
    { key: 'monthly', label: 'Monthly reports', show: can('reports.view'), Component: MonthlyReportsPanel },
    { key: 'exports', label: 'Data exports', show: can('reports.export'), Component: ExportsPanel },
  ].filter((r) => r.show);

  const current = reports.find((r) => r.key === state.report) || reports[0];
  const choose = (key) => setState({ report: key, status: '', definition: '', board: '', periods: '', from: '', to: '', leadOwner: '', leadCategory: '' }, { replace: false });

  if (!current) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Reports</h1>
        <p className="text-gray-500 dark:text-gray-400">None of the reports are available with your permissions. Ask an admin if you need access.</p>
      </div>
    );
  }
  const View = current.Component;

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Reports</h1>
        <p className="text-gray-500 dark:text-gray-400">How we did in a period, and how it is changing</p>
      </div>

      <div className="lg:flex lg:gap-6">
        <nav aria-label="Reports" className="lg:w-56 lg:flex-shrink-0">
          <label className="sr-only" htmlFor="report-select">Choose a report</label>
          <select id="report-select" value={current.key} onChange={(e) => choose(e.target.value)} className="input w-full lg:hidden">
            {reports.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
          <ul className="hidden space-y-1 lg:block">
            {reports.map((r, i) => (
              <li key={r.key} className={r.key === 'exports' && i > 0 ? 'mt-3 border-t border-gray-200 pt-3 dark:border-gray-700' : ''}>
                <button type="button" onClick={() => choose(r.key)} aria-current={current.key === r.key ? 'page' : undefined}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${current.key === r.key ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300' : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'}`}>
                  {r.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-4 min-w-0 flex-1 lg:mt-0">
          <h2 className="sr-only">{current.label}</h2>
          <View state={state} setState={setState} can={can} />
        </div>
      </div>
    </div>
  );
};

export default Reports;
