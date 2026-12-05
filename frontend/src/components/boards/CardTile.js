import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Bars3BottomLeftIcon, ChatBubbleLeftIcon, CheckCircleIcon, LinkIcon, ArrowPathIcon
} from '@heroicons/react/24/outline';
import { AvatarStack, CompleteCircle, DueBadge, LabelChip } from './ui';

// The visual card. `dragging` styles the slot left in the list (a dashed outline); `overlay` styles the floating copy;
// `landed` glows once after the card has moved to another list.
export const CardFace = React.memo(function CardFace({ card, labels, onToggleComplete, canEdit, now, overlay = false, dragging = false, landed = false }) {
  const cardLabels = (card.labels || []).map((id) => labels.find((l) => l._id === id)).filter(Boolean);
  const shownLabels = cardLabels.slice(0, 3);
  const hiddenLabels = cardLabels.length - shownLabels.length;
  const { done, total } = card.checklist || { done: 0, total: 0 };
  const hasBadges = card.deadline || total > 0 || card.hasDescription || card.commentCount > 0 || card.linkCount > 0 || card.recurrence?.type !== 'none';

  return (
    <div
      className={`group relative rounded-2xl border p-3 transition-[box-shadow,transform,background-color] duration-200 ${
        dragging
          ? 'border-dashed border-primary-300 bg-primary-50/50 shadow-none dark:border-primary-400/40 dark:bg-primary-500/10 [&>*]:opacity-30'
          : 'border-white/80 bg-white/90 shadow-[0_1px_0_rgba(255,255,255,0.7)_inset,0_6px_16px_-10px_rgba(31,41,72,0.3)] dark:border-white/[0.06] dark:bg-white/[0.06]'
      } ${overlay ? 'rotate-1 shadow-lift motion-reduce:rotate-0' : dragging ? '' : 'hover:-translate-y-0.5 hover:shadow-glass'} ${landed ? 'animate-landed' : ''} ${card.doneAt ? 'opacity-90' : ''}`}
    >
      {cardLabels.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1">
          {shownLabels.map((l) => <LabelChip key={l._id} label={l} compact />)}
          {hiddenLabels > 0 && <span className="rounded-full bg-slate-200 px-1.5 text-[11px] font-semibold text-gray-700 dark:bg-gray-600 dark:text-gray-100">+{hiddenLabels}</span>}
        </div>
      )}
      <div className="flex items-start gap-2">
        {(canEdit || card.doneAt) && (
          <div className="pt-0.5">
            <CompleteCircle done={Boolean(card.doneAt)} onToggle={onToggleComplete} disabled={!canEdit} size="h-4 w-4" />
          </div>
        )}
        <p className={`line-clamp-3 min-w-0 flex-1 break-words text-sm font-medium text-ink dark:text-slate-100 ${card.doneAt ? 'text-gray-500 line-through decoration-gray-400 dark:text-gray-400' : ''}`}>
          {card.title}
        </p>
      </div>
      {(hasBadges || card.assignees?.length > 0) && (
        <div className="mt-2 flex items-end justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <DueBadge card={card} now={now} />
            {total > 0 && (
              <span className={`inline-flex items-center gap-1 rounded-full px-1.5 ${done === total ? 'bg-flare-green text-green-950' : ''}`} title={`Checklist ${done} of ${total}`} aria-label={`Checklist ${done} of ${total}`}>
                <CheckCircleIcon className="h-3.5 w-3.5" aria-hidden="true" />{done}/{total}
              </span>
            )}
            {card.hasDescription && <span title="Has a description" aria-label="Has a description"><Bars3BottomLeftIcon className="h-3.5 w-3.5" /></span>}
            {card.commentCount > 0 && <span className="inline-flex items-center gap-0.5" aria-label={`${card.commentCount} comments`}><ChatBubbleLeftIcon className="h-3.5 w-3.5" aria-hidden="true" />{card.commentCount}</span>}
            {card.linkCount > 0 && <span className="inline-flex items-center gap-0.5" aria-label={`${card.linkCount} links`}><LinkIcon className="h-3.5 w-3.5" aria-hidden="true" />{card.linkCount}</span>}
            {card.recurrence?.type !== 'none' && <span title={`Repeats ${card.recurrence.type}`} aria-label={`Repeats ${card.recurrence.type}`}><ArrowPathIcon className="h-3.5 w-3.5" /></span>}
          </div>
          {card.assignees?.length > 0 && <AvatarStack users={card.assignees} max={3} />}
        </div>
      )}
    </div>
  );
}, (a, b) => a.card.updatedAt === b.card.updatedAt && a.card.position === b.card.position && a.card.list === b.card.list
  && a.labels === b.labels && a.canEdit === b.canEdit && a.dragging === b.dragging && a.overlay === b.overlay && a.landed === b.landed
  && a.card.doneAt === b.card.doneAt && a.card.commentCount === b.card.commentCount && a.now === b.now);

// A sortable, keyboard-accessible tile. Click or Enter opens the card, Space picks it up (dnd-kit keyboard sensor).
export default function CardTile({ card, labels, canEdit, canDrag, now, onOpen, onToggleComplete, landed = false }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card._id,
    data: { type: 'card', listId: card.list },
    disabled: !canDrag
  });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(canDrag ? listeners : {})}
      role="button"
      tabIndex={0}
      aria-label={`${card.title}${card.doneAt ? ', complete' : ''}`}
      aria-roledescription="draggable card"
      data-card-id={card._id}
      onClick={() => onOpen(card)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen(card); return; }
        if (canDrag && listeners?.onKeyDown) listeners.onKeyDown(e);
      }}
      className="cursor-pointer rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <CardFace card={card} labels={labels} canEdit={canEdit} now={now} dragging={isDragging} landed={landed} onToggleComplete={() => onToggleComplete(card)} />
    </div>
  );
}
