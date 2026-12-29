import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { attendanceAPI } from '../../services/api';
import { requestError } from './attendanceUtils';

const REFRESH_MS = 60 * 1000;
const CHANGED = 'live-status-changed'; // tells the other copies (header dot, check-in card) to reload

// Everyone's live status and my own, reloaded every minute while the page is visible. `enabled: false` loads nothing.
const useLiveStatus = ({ enabled = true } = {}) => {
  const [state, setState] = useState({ data: null, loading: true, error: null, updatedAt: null });
  const [saving, setSaving] = useState(false);
  const latest = useRef(0); // an older answer never replaces a newer one

  const load = useCallback(async () => {
    const my = ++latest.current;
    try {
      const res = await attendanceAPI.getLive();
      if (my === latest.current) setState({ data: res.data.data, loading: false, error: null, updatedAt: Date.now() });
    } catch (e) {
      // keep what is on screen; the next refresh tries again
      if (my === latest.current) setState((s) => ({ ...s, loading: false, error: requestError(e, 'Could not load the team status') }));
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    load();
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    const id = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener(CHANGED, load);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(CHANGED, load);
      latest.current += 1;
    };
  }, [enabled, load]);

  const change = useCallback(async (request) => {
    setSaving(true);
    latest.current += 1; // a refresh already on its way holds the old status
    try {
      const res = await request();
      latest.current += 1;
      setState({ data: res.data.data, loading: false, error: null, updatedAt: Date.now() });
      window.dispatchEvent(new Event(CHANGED));
    } catch (e) {
      toast.error(requestError(e, 'Could not change your status'));
      load(); // for example, checked out on another device
    } finally {
      setSaving(false);
    }
  }, [load]);

  const setStatus = useCallback((body) => change(() => attendanceAPI.setStatus(body)), [change]);
  const clearStatus = useCallback(() => change(() => attendanceAPI.clearStatus()), [change]);

  return { ...state, saving, reload: load, setStatus, clearStatus };
};

export default useLiveStatus;
