import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { TrashIcon, ArrowUturnLeftIcon } from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { boardAPI, userAPI, listAPI, cardAPI } from '../../services/api';
import { Avatar, ConfirmDialog, LabelChip, errMsg, fullName } from './ui';
import { BOARD_COLOR_KEYS, BOARD_PALETTE, LABEL_COLOR_KEYS, LABEL_PALETTE } from './palette';
import { useClientOptions } from './CreateBoardModal';
import { formatDue } from './dates';

// ---------- members ----------
export function MembersModal({ board, perms, isOpen, onClose, onBoardChange }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const members = (board.members || []).filter((m) => m.user);
  const memberIds = new Set(members.map((m) => m.user._id));

  useEffect(() => {
    if (!isOpen || !perms.canAdminBoard) return undefined;
    let active = true;
    const t = setTimeout(() => {
      userAPI.getAssignable({ search: query }).then((res) => active && setResults(res.data.data.filter((u) => !memberIds.has(u._id)))).catch(() => {});
    }, 200);
    return () => { active = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, isOpen, board.members]);

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      const res = await fn();
      onBoardChange(res.data.data);
      if (okMsg) toast.success(okMsg);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Board members" size="lg">
      <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {members.map((m) => (
          <li key={m.user._id} className="flex items-center gap-3 py-2">
            <Avatar user={m.user} size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{fullName(m.user)}{m.user.isActive === false && <span className="ml-2 text-xs text-gray-500">(deactivated)</span>}</p>
              <p className="truncate text-xs text-gray-500">{m.user.email}</p>
            </div>
            {perms.canAdminBoard ? (
              <>
                <select
                  className="input w-28 py-1 text-sm"
                  aria-label={`Role of ${fullName(m.user)}`}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) => run(() => boardAPI.updateMember(board._id, m.user._id, { role: e.target.value }))}
                >
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                </select>
                <button type="button" className="icon-btn" aria-label={`Remove ${fullName(m.user)} from the board`} disabled={busy} onClick={() => run(() => boardAPI.removeMember(board._id, m.user._id), 'Member removed')}>
                  <TrashIcon className="h-4 w-4" />
                </button>
              </>
            ) : (
              <span className="text-xs capitalize text-gray-500">{m.role}</span>
            )}
          </li>
        ))}
      </ul>
      {perms.canAdminBoard && (
        <div className="mt-4">
          <label htmlFor="member-search" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Add people</label>
          <input id="member-search" className="input" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul className="mt-2 max-h-48 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
            {results.slice(0, 20).map((u) => (
              <li key={u._id}>
                <button type="button" disabled={busy} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-700" onClick={() => run(() => boardAPI.addMember(board._id, { user: u._id }), `${fullName(u)} added`)}>
                  <Avatar user={u} /> <span className="truncate">{fullName(u)}</span> <span className="ml-auto truncate text-xs text-gray-500">{u.email}</span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="px-3 py-2 text-sm text-gray-500">No one to add.</li>}
          </ul>
        </div>
      )}
    </Modal>
  );
}

// ---------- labels ----------
export function LabelsModal({ board, perms, isOpen, onClose, onLabelsChange }) {
  const [draft, setDraft] = useState({ name: '', color: 'green' });
  const [busy, setBusy] = useState(false);
  const labels = board.labels || [];

  const run = async (fn) => {
    setBusy(true);
    try { const res = await fn(); onLabelsChange(res.data.data); return true; } catch (err) { toast.error(errMsg(err)); return false; } finally { setBusy(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Labels" size="lg">
      <ul className="space-y-2">
        {labels.map((l) => (
          <li key={l._id} className="flex flex-wrap items-center gap-2">
            <div className="w-28"><LabelChip label={l} /></div>
            {perms.canAdminBoard && (
              <>
                <input
                  className="input min-w-[8rem] flex-1 py-1 text-sm"
                  defaultValue={l.name}
                  maxLength={40}
                  aria-label="Label name"
                  placeholder="Name (optional)"
                  onBlur={(e) => { if (e.target.value !== l.name) run(() => boardAPI.updateLabel(board._id, l._id, { name: e.target.value })); }}
                />
                <select className="input w-32 py-1 text-sm" aria-label="Label colour" value={l.color} onChange={(e) => run(() => boardAPI.updateLabel(board._id, l._id, { color: e.target.value }))}>
                  {LABEL_COLOR_KEYS.map((k) => <option key={k} value={k}>{LABEL_PALETTE[k].name}</option>)}
                </select>
                <button type="button" className="icon-btn" aria-label={`Delete label ${l.name || LABEL_PALETTE[l.color].name}`} disabled={busy} onClick={() => run(() => boardAPI.deleteLabel(board._id, l._id))}>
                  <TrashIcon className="h-4 w-4" />
                </button>
              </>
            )}
          </li>
        ))}
        {labels.length === 0 && <li className="text-sm text-gray-500">No labels yet.</li>}
      </ul>
      {perms.canAdminBoard && (
        <form
          className="mt-4 flex flex-wrap items-end gap-2 border-t border-gray-200 pt-4 dark:border-gray-700"
          onSubmit={async (e) => { e.preventDefault(); if (await run(() => boardAPI.createLabel(board._id, draft))) setDraft({ name: '', color: draft.color }); }}
        >
          <label className="min-w-[8rem] flex-1 text-sm text-gray-700 dark:text-gray-300">New label
            <input className="input mt-1" placeholder="Name (optional)" maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <select className="input w-32" aria-label="Colour" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })}>
            {LABEL_COLOR_KEYS.map((k) => <option key={k} value={k}>{LABEL_PALETTE[k].name}</option>)}
          </select>
          <button type="submit" className="btn btn-primary" disabled={busy || labels.length >= 30}>Add label</button>
        </form>
      )}
    </Modal>
  );
}

// ---------- archived items ----------
export function ArchivedModal({ board, perms, isOpen, onClose, onChanged, onOpenCard }) {
  const [tab, setTab] = useState('cards');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, limit: 25 });
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await boardAPI.getArchived(board._id, { type: tab, page, q: q || undefined });
      setData(res.data.data);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, [board._id, tab, page, q]);

  useEffect(() => { if (isOpen) load(); }, [isOpen, load]);
  useEffect(() => { setPage(1); }, [tab, q]);

  const restore = async (item) => {
    try {
      await (tab === 'cards' ? cardAPI.restore(item._id) : listAPI.restore(item._id));
      toast.success('Restored');
      load(); onChanged();
    } catch (err) { toast.error(errMsg(err)); }
  };
  const remove = async () => {
    try {
      await (tab === 'cards' ? cardAPI.delete(confirm._id) : listAPI.delete(confirm._id));
      toast.success('Deleted permanently');
      setConfirm(null); load(); onChanged();
    } catch (err) { toast.error(errMsg(err)); setConfirm(null); }
  };
  const pages = Math.max(1, Math.ceil(data.total / data.limit));

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Archived items" size="lg">
      <div className="mb-3 flex items-center gap-2">
        {['cards', 'lists'].map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={tab === t} className={`rounded-full px-3 py-1 text-sm capitalize ${tab === t ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'}`}>{t}</button>
        ))}
        {tab === 'cards' && <input className="input ml-auto w-48 py-1 text-sm" type="search" placeholder="Search archived cards" aria-label="Search archived cards" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {data.items.map((item) => (
          <li key={item._id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              {tab === 'cards' ? (
                <button type="button" className="block max-w-full truncate text-left text-sm font-medium text-gray-900 hover:underline dark:text-white" onClick={() => { onOpenCard(item); }}>{item.title}</button>
              ) : (
                <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{item.name}</p>
              )}
              <p className="text-xs text-gray-500">Archived {formatDue(item.archivedAt)}{item.deadline ? ` · due ${formatDue(item.deadline)}` : ''}</p>
            </div>
            {perms.canArchiveBoard && !perms.archived && (
              <button type="button" className="btn btn-secondary inline-flex items-center gap-1 py-1 text-sm" onClick={() => restore(item)}><ArrowUturnLeftIcon className="h-4 w-4" /> Restore</button>
            )}
            {perms.canDeleteItems && (
              <button type="button" className="icon-btn text-red-600" aria-label={`Delete ${item.title || item.name} permanently`} onClick={() => setConfirm(item)}><TrashIcon className="h-4 w-4" /></button>
            )}
          </li>
        ))}
        {!loading && data.items.length === 0 && <li className="py-6 text-center text-sm text-gray-500">Nothing archived.</li>}
      </ul>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <button type="button" className="btn btn-secondary py-1" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="text-gray-500">Page {page} of {pages}</span>
          <button type="button" className="btn btn-secondary py-1" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        danger
        title="Delete permanently?"
        message={tab === 'lists' ? 'This deletes the list and every card in it. This cannot be undone.' : 'This deletes the card, its comments and its history. This cannot be undone.'}
        confirmLabel="Delete permanently"
        onCancel={() => setConfirm(null)}
        onConfirm={remove}
      />
    </Modal>
  );
}

// ---------- board settings ----------
export function BoardSettingsModal({ board, perms, isOpen, onClose, onBoardChange, onDeleted }) {
  const clients = useClientOptions();
  const [form, setForm] = useState({ name: board.name, description: board.description || '', client: board.client?._id || '', color: board.color });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'archive' | 'delete'

  useEffect(() => {
    if (isOpen) { setForm({ name: board.name, description: board.description || '', client: board.client?._id || '', color: board.color }); setError(''); }
  }, [isOpen, board]);

  const save = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Board name is required'); return; }
    setBusy(true);
    try {
      const res = await boardAPI.update(board._id, { name: form.name.trim(), description: form.description, client: form.client || null, color: form.color });
      onBoardChange({ ...res.data.data, client: clients.find((c) => c._id === form.client) ? { _id: form.client, companyName: clients.find((c) => c._id === form.client).companyName } : null, members: board.members });
      toast.success('Board updated');
      onClose();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  const archiveOrRestore = async () => {
    setBusy(true);
    try {
      const res = await (board.archivedAt ? boardAPI.restore(board._id) : boardAPI.archive(board._id));
      onBoardChange({ ...board, archivedAt: res.data.data.archivedAt });
      toast.success(board.archivedAt ? 'Board restored' : 'Board archived');
      setConfirm(null); onClose();
    } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
  };
  const deleteBoard = async () => {
    setBusy(true);
    try { await boardAPI.delete(board._id); toast.success('Board deleted'); onDeleted(); } catch (err) { toast.error(errMsg(err)); setConfirm(null); } finally { setBusy(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Board settings" size="lg">
      <form onSubmit={save} className="space-y-4" noValidate>
        <div>
          <label htmlFor="bs-name" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Name</label>
          <input id="bs-name" className="input" value={form.name} maxLength={120} disabled={!perms.canAdminBoard} onChange={(e) => { setForm({ ...form, name: e.target.value }); setError(''); }} />
        </div>
        <div>
          <label htmlFor="bs-desc" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Description</label>
          <textarea id="bs-desc" className="input" rows={3} maxLength={2000} disabled={!perms.canAdminBoard} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="bs-client" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Client</label>
            <select id="bs-client" className="input" value={form.client} disabled={!perms.canAdminBoard} onChange={(e) => setForm({ ...form, client: e.target.value })}>
              <option value="">No client</option>
              {clients.map((c) => <option key={c._id} value={c._id}>{c.companyName}</option>)}
            </select>
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Colour</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Board colour">
              {BOARD_COLOR_KEYS.map((k) => (
                <button key={k} type="button" role="radio" aria-checked={form.color === k} aria-label={BOARD_PALETTE[k].name} title={BOARD_PALETTE[k].name} disabled={!perms.canAdminBoard}
                  onClick={() => setForm({ ...form, color: k })}
                  className={`h-7 w-7 rounded-full ring-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:ring-offset-gray-800 ${form.color === k ? 'ring-2 ring-gray-900 dark:ring-white' : ''}`}
                  style={{ background: BOARD_PALETTE[k].hex }} />
              ))}
            </div>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          <div className="flex gap-2">
            {perms.canArchiveBoard && (
              <button type="button" className="btn btn-secondary" onClick={() => (board.archivedAt ? archiveOrRestore() : setConfirm('archive'))} disabled={busy}>
                {board.archivedAt ? 'Restore board' : 'Archive board'}
              </button>
            )}
            {perms.canDeleteBoard && <button type="button" className="btn btn-danger" onClick={() => setConfirm('delete')}>Delete board</button>}
          </div>
          {perms.canAdminBoard && <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>}
        </div>
      </form>
      <ConfirmDialog open={confirm === 'archive'} title="Archive this board?" message="The board is hidden from the Boards home. Its cards stay open for reporting until you restore or delete it." confirmLabel="Archive" busy={busy} onCancel={() => setConfirm(null)} onConfirm={archiveOrRestore} />
      <ConfirmDialog open={confirm === 'delete'} danger title="Delete this board permanently?" message={`This deletes "${board.name}", all its lists, cards, comments and history. Completed-card history used by KPIs is kept. This cannot be undone.`} confirmLabel="Delete permanently" busy={busy} onCancel={() => setConfirm(null)} onConfirm={deleteBoard} />
    </Modal>
  );
}

// ---------- shortcut help ----------
const SHORTCUTS = [
  ['f', 'Open the filter'], ['q', 'Show only my cards'], ['x', 'Clear all filters'], ['n', 'Add a card to the current list'],
  ['j / k', 'Select the next / previous card'], ['Enter', 'Open the selected card'], ['Space', 'Pick up or drop a card (then use the arrow keys)'],
  ['Esc', 'Close a card, menu or composer'], ['?', 'Show this help']
];
export function ShortcutsModal({ isOpen, onClose }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Keyboard shortcuts" size="md">
      <dl className="divide-y divide-gray-200 dark:divide-gray-700">
        {SHORTCUTS.map(([k, d]) => (
          <div key={k} className="flex items-center justify-between py-2 text-sm">
            <dt><kbd className="rounded border border-gray-300 bg-gray-100 px-1.5 py-0.5 font-mono text-xs dark:border-gray-600 dark:bg-gray-700">{k}</kbd></dt>
            <dd className="text-gray-700 dark:text-gray-200">{d}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
