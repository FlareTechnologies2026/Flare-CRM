import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { boardAPI, cardAPI, listAPI } from '../../services/api';
import { errMsg, ConfirmDialog } from './ui';
import { fromInputs, toDateInput } from './dates';

const byPosition = (a, b) => (a.position - b.position) || String(a._id).localeCompare(String(b._id));

// Neighbour ids for inserting at index `at` (0-based) into `ordered` (which must not contain the moving item)
export const neighbours = (ordered, at) => ({
  before: at > 0 ? ordered[at - 1]._id : null,
  after: at < ordered.length ? ordered[at]._id : null
});

// Card "Move" dialog: the keyboard, touch and cross-board alternative to dragging.
export function MoveCardDialog({ card, board, isOpen, onClose, onMoved }) {
  const [boards, setBoards] = useState([]);
  const [boardId, setBoardId] = useState(board._id);
  const [target, setTarget] = useState(null); // { board, lists, cards } for the chosen board
  const [listId, setListId] = useState(card.list);
  const [index, setIndex] = useState(null);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [askAdd, setAskAdd] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setBoardId(board._id); setListId(card.list); setIndex(null); setError(''); setDate(toDateInput(card.deadline));
    boardAPI.getAll({ archived: 0 }).then((res) => setBoards(res.data.data.filter((b) => b.myRole || b._id === board._id))).catch(() => {});
  }, [isOpen, board._id, card.list, card.deadline]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    boardAPI.getOne(boardId)
      .then((res) => {
        if (!active) return;
        setTarget(res.data.data);
        const lists = res.data.data.lists;
        if (!lists.some((l) => l._id === listId)) setListId(lists[0]?._id || '');
      })
      .catch((err) => active && setError(errMsg(err)));
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, isOpen]);

  const list = target?.lists.find((l) => l._id === listId);
  const siblings = useMemo(
    () => (target ? target.cards.filter((c) => c.list === listId && c._id !== card._id).sort(byPosition) : []),
    [target, listId, card._id]
  );
  const position = index === null ? siblings.length : Math.min(index, siblings.length);
  const needsDate = list?.requireDueDate && !card.deadline;

  const submit = async (addMissingMembers = false) => {
    if (!list) { setError('Choose a list'); return; }
    if (needsDate && !date) { setError('A due date is required in this list'); return; }
    const n = neighbours(siblings, position);
    setBusy(true);
    setError('');
    try {
      const res = await cardAPI.move(card._id, {
        listId,
        boardId,
        beforeCardId: n.before,
        afterCardId: n.after,
        ...(needsDate ? { deadline: fromInputs(date) } : {}),
        ...(addMissingMembers ? { addMissingMembers: true } : {})
      });
      (res.data.data.warnings || []).forEach((w) => toast(w, { icon: '⚠️' }));
      onMoved(res.data.data.card, boardId !== board._id);
      onClose();
    } catch (err) {
      if (err.response?.data?.code === 'ASSIGNEES_NOT_ON_BOARD') setAskAdd(true);
      else setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal isOpen={isOpen && !askAdd} onClose={onClose} title="Move card" size="md">
        <div className="space-y-4">
          <div>
            <label htmlFor="move-board" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Board</label>
            <select id="move-board" className="input" value={boardId} onChange={(e) => { setBoardId(e.target.value); setIndex(null); }}>
              {boards.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
              {!boards.some((b) => b._id === board._id) && <option value={board._id}>{board.name}</option>}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="move-list" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">List</label>
              <select id="move-list" className="input" value={listId} onChange={(e) => { setListId(e.target.value); setIndex(null); }}>
                {(target?.lists || []).map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="move-pos" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Position</label>
              <select id="move-pos" className="input" value={position} onChange={(e) => setIndex(Number(e.target.value))}>
                {Array.from({ length: siblings.length + 1 }, (_, i) => <option key={i} value={i}>{i === siblings.length ? `${i + 1} (bottom)` : i + 1}</option>)}
              </select>
            </div>
          </div>
          {needsDate && (
            <div>
              <label htmlFor="move-date" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Due date (required in this list)</label>
              <input id="move-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          )}
          {boardId !== board._id && <p className="text-xs text-gray-500">Labels that do not exist on the other board are dropped.</p>}
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button type="button" className="btn btn-secondary w-full" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary w-full" onClick={() => submit(false)} disabled={busy || !list}>{busy ? 'Moving…' : 'Move'}</button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={isOpen && askAdd}
        title="Add members to the other board?"
        message="Some members of this card are not on the board you chose. Add them to that board and move the card? (Board admins only.)"
        confirmLabel="Add and move"
        busy={busy}
        onCancel={() => setAskAdd(false)}
        onConfirm={async () => { setAskAdd(false); await submit(true); }}
      />
    </>
  );
}

// List "Move list" dialog
export function MoveListDialog({ list, lists, isOpen, onClose, onMoved }) {
  const others = useMemo(() => lists.filter((l) => l._id !== list?._id).sort(byPosition), [lists, list]);
  const current = list ? lists.filter((l) => l._id !== list._id).sort(byPosition).findIndex((l) => byPosition(l, list) > 0) : 0;
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (isOpen) setIndex(current === -1 ? others.length : current); }, [isOpen, current, others.length]);

  if (!list) return null;
  const submit = async () => {
    const n = neighbours(others, index);
    setBusy(true);
    try {
      const res = await listAPI.move(list._id, { beforeListId: n.before, afterListId: n.after });
      onMoved(res.data.data);
      onClose();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Move list "${list.name}"`} size="sm">
      <label htmlFor="list-pos" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Position</label>
      <select id="list-pos" className="input" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
        {Array.from({ length: others.length + 1 }, (_, i) => <option key={i} value={i}>{i + 1}{i === others.length ? ' (last)' : ''}</option>)}
      </select>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" className="btn btn-secondary w-full" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary w-full" onClick={submit} disabled={busy}>Move</button>
      </div>
    </Modal>
  );
}

// "Set a due date" prompt shown when a drop would break a list's due-date rule
export function DueDatePrompt({ isOpen, list, onCancel, onSubmit }) {
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  useEffect(() => { if (isOpen) { setDate(''); setTime(''); } }, [isOpen]);
  return (
    <Modal isOpen={isOpen} onClose={onCancel} title="Set a due date" size="sm">
      <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">Cards in "{list?.name}" need a due date.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-medium text-slate-500 dark:text-slate-400"><span className="ml-3">Date</span>
          <input type="date" className="input mt-1.5" value={date} onChange={(e) => setDate(e.target.value)} autoFocus />
        </label>
        <label className="block text-xs font-medium text-slate-500 dark:text-slate-400"><span className="ml-3">Time (optional)</span>
          <input type="time" className="input mt-1.5" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" className="btn btn-secondary w-full" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary w-full" disabled={!date} onClick={() => onSubmit(fromInputs(date, time))}>Move card</button>
      </div>
    </Modal>
  );
}
