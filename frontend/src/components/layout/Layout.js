import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getTheme } from '../../theme/roleThemes';
import Sidebar from './Sidebar';
import Header from './Header';

const Layout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const theme = getTheme(user?.role, isDarkMode);

  return (
    <div className="flex h-screen" style={{ background: theme.pageBg }}>
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-black bg-opacity-60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex flex-col flex-1 overflow-hidden lg:ml-72">
        <Header onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto p-6" style={{ background: theme.pageBg }}>
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default Layout;
