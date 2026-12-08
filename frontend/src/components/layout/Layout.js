import React, { useState } from 'react';
import Sidebar from './Sidebar';
import Header from './Header';
import IconRail from './IconRail';
import MobileTabBar from './MobileTabBar';
import PageTransition from './PageTransition';

// The app shell: glass top bar, sidebar (desktop), drawer + bottom bar (phones), and the animated page.
// The body carries the background wash (index.css), so the shell itself stays transparent.
const Layout = () => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('sidebarCollapsed') === 'true'; } catch (e) { return false; }
  });
  const toggleCollapsed = () => {
    try { localStorage.setItem('sidebarCollapsed', String(!collapsed)); } catch (e) { /* only a preference */ }
    setCollapsed(!collapsed);
  };

  return (
    <div className="min-h-screen">
      <Header onMenuClick={() => setDrawerOpen(true)} />
      <IconRail collapsed={collapsed} onToggle={toggleCollapsed} />
      <Sidebar isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} />
      <main className={`px-4 pb-28 pt-5 sm:px-6 lg:pb-8 lg:pr-8 ${collapsed ? 'lg:pl-28' : 'lg:pl-64'}`}>
        {/* Pages may render their title here (createPortal into #header-page-title) */}
        <div id="header-page-title" className="mb-1 empty:hidden" />
        <PageTransition />
      </main>
      <MobileTabBar onMore={() => setDrawerOpen(true)} />
    </div>
  );
};

export default Layout;
