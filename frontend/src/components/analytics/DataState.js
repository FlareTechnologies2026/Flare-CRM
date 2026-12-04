import React from 'react';

// One consistent loading / error / empty treatment for Team and Reports.
//   loading: skeleton rows   error: inline alert with Retry   empty: a message (and an optional action)
// Renders `children` when there is data.
const DataState = ({ loading, error, onRetry, empty, emptyMessage = 'Nothing to show.', emptyAction, rows = 4, children }) => {
  if (loading) {
    return <div className="space-y-2" aria-hidden="true" data-testid="loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" />)}</div>;
  }
  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">
        {error} {onRetry && <button type="button" onClick={onRetry} className="font-medium underline">Retry</button>}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center dark:border-gray-600">
        <p className="text-sm text-gray-600 dark:text-gray-300">{emptyMessage}</p>
        {emptyAction && <div className="mt-3">{emptyAction}</div>}
      </div>
    );
  }
  return children;
};

export default DataState;
