import { useCallback, useEffect, useState } from 'react';

// Fetches one report whenever its params change. The previous result stays on screen (dimmed by `loading`) while the
// next one loads, and a superseded request is ignored so a slow response can't overwrite a newer one.
export default function useReport(fetcher, params) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const key = JSON.stringify(params);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetcher(JSON.parse(key))
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load this report.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fetcher]);

  useEffect(() => load(), [load]);
  return { data, loading, error, reload: load };
}
