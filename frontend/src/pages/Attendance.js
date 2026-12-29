import React, { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAttendance } from '../context/AttendanceContext';
import TodayCard from '../components/attendance/TodayCard';
import MyMonth from '../components/attendance/MyMonth';
import TeamDay from '../components/attendance/TeamDay';
import TeamReport from '../components/attendance/TeamReport';
import TeamStatus from '../components/attendance/TeamStatus';
import TeamRequests from '../components/attendance/TeamRequests';
import MyRequests from '../components/attendance/MyRequests';
import RequestModal from '../components/attendance/RequestModal';
import UnderlineTabs from '../components/ui/UnderlineTabs';
import { can } from '../components/leaves/leaveUtils';

const TABS = [{ key: 'mine', label: 'My attendance' }, { key: 'status', label: 'Team status' }, { key: 'requests', label: 'Requests' }, { key: 'team', label: 'Team' }, { key: 'reports', label: 'Reports' }];
const MANAGER_TABS = ['team', 'reports'];

// Attendance: check in and out, see my own month and the team's live status, send requests and, for managers, everyone's day, requests and reports. The times, statuses and hours all come from the server.
const Attendance = () => {
  const { user } = useAuth();
  const { today, loading, enabled, refresh } = useAttendance();
  const [refreshKey, setRefreshKey] = useState(0);
  const [asking, setAsking] = useState(null); // null | { type, date? }
  const [params, setParams] = useSearchParams(); // ?tab= so emails can open the right one
  const manage = can(user, 'attendance.manage');
  const canMark = can(user, 'attendance.mark');
  const tabs = TABS.filter((t) => manage || !MANAGER_TABS.includes(t.key));
  const tab = tabs.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'mine';
  const setTab = (key) => setParams(key === 'mine' ? {} : { tab: key }, { replace: true });
  // A request or a decision can change today's card as well as the lists
  const changed = () => { setRefreshKey((n) => n + 1); refresh(); };

  if (loading) return <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading attendance…</p>;
  if (!today) return <p className="text-sm text-red-600 dark:text-red-400" role="alert">Could not load attendance. <button type="button" className="underline" onClick={refresh}>Retry</button></p>;
  if (!enabled) return <Navigate to="/dashboard" replace />; // no page until the superadmin sets a start date

  return (
    <div className="sharp-controls space-y-6">
      <h1 className="text-3xl font-medium text-gray-900 dark:text-white">Attendance</h1>
      <UnderlineTabs label="Attendance sections" value={tab} onChange={setTab} options={tabs} className="flex-wrap border-b border-gray-200 dark:border-white/10" />
      {tab === 'status' && <TeamStatus canMark={canMark} />}
      {tab === 'team' && <><TeamRequests refreshKey={refreshKey} onChanged={changed} /><TeamDay refreshKey={refreshKey} /></>}
      {tab === 'reports' && <TeamReport startDate={today.startDate} canExport={can(user, 'reports.export')} />}
      {tab === 'requests' && <MyRequests canMark={canMark} remote={user.workMode === 'remote' || today.mode === 'remote'} refreshKey={refreshKey} onAsk={setAsking} onChanged={changed} />}
      {tab === 'mine' && (
        <>
          <TodayCard canMark={canMark} onPunched={() => setRefreshKey((n) => n + 1)} />
          <MyMonth refreshKey={refreshKey} startDate={today.startDate} windowDays={today.correctionWindowDays} onCorrect={canMark ? (date) => setAsking({ type: 'correction', date }) : undefined} />
        </>
      )}
      <RequestModal request={asking} windowDays={today.correctionWindowDays} startDate={today.startDate} onClose={() => setAsking(null)} onSent={() => { setAsking(null); changed(); setTab('requests'); }} />
    </div>
  );
};

export default Attendance;
