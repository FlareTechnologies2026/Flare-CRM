import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  UserGroupIcon, BuildingOfficeIcon, Squares2X2Icon, DocumentTextIcon, CurrencyDollarIcon,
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
import { DueBadge } from '../components/boards/ui';
import { BILLING_ENABLED } from '../config/features';
import { useJobRoles } from '../context/JobRolesContext';
import MyKpisWidget from '../components/kpis/MyKpisWidget';
import { Greeting, StatTiles, KpiPulse, PipelineColumns, ProjectsGrid, ActivityList, MyCardsList } from '../components/dashboard/widgets';
import { stageLabel } from '../utils/leadStages';
import { formatMoney } from '../utils/leadFormat';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler);

// ── Shared card style driven by role theme ──────────────────────────────────
const Card = ({ children, theme, className = '' }) => (
  <div className={`rounded-2xl p-5 ${className}`}
    style={{ background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, transition: 'background 0.3s, border 0.3s' }}>
    {children}
  </div>
);

// ── Super Admin dashboard (glass layout: stats, KPI pulse, lead pipeline, projects, activity) ─────────────────────
const AdminDashboard = ({ data, user }) => (
  <div className="space-y-8 pb-8">
    <Greeting user={user} subtitle="Here's how the business is doing today." />
    <StatTiles stats={[
      { title: 'Total leads', value: data?.leads?.total || 0, sub: `+${data?.leads?.newThisMonth || 0} this month · ${data?.leads?.overdueFollowUps || 0} follow-ups overdue`, icon: UserGroupIcon, to: '/leads' },
      { title: 'Active clients', value: data?.clients?.active || 0, sub: `${data?.clients?.total || 0} in total`, icon: BuildingOfficeIcon, to: '/clients' },
      { title: 'Pipeline value', value: formatMoney(data?.leads?.pipelineValue || 0, 'INR'), sub: 'open leads with a proposal', icon: ArrowTrendingUpIcon, to: '/reports?report=lead-pipeline' },
      { title: 'My open cards', value: data?.cards?.openCards || 0, sub: `${data?.cards?.overdueCards || 0} overdue · ${data?.cards?.completedThisMonth || 0} done this month`, icon: Squares2X2Icon, to: '/boards' },
    ]} />
    <KpiPulse />
    <PipelineColumns />
    <ProjectsGrid />
    <ActivityList items={data?.recentActivities} />
  </div>
);

// ── Sales dashboard ──────────────────────────────────────────────────────────
const SalesDashboard = ({ data, pipeline, theme, user }) => {
  const { formatCurrency } = useCurrency();
  const pipelineChartData = {
    labels: pipeline?.pipeline?.map(p => stageLabel(p.stage)) || [],
    datasets: [{ data: pipeline?.pipeline?.map(p => p.count) || [],
      backgroundColor: ['#FF4500','#FF6B35','#FF8C00','#FFD700','#00C9B1','#A855F7'],
      borderWidth: 0, cutout: '70%' }]
  };
  const stats = [
    { title: 'My Leads', value: data?.leads?.total||0, sub: `+${data?.leads?.newThisMonth||0} this month`, icon: UserGroupIcon, link: '/leads' },
    { title: 'My Clients', value: data?.clients?.active||0, sub: `${data?.clients?.total||0} total`, icon: BuildingOfficeIcon, link: '/clients' },
    ...(BILLING_ENABLED ? [
      { title: 'Open Quotes', value: data?.quotes?.pending||0, sub: 'awaiting response', icon: DocumentTextIcon, link: '/quotes' },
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

// ── Employee dashboard (everyone who isn't Super Admin) ──────────────────────────────────────────────────────────
const EmployeeDashboard = ({ data, user, subtitle, theme }) => (
  <div className="space-y-8 pb-8">
    <Greeting user={user} subtitle={subtitle} />
    <StatTiles stats={[
      { title: 'Open cards', value: data?.cards?.openCards || 0, sub: 'assigned to you', icon: BoltIcon, to: '/boards' },
      { title: 'Overdue', value: data?.cards?.overdueCards || 0, sub: 'need attention', icon: ExclamationTriangleIcon, to: '/boards', tone: 'bad' },
      { title: 'Completed', value: data?.cards?.completedThisMonth || 0, sub: 'this month', icon: CheckCircleIcon, to: '/boards' },
      { title: 'Boards', value: data?.cards?.boards || 0, sub: 'you are on', icon: Squares2X2Icon, to: '/boards' },
    ]} />
    <KpiPulse personal />
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <MyCardsList DueBadge={DueBadge} load={() => dashboardAPI.getMyWork().then((r) => r.data.data)} />
      <MyKpisWidget theme={theme} />
    </div>
    <ProjectsGrid scope="mine" title="Your projects" hint="Boards you are on" />
    <ActivityList items={data?.recentActivities} title="Your recent activity" />
  </div>
);

// ── Main export — picks the dashboard by role ────────────────────────────────────────────────────────────────────
const Dashboard = () => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const { jobRoleLabel } = useJobRoles();
  const theme = getTheme(user?.role, isDarkMode);

  useEffect(() => {
    let cancelled = false;
    dashboardAPI.getOverview()
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((e) => console.error('Dashboard error:', e))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6" aria-hidden="true">
        <div className="h-10 w-72 animate-pulse rounded-full bg-white/60 dark:bg-white/[0.05]" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-36 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" />)}</div>
        <div className="h-64 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" />
      </div>
    );
  }

  if (user?.role === 'superadmin') return <AdminDashboard data={data} user={user} />;
  // Disconnected: no role can be 'sales' after the Access Level migration (buildspec-13).
  // SalesDashboard is kept above, unreferenced, for easy re-enabling if a dedicated
  // sales distinction returns.
  // if (user?.role === 'sales') return <SalesDashboard data={data} pipeline={pipeline} theme={theme} user={user} />;
  const subtitle = user?.role === 'fte' ? 'Your boards, cards and KPIs.' : `${jobRoleLabel(user?.jobRole) || user?.title || 'Intern'} · Flare Technologies`;
  return <EmployeeDashboard data={data} user={user} subtitle={subtitle} theme={theme} />;
};

export default Dashboard;
