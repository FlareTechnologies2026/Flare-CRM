import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom';
import { Menu, Transition } from '@headlessui/react';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, closestCorners, pointerWithin, useSensor, useSensors
} from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  ArchiveBoxIcon, BuildingOfficeIcon, ChevronLeftIcon, Cog6ToothIcon, EllipsisHorizontalIcon, PlusIcon, QuestionMarkCircleIcon, TagIcon, UserGroupIcon
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { boardAPI, cardAPI, listAPI } from '../services/api';
import useUrlState from '../components/analytics/useUrlState';
import useBoardPermissions from '../components/boards/useBoardPermissions';
import ListColumn from '../components/boards/ListColumn';
import { CardFace } from '../components/boards/CardTile';
import FilterPopover from '../components/boards/FilterPopover';
import CardModal from '../components/boards/CardModal';
import { MoveListDialog, DueDatePrompt } from '../components/boards/MoveDialogs';
import { ArchivedModal, BoardSettingsModal, LabelsModal, MembersModal, ShortcutsModal } from '../components/boards/BoardDialogs';
import { AvatarStack, ConfirmDialog, Skeleton, errMsg, initials } from '../components/boards/ui';
import { DragTrail, PillAvatar, ProcessOverlay } from '../components/ui/DragProcess';
import { FILTER_DEFAULTS, activeFilterCount, matchesFilters, parseFilters } from '../components/boards/filters';
import { boardHex } from '../components/boards/palette';
import { between } from '../components/boards/positions';

const byPosition = (a, b) => (a.position - b.position) || String(a._id).localeCompare(String(b._id));
const isTyping = (el) => el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);

export default function BoardView() {
  const { boardId, cardId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [data, setData] = useState(null); // { board, lists, cards }
  const [status, setStatus] = useState({ loading: true, error: '' });
  const [filters, setFilters] = useUrlState(FILTER_DEFAULTS);
  const [now, setNow] = useState(() => new Date());
  const [dialog, setDialog] = useState(null); // 'members' | 'labels' | 'archived' | 'settings' | 'shortcuts'
  const [moveList, setMoveList] = useState(null);
  const [archiveList, setArchiveList] = useState(null);
  const [composer, setComposer] = useState(null); // list id with the add-card composer open
  const [addingList, setAddingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [dragItems, setDragItems] = useState(null);
  const [activeDrag, setActiveDrag] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [landedId, setLandedId] = useState(null); // a card that just moved to another list glows once
  const focusedList = useRef(null);
  const landedTimer = useRef(0);
  const origin = useRef(null);
  const filterInput = useRef(null);

  const perms = useBoardPermissions(data?.board);
  const parsed = useMemo(() => parseFilters(filters), [filters]);
  const filterCount = activeFilterCount(filters);
  const filtering = filterCount > 0;

  // ---------- loading ----------
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setStatus({ loading: true, error: '' });
    try {
      const res = await boardAPI.getOne(boardId);
      setData(res.data.data);
      setStatus({ loading: false, error: '' });
    } catch (err) {
      if (!silent) setStatus({ loading: false, error: errMsg(err, 'This board could not be loaded.') });
    }
  }, [boardId]);

  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  useEffect(() => () => clearTimeout(landedTimer.current), []);
  useEffect(() => {
    const onFocus = () => { if (!document.hidden) load({ silent: true }); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [load]);

  // ---------- derived ----------
  const lists = useMemo(() => (data ? [...data.lists].sort(byPosition) : []), [data]);
  const cardsByList = useMemo(() => {
    const map = new Map(lists.map((l) => [l._id, []]));
    (data?.cards || []).slice().sort(byPosition).forEach((c) => { if (map.has(c.list)) map.get(c.list).push(c); });
    return map;
  }, [data, lists]);
  const cardById = useMemo(() => new Map((data?.cards || []).map((c) => [c._id, c])), [data]);

  const visibleCards = useCallback((listId) => {
    const all = cardsByList.get(listId) || [];
    return filtering ? all.filter((c) => matchesFilters(c, parsed, perms.userId, now)) : all;
  }, [cardsByList, filtering, parsed, perms.userId, now]);

  const mutateCards = useCallback((fn) => setData((d) => (d ? { ...d, cards: fn(d.cards) } : d)), []);
  const mutateLists = useCallback((fn) => setData((d) => (d ? { ...d, lists: fn(d.lists) } : d)), []);

  // ---------- card actions ----------
  const openCard = useCallback((card) => navigate(`/boards/${boardId}/cards/${card._id}${location.search}`), [navigate, boardId, location.search]);
  const closeCard = useCallback(() => navigate(`/boards/${boardId}${location.search}`), [navigate, boardId, location.search]);

  const onCardChange = useCallback((next, opts = {}) => {
    mutateCards((cs) => {
      if (opts.otherBoard || String(next.board) !== String(boardId)) return cs.filter((c) => c._id !== next._id);
      return cs.some((c) => c._id === next._id) ? cs.map((c) => (c._id === next._id ? next : c)) : [...cs, next];
    });
  }, [mutateCards, boardId]);
  const onCardGone = useCallback((card) => mutateCards((cs) => cs.filter((c) => c._id !== card._id)), [mutateCards]);

  const addCard = async (list, body) => {
    try {
      const res = await listAPI.createCard(list._id, body);
      mutateCards((cs) => [...cs, res.data.data]);
      return true;
    } catch (err) {
      toast.error(errMsg(err));
      return false;
    }
  };

  const toggleComplete = async (card) => {
    const snapshot = data.cards;
    const optimistic = card.doneAt ? null : new Date().toISOString();
    mutateCards((cs) => cs.map((c) => (c._id === card._id ? { ...c, doneAt: optimistic } : c)));
    try {
      const res = await (card.doneAt ? cardAPI.reopen(card._id) : cardAPI.complete(card._id));
      onCardChange(res.data.data);
      if (!card.doneAt && res.data.data.recurrence?.type !== 'none') load({ silent: true }); // the next occurrence was added
    } catch (err) {
      setData((d) => (d ? { ...d, cards: snapshot } : d));
      toast.error(errMsg(err));
    }
  };

  // ---------- list actions ----------
  const renameList = async (list, name) => {
    const before = list.name;
    mutateLists((ls) => ls.map((l) => (l._id === list._id ? { ...l, name } : l)));
    try { await listAPI.update(list._id, { name }); } catch (err) { mutateLists((ls) => ls.map((l) => (l._id === list._id ? { ...l, name: before } : l))); toast.error(errMsg(err)); }
  };
  const toggleFlag = async (list, flag) => {
    const value = !list[flag];
    mutateLists((ls) => ls.map((l) => (l._id === list._id ? { ...l, [flag]: value } : l)));
    try { await listAPI.update(list._id, { [flag]: value }); } catch (err) { mutateLists((ls) => ls.map((l) => (l._id === list._id ? { ...l, [flag]: !value } : l))); toast.error(errMsg(err)); }
  };
  const doArchiveList = async () => {
    const list = archiveList;
    try {
      await listAPI.archive(list._id);
      mutateLists((ls) => ls.filter((l) => l._id !== list._id));
      mutateCards((cs) => cs.filter((c) => c.list !== list._id));
      toast.success(`List "${list.name}" archived`);
    } catch (err) { toast.error(errMsg(err)); }
    setArchiveList(null);
  };
  const addList = async () => {
    const name = newListName.trim();
    if (!name) return;
    try {
      const res = await boardAPI.createList(boardId, { name, beforeListId: lists.length ? lists[lists.length - 1]._id : null });
      mutateLists((ls) => [...ls, res.data.data]);
      setNewListName('');
    } catch (err) { toast.error(errMsg(err)); }
  };

  // ---------- drag and drop ----------
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } })
  );
  const collisionDetection = useCallback((args) => {
    const isList = String(args.active.id).startsWith('list:');
    const droppableContainers = args.droppableContainers.filter((c) => String(c.id).startsWith('list:') === isList);
    const next = { ...args, droppableContainers };
    if (isList) return closestCenter(next);
    // Whatever is under the pointer wins (so the list you point at is the one you drop into); keyboard drags have no pointer
    if (args.pointerCoordinates) {
      const within = pointerWithin(next);
      if (within.length) return within;
    } else {
      // Keyboard drag: aim at cards first, so the whole-list drop zones do not win over the neighbouring card
      const cardsOnly = closestCorners({ ...next, droppableContainers: droppableContainers.filter((c) => !c.data.current || c.data.current.type !== 'container') });
      if (cardsOnly.length) return cardsOnly;
    }
    return closestCorners(next);
  }, []);

  const canDrag = perms.canEditCards && !filtering;
  const containerOf = (id, items) => {
    if (!items) return null;
    if (items[id]) return id;
    return Object.keys(items).find((k) => items[k].includes(id)) || null;
  };

  const onDragStart = ({ active }) => {
    if (String(active.id).startsWith('list:')) { setActiveDrag({ type: 'list', id: String(active.id).slice(5) }); return; }
    const items = {};
    lists.forEach((l) => { items[l._id] = (cardsByList.get(l._id) || []).map((c) => c._id); });
    origin.current = { listId: containerOf(active.id, items), index: items[containerOf(active.id, items)].indexOf(active.id) };
    setDragItems(items);
    setActiveDrag({ type: 'card', id: active.id });
  };

  const onDragOver = ({ active, over }) => {
    if (!dragItems || !over || activeDrag?.type !== 'card') return;
    const from = containerOf(active.id, dragItems);
    const to = over.data.current?.type === 'container' ? over.data.current.listId : containerOf(over.id, dragItems);
    if (!from || !to || from === to) return;
    setDragItems((prev) => {
      const fromItems = prev[from].filter((id) => id !== active.id);
      const toItems = prev[to].slice();
      let index = toItems.length;
      if (over.data.current?.type !== 'container') {
        const overIndex = toItems.indexOf(over.id);
        const below = active.rect.current.translated && active.rect.current.translated.top > over.rect.top + over.rect.height;
        index = overIndex + (below ? 1 : 0);
      }
      toItems.splice(Math.max(0, index), 0, active.id);
      return { ...prev, [from]: fromItems, [to]: toItems };
    });
  };

  const tempPosition = (beforeId, afterId) => {
    const p = beforeId ? cardById.get(beforeId)?.position : null;
    const n = afterId ? cardById.get(afterId)?.position : null;
    return between(p ?? null, n ?? null);
  };

  const commitCardMove = async (card, listId, beforeId, afterId, deadline) => {
    const snapshot = data;
    const target = lists.find((l) => l._id === listId);
    setBusyIds((s) => new Set(s).add(card._id));
    mutateCards((cs) => cs.map((c) => (c._id === card._id ? {
      ...c, list: listId, position: tempPosition(beforeId, afterId),
      ...(deadline ? { deadline } : {}),
      ...(target?.completesCards && !c.doneAt ? { doneAt: new Date().toISOString() } : {})
    } : c)));
    if (listId !== card.list) { // glow as it lands, without waiting for the server
      clearTimeout(landedTimer.current);
      setLandedId(card._id);
      landedTimer.current = setTimeout(() => setLandedId(null), 1200);
    }
    try {
      const res = await cardAPI.move(card._id, { listId, beforeCardId: beforeId, afterCardId: afterId, ...(deadline ? { deadline } : {}), expectedUpdatedAt: card.updatedAt });
      onCardChange(res.data.data.card);
      (res.data.data.warnings || []).forEach((w) => toast(w));
      if (target?.completesCards && card.recurrence?.type !== 'none') load({ silent: true });
    } catch (err) {
      setData(snapshot); // snap back
      setLandedId(null);
      toast.error(errMsg(err, 'The card could not be moved.'));
      if (err.response?.status === 409) load({ silent: true });
    } finally {
      setBusyIds((s) => { const n = new Set(s); n.delete(card._id); return n; });
    }
  };

  const onDragEnd = async ({ active, over }) => {
    const info = activeDrag;
    setActiveDrag(null);
    if (!info) return;

    if (info.type === 'list') {
      if (!over || !String(over.id).startsWith('list:') || active.id === over.id) return;
      const ids = lists.map((l) => l._id);
      const oldIndex = ids.indexOf(info.id);
      const newIndex = ids.indexOf(String(over.id).slice(5));
      const reordered = arrayMove(lists, oldIndex, newIndex);
      const before = reordered[newIndex - 1]?._id || null;
      const after = reordered[newIndex + 1]?._id || null;
      const snapshot = data;
      const pos = between(before ? lists.find((l) => l._id === before).position : null, after ? lists.find((l) => l._id === after).position : null);
      mutateLists((ls) => ls.map((l) => (l._id === info.id ? { ...l, position: pos } : l)));
      try {
        const res = await listAPI.move(info.id, { beforeListId: before, afterListId: after });
        mutateLists((ls) => ls.map((l) => (l._id === info.id ? res.data.data : l)));
      } catch (err) { setData(snapshot); toast.error(errMsg(err)); }
      return;
    }

    // card
    let items = dragItems;
    setDragItems(null);
    if (!items || !over) return;
    const from = containerOf(active.id, items);
    const overContainer = over.data.current?.type === 'container' ? over.data.current.listId : containerOf(over.id, items);
    if (from && overContainer && from === overContainer && active.id !== over.id && over.data.current?.type !== 'container') {
      const oldIndex = items[from].indexOf(active.id);
      const newIndex = items[from].indexOf(over.id);
      items = { ...items, [from]: arrayMove(items[from], oldIndex, newIndex) };
    }
    const listId = containerOf(active.id, items);
    const index = items[listId].indexOf(active.id);
    if (listId === origin.current.listId && index === origin.current.index) return; // dropped where it started
    const card = cardById.get(active.id);
    const before = items[listId][index - 1] || null;
    const after = items[listId][index + 1] || null;
    const target = lists.find((l) => l._id === listId);
    if (target.requireDueDate && !card.deadline) {
      // Open after the click that follows the drop has passed, or the dialog would treat it as an outside click
      setTimeout(() => setPendingMove({ card, listId, before, after }), 120);
      return;
    }
    commitCardMove(card, listId, before, after);
  };

  const onDragCancel = () => { setActiveDrag(null); setDragItems(null); };

  const announcements = {
    onDragStart: ({ active }) => `Picked up ${String(active.id).startsWith('list:') ? 'list' : `card ${cardById.get(active.id)?.title || ''}`}.`,
    onDragOver: ({ active, over }) => (over ? `Over ${over.data.current?.type === 'container' ? `list ${lists.find((l) => l._id === over.data.current.listId)?.name}` : cardById.get(over.id)?.title || 'an item'}.` : 'Not over a drop area.'),
    onDragEnd: ({ active, over }) => (over ? `Dropped ${cardById.get(active.id)?.title || 'the list'}.` : 'Dropped outside a list. Nothing changed.'),
    onDragCancel: () => 'Move cancelled. Nothing changed.'
  };

  // ---------- keyboard shortcuts ----------
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || cardId || dialog || moveList || archiveList || pendingMove) return;
      if (document.querySelector('[role="dialog"]')) return;
      switch (e.key) {
        case 'f':
          e.preventDefault();
          document.getElementById('board-filter-button')?.click();
          setTimeout(() => filterInput.current?.focus(), 60);
          break;
        case 'q': {
          e.preventDefault();
          const has = parsed.members.includes('me');
          setFilters({ members: has ? parsed.members.filter((m) => m !== 'me').join(',') : [...parsed.members, 'me'].join(',') });
          break;
        }
        case 'x': e.preventDefault(); setFilters({ q: '', members: '', labels: '', due: '', status: '', match: 'any' }); break;
        case 'n':
          if (perms.canEditCards) { e.preventDefault(); setComposer(focusedList.current || lists[0]?._id || null); }
          break;
        case '?': e.preventDefault(); setDialog('shortcuts'); break;
        case 'j':
        case 'k': {
          const nodes = [...document.querySelectorAll('[data-card-id]')];
          if (!nodes.length) break;
          e.preventDefault();
          const i = nodes.indexOf(document.activeElement);
          const next = e.key === 'j' ? Math.min(nodes.length - 1, i + 1) : Math.max(0, i === -1 ? 0 : i - 1);
          nodes[next].focus();
          break;
        }
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cardId, dialog, moveList, archiveList, pendingMove, parsed, perms.canEditCards, lists, setFilters]);

  // ---------- render ----------
  if (status.loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-1/3" />
        <div className="flex gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-64 w-[272px] shrink-0" />)}</div>
      </div>
    );
  }
  if (status.error || !data) {
    return (
      <div className="rounded-3xl border border-dashed border-slate-300 bg-white/50 p-10 text-center backdrop-blur dark:border-white/10 dark:bg-white/[0.03]">
        <p role="alert" className="text-sm text-gray-700 dark:text-gray-200">{status.error || 'Board not found.'}</p>
        <div className="mt-4 flex justify-center gap-2">
          <button type="button" className="btn btn-secondary" onClick={() => load()}>Retry</button>
          <Link to="/boards" className="btn btn-primary">Back to boards</Link>
        </div>
      </div>
    );
  }

  const { board } = data;
  const hex = boardHex(board.color);
  const activeCard = activeDrag?.type === 'card' ? cardById.get(activeDrag.id) : null;
  const listIds = lists.map((l) => `list:${l._id}`);
  // While a card is over another list, that list lights up and the dragged copy says where the card will go
  const overListId = activeCard && dragItems ? containerOf(activeCard._id, dragItems) : null;
  const targetList = overListId && overListId !== origin.current?.listId ? lists.find((l) => l._id === overListId) : null;

  const listCards = (l) => {
    if (dragItems && dragItems[l._id]) return dragItems[l._id].map((id) => cardById.get(id)).filter(Boolean);
    return visibleCards(l._id);
  };

  return (
    <div className="board-height flex min-h-[26rem] flex-col gap-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to="/boards" className="icon-btn" aria-label="Back to boards"><ChevronLeftIcon className="h-5 w-5" /></Link>
        <BoardName board={board} editable={perms.canAdminBoard} onSave={async (name) => {
          const before = board.name;
          setData((d) => ({ ...d, board: { ...d.board, name } }));
          try { await boardAPI.update(boardId, { name }); } catch (err) { setData((d) => ({ ...d, board: { ...d.board, name: before } })); toast.error(errMsg(err)); }
        }} />
        {board.client && (
          <Link to={`/clients/${board.client._id}`} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200">
            <BuildingOfficeIcon className="h-3.5 w-3.5" aria-hidden="true" />{board.client.companyName}
          </Link>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setDialog('members')} className="inline-flex items-center gap-2 rounded-full border border-white/70 bg-white/60 py-1 pl-1 pr-3 backdrop-blur transition hover:bg-white hover:shadow-glass dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]" aria-label="Board members">
            <AvatarStack users={(board.members || []).map((m) => m.user).filter(Boolean)} max={4} />
            <span className="hidden text-sm text-gray-600 dark:text-gray-300 sm:inline">{perms.canAdminBoard ? 'Share' : 'Members'}</span>
          </button>
          <FilterPopover state={filters} setState={setFilters} board={board} inputRef={filterInput} onClear={() => setFilters({ q: '', members: '', labels: '', due: '', status: '', match: 'any' })} />
          <Menu as="div" className="relative">
            <Menu.Button className="icon-btn" aria-label="Board menu"><EllipsisHorizontalIcon className="h-6 w-6" /></Menu.Button>
            <Transition as={Fragment} enter="transition ease-out duration-100" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition ease-in duration-75" leaveFrom="opacity-100" leaveTo="opacity-0">
              <Menu.Items className="absolute right-0 z-40 mt-2 w-56 origin-top-right rounded-2xl border border-white/80 bg-white/95 p-1 shadow-lift backdrop-blur-xl focus:outline-none dark:border-white/10 dark:bg-[#1b1d24]/95">
                {[
                  ['settings', Cog6ToothIcon, 'Settings'], ['labels', TagIcon, 'Labels'], ['members', UserGroupIcon, 'Members'],
                  ['archived', ArchiveBoxIcon, 'Archived items'], ['shortcuts', QuestionMarkCircleIcon, 'Keyboard shortcuts']
                ].map(([key, Icon, label]) => (
                  <Menu.Item key={key}>{({ active }) => (
                    <button type="button" onClick={() => setDialog(key)} className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-ink dark:text-slate-200 ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''}`}>
                      <Icon className="h-4 w-4" aria-hidden="true" /> {label}
                    </button>
                  )}</Menu.Item>
                ))}
              </Menu.Items>
            </Transition>
          </Menu>
        </div>
      </header>

      {board.archivedAt && (
        <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-100">
          This board is archived and read-only. {perms.canArchiveBoard && <button type="button" className="font-medium underline" onClick={() => setDialog('settings')}>Restore it</button>} to make changes.
        </div>
      )}
      {filtering && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300" role="status">
          <span>Showing matching cards only. Dragging is turned off while filtering.</span>
          <button type="button" className="font-medium text-primary-600 hover:underline" onClick={() => setFilters({ q: '', members: '', labels: '', due: '', status: '', match: 'any' })}>Clear filters</button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{ announcements }}
      >
        <div
          className="board-scrollbar flex min-h-0 flex-1 snap-x snap-mandatory items-start gap-3 overflow-x-auto overflow-y-hidden rounded-[30px] border border-white/60 p-3 md:snap-none dark:border-white/[0.05]"
          style={{ backgroundImage: `linear-gradient(160deg, ${hex}29, ${hex}0D 55%, transparent)` }}
        >
          <SortableContext items={listIds} strategy={horizontalListSortingStrategy}>
            {lists.map((list) => (
              <ListColumn
                key={list._id}
                list={list}
                cards={listCards(list)}
                totalCards={(cardsByList.get(list._id) || []).length}
                labels={board.labels || []}
                perms={perms}
                filtering={filtering}
                canDrag={canDrag}
                busyIds={busyIds}
                isTarget={targetList?._id === list._id}
                landedId={landedId}
                now={now}
                composerOpen={composer === list._id}
                onOpenComposer={setComposer}
                onCloseComposer={() => setComposer(null)}
                onAddCard={addCard}
                onOpenCard={openCard}
                onToggleComplete={toggleComplete}
                onRename={renameList}
                onToggleFlag={toggleFlag}
                onArchive={setArchiveList}
                onMoveDialog={setMoveList}
                onFocusList={(id) => { focusedList.current = id; }}
              />
            ))}
          </SortableContext>

          {perms.canAdminBoard && (
            <div className="w-[85vw] shrink-0 snap-center sm:w-[272px]">
              {addingList ? (
                <form className="space-y-2 rounded-[26px] border border-white/70 bg-white/60 p-2.5 shadow-glass backdrop-blur-md dark:border-white/[0.06] dark:bg-white/[0.04]" onSubmit={(e) => { e.preventDefault(); addList(); }}>
                  <input className="input text-sm" autoFocus placeholder="Enter list title…" aria-label="List title" maxLength={80} value={newListName} onChange={(e) => setNewListName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setAddingList(false); setNewListName(''); } }} />
                  <div className="flex items-center gap-2">
                    <button type="submit" className="btn btn-primary !px-4 !py-1.5" disabled={!newListName.trim()}>Add list</button>
                    <button type="button" className="btn btn-ghost !px-3 !py-1.5" onClick={() => { setAddingList(false); setNewListName(''); }}>Cancel</button>
                  </div>
                </form>
              ) : (
                <button type="button" onClick={() => setAddingList(true)} className="flex w-full items-center gap-1.5 rounded-full border border-dashed border-slate-300/90 bg-white/50 px-4 py-2.5 text-sm font-medium text-slate-600 backdrop-blur transition hover:border-solid hover:border-white hover:bg-white hover:text-ink hover:shadow-glass dark:border-white/15 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:bg-white/[0.08]">
                  <PlusIcon className="h-4 w-4" /> {lists.length ? 'Add another list' : 'Add a list'}
                </button>
              )}
            </div>
          )}
          {lists.length === 0 && !perms.canAdminBoard && <p className="p-4 text-sm text-gray-600 dark:text-gray-300">This board has no lists yet.</p>}
        </div>

        <DragTrail />
        <DragOverlay className="no-stagger" dropAnimation={window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? null : undefined}>
          {activeCard ? (
            <ProcessOverlay target={targetList ? `Move to ${targetList.name}` : null} avatar={<PillAvatar text={activeCard.assignees?.length ? initials(activeCard.assignees[0]) : activeCard.title.slice(0, 1).toUpperCase()} />}>
              <CardFace card={activeCard} labels={board.labels || []} canEdit={false} now={now} overlay />
            </ProcessOverlay>
          ) : null}
          {activeDrag?.type === 'list' ? <div className="w-[272px] rounded-full border border-white/80 bg-white/90 px-4 py-2.5 text-sm font-semibold text-ink shadow-lift dark:bg-[#1b1d24] dark:text-white">{lists.find((l) => l._id === activeDrag.id)?.name}</div> : null}
        </DragOverlay>
      </DndContext>

      {cardId && (
        <CardModal
          key={cardId}
          cardId={cardId}
          board={board}
          lists={lists}
          perms={perms}
          onClose={closeCard}
          onCardChange={onCardChange}
          onCardGone={onCardGone}
          onBoardRefresh={() => load({ silent: true })}
        />
      )}

      <DueDatePrompt
        isOpen={Boolean(pendingMove)}
        list={pendingMove ? lists.find((l) => l._id === pendingMove.listId) : null}
        onCancel={() => setPendingMove(null)}
        onSubmit={(deadline) => { const p = pendingMove; setPendingMove(null); commitCardMove(p.card, p.listId, p.before, p.after, deadline); }}
      />
      {moveList && <MoveListDialog list={moveList} lists={lists} isOpen onClose={() => setMoveList(null)} onMoved={(l) => mutateLists((ls) => ls.map((x) => (x._id === l._id ? l : x)))} />}
      <ConfirmDialog
        open={Boolean(archiveList)}
        title="Archive this list?"
        message={archiveList ? `"${archiveList.name}" and its ${(cardsByList.get(archiveList._id) || []).length} card(s) will be hidden from the board. You can restore them from Archived items.` : ''}
        confirmLabel="Archive list"
        onCancel={() => setArchiveList(null)}
        onConfirm={doArchiveList}
      />
      <MembersModal board={board} perms={perms} isOpen={dialog === 'members'} onClose={() => setDialog(null)} onBoardChange={(b) => setData((d) => ({ ...d, board: { ...d.board, members: b.members } }))} />
      <LabelsModal board={board} perms={perms} isOpen={dialog === 'labels'} onClose={() => setDialog(null)} onLabelsChange={(labels) => setData((d) => ({ ...d, board: { ...d.board, labels } }))} />
      <ArchivedModal board={board} perms={perms} isOpen={dialog === 'archived'} onClose={() => setDialog(null)} onChanged={() => load({ silent: true })} onOpenCard={(c) => { setDialog(null); openCard(c); }} />
      <BoardSettingsModal board={board} perms={perms} isOpen={dialog === 'settings'} onClose={() => setDialog(null)} onBoardChange={(b) => setData((d) => ({ ...d, board: { ...d.board, ...b } }))} onDeleted={() => navigate('/boards')} />
      <ShortcutsModal isOpen={dialog === 'shortcuts'} onClose={() => setDialog(null)} />
    </div>
  );
}

function BoardName({ board, editable, onSave }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(board.name);
  useEffect(() => setValue(board.name), [board.name]);
  if (!editing) {
    return (
      <h1 className="min-w-0 text-xl font-bold text-gray-900 dark:text-white">
        <button type="button" disabled={!editable} onClick={() => setEditing(true)} className="max-w-full truncate rounded px-1.5 py-0.5 text-left hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-gray-700" title={editable ? 'Rename board' : board.name}>{board.name}</button>
      </h1>
    );
  }
  const commit = () => { setEditing(false); const n = value.trim(); if (n && n !== board.name) onSave(n); else setValue(board.name); };
  return <input className="input w-64 max-w-full text-lg font-bold" autoFocus value={value} maxLength={120} aria-label="Board name" onChange={(e) => setValue(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setValue(board.name); setEditing(false); } }} />;
}
