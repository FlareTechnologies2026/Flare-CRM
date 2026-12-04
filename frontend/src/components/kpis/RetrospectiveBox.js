import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { kpiAPI } from '../../services/api';
import { formatIst } from './kpiStatus';

// "What happened / next step" on a period that ended below target. The server decides who may write it (canRetro).
const RetrospectiveBox = ({ result, onSaved }) => {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const retro = result.retrospective;
  if (!retro && !result.canRetro) return null;

  const save = async (text) => {
    setSaving(true);
    try {
      await kpiAPI.setRetrospective(result.id, { text });
      toast.success(text ? 'Note saved' : 'Note removed');
      setDraft(null);
      onSaved();
    } catch (err) {
      toast.error(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save the note.');
    } finally { setSaving(false); }
  };

  return (
    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-900/20">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">What happened / next step</p>
      {draft === null ? (
        <>
          {retro ? (
            <>
              <p className="mt-1 whitespace-pre-line text-sm text-gray-800 dark:text-gray-100">{retro.text}</p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{retro.by ? `${retro.by.firstName} ${retro.by.lastName}, ` : ''}{formatIst(retro.at, { year: true })}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">This period ended below target. A short note helps your manager and appears in your next monthly report.</p>
          )}
          {result.canRetro && (
            <div className="mt-2 flex gap-3">
              <button type="button" className="text-sm font-medium text-primary-700 hover:underline dark:text-primary-300" onClick={() => setDraft(retro ? retro.text : '')}>{retro ? 'Edit note' : 'Add a note'}</button>
              {retro && <button type="button" className="text-sm text-gray-500 hover:underline" onClick={() => save('')} disabled={saving}>Remove</button>}
            </div>
          )}
        </>
      ) : (
        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); save(draft.trim()); }}>
          <label htmlFor="retro-text" className="sr-only">What happened and what is the next step</label>
          <textarea id="retro-text" className="input" rows={3} maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus
            placeholder="e.g. Two clients paused campaigns mid-month. Next: pipeline review with sales on the 5th." />
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">{draft.length}/500</span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary !py-1.5 text-sm" onClick={() => setDraft(null)} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary !py-1.5 text-sm" disabled={saving || !draft.trim()}>{saving ? 'Saving…' : 'Save note'}</button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};

export default RetrospectiveBox;
