import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useAuth } from './context/AuthContext';
import { useTheme } from './context/ThemeContext';
import { getTheme } from './theme/roleThemes';

// Layout
import Layout from './components/layout/Layout';

// Pages
import Welcome from './pages/Welcome';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Leads from './pages/Leads';
import LeadDetails from './pages/LeadDetails';
import Clients from './pages/Clients';
import ClientDetails from './pages/ClientDetails';
import ClientEdit from './pages/ClientEdit';
import CredentialFolderDetails from './pages/CredentialFolderDetails';
import Boards from './pages/Boards';
import BoardView from './pages/BoardView';
import Quotes from './pages/Quotes';
import QuoteDetails from './pages/QuoteDetails';
import Invoices from './pages/Invoices';
import InvoiceDetails from './pages/InvoiceDetails';
import Team from './pages/Team';
import TeamMember from './pages/TeamMember';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import Expenses from './pages/Expenses';
import Leave from './pages/Leave';
import Attendance from './pages/Attendance';
import Agreements from './pages/Agreements';
import Broadcasts from './pages/Broadcasts';
import Calendar from './pages/Calendar';
import Kpis from './pages/Kpis';
import KpiDetail from './pages/KpiDetail';
import GoalDetail from './pages/GoalDetail';
import { BILLING_ENABLED } from './config/features';
import Profile from './pages/Profile';
import InvoiceCreate from './pages/InvoiceCreate';
import QuoteCreate from './pages/QuoteCreate';
import UserManagement from './pages/UserManagement';

// Page → required .view permission (null = any authenticated user)
const PAGE_PERMISSION = {
  leads: 'leads.view',
  clients: 'clients.view',
  boards: 'boards.view',
  quotes: 'quotes.view',
  invoices: 'invoices.view',
  expenses: 'expenses.view',
  leave: 'leaves.view',
  attendance: 'attendance.view',
  agreements: 'agreements.view',
  broadcasts: 'broadcasts.view',
  calendar: 'calendar.view',
  kpis: null, // any signed-in user sees their own KPIs; the Team and Library tabs check their own permissions
  team: 'team.view',
  reports: 'reports.view',
  settings: 'settings.view',
  'user-management': 'users.view',
};

const hasPermission = (user, perm) =>
  !perm || user?.role === 'superadmin' || (user?.permissions || []).includes(perm);

const ProtectedRoute = ({ children, page, permission }) => {
  const { user, loading } = useAuth();
  const { isDarkMode } = useTheme();
  const theme = getTheme(user?.role, isDarkMode);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen"
        style={{ background: isDarkMode ? '#000000' : '#ffffff' }}>
        <div className="text-center">
          <div
            className="animate-spin rounded-full h-12 w-12 border-2 mx-auto mb-4"
            style={{ borderColor: theme?.accent || '#FF6B35', borderTopColor: 'transparent' }}
          />
          <p className="text-sm" style={{ color: isDarkMode ? 'rgba(255,255,255,0.3)' : '#000000' }}>Loading…</p>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const required = permission || (page ? PAGE_PERMISSION[page] : null);
  if (required && !hasPermission(user, required)) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
};

function App() {
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const theme = getTheme(user?.role, isDarkMode);

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#1A1A2E',
            color: '#fff',
            border: `1px solid ${theme?.sidebarBorder || 'rgba(255,255,255,0.1)'}`,
          },
          success: {
            iconTheme: { primary: theme?.accent || '#FF6B35', secondary: '#1A1A2E' },
          },
        }}
      />
      <Routes>
        {/* Public */}
        <Route path="/" element={<Welcome />} />
        <Route path="/login" element={<Login />} />

        {/* Main app */}
        <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
          <Route path="dashboard" element={<Dashboard />} />

          <Route path="expenses" element={
            <ProtectedRoute page="expenses"><Expenses /></ProtectedRoute>
          } />

          <Route path="agreements" element={
            <ProtectedRoute page="agreements"><Agreements /></ProtectedRoute>
          } />

          <Route path="leads" element={
            <ProtectedRoute page="leads"><Leads /></ProtectedRoute>
          } />
          <Route path="leads/:id" element={
            <ProtectedRoute page="leads"><LeadDetails /></ProtectedRoute>
          } />

          <Route path="clients" element={
            <ProtectedRoute page="clients"><Clients /></ProtectedRoute>
          } />
          <Route path="clients/:id" element={
            <ProtectedRoute page="clients"><ClientDetails /></ProtectedRoute>
          } />
          <Route path="clients/:id/edit" element={
            <ProtectedRoute permission="clients.edit"><ClientEdit /></ProtectedRoute>
          } />
          <Route path="clients/:clientId/credentials/:folderId" element={
            <ProtectedRoute permission="credentials.view"><CredentialFolderDetails /></ProtectedRoute>
          } />

          <Route path="boards" element={
            <ProtectedRoute page="boards"><Boards /></ProtectedRoute>
          } />
          <Route path="boards/:boardId" element={
            <ProtectedRoute page="boards"><BoardView /></ProtectedRoute>
          } />
          <Route path="boards/:boardId/cards/:cardId" element={
            <ProtectedRoute page="boards"><BoardView /></ProtectedRoute>
          } />

          {/* Quotes & Invoices are disconnected (pages kept, routes not registered). */}
          {BILLING_ENABLED && (
            <>
          <Route path="quotes" element={
            <ProtectedRoute page="quotes"><Quotes /></ProtectedRoute>
          } />
          <Route path="quotes/new" element={
            <ProtectedRoute page="quotes"><QuoteCreate /></ProtectedRoute>
          } />
          <Route path="quotes/:id" element={
            <ProtectedRoute page="quotes"><QuoteDetails /></ProtectedRoute>
          } />

          <Route path="invoices" element={
            <ProtectedRoute page="invoices"><Invoices /></ProtectedRoute>
          } />
          <Route path="invoices/new" element={
            <ProtectedRoute page="invoices"><InvoiceCreate /></ProtectedRoute>
          } />
          <Route path="invoices/:id" element={
            <ProtectedRoute page="invoices"><InvoiceDetails /></ProtectedRoute>
          } />

            </>
          )}

          <Route path="leave" element={
            <ProtectedRoute page="leave"><Leave /></ProtectedRoute>
          } />

          <Route path="attendance" element={
            <ProtectedRoute page="attendance"><Attendance /></ProtectedRoute>
          } />

          <Route path="calendar" element={
            <ProtectedRoute page="calendar"><Calendar /></ProtectedRoute>
          } />

          <Route path="kpis" element={
            <ProtectedRoute page="kpis"><Kpis /></ProtectedRoute>
          } />
          <Route path="kpis/goals/:goalId" element={
            <ProtectedRoute page="kpis"><GoalDetail /></ProtectedRoute>
          } />
          <Route path="kpis/:assignmentId" element={
            <ProtectedRoute page="kpis"><KpiDetail /></ProtectedRoute>
          } />

          <Route path="broadcasts" element={
            <ProtectedRoute page="broadcasts"><Broadcasts /></ProtectedRoute>
          } />

          <Route path="profile" element={<Profile />} />
          <Route path="team" element={
            <ProtectedRoute page="team"><Team /></ProtectedRoute>
          } />
          <Route path="team/:userId" element={
            <ProtectedRoute page="team"><TeamMember /></ProtectedRoute>
          } />
          <Route path="reports" element={
            <ProtectedRoute page="reports"><Reports /></ProtectedRoute>
          } />

          <Route path="user-management" element={
            <ProtectedRoute page="user-management"><UserManagement /></ProtectedRoute>
          } />
          <Route path="settings" element={
            <ProtectedRoute page="settings"><Settings /></ProtectedRoute>
          } />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default App;
