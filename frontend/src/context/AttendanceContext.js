import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { attendanceAPI } from '../services/api';
import { useAuth } from './AuthContext';

// The signed-in person's attendance today, shared by the menu (is the feature on?), the dashboard and the Attendance page so
// they always agree. `today` is null until loaded, and for anyone without attendance.view.
const AttendanceContext = createContext(null);
export const useAttendance = () => useContext(AttendanceContext);

const STALE_AFTER_MS = 60 * 1000;

export const AttendanceProvider = ({ children }) => {
  const { user } = useAuth();
  const userId = user?._id || user?.id || null;
  const allowed = !!user && !user.isServiceAccount && (user.role === 'superadmin' || (user.permissions || []).includes('attendance.view'));
  const [state, setState] = useState({ today: null, loading: true });
  const offset = useRef(0); // server clock minus this device's clock
  const loadedAt = useRef(0);
  const currentUser = useRef(userId);
  currentUser.current = userId;

  const setToday = useCallback((today) => {
    if (today?.serverTime) offset.current = new Date(today.serverTime).getTime() - Date.now();
    loadedAt.current = Date.now();
    setState({ today, loading: false });
  }, []);

  const refresh = useCallback(async () => {
    if (!allowed) { setState({ today: null, loading: false }); return; }
    try {
      const today = (await attendanceAPI.getToday()).data.data;
      if (currentUser.current === userId) setToday(today); // not after signing out or in as someone else
    } catch (e) {
      setState((s) => ({ ...s, loading: false })); // keep what is on screen; the next refresh tries again
    }
  }, [allowed, userId, setToday]);

  useEffect(() => { setState({ today: null, loading: true }); refresh(); }, [refresh]);

  // A tab left open overnight, or a punch made on another device: catch up when the person comes back to it
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE_AFTER_MS) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const serverNow = useCallback(() => new Date(Date.now() + offset.current), []);
  const value = useMemo(() => ({ ...state, enabled: !!state.today?.enabled, refresh, setToday, serverNow }), [state, refresh, setToday, serverNow]);
  return <AttendanceContext.Provider value={value}>{children}</AttendanceContext.Provider>;
};
