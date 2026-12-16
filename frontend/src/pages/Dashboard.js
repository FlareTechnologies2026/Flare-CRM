import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  UserGroupIcon, BuildingOfficeIcon, Squares2X2Icon,
  ArrowUpIcon, ClockIcon, CheckCircleIcon, ExclamationTriangleIcon,
  ChartBarIcon, ArrowRightIcon, ArrowTrendingUpIcon, BoltIcon,
  MegaphoneIcon, PaintBrushIcon, CodeBracketIcon,
} from '@heroicons/react/24/outline';
import { dashboardAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getTheme } from '../theme/roleThemes';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler } from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { DueBadge } from '../components/boards/ui';
import { useJobRoles } from '../context/JobRolesContext';
import MyKpisWidget from '../components/kpis/MyKpisWidget';
import TodayCard from '../components/attendance/TodayCard';
import { can } from '../components/leaves/leaveUtils';
import { Greeting, StatTiles, KpiPulse, PipelineColumns, ProjectsGrid, ActivityList, MyCardsList } from '../components/dashboard/widgets';
import { formatMoney } from '../utils/leadFormat';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler);

// ── Super Admin dashboard (glass layout: stats, KPI pulse, lead pipeline, projects, activity) ─────────────────────
const AdminDashboard = ({ data, user }) => (
  <div className="space-y-8 pb-8">
    <Greeting user={user} subtitle="Here's how the business is doing today." />
    {can(user, 'attendance.mark') && <TodayCard compact canMark />}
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

// ── Employee dashboard (everyone who isn't Super Admin) ──────────────────────────────────────────────────────────
const EmployeeDashboard = ({ data, user, subtitle, theme }) => (
  <div className="space-y-8 pb-8">
    <Greeting user={user} subtitle={subtitle} />
    {can(user, 'attendance.mark') && <TodayCard compact canMark />}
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
  const subtitle = user?.role === 'fte' ? 'Your boards, cards and KPIs.' : `${jobRoleLabel(user?.jobRole) || user?.title || 'Intern'} · Flare Technologies`;
  return <EmployeeDashboard data={data} user={user} subtitle={subtitle} theme={theme} />;
};

export default Dashboard;
