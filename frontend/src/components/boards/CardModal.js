import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, Menu, Popover, Transition } from '@headlessui/react';
import {
  XMarkIcon, UserPlusIcon, TagIcon, CalendarDaysIcon, CheckCircleIcon, LinkIcon, ArrowPathIcon,
  EllipsisHorizontalIcon, TrashIcon, PencilIcon, ArrowTopRightOnSquareIcon, Bars3BottomLeftIcon, ChatBubbleLeftEllipsisIcon
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { cardAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Avatar, CompleteCircle, ConfirmDialog, DueBadge, LabelChip, Skeleton, errMsg, fullName } from './ui';
import { MoveCardDialog } from './MoveDialogs';
import { formatDue, fromInputs, toDateInput, toTimeInput } from './dates';
import { LABEL_PALETTE } from './palette';

// Unsaved text survives closing and reopening a card for the rest of the session.
const drafts = new Map();

const WEEKDAYS = [[0, 'Sun'], [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat']];
const URL_RE = /(https?:\/\/[^\s<]+)/g;

// Plain text with preserved line breaks and clickable links. Never renders HTML.
export function Linkified({ text }) {
  const parts = String(text || '').split(URL_RE);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((p, i) => (URL_RE.test(p) && (URL_RE.lastIndex = 0, true)
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="text-primary-600 underline dark:text-primary-400">{p}</a>
        : <Fragment key={i}>{p}</Fragment>))}
    </span>
  );
}

function describe(a, board) {
  const d = a.data || {};
  const nameOf = (id) => {
    const m = (board.members || []).find((x) => x.user?._id === id);
    return m ? fullName(m.user) : 'someone';
  };
  switch (a.type) {
    case 'card_created': return d.recurring ? `created this recurring card in ${d.list}` : `created this card in ${d.list}`;
    case 'card_moved': return d.fromBoard ? `moved this card from ${d.fromBoard} / ${d.fromList} to ${d.toBoard} / ${d.toList}` : `moved this card from ${d.fromList} to ${d.toList}`;
    case 'card_completed': return 'marked this card complete';
    case 'card_reopened': return 'reopened this card';
    case 'card_archived': return d.auto ? 'This card was archived automatically' : 'archived this card';
    case 'card_restored': return 'restored this card';
    case 'card_renamed': return `renamed this card from "${d.from}" to "${d.to}"`;
    case 'due_changed': return d.to ? `set the due date to ${formatDue(d.to)}` : 'removed the due date';
    case 'members_added': return `added ${(d.users || []).map(nameOf).join(', ')}`;
    case 'members_removed': return `removed ${(d.users || []).map(nameOf).join(', ')}`;
    case 'labels_changed': return 'changed the labels';
    case 'checklist_item_completed': return `completed "${d.text}"`;
    case 'link_added': return 'added a link';
    default: return a.type.replace(/_/g, ' ');
  }
}

// A small popover that stays inside the dialog (a portal would sit outside the dialog's focus trap).
function Pop({ label, icon: Icon, children, disabled }) {
  return (
    <Popover className="relative">
      <Popover.Button disabled={disabled} className="btn btn-secondary inline-flex items-center gap-1 !py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50">
        <Icon className="h-4 w-4" aria-hidden="true" /> {label}
      </Popover.Button>
      <Transition as={Fragment} enter="transition duration-100 ease-out" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition duration-75 ease-in" leaveFrom="opacity-100" leaveTo="opacity-0">
        <Popover.Panel className="absolute left-0 z-30 mt-2 w-72 rounded-2xl border border-white/80 bg-white/95 p-3 shadow-lift backdrop-blur-xl dark:border-white/10 dark:bg-[#1b1d24]/95">
          {({ close }) => children(close)}
        </Popover.Panel>
      </Transition>
    </Popover>
  );
}

export default function CardModal({ cardId, board, lists, perms, onClose, onCardChange, onCardGone, onBoardRefresh }) {
  const { user } = useAuth();
  const [state, setState] = useState({ loading: true, error: '', card: null, list: null, feed: null });
  const [saving, setSaving] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [editingComment, setEditingComment] = useState(null);
  const [showDetails, setShowDetails] = useState(true);
  const [hideChecked, setHideChecked] = useState({});
  const [moving, setMoving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [closing, setClosing] = useState(false);
  const [newItem, setNewItem] = useState({});
  const alive = useRef(true);
  // StrictMode mounts, unmounts and re-mounts: the flag must be set again on every mount
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const card = state.card;
  const locked = Boolean(card?.doneAt) || Boolean(card?.archivedAt) || !perms.canEditCards;
  const canLabel = Boolean(card) && !card.archivedAt && perms.canEditCards;

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const res = await cardAPI.getOne(cardId);
      if (!alive.current) return;
      const { card: c, list, feed } = res.data.data;
      setState({ loading: false, error: '', card: c, list, feed });
      setTitleDraft(c.title);
      setDescDraft(drafts.get(`desc:${cardId}`) ?? (c.description || ''));
      setEditingDesc(drafts.has(`desc:${cardId}`));
      setCommentDraft(drafts.get(`comment:${cardId}`) || '');
    } catch (err) {
      if (alive.current) setState({ loading: false, error: errMsg(err, 'This card could not be loaded.'), card: null, list: null, feed: null });
    }
  }, [cardId]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => { if (editingDesc) drafts.set(`desc:${cardId}`, descDraft); }, [descDraft, editingDesc, cardId]);
  useEffect(() => { if (commentDraft) drafts.set(`comment:${cardId}`, commentDraft); else drafts.delete(`comment:${cardId}`); }, [commentDraft, cardId]);

  const apply = useCallback((next) => {
    setState((s) => ({ ...s, card: next }));
    onCardChange(next);
  }, [onCardChange]);

  // One place for every field save: shows Saving / Saved, rolls back on failure (the server value stays), keeps typed text
  const save = useCallback(async (call, { silent = false } = {}) => {
    setSaving('Saving…');
    try {
      const res = await call();
      const next = res.data.data.card || res.data.data;
      apply(next);
      setSaving('Saved');
      setTimeout(() => alive.current && setSaving(''), 1500);
      if (!silent) refreshFeed();
      return next;
    } catch (err) {
      setSaving('');
      toast.error(errMsg(err));
      if (err.response?.status === 409) { load(); onBoardRefresh(); }
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, load, onBoardRefresh]);

  const refreshFeed = useCallback(async () => {
    try {
      const res = await cardAPI.getFeed(cardId);
      if (alive.current) setState((s) => ({ ...s, feed: res.data.data }));
    } catch (_) { /* the feed is secondary */ }
  }, [cardId]);

  const loadMoreFeed = async () => {
    try {
      const res = await cardAPI.getFeed(cardId, { before: state.feed.nextBefore });
      setState((s) => ({ ...s, feed: { ...res.data.data, items: [...s.feed.items, ...res.data.data.items] } }));
    } catch (err) { toast.error(errMsg(err)); }
  };

  // ---- closing with unsaved text
  const dirtyDesc = editingDesc && descDraft !== (card?.description || '');
  const dirtyComment = commentDraft.trim().length > 0 || editingComment !== null;
  const requestClose = () => {
    if (dirtyDesc || dirtyComment) { setClosing(true); return; }
    onClose();
  };

  // ---- title
  const commitTitle = async () => {
    const t = titleDraft.trim();
    if (!t) { setTitleDraft(card.title); return; }
    if (t !== card.title) {
      const next = await save(() => cardAPI.update(cardId, { title: t }));
      if (!next) setTitleDraft(t); // keep what was typed so it is not lost
    }
  };

  const toggleComplete = () => save(() => (card.doneAt ? cardAPI.reopen(cardId) : cardAPI.complete(cardId)));

  const setAssignees = (ids) => save(() => cardAPI.update(cardId, { assignees: ids }));
  const setLabels = (ids) => save(() => cardAPI.update(cardId, { labels: ids }));

  // ---- checklists (item ticks are optimistic)
  const tickItem = async (cl, item) => {
    const done = !item.done;
    const before = state.card;
    setState((s) => ({ ...s, card: { ...s.card, checklists: s.card.checklists.map((c) => (c._id !== cl._id ? c : { ...c, items: c.items.map((i) => (i._id === item._id ? { ...i, done } : i)) })) } }));
    const next = await save(() => cardAPI.updateItem(cardId, cl._id, item._id, { done }), { silent: !done });
    if (!next) setState((s) => ({ ...s, card: before }));
  };

  const addComment = async () => {
    const body = commentDraft.trim();
    if (!body) return;
    try {
      const res = await cardAPI.addComment(cardId, { body });
      setCommentDraft('');
      setState((s) => ({ ...s, feed: { ...s.feed, items: [{ kind: 'comment', ...res.data.data }, ...s.feed.items] }, card: { ...s.card, commentCount: (s.card.commentCount || 0) + 1 } }));
      onCardChange({ ...card, commentCount: (card.commentCount || 0) + 1 });
    } catch (err) { toast.error(errMsg(err)); } // the typed text stays in the box
  };
  const saveComment = async () => {
    const body = editingComment.body.trim();
    if (!body) return;
    try {
      const res = await cardAPI.updateComment(cardId, editingComment.id, { body });
      setState((s) => ({ ...s, feed: { ...s.feed, items: s.feed.items.map((i) => (i._id === editingComment.id && i.kind === 'comment' ? { ...i, ...res.data.data } : i)) } }));
      setEditingComment(null);
    } catch (err) { toast.error(errMsg(err)); }
  };
  const removeComment = async (c) => {
    try {
      await cardAPI.deleteComment(cardId, c._id);
      setState((s) => ({ ...s, feed: { ...s.feed, items: s.feed.items.map((i) => (i._id === c._id && i.kind === 'comment' ? { ...i, deletedAt: new Date().toISOString(), body: '' } : i)) }, card: { ...s.card, commentCount: Math.max(0, (s.card.commentCount || 1) - 1) } }));
      onCardChange({ ...card, commentCount: Math.max(0, (card.commentCount || 1) - 1) });
    } catch (err) { toast.error(errMsg(err)); }
  };

  const archiveToggle = async () => {
    const next = await save(() => (card.archivedAt ? cardAPI.restore(cardId) : cardAPI.archive(cardId)));
    if (next && next.archivedAt) { onCardGone(next); onClose(); } else if (next) onBoardRefresh();
  };
  const deleteCard = async () => {
    try { await cardAPI.delete(cardId); toast.success('Card deleted'); onCardGone(card, true); onClose(); } catch (err) { toast.error(errMsg(err)); setConfirm(null); }
  };

  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname.replace(/\/cards\/.*$/, '')}/cards/${cardId}`;
    try { await navigator.clipboard.writeText(url); toast.success('Link copied'); } catch (_) { toast.error('Could not copy the link'); }
  };

  const members = useMemo(() => (board.members || []).filter((m) => m.user), [board.members]);
  const assigneeIds = (card?.assignees || []).map((a) => a._id);
  const amOn = assigneeIds.includes(user?._id);
  const myMember = members.find((m) => m.user._id === user?._id);

  const body = (() => {
    if (state.loading) {
      return <div className="space-y-3 p-6"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24" /><Skeleton className="h-32" /></div>;
    }
    if (state.error) {
      return (
        <div className="p-8 text-center">
          <p role="alert" className="text-sm text-gray-700 dark:text-gray-200">{state.error}</p>
          <button type="button" className="btn btn-primary mt-4" onClick={onClose}>Back to the board</button>
        </div>
      );
    }
    const listName = state.list?.name || '';
    return (
      <>
        {/* header */}
        <div className="flex items-start gap-3 border-b border-ink-line/70 p-4 dark:border-white/[0.06] sm:p-6">
          <div className="pt-1.5"><CompleteCircle done={Boolean(card.doneAt)} alwaysVisible disabled={!perms.canEditCards || Boolean(card.archivedAt)} onToggle={toggleComplete} size="h-6 w-6" /></div>
          <div className="min-w-0 flex-1">
            <input
              className="w-full rounded-2xl border border-transparent bg-transparent px-2 py-1 text-xl font-semibold tracking-tight text-ink transition-colors hover:border-ink-line hover:bg-white/70 focus:border-ink/30 focus:bg-white focus:outline-none focus:ring-4 focus:ring-ink/[0.06] dark:text-white dark:hover:border-white/10 dark:hover:bg-white/[0.04] dark:focus:bg-white/[0.06]"
              value={titleDraft}
              maxLength={512}
              disabled={locked}
              aria-label="Card title"
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                if (e.key === 'Escape') { e.stopPropagation(); setTitleDraft(card.title); }
              }}
            />
            <p className="mt-1 px-1 text-sm text-gray-500 dark:text-gray-400">
              in list{' '}
              <button type="button" className="font-medium underline decoration-dotted hover:text-primary-600 disabled:no-underline" onClick={() => setMoving(true)} disabled={!perms.canEditCards || Boolean(card.archivedAt)}>{listName}</button>{' '}
              on <span className="font-medium">{board.name}</span>
              {saving && <span className="ml-3 text-xs text-gray-400" role="status">{saving}</span>}
            </p>
          </div>
          <Menu as="div" className="relative">
            <Menu.Button className="icon-btn" aria-label="Card actions"><EllipsisHorizontalIcon className="h-6 w-6" /></Menu.Button>
            <Transition as={Fragment} enter="transition ease-out duration-100" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition ease-in duration-75" leaveFrom="opacity-100" leaveTo="opacity-0">
              <Menu.Items className="absolute right-0 z-30 mt-1 w-52 origin-top-right rounded-2xl border border-white/80 bg-white/95 p-1 shadow-lift backdrop-blur-xl focus:outline-none dark:border-white/10 dark:bg-[#1b1d24]/95">
                {perms.canEditCards && !card.archivedAt && <Menu.Item>{({ active }) => <button type="button" onClick={() => setMoving(true)} className={`block w-full rounded-xl px-3 py-2 text-left text-sm ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''}`}>Move…</button>}</Menu.Item>}
                <Menu.Item>{({ active }) => <button type="button" onClick={copyLink} className={`block w-full rounded-xl px-3 py-2 text-left text-sm ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''}`}>Copy link to card</button>}</Menu.Item>
                {perms.canEditCards && <Menu.Item>{({ active }) => <button type="button" onClick={archiveToggle} className={`block w-full rounded-xl px-3 py-2 text-left text-sm ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''}`}>{card.archivedAt ? 'Restore card' : 'Archive card'}</button>}</Menu.Item>}
                {card.archivedAt && perms.canDeleteItems && <Menu.Item>{({ active }) => <button type="button" onClick={() => setConfirm('delete')} className={`block w-full rounded-xl px-3 py-2 text-left text-sm text-red-600 ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''}`}>Delete permanently…</button>}</Menu.Item>}
              </Menu.Items>
            </Transition>
          </Menu>
          <button type="button" className="icon-btn" aria-label="Close card" onClick={requestClose}><XMarkIcon className="h-6 w-6" /></button>
        </div>

        {(card.archivedAt || card.doneAt) && (
          <div role="status" className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-100">
            {card.archivedAt
              ? <>This card is archived. {perms.canEditCards && <button type="button" className="font-medium underline" onClick={archiveToggle}>Restore it</button>} to make changes.</>
              : <>This card is complete. {perms.canEditCards && <button type="button" className="font-medium underline" onClick={toggleComplete}>Reopen it</button>} to edit it. You can still change labels and comment.</>}
          </div>
        )}

        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-6">
            {/* add bar */}
            <div className="flex flex-wrap gap-2">
              <Pop label="Members" icon={UserPlusIcon} disabled={locked}>
                {() => (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase text-gray-500">Board members</p>
                    <ul className="max-h-56 space-y-1 overflow-y-auto">
                      {members.filter((m) => m.user.isActive !== false || assigneeIds.includes(m.user._id)).map((m) => (
                        <li key={m.user._id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-white/[0.08]">
                            <input type="checkbox" checked={assigneeIds.includes(m.user._id)} onChange={() => setAssignees(assigneeIds.includes(m.user._id) ? assigneeIds.filter((i) => i !== m.user._id) : [...assigneeIds, m.user._id])} />
                            <Avatar user={m.user} size="xs" /> <span className="truncate">{fullName(m.user)}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {myMember && <button type="button" className="mt-2 text-sm font-medium text-primary-600 hover:underline" onClick={() => setAssignees(amOn ? assigneeIds.filter((i) => i !== user._id) : [...assigneeIds, user._id])}>{amOn ? 'Leave this card' : 'Join this card'}</button>}
                    {!perms.canAdminBoard && <p className="mt-2 text-xs text-gray-500">Only board admins can add people to the board.</p>}
                  </div>
                )}
              </Pop>

              <Pop label="Labels" icon={TagIcon} disabled={!canLabel}>
                {() => (
                  <div>
                    <ul className="max-h-56 space-y-1 overflow-y-auto">
                      {(board.labels || []).map((l) => (
                        <li key={l._id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-white/[0.08]">
                            <input type="checkbox" checked={(card.labels || []).includes(l._id)} onChange={() => setLabels((card.labels || []).includes(l._id) ? card.labels.filter((i) => i !== l._id) : [...card.labels, l._id])} />
                            <span className="min-w-0 flex-1"><LabelChip label={l} /></span>
                          </label>
                        </li>
                      ))}
                      {(board.labels || []).length === 0 && <li className="text-sm text-gray-500">This board has no labels yet. A board admin can add them from the board menu.</li>}
                    </ul>
                  </div>
                )}
              </Pop>

              <Pop label="Dates" icon={CalendarDaysIcon} disabled={locked}>
                {(close) => <DatesForm card={card} list={state.list} onSave={async (patch) => { if (await save(() => cardAPI.update(cardId, patch))) close(); }} />}
              </Pop>

              <Pop label="Checklist" icon={CheckCircleIcon} disabled={locked}>
                {(close) => <SingleInput label="Checklist title" initial="Checklist" action="Add" onSubmit={async (title) => { if (await save(() => cardAPI.addChecklist(cardId, { title }), { silent: true })) close(); }} />}
              </Pop>

              <Pop label="Link" icon={LinkIcon} disabled={locked}>
                {(close) => <LinkForm onSubmit={async (data) => { if (await save(() => cardAPI.addLink(cardId, data))) close(); }} />}
              </Pop>

              <Pop label="Repeat" icon={ArrowPathIcon} disabled={locked}>
                {(close) => <RecurrenceForm value={card.recurrence} onSave={async (recurrence) => { if (await save(() => cardAPI.update(cardId, { recurrence }), { silent: true })) close(); }} />}
              </Pop>
            </div>

            {/* current members / labels / dates */}
            {(card.assignees.length > 0 || (card.labels || []).length > 0 || card.deadline || card.startDate || card.recurrence?.type !== 'none') && (
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                {card.assignees.length > 0 && (
                  <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Members</h4>
                    <div className="flex flex-wrap gap-1">{card.assignees.map((a) => <span key={a._id} className="inline-flex items-center gap-1 rounded-full border border-white/80 bg-white/80 py-0.5 pl-0.5 pr-2.5 text-xs dark:border-white/[0.06] dark:bg-white/[0.06]"><Avatar user={a} size="xs" />{fullName(a)}</span>)}</div></div>
                )}
                {(card.labels || []).length > 0 && (
                  <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Labels</h4>
                    <div className="flex flex-wrap gap-1">{card.labels.map((id) => { const l = (board.labels || []).find((x) => x._id === id); return l ? <LabelChip key={id} label={l} /> : null; })}</div></div>
                )}
                {(card.deadline || card.startDate) && (
                  <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Dates</h4>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      {card.startDate && <span className="text-gray-600 dark:text-gray-300">Start {formatDue(card.startDate)}</span>}
                      {card.deadline && <DueBadge card={card} showLabel />}
                    </div></div>
                )}
                {card.recurrence?.type !== 'none' && (
                  <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Repeats</h4>
                    <span className="text-sm capitalize text-gray-700 dark:text-gray-200">{card.recurrence.type}{card.recurrence.type === 'weekly' ? ` (${(card.recurrence.daysOfWeek || []).map((d) => WEEKDAYS[d][1]).join(', ')})` : ''}{card.recurrence.type === 'monthly' ? ` (day ${card.recurrence.dayOfMonth})` : ''}</span></div>
                )}
              </div>
            )}

            {/* description */}
            <section aria-labelledby="desc-h">
              <h3 id="desc-h" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white"><Bars3BottomLeftIcon className="h-5 w-5" aria-hidden="true" /> Description</h3>
              {editingDesc ? (
                <div className="space-y-2">
                  <textarea className="input min-h-[8rem] rounded-3xl" aria-label="Description" value={descDraft} maxLength={10000} onChange={(e) => setDescDraft(e.target.value)} autoFocus />
                  <div className="flex items-center gap-2">
                    <button type="button" className="btn btn-primary py-1" onClick={async () => { const n = await save(() => cardAPI.update(cardId, { description: descDraft }), { silent: true }); if (n) { drafts.delete(`desc:${cardId}`); setEditingDesc(false); } }}>Save</button>
                    <button type="button" className="btn btn-secondary py-1" onClick={() => { drafts.delete(`desc:${cardId}`); setDescDraft(card.description || ''); setEditingDesc(false); }}>Cancel</button>
                    <span className="ml-auto text-xs text-gray-500">{descDraft.length}/10000</span>
                  </div>
                </div>
              ) : card.description ? (
                <div className={`rounded-2xl border border-white/80 bg-white/60 p-3 text-sm text-gray-800 transition-colors dark:border-white/[0.06] dark:bg-white/[0.03] dark:text-gray-200 ${locked ? '' : 'cursor-pointer hover:bg-white dark:hover:bg-white/[0.06]'}`} onClick={() => !locked && setEditingDesc(true)}>
                  <Linkified text={card.description} />
                </div>
              ) : (
                <button type="button" disabled={locked} className="w-full rounded-2xl border border-dashed border-slate-300/90 bg-white/50 px-4 py-5 text-left text-sm text-slate-500 transition hover:border-solid hover:border-white hover:bg-white hover:shadow-glass disabled:cursor-not-allowed dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]" onClick={() => setEditingDesc(true)}>Add a more detailed description…</button>
              )}
            </section>

            {/* checklists */}
            {card.checklists.map((cl) => {
              const done = cl.items.filter((i) => i.done).length;
              const pct = cl.items.length ? Math.round((done / cl.items.length) * 100) : 0;
              return (
                <section key={cl._id} aria-label={`Checklist ${cl.title}`}>
                  <div className="mb-1 flex items-center gap-2">
                    <CheckCircleIcon className="h-5 w-5 text-gray-500" aria-hidden="true" />
                    <ChecklistTitle value={cl.title} disabled={locked} onSave={(title) => save(() => cardAPI.updateChecklist(cardId, cl._id, { title }), { silent: true })} />
                    <button type="button" className="text-xs text-gray-500 hover:underline" onClick={() => setHideChecked({ ...hideChecked, [cl._id]: !hideChecked[cl._id] })}>{hideChecked[cl._id] ? 'Show checked items' : 'Hide checked items'}</button>
                    {!locked && <button type="button" className="icon-btn" aria-label={`Delete checklist ${cl.title}`} onClick={() => setConfirm({ checklist: cl })}><TrashIcon className="h-4 w-4" /></button>}
                  </div>
                  <div className="mb-2 flex items-center gap-2 text-xs text-gray-500">
                    <span className="w-8 text-right">{pct}%</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-line/80 dark:bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${cl.title} progress`}>
                      <div className={`h-full ${pct === 100 ? 'bg-flare-green' : 'bg-primary-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <ul className="space-y-0.5">
                    {cl.items.filter((i) => !(hideChecked[cl._id] && i.done)).map((item, idx) => (
                      <ChecklistItem key={item._id} item={item} disabled={locked}
                        isFirst={idx === 0} isLast={idx === cl.items.length - 1}
                        onTick={() => tickItem(cl, item)}
                        onSave={(text) => save(() => cardAPI.updateItem(cardId, cl._id, item._id, { text }), { silent: true })}
                        onDelete={() => save(() => cardAPI.deleteItem(cardId, cl._id, item._id), { silent: true })}
                        onMove={(dir) => save(() => cardAPI.updateItem(cardId, cl._id, item._id, { move: dir }), { silent: true })} />
                    ))}
                  </ul>
                  {!locked && (
                    <form className="mt-2 flex gap-2" onSubmit={async (e) => { e.preventDefault(); const text = (newItem[cl._id] || '').trim(); if (!text) return; if (await save(() => cardAPI.addItem(cardId, cl._id, { text }), { silent: true })) setNewItem({ ...newItem, [cl._id]: '' }); }}>
                      <input className="input flex-1 !py-1.5 text-sm" placeholder="Add an item" aria-label={`Add an item to ${cl.title}`} maxLength={500} value={newItem[cl._id] || ''} onChange={(e) => setNewItem({ ...newItem, [cl._id]: e.target.value })} />
                      <button type="submit" className="btn btn-secondary py-1 text-sm">Add</button>
                    </form>
                  )}
                </section>
              );
            })}

            {/* links */}
            {card.links.length > 0 && (
              <section aria-labelledby="links-h">
                <h3 id="links-h" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white"><LinkIcon className="h-5 w-5" aria-hidden="true" /> Links</h3>
                <ul className="space-y-1">
                  {card.links.map((l) => (
                    <li key={l._id} className="flex items-center gap-2 rounded-2xl border border-white/80 bg-white/70 py-1.5 pl-4 pr-1.5 text-sm dark:border-white/[0.06] dark:bg-white/[0.04]">
                      <div className="min-w-0 flex-1">
                        <a href={l.url} target="_blank" rel="noopener noreferrer" className="block truncate font-medium text-primary-600 hover:underline dark:text-primary-400">{l.title || safeHost(l.url)}</a>
                        {l.title && <span className="block truncate text-xs text-gray-500">{safeHost(l.url)}</span>}
                      </div>
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="icon-btn" aria-label={`Open ${l.title || l.url} in a new tab`}><ArrowTopRightOnSquareIcon className="h-4 w-4" /></a>
                      {!locked && <>
                        <button type="button" className="icon-btn" aria-label="Edit link" onClick={() => setConfirm({ editLink: l })}><PencilIcon className="h-4 w-4" /></button>
                        <button type="button" className="icon-btn" aria-label="Remove link" onClick={() => save(() => cardAPI.deleteLink(cardId, l._id), { silent: true })}><TrashIcon className="h-4 w-4" /></button>
                      </>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {/* comments and activity */}
          <aside className="min-w-0 lg:border-l lg:border-ink-line/70 lg:pl-6 dark:lg:border-white/[0.06]" aria-label="Comments and activity">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white"><ChatBubbleLeftEllipsisIcon className="h-5 w-5" aria-hidden="true" /> Comments and activity</h3>
              <button type="button" className="text-xs text-primary-600 hover:underline" onClick={() => setShowDetails(!showDetails)}>{showDetails ? 'Hide details' : 'Show details'}</button>
            </div>
            {perms.canEditCards && !card.archivedAt && (
              <div className="mb-4 space-y-2">
                <textarea className="input rounded-3xl text-sm" rows={2} placeholder="Write a comment…" aria-label="Write a comment" maxLength={5000} value={commentDraft} onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addComment(); } }} />
                <button type="button" className="btn btn-primary py-1 text-sm" disabled={!commentDraft.trim()} onClick={addComment}>Save comment</button>
              </div>
            )}
            <ul className="space-y-3">
              {(state.feed?.items || []).filter((i) => i.kind === 'comment' || showDetails).map((item) => (
                <li key={`${item.kind}-${item._id}`} className="flex gap-2 text-sm">
                  <Avatar user={item.kind === 'comment' ? item.author : item.actor} size="sm" />
                  <div className="min-w-0 flex-1">
                    {item.kind === 'comment' ? (
                      item.deletedAt ? <p className="italic text-gray-500">Comment deleted</p> : (
                        <>
                          <p className="text-xs text-gray-500"><span className="font-medium text-gray-800 dark:text-gray-100">{fullName(item.author)}</span> · {formatDue(item.createdAt)}{item.editedAt ? ' (edited)' : ''}</p>
                          {editingComment?.id === item._id ? (
                            <div className="mt-1 space-y-1">
                              <textarea className="input text-sm" rows={2} aria-label="Edit comment" value={editingComment.body} onChange={(e) => setEditingComment({ ...editingComment, body: e.target.value })} maxLength={5000} />
                              <div className="flex gap-2"><button type="button" className="btn btn-primary py-0.5 text-xs" onClick={saveComment}>Save</button><button type="button" className="btn btn-secondary py-0.5 text-xs" onClick={() => setEditingComment(null)}>Cancel</button></div>
                            </div>
                          ) : (
                            <div className="mt-1 rounded-2xl rounded-tl-md border border-white/80 bg-white/85 px-3.5 py-2 text-gray-800 shadow-sm dark:border-white/[0.06] dark:bg-white/[0.06] dark:text-gray-100"><Linkified text={item.body} /></div>
                          )}
                          {editingComment?.id !== item._id && (
                            <p className="mt-0.5 space-x-2 text-xs text-gray-500">
                              {item.author?._id === user?._id && <button type="button" className="hover:underline" onClick={() => setEditingComment({ id: item._id, body: item.body })}>Edit</button>}
                              {(item.author?._id === user?._id || perms.isBoardAdmin) && <button type="button" className="hover:underline" onClick={() => removeComment(item)}>Delete</button>}
                            </p>
                          )}
                        </>
                      )
                    ) : (
                      <p className="text-xs text-gray-600 dark:text-gray-300"><span className="font-medium">{item.actor ? fullName(item.actor) : 'FLARE CRM'}</span> {describe(item, board)} · {formatDue(item.createdAt)}</p>
                    )}
                  </div>
                </li>
              ))}
              {(state.feed?.items || []).length === 0 && <li className="text-sm text-gray-500">No comments yet.</li>}
            </ul>
            {state.feed?.hasMore && <button type="button" className="mt-3 text-sm text-primary-600 hover:underline" onClick={loadMoreFeed}>Load more</button>}
          </aside>
        </div>
      </>
    );
  })();

  return (
    <>
      <Transition appear show as={Fragment}>
        <Dialog as="div" className="relative z-50" onClose={() => { if (!moving && !confirm && !closing) requestClose(); }}>
          <Transition.Child as={Fragment} enter="ease-out duration-300" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0">
            <div className="fixed inset-0 bg-slate-900/20 backdrop-blur-md dark:bg-black/50" />
          </Transition.Child>
          <div className="fixed inset-0 overflow-y-auto">
            <div className="flex min-h-full items-start justify-center sm:p-6">
              <Transition.Child as={Fragment} enter="ease-[cubic-bezier(0.2,0.8,0.2,1)] duration-[420ms]" enterFrom="opacity-0 scale-95 translate-y-4" enterTo="opacity-100 scale-100 translate-y-0" leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0 scale-95">
                <Dialog.Panel className="min-h-screen w-full max-w-4xl bg-[#f3f5f9] text-left shadow-lift dark:bg-[#15171d] sm:min-h-0 sm:rounded-[28px] sm:border sm:border-white/80 sm:bg-[#f3f5f9]/95 sm:backdrop-blur-xl dark:sm:border-white/[0.08] dark:sm:bg-[#15171d]/95">
                  <Dialog.Title className="sr-only">{card ? card.title : 'Card'}</Dialog.Title>
                  {body}
                </Dialog.Panel>
              </Transition.Child>
            </div>
          </div>
        </Dialog>
      </Transition>

      {card && moving && (
        <MoveCardDialog
          card={card}
          board={board}
          isOpen
          onClose={() => setMoving(false)}
          onMoved={(moved, otherBoard) => {
            onCardChange(moved, { otherBoard });
            if (otherBoard) { onCardGone(moved); onClose(); } else { setState((s) => ({ ...s, card: moved, list: lists.find((l) => l._id === moved.list) || s.list })); refreshFeed(); }
          }}
        />
      )}

      <ConfirmDialog open={Boolean(confirm?.checklist)} danger title="Delete checklist?" message={`Delete "${confirm?.checklist?.title}" and all its items?`} confirmLabel="Delete" onCancel={() => setConfirm(null)}
        onConfirm={async () => { const c = confirm.checklist; setConfirm(null); await save(() => cardAPI.deleteChecklist(cardId, c._id), { silent: true }); }} />
      <ConfirmDialog open={confirm === 'delete'} danger title="Delete this card permanently?" message="This deletes the card, its comments and its history. Completed-card history used by KPIs is kept. This cannot be undone." confirmLabel="Delete permanently" onCancel={() => setConfirm(null)} onConfirm={deleteCard} />
      <ConfirmDialog open={closing} title="Discard unsaved changes?" message="You have text you have not saved. Close the card and discard it?" confirmLabel="Discard" onCancel={() => setClosing(false)}
        onConfirm={() => { drafts.delete(`desc:${cardId}`); drafts.delete(`comment:${cardId}`); setClosing(false); onClose(); }} />
      {confirm?.editLink && <EditLinkDialog link={confirm.editLink} onCancel={() => setConfirm(null)} onSave={async (data) => { const l = confirm.editLink; setConfirm(null); await save(() => cardAPI.updateLink(cardId, l._id, data), { silent: true }); }} />}
    </>
  );
}

const safeHost = (url) => { try { return new URL(url).hostname; } catch (_) { return url; } };

function SingleInput({ label, initial = '', action, onSubmit }) {
  const [v, setV] = useState(initial);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSubmit(v.trim()); }} className="space-y-2">
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}
        <input className="input mt-1" value={v} maxLength={120} autoFocus onChange={(e) => setV(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-primary py-1 text-sm" disabled={!v.trim()}>{action}</button>
    </form>
  );
}

function LinkForm({ onSubmit, initial = { url: '', title: '' }, action = 'Add link' }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      if (!/^https?:\/\/\S+$/i.test(v.url.trim())) { setErr('Enter a link starting with http:// or https://'); return; }
      onSubmit({ url: v.url.trim(), title: v.title.trim() });
    }}>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Link
        <input className="input mt-1" placeholder="https://" value={v.url} maxLength={2000} autoFocus onChange={(e) => { setV({ ...v, url: e.target.value }); setErr(''); }} />
      </label>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Name (optional)
        <input className="input mt-1" value={v.title} maxLength={200} onChange={(e) => setV({ ...v, title: e.target.value })} />
      </label>
      {err && <p role="alert" className="text-xs text-red-600">{err}</p>}
      <button type="submit" className="btn btn-primary py-1 text-sm">{action}</button>
    </form>
  );
}

function EditLinkDialog({ link, onCancel, onSave }) {
  return (
    <Dialog open onClose={onCancel} className="relative z-[60]">
      <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="w-full max-w-sm rounded-xl bg-white p-4 shadow-xl dark:bg-gray-800">
          <Dialog.Title className="mb-3 text-base font-semibold text-gray-900 dark:text-white">Edit link</Dialog.Title>
          <LinkForm initial={{ url: link.url, title: link.title || '' }} action="Save" onSubmit={onSave} />
        </Dialog.Panel>
      </div>
    </Dialog>
  );
}

function DatesForm({ card, list, onSave }) {
  const [start, setStart] = useState(toDateInput(card.startDate));
  const [due, setDue] = useState(toDateInput(card.deadline));
  const [time, setTime] = useState(card.deadline ? toTimeInput(card.deadline) : '');
  const mustHaveDue = Boolean(list?.requireDueDate);
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onSave({ startDate: start ? fromInputs(start, '00:00') : null, deadline: due ? fromInputs(due, time) : null }); }}>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Start date
        <input type="date" className="input mt-1" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Due date
          <input type="date" className="input mt-1" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Time <span className="font-normal text-gray-500">(optional)</span>
          <input type="time" className="input mt-1" value={time} disabled={!due} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      {mustHaveDue && <p className="text-xs text-gray-500">A due date is required in this list.</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary py-1 text-sm" disabled={mustHaveDue && !due}>Save</button>
        {(card.deadline || card.startDate) && !mustHaveDue && <button type="button" className="btn btn-secondary py-1 text-sm" onClick={() => onSave({ startDate: null, deadline: null })}>Remove</button>}
      </div>
    </form>
  );
}

function RecurrenceForm({ value, onSave }) {
  const [type, setType] = useState(value?.type || 'none');
  const [days, setDays] = useState(value?.daysOfWeek || []);
  const [dom, setDom] = useState(value?.dayOfMonth ? String(value.dayOfMonth) : '');
  const [err, setErr] = useState('');
  const submit = (e) => {
    e.preventDefault();
    if (type === 'weekly' && !days.length) { setErr('Select at least one weekday'); return; }
    const d = parseInt(dom, 10);
    if (type === 'monthly' && !(d >= 1 && d <= 31)) { setErr('Enter a day from 1 to 31'); return; }
    onSave({ type, ...(type === 'weekly' ? { daysOfWeek: days } : {}), ...(type === 'monthly' ? { dayOfMonth: d } : {}) });
  };
  return (
    <form className="space-y-2" onSubmit={submit}>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Repeat
        <select className="input mt-1" value={type} onChange={(e) => { setType(e.target.value); setErr(''); }}>
          <option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
        </select>
      </label>
      {type === 'weekly' && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Weekdays">
          {WEEKDAYS.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={days.includes(v)} onClick={() => setDays(days.includes(v) ? days.filter((d) => d !== v) : [...days, v].sort())}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${days.includes(v) ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-ink-line bg-white/80 text-ink dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'}`}>{label}</button>
          ))}
        </div>
      )}
      {type === 'monthly' && (
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Day of the month
          <input type="number" min="1" max="31" className="input mt-1" value={dom} onChange={(e) => setDom(e.target.value)} />
        </label>
      )}
      {type !== 'none' && <p className="text-xs text-gray-500">When this card is completed, the next one is added to the board.</p>}
      {err && <p role="alert" className="text-xs text-red-600">{err}</p>}
      <button type="submit" className="btn btn-primary py-1 text-sm">Save</button>
    </form>
  );
}

function ChecklistTitle({ value, disabled, onSave }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input className="min-w-0 flex-1 rounded-full border border-transparent bg-transparent px-2 text-sm font-semibold text-ink hover:border-ink-line hover:bg-white/70 focus:border-ink/30 focus:bg-white focus:outline-none dark:text-white dark:hover:border-white/10 dark:hover:bg-white/[0.04]" value={v} disabled={disabled} maxLength={120} aria-label="Checklist title"
      onChange={(e) => setV(e.target.value)} onBlur={() => { const t = v.trim(); if (t && t !== value) onSave(t); else setV(value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setV(value); } }} />
  );
}

function ChecklistItem({ item, disabled, isFirst, isLast, onTick, onSave, onDelete, onMove }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(item.text);
  useEffect(() => setV(item.text), [item.text]);
  return (
    <li className="group flex items-start gap-2 rounded-xl px-2 py-1 hover:bg-white/70 dark:hover:bg-white/[0.04]">
      <input type="checkbox" className="mt-1" checked={item.done} disabled={disabled} onChange={onTick} aria-label={item.text} />
      {editing ? (
        <input className="input flex-1 py-0.5 text-sm" value={v} autoFocus maxLength={500} aria-label="Item text" onChange={(e) => setV(e.target.value)}
          onBlur={() => { setEditing(false); const t = v.trim(); if (t && t !== item.text) onSave(t); else setV(item.text); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setV(item.text); setEditing(false); } }} />
      ) : (
        <button type="button" disabled={disabled} onClick={() => setEditing(true)} className={`flex-1 text-left text-sm ${item.done ? 'text-gray-400 line-through' : 'text-gray-800 dark:text-gray-100'}`}>{item.text}</button>
      )}
      {!disabled && (
        <span className="flex gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
          <button type="button" className="icon-btn" aria-label="Move item up" disabled={isFirst} onClick={() => onMove('up')}>↑</button>
          <button type="button" className="icon-btn" aria-label="Move item down" disabled={isLast} onClick={() => onMove('down')}>↓</button>
          <button type="button" className="icon-btn" aria-label="Delete item" onClick={onDelete}><TrashIcon className="h-3.5 w-3.5" /></button>
        </span>
      )}
    </li>
  );
}

export { LABEL_PALETTE };
