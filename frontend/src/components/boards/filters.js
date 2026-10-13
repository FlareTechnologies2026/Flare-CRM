// Board filter state lives in the URL (see useUrlState). Every value is a string; lists are comma separated.
export const FILTER_DEFAULTS = { q: '', members: '', labels: '', due: '', status: '', match: 'any' };

const csv = (v) => (v ? v.split(',').filter(Boolean) : []);

export const parseFilters = (state) => ({
  q: state.q.trim().toLowerCase(),
  members: csv(state.members),
  labels: csv(state.labels),
  due: csv(state.due),
  status: csv(state.status),
  match: state.match === 'all' ? 'all' : 'any'
});

export function activeFilterCount(state) {
  const f = parseFilters(state);
  return (f.q ? 1 : 0) + f.members.length + f.labels.length + f.due.length + f.status.length;
}

const DAY = 24 * 60 * 60 * 1000;

// The keyword always narrows. Members / labels / due / status combine with "any match" or "all match" (Trello's modes).
export function matchesFilters(card, f, meId, now = new Date()) {
  if (f.q) {
    const hay = `${card.title} ${card.description || ''}`.toLowerCase();
    if (!hay.includes(f.q)) return false;
  }
  const checks = [];
  if (f.members.length) {
    const ids = (card.assignees || []).map((a) => a._id);
    checks.push(f.members.some((m) => {
      if (m === 'none') return ids.length === 0;
      if (m === 'me') return ids.includes(meId);
      return ids.includes(m);
    }));
  }
  if (f.labels.length) checks.push(f.labels.some((l) => (card.labels || []).includes(l)));
  if (f.due.length) {
    const t = card.deadline ? new Date(card.deadline).getTime() : null;
    checks.push(f.due.some((d) => {
      if (d === 'none') return t === null;
      if (t === null) return false;
      if (d === 'overdue') return !card.doneAt && t < now.getTime();
      if (d === 'day') return t >= now.getTime() && t - now.getTime() <= DAY;
      if (d === 'week') return t >= now.getTime() && t - now.getTime() <= 7 * DAY;
      return false;
    }));
  }
  if (f.status.length) {
    checks.push(f.status.some((s) => (s === 'complete' ? Boolean(card.doneAt) : !card.doneAt)));
  }
  if (!checks.length) return true;
  return f.match === 'all' ? checks.every(Boolean) : checks.some(Boolean);
}
