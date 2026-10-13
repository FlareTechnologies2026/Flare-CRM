import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TrashIcon, PlusIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { boardAPI, clientAPI } from '../../services/api';
import { BOARD_COLOR_KEYS, BOARD_PALETTE } from './palette';
import { errMsg } from './ui';

const DEFAULT_LISTS = [
  { name: 'To Do', requireDueDate: false, completesCards: false },
  { name: 'In Progress', requireDueDate: true, completesCards: false },
  { name: 'Done', requireDueDate: false, completesCards: true }
];

export function useClientOptions() {
  const [clients, setClients] = useState([]);
  useEffect(() => {
    let active = true;
    clientAPI.getAll({ limit: 200 })
      .then((res) => { if (active) setClients(res.data.data || []); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return clients;
}

export default function CreateBoardModal({ isOpen, onClose, defaultClient = '' }) {
  const navigate = useNavigate();
  const clients = useClientOptions();
  const [name, setName] = useState('');
  const [client, setClient] = useState(defaultClient);
  const [color, setColor] = useState('orange');
  const [lists, setLists] = useState(DEFAULT_LISTS);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) { setName(''); setClient(defaultClient); setColor('orange'); setLists(DEFAULT_LISTS); setError(''); }
  }, [isOpen, defaultClient]);

  const setList = (i, patch) => setLists((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Board name is required'); return; }
    if (lists.some((l) => !l.name.trim())) { setError('Every starting list needs a name'); return; }
    setSaving(true);
    try {
      const res = await boardAPI.create({
        name: name.trim(),
        client: client || null,
        color,
        lists: lists.map((l) => ({ name: l.name.trim(), requireDueDate: l.requireDueDate, completesCards: l.completesCards }))
      });
      toast.success('Board created');
      onClose();
      navigate(`/boards/${res.data.data._id}`);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Create board" size="lg">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="board-name" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Board name</label>
          <input id="board-name" className="input" value={name} onChange={(e) => { setName(e.target.value); setError(''); }} maxLength={120} autoFocus aria-invalid={Boolean(error)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="board-client" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Client (optional)</label>
            <select id="board-client" className="input" value={client} onChange={(e) => setClient(e.target.value)}>
              <option value="">No client</option>
              {clients.map((c) => <option key={c._id} value={c._id}>{c.companyName}</option>)}
            </select>
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Colour</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Board colour">
              {BOARD_COLOR_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={color === k}
                  aria-label={BOARD_PALETTE[k].name}
                  title={BOARD_PALETTE[k].name}
                  onClick={() => setColor(k)}
                  className={`h-7 w-7 rounded-full ring-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:ring-offset-gray-800 ${color === k ? 'ring-2 ring-gray-900 dark:ring-white' : ''}`}
                  style={{ background: BOARD_PALETTE[k].hex }}
                />
              ))}
            </div>
          </div>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">Starting lists</legend>
          <div className="space-y-2">
            {lists.map((l, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                <input className="input min-w-[8rem] flex-1" value={l.name} maxLength={80} aria-label={`List ${i + 1} name`} onChange={(e) => setList(i, { name: e.target.value })} />
                <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
                  <input type="checkbox" checked={l.completesCards} onChange={(e) => setList(i, { completesCards: e.target.checked })} /> Cards moved here are complete
                </label>
                <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
                  <input type="checkbox" checked={l.requireDueDate} onChange={(e) => setList(i, { requireDueDate: e.target.checked })} /> Due date required
                </label>
                <button type="button" className="icon-btn" aria-label={`Remove list ${l.name || i + 1}`} onClick={() => setLists((prev) => prev.filter((_, idx) => idx !== i))}>
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-3 text-sm">
            <button type="button" className="inline-flex items-center gap-1 font-medium text-primary-600 hover:underline" onClick={() => setLists((prev) => [...prev, { name: '', requireDueDate: false, completesCards: false }])}>
              <PlusIcon className="h-4 w-4" /> Add list
            </button>
            <button type="button" className="text-gray-500 hover:underline" onClick={() => setLists([])}>Start empty</button>
            <button type="button" className="text-gray-500 hover:underline" onClick={() => setLists(DEFAULT_LISTS)}>Reset</button>
          </div>
        </fieldset>

        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Creating…' : 'Create board'}</button>
        </div>
      </form>
    </Modal>
  );
}
