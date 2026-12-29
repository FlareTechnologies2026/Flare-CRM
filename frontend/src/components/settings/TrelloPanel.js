import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import Badge from '../common/Badge';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../common/Table';
import ConfirmModal from '../expenses/ConfirmModal';
import { adminAPI, clientAPI, trelloAPI } from '../../services/api';
import { formatIst } from '../kpis/kpiStatus';
import { requestError } from '../attendance/attendanceUtils';

const when = (iso) => (iso ? formatIst(iso, { time: true }) : 'Never');
const latest = (dates) => dates.filter(Boolean).sort().pop() || null;
const hint = 'text-sm text-gray-500 dark:text-gray-400';
const title = 'text-lg font-semibold text-gray-900 dark:text-white';

// Settings -> Trello (superadmin): which Trello boards count in the KPIs, and who each Trello member is in the CRM.
const TrelloPanel = () => {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [clients, setClients] = useState([]);
  const [users, setUsers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [found, setFound] = useState(null); // the board that was looked up, before it is linked
  const [form, setForm] = useState({ doneListId: '', client: '' });
  const [editing, setEditing] = useState(null); // { link, lists, doneListId, client }
  const [unlinking, setUnlinking] = useState(null);

  const load = useCallback(() => {
    setLoadError('');
    return trelloAPI.getStatus().then((res) => setData(res.data.data)).catch((e) => setLoadError(requestError(e, 'Could not load the Trello settings')));
  }, []);
  useEffect(() => {
    load();
    clientAPI.getAll({ limit: 500 }).then((res) => setClients(res.data.data || [])).catch(() => toast.error('Could not load the clients'));
    adminAPI.getUsers({ limit: 500 }).then((res) => setUsers((res.data.data || []).filter((u) => u.isActive && !u.isServiceAccount))).catch(() => toast.error('Could not load the CRM users'));
  }, [load]);

  // Runs one change at a time, shows how it went and refreshes the page. Returns the answer, or null if it failed.
  const run = async (call, fallback, done) => {
    setBusy(true);
    try {
      const res = await call();
      if (done) toast.success(typeof done === 'function' ? done(res.data.data) : done);
      return res.data.data;
    } catch (err) {
      toast.error(requestError(err, fallback));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const lookup = async (e) => {
    e.preventDefault();
    const board = await run(() => trelloAPI.lookupBoard(url.trim()), 'Could not find that board');
    if (!board) return;
    if (board.alreadyLinked) { toast.error(`"${board.name}" is already linked.`); return; }
    const done = board.lists.find((l) => l.name.trim().toLowerCase() === 'done');
    setFound(board);
    setForm({ doneListId: done ? done.id : '', client: '' });
  };

  const link = async (e) => {
    e.preventDefault();
    const made = await run(() => trelloAPI.linkBoard({ trelloBoardId: found.trelloBoardId, doneListId: form.doneListId, client: form.client || null }), 'Could not link the board', 'Board linked');
    if (!made) return;
    setFound(null);
    setUrl('');
    load();
  };

  const startEdit = async (l) => {
    const board = await run(() => trelloAPI.lookupBoard(l.url), "Could not read the board's lists");
    if (board) setEditing({ link: l, lists: board.lists, doneListId: l.doneListId, client: l.client ? l.client.id : '' });
  };
  const saveEdit = async () => {
    const { link: l, doneListId, client } = editing;
    const saved = await run(() => trelloAPI.updateBoard(l.id, { doneListId, client: client || null }), 'Could not save the board', 'Board updated');
    if (saved) { setEditing(null); load(); }
  };

  const unlink = async () => {
    await run(() => trelloAPI.unlinkBoard(unlinking.id), 'Could not unlink the board', 'Board unlinked');
    setUnlinking(null);
    load();
  };

  const syncNow = async () => {
    await run(() => trelloAPI.sync(), 'The sync did not finish', (r) => (r.boardsWithProblems
      ? `Synced, but ${r.boardsWithProblems} of ${r.boards} boards had a problem`
      : `Synced ${r.boards} ${r.boards === 1 ? 'board' : 'boards'}: ${r.recorded} new completions, ${r.reopened} reopened`));
    load();
  };

  const setMember = async (member, user) => {
    const saved = await run(() => trelloAPI.setMember(member.trelloMemberId, user || null), 'Could not save the match',
      (r) => (r.user ? `Matched to ${r.user.name}. Past completions credited: ${r.credited}.` : 'Match removed'));
    if (saved) load();
  };

  if (loadError) return <div role="alert" className="text-sm text-red-600 dark:text-red-400">{loadError} <button type="button" className="underline" onClick={load}>Try again</button></div>;
  if (!data) return <div className="text-gray-500">Loading...</div>;

  const lastSync = latest(data.links.map((l) => l.lastSyncAt));
  const taken = new Set(data.members.filter((m) => m.user).map((m) => m.user.id));
  const clientOptions = clients.map((c) => <option key={c._id} value={c._id}>{c.displayName || c.companyName}</option>);
  const off = !data.enabled;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className={title}>Trello sync {off ? <Badge variant="gray" size="sm">Off</Badge> : <Badge variant="success" size="sm">On</Badge>}</h3>
              <p className={hint}>{off ? 'Trello sync is off. It is switched on in the server settings.' : `Last full sync: ${when(lastSync)}. It also runs every night.`}</p>
            </div>
            {!off && <button type="button" className="btn btn-secondary" onClick={syncNow} disabled={busy || data.links.length === 0}>{busy ? 'Working…' : 'Sync now'}</button>}
          </div>
        </CardHeader>
        <CardBody>
          <p className={hint}>
            A Trello card counts as completed when it is moved into the board&apos;s Done list or its due date is ticked. Moving it back out of Done, or unticking it,
            removes the completion. The CRM only reads from Trello and never changes a card.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h3 className={title}>Linked boards</h3>
          <p className={hint}>Choose a client when the whole board is that client&apos;s work, so that it counts in their KPIs and monthly report.</p>
        </CardHeader>
        <CardBody>
          {!off && (
            <form onSubmit={found ? link : lookup} className="mb-6 space-y-4">
              {!found ? (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block min-w-[16rem] flex-1 text-sm">Trello board address
                    <input type="url" className="input mt-1" maxLength={300} placeholder="https://trello.com/b/..." value={url} onChange={(e) => setUrl(e.target.value)} />
                  </label>
                  <button type="submit" className="btn btn-primary" disabled={busy || !url.trim()}>{busy ? 'Working…' : 'Find board'}</button>
                </div>
              ) : (
                <>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">{found.name}</p>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="block text-sm">Done list
                      <select className="input mt-1" value={form.doneListId} onChange={(e) => setForm({ ...form, doneListId: e.target.value })}>
                        <option value="">Choose...</option>
                        {found.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm">Client (optional)
                      <select className="input mt-1" value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })}>
                        <option value="">No client</option>
                        {clientOptions}
                      </select>
                    </label>
                  </div>
                  <p className={hint}>Cards that are already finished won&apos;t be counted. Counting starts now.</p>
                  <div className="flex gap-2">
                    <button type="submit" className="btn btn-primary" disabled={busy || !form.doneListId}>{busy ? 'Linking…' : 'Link board'}</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setFound(null)} disabled={busy}>Cancel</button>
                  </div>
                </>
              )}
            </form>
          )}
          <Table>
            <TableHead><TableRow><TableHeader>Board</TableHeader><TableHeader>Done list</TableHeader><TableHeader>Client</TableHeader><TableHeader>Live updates</TableHeader><TableHeader>Last sync</TableHeader><TableHeader></TableHeader></TableRow></TableHead>
            <TableBody>
              {data.links.length === 0 && <TableRow><TableCell colSpan={6}>No boards linked yet</TableCell></TableRow>}
              {data.links.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">{l.name}</a>
                    {l.lastSyncError && <p className="text-xs text-red-600 dark:text-red-400">{l.lastSyncError}</p>}
                  </TableCell>
                  <TableCell>{l.doneListName}</TableCell>
                  <TableCell>{l.client ? l.client.name : '—'}</TableCell>
                  <TableCell>{l.webhookActive ? <Badge variant="success" size="sm">On</Badge> : <Badge variant="warning" size="sm">Nightly only</Badge>}</TableCell>
                  <TableCell>{when(l.lastSyncAt)}</TableCell>
                  <TableCell>
                    {!off && (
                      <div className="flex gap-3 text-sm">
                        <button type="button" className="hover:underline" onClick={() => startEdit(l)} disabled={busy}>Edit</button>
                        <button type="button" className="text-red-600" onClick={() => setUnlinking(l)} disabled={busy}>Unlink</button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h3 className={title}>People</h3>
          <p className={hint}>
            Match each Trello member to their CRM account. Their past Trello completions are credited when you save. Removing or changing a match
            does not take past completions away from the person who already has them.
          </p>
        </CardHeader>
        <CardBody>
          {data.unmappedCompletions > 0 && (
            <p className="mb-4 text-sm text-amber-700 dark:text-amber-400">
              {data.unmappedCompletions} {data.unmappedCompletions === 1 ? 'completion' : 'completions'} from unmapped Trello members
            </p>
          )}
          <Table>
            <TableHead><TableRow><TableHeader>Trello member</TableHeader><TableHeader>CRM user</TableHeader></TableRow></TableHead>
            <TableBody>
              {data.members.length === 0 && <TableRow><TableCell colSpan={2}>Link a board to see its members</TableCell></TableRow>}
              {data.members.map((m) => (
                <TableRow key={m.trelloMemberId}>
                  <TableCell>{m.fullName} <span className="text-gray-500">@{m.username}</span></TableCell>
                  <TableCell>
                    <select className="input" aria-label={`CRM user for ${m.fullName}`} value={m.user ? m.user.id : ''} disabled={busy || off} onChange={(e) => setMember(m, e.target.value)}>
                      <option value="">Not matched</option>
                      {m.user && !users.some((u) => u._id === m.user.id) && <option value={m.user.id}>{m.user.name}{m.user.isActive ? '' : ' (deactivated)'}</option>}
                      {users.filter((u) => !taken.has(u._id) || (m.user && m.user.id === u._id)).map((u) => <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>)}
                    </select>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>

      <ConfirmModal isOpen={Boolean(editing)} title={editing ? `Edit ${editing.link.name}` : ''} confirmLabel="Save" busy={busy} onConfirm={saveEdit} onClose={() => setEditing(null)}>
        {editing && (
          <>
            <label className="block">Done list
              <select className="input mt-1" value={editing.doneListId} onChange={(e) => setEditing({ ...editing, doneListId: e.target.value })}>
                {!editing.lists.some((l) => l.id === editing.doneListId) && <option value={editing.doneListId}>Choose...</option>}
                {editing.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
            <label className="block">Client
              <select className="input mt-1" value={editing.client} onChange={(e) => setEditing({ ...editing, client: e.target.value })}>
                <option value="">No client</option>
                {editing.client && !clients.some((c) => c._id === editing.client) && <option value={editing.client}>{editing.link.client.name}</option>}
                {clientOptions}
              </select>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">Changes apply from now on. Cards already in the new Done list aren&apos;t counted, and past completions stay with the client they were recorded for.</p>
          </>
        )}
      </ConfirmModal>

      <ConfirmModal isOpen={Boolean(unlinking)} title="Unlink this board?" confirmLabel="Unlink" danger busy={busy} onConfirm={unlink} onClose={() => setUnlinking(null)}>
        <p>Cards on {unlinking && unlinking.name} will stop counting from now on. Completions already recorded are kept, and nothing changes in Trello.</p>
      </ConfirmModal>
    </div>
  );
};

export default TrelloPanel;
