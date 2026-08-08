import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useAuth } from './context/AuthContext';

// Layout
import Layout from './components/layout/Layout';

// Pages
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Leads from './pages/Leads';
import LeadDetails from './pages/LeadDetails';
import Clients from './pages/Clients';
import ClientDetails from './pages/ClientDetails';
import Projects from './pages/Projects';
import ProjectDetails from './pages/ProjectDetails';
import Quotes from './pages/Quotes';
import QuoteDetails from './pages/QuoteDetails';
import Invoices from './pages/Invoices';
import InvoiceDetails from './pages/InvoiceDetails';
import Team from './pages/Team';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import Expenses from './pages/Expenses';
import Profile from './pages/Profile';
import ProjectCreate from './pages/ProjectCreate';
import InvoiceCreate from './pages/InvoiceCreate';
import QuoteCreate from './pages/QuoteCreate';
import UserManagement from './pages/UserManagement';

// Protected Route Component
const ProtectedRoute = ({ children, roles }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
};

function App() {
  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#0a1f3f',
            color: '#fff',
          },
          success: {
            iconTheme: {
              primary: '#edbc5c',
              secondary: '#0a1f3f',
            },
          },
        }}
      />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/expenses" element={<ProtectedRoute><Expenses /></ProtectedRoute>} />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />

          {/* Leads */}
          <Route path="leads" element={<Leads />} />
          <Route path="leads/:id" element={<LeadDetails />} />

          {/* Clients */}
          <Route path="clients" element={<Clients />} />
          <Route path="clients/:id" element={<ClientDetails />} />

          {/* Projects */}
          <Route path="projects" element={<Projects />} />
          <Route path="projects/new" element={<ProjectCreate />} />
          <Route path="projects/:id" element={<ProjectDetails />} />

          {/* Quotes */}
          <Route path="quotes" element={<Quotes />} />
          <Route path="quotes/new" element={<QuoteCreate />} />
          <Route path="quotes/:id" element={<QuoteDetails />} />

          {/* Invoices */}
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/new" element={<InvoiceCreate />} />
          <Route path="invoices/:id" element={<InvoiceDetails />} />

          {/* Profile */}
          <Route path="profile" element={<Profile />} />

          {/* Team */}
          <Route path="team" element={<Team />} />

          {/* Reports */}
          <Route path="reports" element={<Reports />} />

          {/* User Management (Superadmin only) */}
          <Route
            path="user-management"
            element={
              <ProtectedRoute roles={['superadmin']}>
                <UserManagement />
              </ProtectedRoute>
            }
          />

          {/* Settings (Admin only) */}
          <Route
            path="settings"
            element={
              <ProtectedRoute roles={['superadmin', 'admin']}>
                <Settings />
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </>
  );
}

export default App;
