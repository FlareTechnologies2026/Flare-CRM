import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  UserGroupIcon,
  BuildingOfficeIcon,
  FolderIcon,
  CurrencyDollarIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  ClockIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ChartBarIcon,
  ArrowRightIcon,
  ArrowTrendingUpIcon
} from '@heroicons/react/24/outline';
import { dashboardAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler } from 'chart.js';
import { Doughnut, Bar, Line } from 'react-chartjs-2';
import { format } from 'date-fns';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler);

const Dashboard = () => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [revenue, setRevenue] = useState(null);
  const [pipeline, setPipeline] = useState(null);
  const [teamUtil, setTeamUtil] = useState(null);
  const { currency, formatCurrency, convertValue } = useCurrency();

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
    try {
      const [dashboardRes, revenueRes, pipelineRes, teamRes] = await Promise.all([
        dashboardAPI.getOverview(),
        dashboardAPI.getRevenue(),
        dashboardAPI.getPipeline(),
        dashboardAPI.getTeamUtilization()
      ]);

      setData(dashboardRes.data.data);
      setRevenue(revenueRes.data.data);
      setPipeline(pipelineRes.data.data);
      setTeamUtil(teamRes.data.data);
    } catch (error) {
      console.error('Dashboard fetch error:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-4 border-blue-600 border-t-transparent mx-auto"></div>
          <p className="mt-4 text-slate-500 font-medium">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  const pipelineChartData = {
    labels: pipeline?.pipeline?.map(p => p.stage.charAt(0).toUpperCase() + p.stage.slice(1).replace('_', ' ')) || [],
    datasets: [{
      data: pipeline?.pipeline?.map(p => p.count) || [],
      backgroundColor: [
        '#3b82f6',
        '#6366f1',
        '#8b5cf6',
        '#a855f7',
        '#22c55e',
        '#f59e0b'
      ],
      borderWidth: 0,
      cutout: '75%'
    }]
  };

  const revenueChartData = {
    labels: revenue?.byService?.map(s => s.service?.serviceName || 'Other') || [],
    datasets: [{
      label: 'Revenue',
      data: revenue?.byService?.map(s => s.revenue) || [],
      backgroundColor: [
        'rgba(59, 130, 246, 0.8)',
        'rgba(99, 102, 241, 0.8)',
        'rgba(139, 92, 246, 0.8)',
        'rgba(34, 197, 94, 0.8)',
        'rgba(245, 158, 11, 0.8)',
        'rgba(239, 68, 68, 0.8)'
      ],
      borderRadius: 8,
      borderSkipped: false
    }]
  };

  const trendData = {
    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
    datasets: [{
      label: 'Revenue',
      data: revenue?.monthly || [0, 0, 0, 0, 0, 0],
      fill: true,
      backgroundColor: 'rgba(59, 130, 246, 0.1)',
      borderColor: '#3b82f6',
      borderWidth: 3,
      tension: 0.4,
      pointBackgroundColor: '#3b82f6',
      pointBorderColor: '#fff',
      pointBorderWidth: 2,
      pointRadius: 0,
      pointHoverRadius: 6
    }]
  };

  const stats = [
    {
      title: 'Total Leads',
      value: data?.leads?.total || 0,
      change: data?.leads?.newThisMonth || 0,
      changeText: 'this month',
      isPositive: true,
      icon: UserGroupIcon,
      gradient: 'from-blue-500 to-blue-600',
      shadowColor: 'shadow-blue-500/20',
      link: '/leads'
    },
    {
      title: 'Active Clients',
      value: data?.clients?.active || 0,
      change: data?.clients?.total || 0,
      changeText: 'total clients',
      isPositive: true,
      icon: BuildingOfficeIcon,
      gradient: 'from-emerald-500 to-emerald-600',
      shadowColor: 'shadow-emerald-500/20',
      link: '/clients'
    },
    {
      title: 'Active Projects',
      value: data?.projects?.active || 0,
      change: data?.projects?.completedThisMonth || 0,
      changeText: 'completed',
      isPositive: true,
      icon: FolderIcon,
      gradient: 'from-violet-500 to-violet-600',
      shadowColor: 'shadow-violet-500/20',
      link: '/projects'
    },
    {
      title: 'Revenue',
      value: formatCurrency(data?.invoices?.paidThisMonth?.total),
      change: data?.invoices?.outstanding?.total || 0,
      changeText: 'outstanding',
      isCurrency: true,
      isPositive: false,
      icon: CurrencyDollarIcon,
      gradient: 'from-amber-500 to-orange-500',
      shadowColor: 'shadow-amber-500/20',
      link: '/invoices'
    }
  ];

  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}!
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">Here's what's happening with your business today.</p>
        </div>
        <div className="flex items-center gap-3">
          <select className="input text-sm bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 focus:ring-blue-500">
            <option>Last 30 days</option>
            <option>Last 7 days</option>
            <option>This month</option>
            <option>This quarter</option>
          </select>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 stagger-children">
        {stats.map((stat, index) => (
          <Link
            key={index}
            to={stat.link}
            className="group bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-xl hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-300 hover:-translate-y-1"
          >
            <div className="flex items-start justify-between">
              <div className={`p-3 rounded-xl bg-gradient-to-br ${stat.gradient} shadow-lg ${stat.shadowColor} group-hover:scale-110 transition-transform duration-300`}>
                <stat.icon className="h-6 w-6 text-white" />
              </div>
              <div className={`flex items-center gap-1 text-xs font-medium ${stat.isPositive ? 'text-emerald-600' : 'text-amber-600'}`}>
                {stat.isPositive ? <ArrowUpIcon className="h-3 w-3" /> : <ArrowTrendingUpIcon className="h-3 w-3" />}
                +{stat.isCurrency ? formatCurrency(stat.change) : stat.change}
              </div>
            </div>
            <div className="mt-4">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{stat.title}</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{stat.value}</p>
              <p className="text-xs text-slate-400 mt-1">{stat.changeText}</p>
            </div>
          </Link>
        ))}
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Lead Pipeline */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Lead Pipeline</h3>
              <p className="text-xs text-slate-500">{data?.leads?.total || 0} total leads</p>
            </div>
            <div className="text-right">
              <p className="text-xl font-bold text-blue-600 dark:text-blue-400">
                {(pipeline?.conversionRate || 0).toFixed(0)}%
              </p>
              <p className="text-xs text-slate-500">Conversion</p>
            </div>
          </div>
          <div className="h-52">
            <Doughnut
              data={pipelineChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: {
                    position: 'right',
                    labels: {
                      padding: 12,
                      usePointStyle: true,
                      pointStyle: 'circle',
                      font: { size: 11, family: 'Inter' }
                    }
                  }
                }
              }}
            />
          </div>
        </div>

        {/* Revenue Trend */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Revenue Trend</h3>
              <p className="text-xs text-slate-500">Monthly overview</p>
            </div>
            <div className="text-right">
              <p className="text-xl font-bold text-slate-900 dark:text-white">
                {formatCurrency(revenue?.totalRevenue)}
              </p>
              <p className="text-xs text-emerald-500 flex items-center justify-end gap-1">
                <ArrowUpIcon className="h-3 w-3" />
                12% vs last period
              </p>
            </div>
          </div>
          <div className="h-52">
            <Line
              key={`trend-${currency}`}
              data={trendData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11, family: 'Inter' } }
                  },
                  y: {
                    beginAtZero: true,
                    min: 0,
                    grid: { color: 'rgba(148, 163, 184, 0.1)' },
                    ticks: {
                      color: '#94a3b8',
                      font: { size: 11, family: 'Inter' },
                      callback: (value) => {
                        const converted = convertValue(value);
                        return currency === 'INR'
                          ? '₹' + Math.round(converted).toLocaleString('en-IN')
                          : '$' + Math.round(converted).toLocaleString('en-US');
                      }
                    }
                  }
                }
              }}
            />
          </div>
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Revenue by Service */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Revenue by Service</h3>
              <p className="text-xs text-slate-500">Performance breakdown</p>
            </div>
            <ChartBarIcon className="h-5 w-5 text-slate-400" />
          </div>
          <div className="h-52">
            <Bar
              key={`revenue-${currency}`}
              data={revenueChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 10, family: 'Inter' } }
                  },
                  y: {
                    beginAtZero: true,
                    min: 0,
                    grid: { color: 'rgba(148, 163, 184, 0.1)' },
                    ticks: {
                      color: '#94a3b8',
                      font: { size: 10, family: 'Inter' },
                      callback: (value) => {
                        const converted = convertValue(value);
                        return currency === 'INR'
                          ? '₹' + Math.round(converted).toLocaleString('en-IN')
                          : '$' + Math.round(converted).toLocaleString('en-US');
                      }
                    }
                  }
                }
              }}
            />
          </div>
        </div>

        {/* Team Utilization */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Team Utilization</h3>
              <p className="text-xs text-slate-500">Resource allocation</p>
            </div>
            <UserGroupIcon className="h-5 w-5 text-slate-400" />
          </div>
          <div className="space-y-3">
            {teamUtil?.team?.slice(0, 4).map((member) => (
              <div key={member.user._id} className="group">
                <div className="flex items-center gap-3 mb-1.5">
                  <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform duration-300 shadow-lg shadow-blue-500/20">
                    <span className="text-xs font-semibold text-white">
                      {member.user.firstName?.[0]}{member.user.lastName?.[0]}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {member.user.fullName || `${member.user.firstName} ${member.user.lastName}`}
                    </p>
                  </div>
                  <span className={`text-sm font-bold ${
                    member.allocation > 100 ? 'text-red-500' :
                    member.allocation > 80 ? 'text-emerald-500' : 'text-amber-500'
                  }`}>
                    {member.allocation}%
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      member.allocation > 100 ? 'bg-gradient-to-r from-red-500 to-red-400' :
                      member.allocation > 80 ? 'bg-gradient-to-r from-emerald-500 to-emerald-400' : 'bg-gradient-to-r from-amber-500 to-amber-400'
                    }`}
                    style={{ width: `${Math.min(member.allocation, 100)}%` }}
                  />
                </div>
              </div>
            ))}
            {(!teamUtil?.team || teamUtil.team.length === 0) && (
              <div className="text-center py-6">
                <UserGroupIcon className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-xs text-slate-500 mt-2">No team data available</p>
              </div>
            )}
          </div>
          <Link to="/team" className="mt-3 flex items-center justify-center text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400 font-medium group">
            View all members
            <ArrowRightIcon className="h-3.5 w-3.5 ml-1 group-hover:translate-x-1 transition-transform duration-300" />
          </Link>
        </div>
      </div>

      {/* Bottom Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Recent Activities */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Recent Activities</h3>
              <p className="text-xs text-slate-500">Latest updates</p>
            </div>
            <ClockIcon className="h-5 w-5 text-slate-400" />
          </div>
          <div className="space-y-3">
            {data?.recentActivities?.slice(0, 4).map((activity, index) => (
              <div key={index} className="flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors duration-200 group">
                <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30 flex-shrink-0 group-hover:scale-110 transition-transform duration-300">
                  <CheckCircleIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{activity.description}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activity.user?.firstName} {activity.user?.lastName} • {format(new Date(activity.createdAt), 'MMM d, h:mm a')}
                  </p>
                </div>
              </div>
            ))}
            {(!data?.recentActivities || data.recentActivities.length === 0) && (
              <div className="text-center py-6">
                <ClockIcon className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-xs text-slate-500 mt-2">No recent activities</p>
              </div>
            )}
          </div>
        </div>

        {/* Project Health */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Project Health</h3>
              <p className="text-xs text-slate-500">Current status overview</p>
            </div>
            <FolderIcon className="h-5 w-5 text-slate-400" />
          </div>
          <div className="grid grid-cols-3 gap-3 mb-4">
            <div className="text-center p-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 hover:scale-105 transition-transform duration-300 cursor-pointer">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 shadow-lg shadow-emerald-500/30 mb-2">
                <CheckCircleIcon className="h-5 w-5 text-white" />
              </div>
              <p className="text-xl font-bold text-emerald-600">{data?.projects?.healthy || 0}</p>
              <p className="text-xs text-slate-500">On Track</p>
            </div>
            <div className="text-center p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 hover:scale-105 transition-transform duration-300 cursor-pointer">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-gradient-to-br from-amber-500 to-orange-500 shadow-lg shadow-amber-500/30 mb-2">
                <ExclamationTriangleIcon className="h-5 w-5 text-white" />
              </div>
              <p className="text-xl font-bold text-amber-600">{data?.projects?.atRisk || 0}</p>
              <p className="text-xs text-slate-500">At Risk</p>
            </div>
            <div className="text-center p-3 rounded-xl bg-red-50 dark:bg-red-900/20 hover:scale-105 transition-transform duration-300 cursor-pointer">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-gradient-to-br from-red-500 to-rose-500 shadow-lg shadow-red-500/30 mb-2">
                <ExclamationTriangleIcon className="h-5 w-5 text-white" />
              </div>
              <p className="text-xl font-bold text-red-600">{data?.projects?.critical || 0}</p>
              <p className="text-xs text-slate-500">Critical</p>
            </div>
          </div>
          <Link to="/projects" className="flex items-center justify-center text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400 font-medium group">
            View all projects
            <ArrowRightIcon className="h-3.5 w-3.5 ml-1 group-hover:translate-x-1 transition-transform duration-300" />
          </Link>
        </div>
      </div>

      {/* Overdue Invoices Alert */}
      {data?.invoices?.overdue?.count > 0 && (
        <div className="bg-gradient-to-r from-red-500 to-rose-500 rounded-2xl p-5 shadow-xl shadow-red-500/20 animate-fade-in">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/20 rounded-xl">
                <CurrencyDollarIcon className="h-6 w-6 text-white" />
              </div>
              <div>
                <p className="text-base font-semibold text-white">
                  {data.invoices.overdue.count} Overdue Invoice{data.invoices.overdue.count > 1 ? 's' : ''}
                </p>
                <p className="text-sm text-red-100">
                  Total outstanding: {formatCurrency(data.invoices.overdue.total)}
                </p>
              </div>
            </div>
            <Link to="/invoices?status=overdue" className="px-5 py-2.5 bg-white text-red-600 font-semibold rounded-xl hover:bg-red-50 transition-all duration-300 shadow-lg hover:shadow-xl hover:-translate-y-0.5 text-sm">
              View Overdue
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
