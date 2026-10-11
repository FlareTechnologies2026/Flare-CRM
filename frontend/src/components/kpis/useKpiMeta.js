import { useEffect, useState } from 'react';
import { kpiAPI } from '../../services/api';

// /api/kpis/meta (job roles, the metric catalogue, constants) never changes during a session: fetch it once.
let cache = null;
let inflight = null;

const load = () => {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = kpiAPI.getMeta()
      .then((res) => { cache = res.data.data; return cache; })
      .finally(() => { inflight = null; });
  }
  return inflight;
};

export default function useKpiMeta() {
  const [meta, setMeta] = useState(cache);
  useEffect(() => {
    let cancelled = false;
    if (!cache) load().then((m) => { if (!cancelled) setMeta(m); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const metric = (key) => (meta && meta.metrics.find((m) => m.key === key)) || null;
  return { meta, metric };
}
