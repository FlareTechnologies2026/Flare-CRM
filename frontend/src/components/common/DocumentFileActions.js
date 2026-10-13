import React from 'react';
import { ArrowDownTrayIcon, DocumentTextIcon, EyeIcon } from '@heroicons/react/24/outline';
import { downloadDocumentFile, formatFileSize, viewDocumentFile } from '../../utils/documentFiles';
import { formatDate } from '../../utils/dateUtils';

// The "link" cell of a Documentation and Links row when the entry is an uploaded PDF.
// fetchFile(docId, inline) returns the axios blob request for that entry.
const DocumentFileActions = ({ doc, fetchFile }) => {
  const get = (inline) => fetchFile(doc._id, inline);
  const meta = [formatFileSize(doc.file.size), doc.file.uploadedByName, doc.file.uploadedAt ? formatDate(doc.file.uploadedAt, 'MMM d, yyyy') : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="flex items-center gap-3 flex-shrink-0">
      <DocumentTextIcon className="h-5 w-5 text-red-500 flex-shrink-0" aria-hidden="true" />
      <button
        type="button"
        onClick={() => viewDocumentFile(get)}
        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 dark:text-blue-400"
        aria-label={`View ${doc.title}`}
      >
        <EyeIcon className="h-4 w-4" /> VIEW
      </button>
      <button
        type="button"
        onClick={() => downloadDocumentFile(get, doc.file.filename)}
        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 dark:text-blue-400"
        aria-label={`Download ${doc.title}`}
      >
        <ArrowDownTrayIcon className="h-4 w-4" /> DOWNLOAD
      </button>
      <span className="hidden md:inline text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{meta}</span>
    </div>
  );
};

export default DocumentFileActions;
