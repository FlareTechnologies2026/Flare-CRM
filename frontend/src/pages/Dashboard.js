import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  UserGroupIcon, BuildingOfficeIcon, FolderIcon, CurrencyDollarIcon,
  ArrowUpIcon, ClockIcon, CheckCircleIcon, ExclamationTriangleIcon,
  ChartBarIcon, ArrowRightIcon, ArrowTrendingUpIcon, BoltIcon,
  MegaphoneIcon, PaintBrushIcon, CodeBracketIcon,
} from '@heroicons/react/24/outline';
import { dashboardAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getTheme } from '../theme/roleThemes';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler } from 'chart.js';
import { Doughnut, Bar, Line } from 'react-chartjs-2';
import { formatDate } from '../utils/dateUtils';
import { StatusBadge } from '../components/common/Badge';
import { HealthCell } from '../components/common/HealthIndicator';
import { BILLING_ENABLED } from '../config/features';
import { useJobRoles } from '../context/JobRolesContext';
import MyKpisWidget from '../components/kpis/MyKpisWidget';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler);

// ── Shared card style driven by role theme ──────────────────────────────────
const Card = ({ children, theme, className = '' }) => (
  <div className={`rounded-2xl p-5 ${className}`}
    style={{ background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, transition: 'background 0.3s, border 0.3s' }}>
    {children}
  </div>
);

// ── "Your Cards" + "Your Projects" for employee dashboards ───────────────────
// Fetched from /dashboard/my-work, which is keyed to the logged-in user on the server.
const MyWork = ({ theme }) => {
  const [work, setWork] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    dashboardAPI.getMyWork()
      .then((res) => { if (!cancelled) setWork(res.data.data); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const now = new Date();
  const emptyText = (text) => (
    <p className="text-center py-6 text-sm" style={{ color: theme.textMuted }}>{text}</p>
  );
  const body = (items, empty, render) => {
    if (failed) return emptyText('Could not load this right now');
    if (!work) return emptyText('Loading…');
    if (items.length === 0) return emptyText(empty);
    return <div className="space-y-2 max-h-72 overflow-y-auto pr-1">{items.map(render)}</div>;
  };

  const cards = work?.cards || [];
  const projects = work?.projects || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card theme={theme}>
        <p className="font-semibold text-sm mb-3" style={{ color: theme.textPrimary }}>Your Cards</p>
        {body(cards, 'No cards assigned to you.', (card) => {
          const overdue = card.deadline && new Date(card.deadline) < now;
          return (
            <Link key={card._id} to={`/projects/${card.project._id}`}
              className="flex items-center justify-between gap-3 p-2.5 rounded-xl transition-opacity hover:opacity-80"
              style={{ background: theme.rowBg }}>
              <div className="min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: theme.textPrimary }}>{card.title}</p>
                <p className="text-xs truncate" style={{ color: theme.textMuted }}>
                  {card.project.name}
                  {card.deadline && (
                    <span className={overdue ? 'text-red-500 font-medium' : ''}>
                      {' · '}{overdue ? 'Overdue' : 'Due'} {formatDate(card.deadline, 'MMM d, h:mm a')}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex-shrink-0"><StatusBadge status={card.status} /></div>
            </Link>
          );
        })}
      </Card>

      <Card theme={theme}>
        <p className="font-semibold text-sm mb-3" style={{ color: theme.textPrimary }}>Your Projects</p>
        {body(projects, 'No projects assigned to you.', (project) => (
          <Link key={project._id} to={`/projects/${project._id}`}
            className="flex items-center justify-between gap-3 p-2.5 rounded-xl transition-opacity hover:opacity-80"
            style={{ background: theme.rowBg }}>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate" style={{ color: theme.textPrimary }}>{project.name}</p>
              <p className="text-xs truncate" style={{ color: theme.textMuted }}>{project.client?.companyName || project.code}</p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <HealthCell percentage={project.deadlineHealth} status={project.healthStatus} />
              <StatusBadge status={project.status} />
            </div>
          </Link>
        ))}
      </Card>
    </div>
  );
};

// ── Super Admin full dashboard ───────────────────────────────────────────────
const AdminDashboard = ({ data, revenue, pipeline, teamUtil, theme }) => {
  const { currency, formatCurrency, convertValue } = useCurrency();

  const pipelineChartData = {
    labels: pipeline?.pipeline?.map(p => p.stage.charAt(0).toUpperCase() + p.stage.slice(1).replace('_', ' ')) || [],
    datasets: [{ data: pipeline?.pipeline?.map(p => p.count) || [],
      backgroundColor: ['#FF4500','#FF8C00','#FFD700','#00C9B1','#0099FF','#A855F7'],
      borderWidth: 0, cutout: '75%' }]
  };
  const revenueChartData = {
    labels: revenue?.byService?.map(s => s.service?.name || 'Other') || [],
    datasets: [{ label: 'Revenue', data: revenue?.byService?.map(s => s.revenue) || [],
      backgroundColor: ['rgba(255,69,0,0.8)','rgba(255,140,0,0.8)','rgba(0,201,177,0.8)','rgba(168,85,247,0.8)','rgba(0,153,255,0.8)'],
      borderRadius: 8, borderSkipped: false }]
  };
  const trendData = {
    labels: ['Jan','Feb','Mar','Apr','May','Jun'],
    datasets: [{ label: 'Revenue', data: revenue?.monthly || [0,0,0,0,0,0],
      fill: true, backgroundColor: 'rgba(255,69,0,0.08)', borderColor: '#FF4500',
      borderWidth: 3, tension: 0.4, pointRadius: 0, pointHoverRadius: 6 }]
  };
  const stats = [
    { title: 'Total Leads', value: data?.leads?.total || 0, sub: `+${data?.leads?.newThisMonth||0} this month`, icon: UserGroupIcon, link: '/leads' },
    { title: 'Active Clients', value: data?.clients?.active || 0, sub: `${data?.clients?.total||0} total`, icon: BuildingOfficeIcon, link: '/clients' },
    { title: 'Active Projects', value: data?.projects?.active || 0, sub: `${data?.projects?.completedThisMonth||0} completed`, icon: FolderIcon, link: '/projects' },
    ...(BILLING_ENABLED ? [{ title: 'Revenue', value: formatCurrency(data?.invoices?.paidThisMonth?.total), sub: `${formatCurrency(data?.invoices?.outstanding?.total||0)} outstanding`, icon: CurrencyDollarIcon, link: '/invoices' }] : []),
  ];
  const tickOpts = { color: theme.chartTick, font: { size: 10, family: 'Inter' } };
  const gridOpts = { color: theme.chartGrid };

  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: theme.textPrimary }}>
          {new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 18 ? 'Good afternoon' : 'Good evening'}, Adity 👋
        </h1>
        <p className="mt-1 text-sm" style={{ color: theme.textSecondary }}>Here's your business overview.</p>
      </div>

      {/* Stats */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${BILLING_ENABLED ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
        {stats.map((s, i) => (
          <Link key={i} to={s.link}
            className="rounded-2xl p-5 transition-all duration-300 hover:-translate-y-1 group"
            style={{ background: theme.cardBg, border: `1px solid ${theme.cardBorder}` }}>
            <div className="flex items-center justify-between mb-4">
              <div className="p-2.5 rounded-xl" style={{ background: `${theme.accent}18` }}>
                <s.icon className="h-5 w-5" style={{ color: theme.accent }} />
              </div>
              <ArrowUpIcon className="h-4 w-4" style={{ color: theme.accent }} />
            </div>
            <p className="text-2xl font-bold" style={{ color: theme.textPrimary }}>{s.value}</p>
            <p className="text-sm mt-0.5" style={{ color: theme.textSecondary }}>{s.title}</p>
            <p className="text-xs mt-1" style={{ color: theme.accent }}>{s.sub}</p>
          </Link>
        ))}
      </div>

      {/* Charts row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Lead Pipeline</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>{data?.leads?.total||0} total leads</p></div>
            <div className="text-right"><p className="text-lg font-bold" style={{ color: theme.accent }}>{(pipeline?.conversionRate||0).toFixed(0)}%</p>
              <p className="text-xs" style={{ color: theme.textSecondary }}>Conversion</p></div>
          </div>
          <div className="h-48"><Doughnut data={pipelineChartData} options={{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{ position:'right', labels:{ color: theme.textSecondary, padding:10, usePointStyle:true, font:{size:10} } } } }} /></div>
        </Card>
        {BILLING_ENABLED ? (
        <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Revenue Trend</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>Monthly overview</p></div>
            <div className="text-right"><p className="text-lg font-bold" style={{ color: theme.textPrimary }}>{formatCurrency(revenue?.totalRevenue)}</p>
              <p className="text-xs flex items-center justify-end gap-1" style={{ color: '#00C9B1' }}><ArrowUpIcon className="h-3 w-3" />12% vs last period</p></div>
          </div>
          <div className="h-48"><Line key={`trend-${currency}`} data={trendData} options={{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}}, scales:{ x:{grid:{display:false}, ticks:tickOpts}, y:{beginAtZero:true, grid:gridOpts, ticks:{...tickOpts, callback:(v)=>{ const c=convertValue(v); return currency==='INR'?'₹'+Math.round(c).toLocaleString('en-IN'):'$'+Math.round(c).toLocaleString('en-US'); } } } } }} /></div>
        </Card>
        ) : (
        <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Project Health</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>Current status</p></div>
            <FolderIcon className="h-5 w-5" style={{ color: theme.textSecondary }} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[{ label:'On Track', val:data?.projects?.healthy||0, color:'#00C851' },
              { label:'At Risk', val:data?.projects?.atRisk||0, color:'#FF8C00' },
              { label:'Critical', val:data?.projects?.critical||0, color:'#FF4500' }].map(h => (
              <div key={h.label} className="text-center p-3 rounded-xl" style={{ background:`${h.color}10`, border:`1px solid ${h.color}20` }}>
                <p className="text-2xl font-bold" style={{ color: h.color }}>{h.val}</p>
                <p className="text-xs mt-1" style={{ color: theme.textSecondary }}>{h.label}</p>
              </div>
            ))}
          </div>
          <Link to="/projects" className="mt-4 flex items-center justify-center text-xs font-medium gap-1" style={{ color: theme.accent }}>
            View all projects <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </Card>
        )}
      </div>

      {BILLING_ENABLED && (
      <>
      {/* Charts row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Revenue by Service</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>Performance breakdown</p></div>
            <ChartBarIcon className="h-5 w-5" style={{ color: theme.textSecondary }} />
            <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Project Health</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>Current status</p></div>
            <FolderIcon className="h-5 w-5" style={{ color: theme.textSecondary }} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[{ label:'On Track', val:data?.projects?.healthy||0, color:'#00C851' },
              { label:'At Risk', val:data?.projects?.atRisk||0, color:'#FF8C00' },
              { label:'Critical', val:data?.projects?.critical||0, color:'#FF4500' }].map(h => (
              <div key={h.label} className="text-center p-3 rounded-xl" style={{ background:`${h.color}10`, border:`1px solid ${h.color}20` }}>
                <p className="text-2xl font-bold" style={{ color: h.color }}>{h.val}</p>
                <p className="text-xs mt-1" style={{ color: theme.textSecondary }}>{h.label}</p>
              </div>
            ))}
          </div>
          <Link to="/projects" className="mt-4 flex items-center justify-center text-xs font-medium gap-1" style={{ color: theme.accent }}>
            View all projects <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </Card>
      </div>
          <div className="h-48"><Bar key={`rev-${currency}`} data={revenueChartData} options={{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}}, scales:{ x:{grid:{display:false}, ticks:tickOpts}, y:{beginAtZero:true, grid:gridOpts, ticks:{...tickOpts, callback:(v)=>{ const c=convertValue(v); return currency==='INR'?'₹'+Math.round(c).toLocaleString('en-IN'):'$'+Math.round(c).toLocaleString('en-US'); } } } } }} /></div>
        </Card>
      </div>
      </>
      )}

      {/* Recent Activities */}
      <Card theme={theme}>
        <div className="flex justify-between mb-4">
          <p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>Recent Activities</p>
          <ClockIcon className="h-5 w-5" style={{ color: theme.textSecondary }} />
        </div>
        <div className="space-y-2">
          {data?.recentActivities?.slice(0,5).map((a, i) => (
            <div key={i} className="flex items-start gap-3 p-2.5 rounded-xl" style={{ background: theme.rowBg }}>
              <div className="p-1.5 rounded-lg mt-0.5" style={{ background:`${theme.accent}18` }}>
                <CheckCircleIcon className="h-3.5 w-3.5" style={{ color: theme.accent }} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate" style={{ color: theme.textPrimary }}>{a.description}</p>
                <p className="text-xs mt-0.5" style={{ color: theme.textMuted }}>{a.user?.firstName} • {formatDate(a.createdAt,'MMM d, h:mm a')}</p>
              </div>
            </div>
          ))}
          {(!data?.recentActivities || data.recentActivities.length === 0) && (
            <p className="text-center py-4 text-sm" style={{ color: theme.textMuted }}>No recent activities</p>
          )}
        </div>
      </Card>

      {/* Overdue alert */}
      {BILLING_ENABLED && data?.invoices?.overdue?.count > 0 && (
        <div className="rounded-2xl p-5" style={{ background:'linear-gradient(135deg,#FF4500,#FF6B35)', boxShadow:'0 8px 24px rgba(255,69,0,0.3)' }}>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl" style={{ background:'rgba(255,255,255,0.15)' }}>
                <CurrencyDollarIcon className="h-6 w-6 text-white" />
              </div>
              <div>
                <p className="font-semibold text-white">{data.invoices.overdue.count} Overdue Invoice{data.invoices.overdue.count>1?'s':''}</p>
                <p className="text-sm" style={{ color: theme.textSecondary }}>Outstanding: {formatCurrency(data.invoices.overdue.total)}</p>
              </div>
            </div>
            <Link to="/invoices?status=overdue" className="px-4 py-2 rounded-xl text-sm font-semibold" style={{ background:'rgba(255,255,255,0.9)', color:'#FF4500' }}>View</Link>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Sales dashboard ──────────────────────────────────────────────────────────
const SalesDashboard = ({ data, pipeline, theme, user }) => {
  const { formatCurrency } = useCurrency();
  const pipelineChartData = {
    labels: pipeline?.pipeline?.map(p => p.stage.charAt(0).toUpperCase() + p.stage.slice(1).replace('_',' ')) || [],
    datasets: [{ data: pipeline?.pipeline?.map(p => p.count) || [],
      backgroundColor: ['#FF4500','#FF6B35','#FF8C00','#FFD700','#00C9B1','#A855F7'],
      borderWidth: 0, cutout: '70%' }]
  };
  const stats = [
    { title: 'My Leads', value: data?.leads?.total||0, sub: `+${data?.leads?.newThisMonth||0} this month`, icon: UserGroupIcon, link: '/leads' },
    { title: 'My Clients', value: data?.clients?.active||0, sub: `${data?.clients?.total||0} total`, icon: BuildingOfficeIcon, link: '/clients' },
    ...(BILLING_ENABLED ? [
      { title: 'Open Quotes', value: data?.quotes?.pending||0, sub: 'awaiting response', icon: FolderIcon, link: '/quotes' },
      { title: 'Invoiced', value: formatCurrency(data?.invoices?.paidThisMonth?.total), sub: `${formatCurrency(data?.invoices?.outstanding?.total||0)} outstanding`, icon: CurrencyDollarIcon, link: '/invoices' },
    ] : []),
  ];
  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: theme.textPrimary }}>Hey, {user?.firstName} 👋</h1>
        <p className="text-sm mt-1" style={{ color: theme.textSecondary }}>Your growth pipeline at a glance.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((s,i) => (
          <Link key={i} to={s.link} className="rounded-2xl p-5 hover:-translate-y-1 transition-all duration-300"
            style={{ background:theme.cardBg, border:`1px solid ${theme.cardBorder}` }}>
            <div className="flex items-center justify-between mb-4">
              <div className="p-2.5 rounded-xl" style={{ background:`${theme.accent}18` }}>
                <s.icon className="h-5 w-5" style={{ color:theme.accent }} />
              </div>
              <ArrowTrendingUpIcon className="h-4 w-4" style={{ color:theme.accent }} />
            </div>
            <p className="text-2xl font-bold" style={{ color: theme.textPrimary }}>{s.value}</p>
            <p className="text-sm mt-0.5" style={{ color: theme.textSecondary }}>{s.title}</p>
            <p className="text-xs mt-1" style={{ color:theme.accent }}>{s.sub}</p>
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card theme={theme}>
          <div className="flex justify-between mb-4">
            <div><p className="font-semibold text-sm" style={{ color: theme.textPrimary }}>My Lead Pipeline</p>
              <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>{data?.leads?.total||0} leads assigned to you</p></div>
            <p className="text-lg font-bold" style={{ color:theme.accent }}>{(pipeline?.conversionRate||0).toFixed(0)}%</p>
          </div>
          <div className="h-48"><Doughnut data={pipelineChartData} options={{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{ position:'right', labels:{ color: theme.textSecondary, padding:10, usePointStyle:true, font:{size:10} } } } }} /></div>
        </Card>
        <Card theme={theme}>
          <p className="font-semibold text-sm mb-4" style={{ color: theme.textPrimary }}>Recent Activities</p>
          <div className="space-y-2">
            {data?.recentActivities?.slice(0,5).map((a,i) => (
              <div key={i} className="flex items-start gap-3 p-2.5 rounded-xl" style={{ background: theme.rowBg }}>
                <div className="p-1.5 rounded-lg mt-0.5" style={{ background:`${theme.accent}18` }}>
                  <CheckCircleIcon className="h-3.5 w-3.5" style={{ color:theme.accent }} />
                </div>
                <div><p className="text-sm truncate" style={{ color: theme.textPrimary }}>{a.description}</p>
                  <p className="text-xs mt-0.5" style={{ color: theme.textMuted }}>{formatDate(a.createdAt,'MMM d, h:mm a')}</p></div>
              </div>
            ))}
            {(!data?.recentActivities||data.recentActivities.length===0) && (
              <p className="text-center py-6 text-sm" style={{ color: theme.textMuted }}>No recent activities yet</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};

// ── Developer dashboard ──────────────────────────────────────────────────────
const DevDashboard = ({ data, theme, user }) => {
  const stats = [
    { title: 'Active Projects', value: data?.projects?.active||0, sub: `${data?.projects?.completedThisMonth||0} completed`, icon: CodeBracketIcon, link: '/projects' },
    { title: 'On Track', value: data?.projects?.healthy||0, sub: 'healthy projects', icon: CheckCircleIcon, link: '/projects' },
    { title: 'At Risk', value: data?.projects?.atRisk||0, sub: 'need attention', icon: ExclamationTriangleIcon, link: '/projects' },
    { title: 'Team Members', value: data?.team?.total||0, sub: 'in your team', icon: UserGroupIcon, link: '/team' },
  ];
  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: theme.textPrimary }}>Hey, {user?.firstName} 👋</h1>
        <p className="text-sm mt-1" style={{ color: theme.textSecondary }}>Your assigned projects and tasks.</p>
      </div>
      <MyWork theme={theme} />
      <MyKpisWidget theme={theme} />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((s,i) => (
          <Link key={i} to={s.link} className="rounded-2xl p-5 hover:-translate-y-1 transition-all duration-300"
            style={{ background:theme.cardBg, border:`1px solid ${theme.cardBorder}` }}>
            <div className="flex items-center justify-between mb-4">
              <div className="p-2.5 rounded-xl" style={{ background:`${theme.accent}18` }}>
                <s.icon className="h-5 w-5" style={{ color:theme.accent }} />
              </div>
            </div>
            <p className="text-2xl font-bold" style={{ color: theme.textPrimary }}>{s.value}</p>
            <p className="text-sm mt-0.5" style={{ color: theme.textSecondary }}>{s.title}</p>
            <p className="text-xs mt-1" style={{ color:theme.accent }}>{s.sub}</p>
          </Link>
        ))}
      </div>
      <Card theme={theme}>
        <p className="font-semibold text-sm mb-4" style={{ color: theme.textPrimary }}>Recent Activities</p>
        <div className="space-y-2">
          {data?.recentActivities?.slice(0,6).map((a,i) => (
            <div key={i} className="flex items-start gap-3 p-2.5 rounded-xl" style={{ background: theme.rowBg }}>
              <div className="p-1.5 rounded-lg mt-0.5" style={{ background:`${theme.accent}18` }}>
                <CheckCircleIcon className="h-3.5 w-3.5" style={{ color:theme.accent }} />
              </div>
              <div><p className="text-sm truncate" style={{ color: theme.textPrimary }}>{a.description}</p>
                <p className="text-xs mt-0.5" style={{ color: theme.textMuted }}>{formatDate(a.createdAt,'MMM d, h:mm a')}</p></div>
            </div>
          ))}
          {(!data?.recentActivities||data.recentActivities.length===0) && (
            <p className="text-center py-6 text-sm" style={{ color: theme.textMuted }}>No recent activities</p>
          )}
        </div>
      </Card>
    </div>
  );
};

// ── Intern dashboard ─────────────────────────────────────────────────────────
const InternDashboard = ({ data, theme, user }) => {
  const { jobRoleLabel } = useJobRoles();
  const taskStats = [
    { title: 'Assigned Tasks', value: data?.projects?.active||0, sub: 'currently active', icon: BoltIcon, link: '/projects' },
    { title: 'Completed', value: data?.projects?.completedThisMonth||0, sub: 'this month', icon: CheckCircleIcon, link: '/projects' },
  ];
  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: theme.textPrimary }}>Hey, {user?.firstName} 👋</h1>
        <p className="text-sm mt-1" style={{ color: theme.textSecondary }}>
          {jobRoleLabel(user?.jobRole) || user?.title || 'Intern'} · Flare Technologies
        </p>
      </div>
      <MyWork theme={theme} />
      <MyKpisWidget theme={theme} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {taskStats.map((s,i) => (
          <Link key={i} to={s.link} className="rounded-2xl p-6 hover:-translate-y-1 transition-all duration-300"
            style={{ background:theme.cardBg, border:`1px solid ${theme.cardBorder}` }}>
            <div className="p-2.5 rounded-xl w-fit mb-4" style={{ background:`${theme.accent}18` }}>
              <s.icon className="h-5 w-5" style={{ color:theme.accent }} />
            </div>
            <p className="text-3xl font-bold" style={{ color: theme.textPrimary }}>{s.value}</p>
            <p className="text-sm mt-1" style={{ color: theme.textSecondary }}>{s.title}</p>
            <p className="text-xs mt-1" style={{ color:theme.accent }}>{s.sub}</p>
          </Link>
        ))}
      </div>
      <Card theme={theme}>
        <p className="font-semibold text-sm mb-4" style={{ color: theme.textPrimary }}>My Recent Activity</p>
        <div className="space-y-2">
          {data?.recentActivities?.slice(0,5).map((a,i) => (
            <div key={i} className="flex items-start gap-3 p-2.5 rounded-xl" style={{ background: theme.rowBg }}>
              <div className="p-1.5 rounded-lg mt-0.5" style={{ background:`${theme.accent}18` }}>
                <CheckCircleIcon className="h-3.5 w-3.5" style={{ color:theme.accent }} />
              </div>
              <div><p className="text-sm truncate" style={{ color: theme.textPrimary }}>{a.description}</p>
                <p className="text-xs mt-0.5" style={{ color: theme.textMuted }}>{formatDate(a.createdAt,'MMM d, h:mm a')}</p></div>
            </div>
          ))}
          {(!data?.recentActivities||data.recentActivities.length===0) && (
            <div className="text-center py-8">
              <MegaphoneIcon className="h-8 w-8 mx-auto mb-2" style={{ color: theme.textMuted }} />
              <p className="text-sm" style={{ color: theme.textMuted }}>No activity yet</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};

// ── Main export — picks dashboard by role ────────────────────────────────────
const Dashboard = () => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [revenue, setRevenue] = useState(null);
  const [pipeline, setPipeline] = useState(null);
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const theme = getTheme(user?.role, isDarkMode);

  useEffect(() => { fetchData(); }, []);

  const fetchData = async () => {
    try {
      const [dashRes, revRes, pipRes] = await Promise.all([
        dashboardAPI.getOverview(),
        user?.role === 'superadmin' && BILLING_ENABLED ? dashboardAPI.getRevenue() : Promise.resolve({ data: { data: null } }),
        user?.role === 'superadmin' ? dashboardAPI.getPipeline() : Promise.resolve({ data: { data: null } }),
      ]);
      setData(dashRes.data.data);
      setRevenue(revRes.data.data);
      setPipeline(pipRes.data.data);
    } catch (e) {
      console.error('Dashboard error:', e);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-2 mx-auto mb-4"
            style={{ borderColor: theme.accent, borderTopColor: 'transparent' }} />
          <p className="text-sm" style={{ color: theme.textSecondary }}>Loading…</p>
        </div>
      </div>
    );
  }

  if (user?.role === 'superadmin') return <AdminDashboard data={data} revenue={revenue} pipeline={pipeline} theme={theme} />;
  // Disconnected: no role can be 'sales' after the Access Level migration (buildspec-13).
  // SalesDashboard is kept below, unreferenced, for easy re-enabling if a dedicated
  // sales distinction returns.
  // if (user?.role === 'sales') return <SalesDashboard data={data} pipeline={pipeline} theme={theme} user={user} />;
  if (user?.role === 'fte') return <DevDashboard data={data} theme={theme} user={user} />;
  return <InternDashboard data={data} theme={theme} user={user} />;
};

export default Dashboard;



