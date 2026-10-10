import React, { useState, useEffect } from 'react';
import { ArrowDownTrayIcon, ChartBarIcon, CurrencyDollarIcon, UserGroupIcon, FolderIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody, StatCard } from '../components/common/Card';
import { reportAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import { Bar, Line, Doughnut } from 'react-chartjs-2';
import toast from 'react-hot-toast';
import { BILLING_ENABLED } from '../config/features';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
);

const Reports = () => {
  const { formatCurrency } = useCurrency();
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState('month');
  const [salesPipeline, setSalesPipeline] = useState(null);
  const [revenueByService, setRevenueByService] = useState(null);
  const [projectProfitability, setProjectProfitability] = useState(null);
  const [teamPerformance, setTeamPerformance] = useState(null);

  useEffect(() => {
    fetchReports();
  }, [dateRange]);

  const fetchReports = async () => {
    try {
      setLoading(true);
      const [pipeline, revenue, profitability, team] = await Promise.all([
        reportAPI.salesPipeline({ range: dateRange }),
        BILLING_ENABLED ? reportAPI.revenueByService({ range: dateRange }) : Promise.resolve({ data: { data: null } }),
        reportAPI.projectProfitability({ range: dateRange }),
        reportAPI.teamPerformance({ range: dateRange })
      ]);
      setSalesPipeline(pipeline.data.data);
      setRevenueByService(revenue.data.data);
      setProjectProfitability(profitability.data.data);
      setTeamPerformance(team.data.data);
    } catch (error) {
      console.error('Error fetching reports:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async (type) => {
    try {
      const response = await reportAPI.export(type);
      const blob = new Blob([response.data], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type}-report-${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
    } catch (error) {
      console.error('Export failed:', error);
      toast.error('Export failed. Please try again.');
    }
  };

  const pipelineChartData = {
    labels: salesPipeline?.stages?.map(s => s.name) || [],
    datasets: [
      {
        label: 'Number of Leads',
        data: salesPipeline?.stages?.map(s => s.count) || [],
        backgroundColor: 'rgba(10, 31, 63, 0.8)',
        borderColor: '#0a1f3f',
        borderWidth: 1
      },
      {
        label: 'Value ($)',
        data: salesPipeline?.stages?.map(s => s.value) || [],
        backgroundColor: 'rgba(237, 188, 92, 0.8)',
        borderColor: '#edbc5c',
        borderWidth: 1,
        yAxisID: 'y1'
      }
    ]
  };

  const revenueChartData = {
    labels: revenueByService?.services?.map(s => s.name) || [],
    datasets: [{
      data: revenueByService?.services?.map(s => s.revenue) || [],
      backgroundColor: [
        '#0a1f3f',
        '#edbc5c',
        '#1e40af',
        '#059669',
        '#dc2626',
        '#7c3aed'
      ],
      borderWidth: 0
    }]
  };

  const profitabilityChartData = {
    labels: projectProfitability?.projects?.map(p => p.project?.name || p.name) || [],
    datasets: [
      {
        label: 'Actual Spend',
        data: projectProfitability?.projects?.map(p => p.actual || 0) || [],
        backgroundColor: 'rgba(10, 31, 63, 0.8)'
      }
    ]
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Reports & Analytics</h1>
          <p className="text-gray-500 dark:text-gray-400">Business insights and performance metrics</p>
        </div>
        <div className="flex gap-3 mt-4 sm:mt-0">
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="input w-auto"
          >
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="quarter">This Quarter</option>
            <option value="year">This Year</option>
          </select>
          <button onClick={() => handleExport('all')} className="btn btn-secondary">
            <ArrowDownTrayIcon className="h-5 w-5 mr-2" />
            Export All
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-6 ${BILLING_ENABLED ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <StatCard
          title="Total Pipeline Value"
          value={formatCurrency(salesPipeline?.totalValue || 0)}
          icon={ChartBarIcon}
          color="primary"
        />
        {BILLING_ENABLED && (
        <StatCard
          title="Total Revenue"
          value={formatCurrency(revenueByService?.totalRevenue || 0)}
          icon={CurrencyDollarIcon}
          color="success"
        />
        )}
        <StatCard
          title="Active Projects"
          value={projectProfitability?.activeProjects || 0}
          icon={FolderIcon}
          color="info"
        />
        <StatCard
          title="Team Utilization"
          value={`${teamPerformance?.avgUtilization || 0}%`}
          icon={UserGroupIcon}
          color="warning"
        />
      </div>

      <div className={`grid grid-cols-1 gap-6 ${BILLING_ENABLED ? 'lg:grid-cols-2' : ''}`}>
        {/* Sales Pipeline */}
        <Card>
          <CardHeader className="flex justify-between items-center">
            <h3 className="text-lg font-semibold">Sales Pipeline</h3>
            <button onClick={() => handleExport('pipeline')} className="text-sm text-primary-900 hover:underline">
              Export
            </button>
          </CardHeader>
          <CardBody>
            <Bar
              data={pipelineChartData}
              options={{
                responsive: true,
                plugins: {
                  legend: { position: 'top' }
                },
                scales: {
                  y: { beginAtZero: true, position: 'left' },
                  y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } }
                }
              }}
            />
          </CardBody>
        </Card>

        {/* Revenue by Service (disconnected with Invoices) */}
        {BILLING_ENABLED && (
        <Card>
          <CardHeader className="flex justify-between items-center">
            <h3 className="text-lg font-semibold">Revenue by Service</h3>
            <button onClick={() => handleExport('revenue')} className="text-sm text-primary-900 hover:underline">
              Export
            </button>
          </CardHeader>
          <CardBody>
            <div className="flex items-center justify-center h-64">
              <Doughnut
                data={revenueChartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    legend: { position: 'right' }
                  }
                }}
              />
            </div>
          </CardBody>
        </Card>
        )}
      </div>

      {/* Disconnected: Project Profitability chart removed from Reports per
      buildspec-18. Backend endpoint and the fetch above are untouched —
      re-enable by uncommenting this block if it's wanted again. */}
      {/*
      <Card>
        <CardHeader className="flex justify-between items-center">
          <h3 className="text-lg font-semibold">Project Profitability</h3>
          <button onClick={() => handleExport('profitability')} className="text-sm text-primary-900 hover:underline">
            Export
          </button>
        </CardHeader>
        <CardBody>
          <Bar
            data={profitabilityChartData}
            options={{
              responsive: true,
              plugins: {
                legend: { position: 'top' }
              },
              scales: {
                y: { beginAtZero: true }
              }
            }}
          />
        </CardBody>
      </Card>
      */}

      {/* Team Performance */}
      <Card>
        <CardHeader className="flex justify-between items-center">
          <h3 className="text-lg font-semibold">Team Performance</h3>
          <button onClick={() => handleExport('team')} className="text-sm text-primary-900 hover:underline">
            Export
          </button>
        </CardHeader>
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className="text-left py-3 text-sm font-medium text-gray-500">Team Member</th>
                  <th className="text-center py-3 text-sm font-medium text-gray-500">Projects</th>
                  <th className="text-center py-3 text-sm font-medium text-gray-500">Completed</th>
                  <th className="text-center py-3 text-sm font-medium text-gray-500">Hours Logged</th>
                  <th className="text-center py-3 text-sm font-medium text-gray-500">Utilization</th>
                  {BILLING_ENABLED && <th className="text-right py-3 text-sm font-medium text-gray-500">Revenue Generated</th>}
                </tr>
              </thead>
              <tbody>
                {teamPerformance?.members?.map((member, index) => (
                  <tr key={index} className="border-b border-gray-100 dark:border-gray-800">
                    <td className="py-3">
                      <div className="flex items-center">
                        <div className="h-8 w-8 rounded-full bg-primary-100 dark:bg-primary-800 flex items-center justify-center mr-3">
                          <span className="text-xs font-medium text-primary-900 dark:text-white">
                            {member.firstName?.[0]}{member.lastName?.[0]}
                          </span>
                        </div>
                        <span className="font-medium">{member.firstName} {member.lastName}</span>
                      </div>
                    </td>
                    <td className="py-3 text-center">{member.projectCount}</td>
                    <td className="py-3 text-center">{member.completedProjects}</td>
                    <td className="py-3 text-center">{member.hoursLogged}h</td>
                    <td className="py-3 text-center">
                      <div className="flex items-center justify-center">
                        <div className="w-16 h-2 bg-gray-200 dark:bg-gray-700 rounded-full mr-2">
                          <div
                            className={`h-2 rounded-full ${
                              member.utilization >= 100 ? 'bg-red-500' :
                              member.utilization >= 80 ? 'bg-yellow-500' : 'bg-green-500'
                            }`}
                            style={{ width: `${Math.min(member.utilization, 100)}%` }}
                          />
                        </div>
                        <span className="text-sm">{member.utilization}%</span>
                      </div>
                    </td>
                    {BILLING_ENABLED && <td className="py-3 text-right font-medium">{formatCurrency(member.revenueGenerated)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <h3 className="text-lg font-semibold">Lead Conversion</h3>
          </CardHeader>
          <CardBody>
            <div className="text-center">
              <p className="text-4xl font-bold text-primary-900 dark:text-accent-500">
                {salesPipeline?.conversionRate || 0}%
              </p>
              <p className="text-gray-500 mt-2">Lead to Client Conversion</p>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">New Leads</span>
                <span className="font-medium">{salesPipeline?.newLeads || 0}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Converted</span>
                <span className="font-medium text-green-600">{salesPipeline?.convertedLeads || 0}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Lost</span>
                <span className="font-medium text-red-600">{salesPipeline?.lostLeads || 0}</span>
              </div>
            </div>
          </CardBody>
        </Card>

        {BILLING_ENABLED && (<>
        <Card>
          <CardHeader>
            <h3 className="text-lg font-semibold">Client Acquisition Cost</h3>
          </CardHeader>
          <CardBody>
            <div className="text-center">
              <p className="text-4xl font-bold text-primary-900 dark:text-accent-500">
                {formatCurrency(revenueByService?.avgAcquisitionCost || 0)}
              </p>
              <p className="text-gray-500 mt-2">Average per Client</p>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">New Clients</span>
                <span className="font-medium">{revenueByService?.newClients || 0}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Marketing Spend</span>
                <span className="font-medium">{formatCurrency(revenueByService?.marketingSpend || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">LTV Ratio</span>
                <span className="font-medium text-green-600">{revenueByService?.ltvRatio || 0}x</span>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-lg font-semibold">Invoice Summary</h3>
          </CardHeader>
          <CardBody>
            <div className="text-center">
              <p className="text-4xl font-bold text-primary-900 dark:text-accent-500">
                {revenueByService?.collectionRate || 0}%
              </p>
              <p className="text-gray-500 mt-2">Collection Rate</p>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Total Invoiced</span>
                <span className="font-medium">{formatCurrency(revenueByService?.totalInvoiced || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Collected</span>
                <span className="font-medium text-green-600">{formatCurrency(revenueByService?.totalCollected || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Outstanding</span>
                <span className="font-medium text-yellow-600">{formatCurrency(revenueByService?.outstanding || 0)}</span>
              </div>
            </div>
          </CardBody>
        </Card>
        </>)}
      </div>
    </div>
  );
};

export default Reports;
