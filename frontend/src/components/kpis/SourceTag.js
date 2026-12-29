import React from 'react';
import { ArrowTopRightOnSquareIcon, BoltIcon, PencilSquareIcon } from '@heroicons/react/24/outline';
import { formatDistanceToNowStrict } from 'date-fns';

// Where a KPI's number comes from. Auto: the catalogue description is the tooltip. Manual: who updated it and when,
// with an amber "Stale" flag when the server says an accumulating number hasn't been touched for over a week.
const SourceTag = ({ definition, description, lastUpdatedAt, lastUpdatedBy, stale, showUpdated = true }) => {
  if (definition.source === 'auto') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400" title={description || 'Calculated automatically from CRM data'}>
        <BoltIcon className="h-3.5 w-3.5" aria-hidden="true" /> Auto
      </span>
    );
  }
  const by = lastUpdatedBy ? `${lastUpdatedBy.firstName} ${lastUpdatedBy.lastName}`.trim() : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
      <span className="inline-flex items-center gap-1"><PencilSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /> Manual</span>
      {showUpdated && lastUpdatedAt && <span>· updated {formatDistanceToNowStrict(new Date(lastUpdatedAt), { addSuffix: true })}{by ? ` by ${by}` : ''}</span>}
      {stale && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Stale</span>}
    </span>
  );
};

// Marks a card that lives in Trello and opens it there
export const TrelloTag = ({ url }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:underline dark:text-gray-400">
    <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /> Trello
  </a>
);

export default SourceTag;
