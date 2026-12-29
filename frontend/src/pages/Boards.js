import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MagnifyingGlassIcon, PlusIcon, StarIcon as StarOutline, ExclamationTriangleIcon, BuildingOfficeIcon } from '@heroicons/react/24/outline';
import { StarIcon as StarSolid } from '@heroicons/react/24/solid';
import toast from 'react-hot-toast';
import { boardAPI } from '../services/api';
import useUrlState from '../components/analytics/useUrlState';
import DataState from '../components/analytics/DataState';
import CreateBoardModal, { useClientOptions } from '../components/boards/CreateBoardModal';
import useBoardPermissions from '../components/boards/useBoardPermissions';
import { AvatarStack, errMsg } from '../components/boards/ui';
import { boardHex } from '../components/boards/palette';

const DEFAULTS = { q: '', client: '', archived: '' };

function BoardTile({ board, onToggleStar }) {
  const hex = boardHex(board.color);
  const members = (board.members || []).map((m) => m.user).filter(Boolean);
  return (
    <div className="group relative">
      <Link
        to={`/boards/${board._id}`}
        className="glass block overflow-hidden rounded-lg transition duration-300 hover:-translate-y-1 hover:shadow-lift focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        style={{ backgroundImage: `linear-gradient(150deg, ${hex}26, transparent 60%)` }}
      >
        <div className="space-y-4 p-5">
          <div>
            <h3 className="flex items-center gap-2 truncate pr-6 font-semibold tracking-tight text-ink dark:text-white"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: hex }} aria-hidden="true" />{board.name}</h3>
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-gray-500 dark:text-gray-400">
              <BuildingOfficeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {board.client?.companyName || 'No client'}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <AvatarStack users={members} max={4} />
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-slate-900/[0.06] px-2 py-0.5 font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">{board.openCards} open</span>
              {board.overdueCards > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-flare-red">
                  <ExclamationTriangleIcon className="h-3.5 w-3.5" aria-hidden="true" />{board.overdueCards} overdue
                </span>
              )}
            </div>
          </div>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => onToggleStar(board)}
        aria-label={board.starred ? `Unstar ${board.name}` : `Star ${board.name}`}
        aria-pressed={board.starred}
        className={`absolute right-3 top-4 rounded-full p-1 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${board.starred ? 'text-flare-yellow' : 'text-gray-400 opacity-0 hover:text-flare-yellow group-hover:opacity-100'}`}
      >
        {board.starred ? <StarSolid className="h-5 w-5" /> : <StarOutline className="h-5 w-5" />}
      </button>
    </div>
  );
}

function Section({ title, boards, onToggleStar }) {
  if (!boards.length) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {boards.map((b) => <BoardTile key={b._id} board={b} onToggleStar={onToggleStar} />)}
      </div>
    </section>
  );
}

const Boards = () => {
  const [filters, setFilters] = useUrlState(DEFAULTS);
  const [search, setSearch] = useState(filters.q);
  const [boards, setBoards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const clients = useClientOptions();
  const perms = useBoardPermissions(null);
  const archived = filters.archived === '1';

  // debounce the search box into the URL
  useEffect(() => {
    const t = setTimeout(() => { if (search !== filters.q) setFilters({ q: search }); }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await boardAPI.getAll({ search: filters.q || undefined, client: filters.client || undefined, archived: archived ? 1 : 0 });
      setBoards(res.data.data);
    } catch (err) {
      setError(errMsg(err, 'Could not load boards.'));
    } finally {
      setLoading(false);
    }
  }, [filters.q, filters.client, archived]);

  useEffect(() => { load(); }, [load]);

  const toggleStar = async (board) => {
    const next = !board.starred;
    setBoards((prev) => prev.map((b) => (b._id === board._id ? { ...b, starred: next } : b)));
    try {
      await (next ? boardAPI.star(board._id) : boardAPI.unstar(board._id));
    } catch (err) {
      setBoards((prev) => prev.map((b) => (b._id === board._id ? { ...b, starred: !next } : b)));
      toast.error(errMsg(err));
    }
  };

  const groups = useMemo(() => ({
    starred: boards.filter((b) => b.starred),
    mine: boards.filter((b) => b.myRole),
    all: boards
  }), [boards]);

  const clientsWithBoards = clients;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-medium text-gray-900 dark:text-white">{archived ? 'Archived boards' : 'Boards'}</h1>
          <p className="text-gray-500 dark:text-gray-400">{archived ? 'Restore a board to work on it again.' : 'Plan and track work as lists of cards.'}</p>
        </div>
        {perms.canCreateBoard && !archived && (
          <button type="button" onClick={() => setCreating(true)} className="btn btn-primary inline-flex items-center gap-1 self-start">
            <PlusIcon className="h-5 w-5" /> Create board
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input className="input pl-10" type="search" placeholder="Search boards" aria-label="Search boards" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="input sm:w-56" aria-label="Filter by client" value={filters.client} onChange={(e) => setFilters({ client: e.target.value })}>
          <option value="">All clients</option>
          {clientsWithBoards.map((c) => <option key={c._id} value={c._id}>{c.companyName}</option>)}
        </select>
        <button type="button" className="text-sm font-medium text-primary-600 hover:underline sm:ml-auto" onClick={() => setFilters({ archived: archived ? '' : '1' })}>
          {archived ? 'Back to boards' : 'View archived boards'}
        </button>
      </div>

      <DataState
        loading={loading}
        error={error}
        onRetry={load}
        empty={!boards.length}
        emptyMessage={filters.q || filters.client ? 'No boards match your search.' : archived ? 'No archived boards.' : 'No boards yet. Create the first one.'}
        emptyAction={perms.canCreateBoard && !archived && !filters.q && !filters.client ? <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>Create board</button> : null}
        rows={3}
      >
        <div className="space-y-8">
          {!archived && <Section title="Starred" boards={groups.starred} onToggleStar={toggleStar} />}
          {!archived && <Section title="Your boards" boards={groups.mine} onToggleStar={toggleStar} />}
          <Section title={archived ? 'Archived' : 'All boards'} boards={groups.all} onToggleStar={toggleStar} />
        </div>
      </DataState>

      <CreateBoardModal isOpen={creating} onClose={() => setCreating(false)} defaultClient={filters.client} />
    </div>
  );
};

export default Boards;
