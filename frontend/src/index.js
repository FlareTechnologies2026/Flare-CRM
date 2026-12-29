import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App';
import ErrorBoundary from './components/common/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { JobRolesProvider } from './context/JobRolesContext';
import { AttendanceProvider } from './context/AttendanceContext';
import { ThemeProvider } from './context/ThemeContext';
import { CurrencyProvider } from './context/CurrencyContext';
import { Chart } from 'chart.js';

// Charts draw on a canvas, so they do not inherit the page font
Chart.defaults.font.family = "Roboto, system-ui, -apple-system, sans-serif";

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <BrowserRouter basename="/admin">
      <ThemeProvider>
        <CurrencyProvider>
          <AuthProvider>
            <JobRolesProvider>
              <AttendanceProvider>
                <ErrorBoundary>
                  <App />
                </ErrorBoundary>
              </AttendanceProvider>
            </JobRolesProvider>
          </AuthProvider>
        </CurrencyProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
