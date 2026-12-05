import React, { Fragment, useEffect, useRef, useState } from 'react';
import { Menu, Transition } from '@headlessui/react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CheckBadgeIcon, ClockIcon, EllipsisHorizontalIcon, PlusIcon, Bars2Icon } from '@heroicons/react/24/outline';
import CardTile from './CardTile';
import { fromInputs } from './dates';

function MenuItem({ children, onClick, danger = false }) {
  return (
    <Menu.Item>
      {({ active }) => (
        <button
          type="button"
          onClick={onClick}
          className={`block w-full rounded-xl px-3 py-2 text-left text-sm ${active ? 'bg-slate-100 dark:bg-white/[0.08]' : ''} ${danger ? 'text-red-600 dark:text-red-400' : 'text-ink dark:text-slate-200'}`}
        >
          {children}
        </button>
      )}
    </Menu.Item>
  );
}

// Inline-editable list name: click or Enter to edit, Enter saves, Esc cancels.
function ListTitle({ list, canEdit, onRename }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(list.name);
  const input = useRef(null);
  useEffect(() => { setValue(list.name); }, [list.name]);
  useEffect(() => { if (editing && input.current) { input.current.focus(); input.current.select(); } }, [editing]);

  const commit = () => {
    setEditing(false);
    const name = value.trim();
    if (name && name !== list.name) onRename(list, name);
    else setValue(list.name);
  };

  if (!editing) {
    return (
      <h3 className="min-w-0 flex-1">
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => setEditing(true)}
          className="w-full truncate rounded-full px-2 py-0.5 text-left text-sm font-semibold text-current hover:bg-slate-900/[0.05] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-white/[0.08]"
          title={canEdit ? 'Rename list' : list.name}
        >
          {list.name}
        </button>
      </h3>
    );
  }
  return (
    <input
      ref={input}
      className="input min-w-0 flex-1 !py-0.5 text-sm font-semibold"
      value={value}
      maxLength={80}
      aria-label="List name"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { setValue(list.name); setEditing(false); }
      }}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

export function AddCardComposer({ list, onAdd, onClose }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.focus(); }, []);

  const submit = async () => {
    const t = title.trim();
    if (!t) { setError('Enter a title'); return; }
    if (list.requireDueDate && !date) { setError('A due date is required in this list'); return; }
    setBusy(true);
    const ok = await onAdd(list, { title: t, deadline: date ? fromInputs(date) : undefined });
    setBusy(false);
    if (ok) { setTitle(''); setDate(''); setError(''); if (ref.current) ref.current.focus(); }
  };

  return (
    <div className="space-y-2 px-1 pb-1">
      <textarea
        ref={ref}
        className="input w-full resize-none rounded-2xl text-sm"
        rows={2}
        placeholder="Enter a title for this card…"
        aria-label="Card title"
        value={title}
        maxLength={512}
        aria-invalid={Boolean(error)}
        onChange={(e) => { setTitle(e.target.value); setError(''); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          if (e.key === 'Escape') onClose();
        }}
      />
      {list.requireDueDate && (
        <label className="block text-xs text-gray-600 dark:text-gray-300">
          Due date
          <input type="date" className="input mt-0.5 text-sm" value={date} onChange={(e) => { setDate(e.target.value); setError(''); }} />
        </label>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="button" className="btn btn-primary !px-4 !py-1.5" onClick={submit} disabled={busy}>Add card</button>
        <button type="button" className="btn btn-ghost !px-3 !py-1.5" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export default function ListColumn({
  list, cards, totalCards, labels, perms, filtering, canDrag, busyIds, now, composerOpen, isTarget = false, landedId = null,
  onOpenComposer, onCloseComposer, onAddCard, onOpenCard, onToggleComplete,
  onRename, onToggleFlag, onArchive, onMoveDialog, onFocusList
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `list:${list._id}`,
    data: { type: 'list' },
    disabled: !perms.canAdminBoard || filtering
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: list._id, data: { type: 'container', listId: list._id } });
  const style = { transform: CSS.Transform.toString(transform), transition };
  const countText = filtering ? `${cards.length} of ${totalCards}` : `${cards.length}`;

  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={`List ${list.name}`}
      data-list-id={list._id}
      onMouseEnter={() => onFocusList(list._id)}
      onFocusCapture={() => onFocusList(list._id)}
      className={`flex max-h-full w-[85vw] shrink-0 snap-center flex-col rounded-[26px] border backdrop-blur-md transition-[background-color,box-shadow,border-color] duration-300 sm:w-[272px] ${
        isTarget ? 'border-primary-200 bg-primary-50/70 shadow-lift ring-2 ring-primary-300/70 dark:border-primary-400/30 dark:bg-primary-500/10' : 'border-white/70 bg-white/45 shadow-glass dark:border-white/[0.06] dark:bg-white/[0.03] dark:shadow-glass-dark'
      } ${isDragging ? 'opacity-50' : ''}`}
    >
      {/* The pill header (the video's "New Cases"); it turns ink while a card from another list is over this one */}
      <header
        className={`mx-2 mt-2 flex items-center gap-1 rounded-full border py-1 pl-2 pr-1 transition-colors duration-300 ${
          isTarget ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-white/80 bg-white/75 text-ink dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-white'
        }`}
        {...(perms.canAdminBoard && !filtering ? { ...attributes, ...listeners } : {})}
      >
        {perms.canAdminBoard && !filtering && <Bars2Icon className="h-4 w-4 shrink-0 cursor-grab opacity-50" aria-hidden="true" />}
        <ListTitle list={list} canEdit={perms.canAdminBoard} onRename={onRename} />
        {list.completesCards && <span title="Cards moved here are complete" aria-label="Completion list"><CheckBadgeIcon className="h-4 w-4 text-flare-green" /></span>}
        {list.requireDueDate && <span title="A due date is required" aria-label="Due date required"><ClockIcon className="h-4 w-4 text-amber-500" /></span>}
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${isTarget ? 'bg-white/20' : 'bg-slate-900/[0.06] text-slate-600 dark:bg-white/10 dark:text-slate-300'}`} aria-label={`${countText} cards`}>{countText}</span>
        {(perms.canEditCards || perms.canAdminBoard) && (
          <Menu as="div" className="relative">
            <Menu.Button className={`icon-btn !h-8 !w-8 ${isTarget ? '!border-transparent !bg-white/15 !text-current' : ''}`} aria-label={`List actions for ${list.name}`} onPointerDown={(e) => e.stopPropagation()}>
              <EllipsisHorizontalIcon className="h-5 w-5" />
            </Menu.Button>
            <Transition as={Fragment} enter="transition ease-out duration-100" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition ease-in duration-75" leaveFrom="opacity-100" leaveTo="opacity-0">
              <Menu.Items className="absolute right-0 z-30 mt-2 w-60 origin-top-right rounded-2xl border border-white/80 bg-white/95 p-1 shadow-lift backdrop-blur-xl focus:outline-none dark:border-white/10 dark:bg-[#1b1d24]/95">
                {perms.canEditCards && <MenuItem onClick={() => onOpenComposer(list._id)}>Add card</MenuItem>}
                {perms.canAdminBoard && <MenuItem onClick={() => onMoveDialog(list)}>Move list…</MenuItem>}
                {perms.canAdminBoard && (
                  <MenuItem onClick={() => onToggleFlag(list, 'completesCards')}>
                    {list.completesCards ? '✓ ' : ''}Cards moved here are complete
                  </MenuItem>
                )}
                {perms.canAdminBoard && (
                  <MenuItem onClick={() => onToggleFlag(list, 'requireDueDate')}>
                    {list.requireDueDate ? '✓ ' : ''}Require a due date
                  </MenuItem>
                )}
                {perms.canAdminBoard && <MenuItem danger onClick={() => onArchive(list)}>Archive list</MenuItem>}
              </Menu.Items>
            </Transition>
          </Menu>
        )}
      </header>

      <div ref={setDropRef} className="board-scrollbar min-h-[2.5rem] flex-1 space-y-2 overflow-y-auto px-2 pb-1 pt-2.5">
        <SortableContext items={cards.map((c) => c._id)} strategy={verticalListSortingStrategy}>
          {cards.map((card) => (
            <CardTile
              key={card._id}
              card={card}
              labels={labels}
              now={now}
              canEdit={perms.canEditCards}
              canDrag={canDrag && perms.canEditCards && !(busyIds && busyIds.has(card._id))}
              landed={landedId === card._id}
              onOpen={onOpenCard}
              onToggleComplete={onToggleComplete}
            />
          ))}
        </SortableContext>
        {cards.length === 0 && !composerOpen && (
          <p className="rounded-2xl border border-dashed border-slate-300/80 px-1 py-3 text-center text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">{filtering ? 'No matching cards' : 'No cards yet'}</p>
        )}
      </div>

      <footer className="px-2 pb-2 pt-1">
        {composerOpen ? (
          <AddCardComposer list={list} onAdd={onAddCard} onClose={onCloseComposer} />
        ) : (
          perms.canEditCards && (
            <button type="button" onClick={() => onOpenComposer(list._id)} className="flex w-full items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-white/80 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white">
              <PlusIcon className="h-4 w-4" /> Add a card
            </button>
          )
        )}
      </footer>
    </section>
  );
}
