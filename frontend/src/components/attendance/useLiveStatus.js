import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { attendanceAPI } from '../../services/api';
import { requestError } from './attendanceUtils';

const REFRESH_MS = 60 * 1000;

// Everyone's live status and my own, reloaded every minute while the page is visible.
const useLiveStatus = () => {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [saving, setSaving] = useState(false);
  const latest = useRef(0); // an older answer never replaces a newer one

  const load = useCallback(async () => {
    const my = ++latest.current;
    try {
      const res = await attendanceAPI.getLive();
      if (my === latest.current) setState({ data: res.data.data, loading: false, error: null });
    } catch (e) {
      // keep what is on screen; the next refresh tries again
      if (my === latest.current) setState((s) => ({ ...s, loading: false, error: requestError(e, 'Could not load the team status') }));
    }
  }, []);

  useEffect(() => {
    load();
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    const id = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', refresh); latest.current += 1; };
  }, [load]);

  const setStatus = useCallback(async (status) => {
    setSaving(true);
    latest.current += 1; // a refresh already on its way holds the old status
    try {
      const res = await attendanceAPI.setStatus({ status });
      latest.current += 1;
      setState({ data: res.data.data, loading: false, error: null });
    } catch (e) {
      toast.error(requestError(e, 'Could not change your status'));
      load(); // for example, checked out on another device
    } finally {
      setSaving(false);
    }
  }, [load]);

  return { ...state, saving, reload: load, setStatus };
};

export default useLiveStatus;
