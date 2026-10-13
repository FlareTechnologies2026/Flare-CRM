import React, { Fragment } from 'react';
import { Popover, Transition } from '@headlessui/react';
import { FunnelIcon } from '@heroicons/react/24/outline';
import { activeFilterCount, parseFilters } from './filters';
import { LabelChip } from './ui';

const DUE_OPTIONS = [
  ['overdue', 'Overdue'],
  ['day', 'Due in the next day'],
  ['week', 'Due in the next week'],
  ['none', 'No due date']
];

function Check({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700">
      <input type="checkbox" checked={checked} onChange={onChange} className="rounded border-gray-300" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </label>
  );
}

export default function FilterPopover({ state, setState, board, onClear, inputRef }) {
  const f = parseFilters(state);
  const count = activeFilterCount(state);
  const toggle = (key, value) => {
    const cur = f[key];
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    setState({ [key]: next.join(',') });
  };
  const members = (board.members || []).map((m) => m.user).filter(Boolean);

  return (
    <Popover className="relative">
      <Popover.Button id="board-filter-button" className="btn btn-secondary inline-flex items-center gap-1 py-1.5 text-sm" aria-label={`Filter cards${count ? `, ${count} active` : ''}`}>
        <FunnelIcon className="h-4 w-4" aria-hidden="true" />
        Filter
        {count > 0 && <span className="rounded-full bg-primary-600 px-1.5 text-xs font-semibold text-white">{count}</span>}
      </Popover.Button>
      <Transition as={Fragment} enter="transition duration-100 ease-out" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition duration-75 ease-in" leaveFrom="opacity-100" leaveTo="opacity-0">
        <Popover.Panel className="absolute right-0 z-40 mt-2 w-[min(22rem,92vw)] rounded-xl bg-white p-4 shadow-xl ring-1 ring-black/5 dark:bg-gray-800 dark:ring-white/10">
          <div className="max-h-[70vh] space-y-4 overflow-y-auto">
            <div>
              <label htmlFor="filter-keyword" className="mb-1 block text-xs font-semibold uppercase text-gray-500">Keyword</label>
              <input id="filter-keyword" ref={inputRef} className="input text-sm" placeholder="Search titles and descriptions" value={state.q} onChange={(e) => setState({ q: e.target.value })} />
            </div>

            <fieldset>
              <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">Members</legend>
              <Check checked={f.members.includes('me')} onChange={() => toggle('members', 'me')}>Cards assigned to me</Check>
              <Check checked={f.members.includes('none')} onChange={() => toggle('members', 'none')}>No members</Check>
              {members.map((u) => (
                <Check key={u._id} checked={f.members.includes(u._id)} onChange={() => toggle('members', u._id)}>{u.firstName} {u.lastName}</Check>
              ))}
            </fieldset>

            {(board.labels || []).length > 0 && (
              <fieldset>
                <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">Labels</legend>
                {board.labels.map((l) => (
                  <Check key={l._id} checked={f.labels.includes(l._id)} onChange={() => toggle('labels', l._id)}><LabelChip label={l} /></Check>
                ))}
              </fieldset>
            )}

            <fieldset>
              <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">Due date</legend>
              {DUE_OPTIONS.map(([v, label]) => <Check key={v} checked={f.due.includes(v)} onChange={() => toggle('due', v)}>{label}</Check>)}
            </fieldset>

            <fieldset>
              <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">Status</legend>
              <Check checked={f.status.includes('complete')} onChange={() => toggle('status', 'complete')}>Marked as complete</Check>
              <Check checked={f.status.includes('incomplete')} onChange={() => toggle('status', 'incomplete')}>Not marked as complete</Check>
            </fieldset>

            <fieldset>
              <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">Match</legend>
              <div className="flex gap-4 text-sm text-gray-700 dark:text-gray-200">
                <label className="flex items-center gap-1"><input type="radio" name="match" checked={f.match === 'any'} onChange={() => setState({ match: 'any' })} /> Any match</label>
                <label className="flex items-center gap-1"><input type="radio" name="match" checked={f.match === 'all'} onChange={() => setState({ match: 'all' })} /> Exact match</label>
              </div>
            </fieldset>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-gray-200 pt-3 dark:border-gray-700">
            <span className="text-xs text-gray-500">Shortcuts: f filter, q my cards, x clear</span>
            <button type="button" className="text-sm font-medium text-primary-600 hover:underline disabled:opacity-40" onClick={onClear} disabled={!count}>Clear filters</button>
          </div>
        </Popover.Panel>
      </Transition>
    </Popover>
  );
}
