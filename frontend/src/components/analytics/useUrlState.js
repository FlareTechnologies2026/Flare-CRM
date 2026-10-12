import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

// Filter state kept in the URL query string, so a copied link shows the same filtered view and a refresh keeps it.
// `defaults` lists the keys this page owns and their default values. A value equal to its default is dropped from the
// URL to keep links short. Keys the page doesn't own (for example `report` or `tab`) are left untouched.
// Filter changes replace the history entry instead of adding one.
export default function useUrlState(defaults) {
  const [params, setParams] = useSearchParams();

  const state = useMemo(() => {
    const out = { ...defaults };
    Object.keys(defaults).forEach((k) => { if (params.has(k)) out[k] = params.get(k); });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const set = useCallback((patch, { replace = true } = {}) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      Object.entries(patch).forEach(([k, v]) => {
        if (v === null || v === undefined || v === '' || v === defaults[k]) next.delete(k);
        else next.set(k, String(v));
      });
      return next;
    }, { replace });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setParams]);

  return [state, set];
}
