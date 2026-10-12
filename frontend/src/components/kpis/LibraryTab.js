import React, { useCallback, useEffect, useState } from 'react';
import { Menu } from '@headlessui/react';
import { EllipsisVerticalIcon, PlusIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { kpiAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import SourceTag from './SourceTag';
import KpiDefinitionModal from './KpiDefinitionModal';
import AssigneesModal from './AssigneesModal';
import useKpiMeta from './useKpiMeta';
import { formatKpiValue } from './KpiValue';
import { FREQUENCY_LABEL } from './kpiStatus';

const MenuItem = ({ children, onClick, danger }) => (
  <Menu.Item>
    {({ active }) => (
      <button type="button" onClick={onClick}
        className={`block w-full px-4 py-2 text-left text-sm ${active ? 'bg-gray-100 dark:bg-gray-700' : ''} ${danger ? 'text-red-600' : 'text-gray-700 dark:text-gray-200'}`}>
        {children}
      </button>
    )}
  </Menu.Item>
);

// The library: every KPI definition, by job role. Creating one for a role assigns it to everyone with that role.
const LibraryTab = () => {
  const { jobRoles: JOB_ROLES } = useJobRoles();
  const SECTIONS = [...JOB_ROLES.map((r) => ({ key: r.key, label: r.label })), { key: 'none', label: 'Individually assigned' }];
  const [archived, setArchived] = useState(false);
  const [defs, setDefs] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [editor, setEditor] = useState(null);       // { definition, defaultJobRole }
  const [assignees, setAssignees] = useState(null); // definition
  const [archiving, setArchiving] = useState(null); // definition
  const [deleting, setDeleting] = useState(null);   // definition
  const [busy, setBusy] = useState(false);
  const { meta, metric } = useKpiMeta();

  useEffect(() => {
    let cancelled = false;
    setError('');
    kpiAPI.getDefinitions({ archived })
      .then((res) => { if (!cancelled) setDefs(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load the KPI library.'); });
    return () => { cancelled = true; };
  }, [archived, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  const archive = async () => {
    setBusy(true);
    try {
      await kpiAPI.archiveDefinition(archiving._id);
      toast.success('KPI archived. Its history is kept.');
      setArchiving(null);
      reload();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not archive the KPI.'); } finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await kpiAPI.deleteDefinition(deleting._id);
      toast.success('KPI deleted');
      setDeleting(null);
      reload();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not delete the KPI.'); } finally { setBusy(false); }
  };

  const unarchive = async (def) => {
    try {
      const res = await kpiAPI.unarchiveDefinition(def._id);
      toast.success(res.data.data.restored ? `KPI restored for ${res.data.data.restored} people` : 'KPI restored');
      reload();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not restore the KPI.'); }
  };

  const sectionDefs = (key) => (defs || []).filter((d) => (key === 'none' ? !d.jobRole : d.jobRole === key));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <input type="checkbox" checked={archived} onChange={(e) => { setArchived(e.target.checked); setDefs(null); }} /> Show archived
        </label>
        <button type="button" className="btn btn-primary inline-flex items-center gap-1.5" onClick={() => setEditor({ definition: null, defaultJobRole: null })}>
          <PlusIcon className="h-4 w-4" /> New KPI
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">
          {error} <button type="button" onClick={reload} className="font-medium underline">Retry</button>
        </div>
      )}

      {!defs && !error ? (
        <div className="space-y-3" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />)}</div>
      ) : defs && SECTIONS.map((s) => {
        const list = sectionDefs(s.key);
        if (archived && list.length === 0) return null;
        return (
          <section key={s.key}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{s.label} <span className="font-normal text-gray-400">· {list.length}</span></h3>
              {!archived && (
                <button type="button" className="text-sm text-primary-700 hover:underline dark:text-primary-300" onClick={() => setEditor({ definition: null, defaultJobRole: s.key })}>+ Add KPI</button>
              )}
            </div>
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 px-4 py-4 text-sm text-gray-500 dark:border-gray-600">
                {s.key === 'none' ? 'No individually assigned KPIs yet.' : `No KPIs defined for ${s.label} yet, so create the first one.`}
              </p>
            ) : (
              <div className="space-y-2">
                {list.map((d) => (
                  <div key={d._id} className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 sm:flex-1">
                      <p className="font-medium text-gray-900 dark:text-white">{d.name}</p>
                      <div className="mt-0.5"><SourceTag definition={d} description={metric(d.metricKey)?.description} showUpdated={false} /></div>
                      <p className="mt-1 line-clamp-2 text-xs text-gray-500 dark:text-gray-400">{d.description}</p>
                    </div>
                    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
                      <div><dt className="text-xs text-gray-400">Frequency</dt><dd>{FREQUENCY_LABEL[d.frequency]}</dd></div>
                      <div><dt className="text-xs text-gray-400">Default target</dt><dd>{d.defaultTarget === null ? 'None' : formatKpiValue(d.defaultTarget, d.unit)}</dd></div>
                      <div><dt className="text-xs text-gray-400">Assignees</dt><dd>{d.assigneeCount}</dd></div>
                    </dl>
                    <Menu as="div" className="relative self-end sm:self-center">
                      <Menu.Button aria-label={`Actions for ${d.name}`} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"><EllipsisVerticalIcon className="h-5 w-5" /></Menu.Button>
                      <Menu.Items className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg focus:outline-none dark:border-gray-600 dark:bg-gray-800">
                        {archived ? (
                          <>
                            <MenuItem onClick={() => unarchive(d)}>Unarchive</MenuItem>
                            <MenuItem danger onClick={() => setDeleting(d)}>Delete</MenuItem>
                          </>
                        ) : (
                          <>
                            <MenuItem onClick={() => setEditor({ definition: d, defaultJobRole: null })}>Edit</MenuItem>
                            <MenuItem onClick={() => setAssignees(d)}>Manage assignees</MenuItem>
                            <MenuItem onClick={() => setArchiving(d)}>Archive</MenuItem>
                            <MenuItem danger onClick={() => setDeleting(d)}>Delete</MenuItem>
                          </>
                        )}
                      </Menu.Items>
                    </Menu>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}

      {editor && (
        <KpiDefinitionModal isOpen key={editor.definition ? editor.definition._id : `new-${editor.defaultJobRole}`} definition={editor.definition} defaultJobRole={editor.defaultJobRole} meta={meta}
          onClose={() => setEditor(null)} onSaved={reload} />
      )}
      {assignees && <AssigneesModal isOpen definition={assignees} onClose={() => setAssignees(null)} onChanged={reload} />}
      <Modal isOpen={Boolean(archiving)} onClose={busy ? () => {} : () => setArchiving(null)} title="Archive this KPI?" size="sm">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Everyone's assignment of <strong>{archiving?.name}</strong> ends and it stops appearing for them. Their history is kept, and you can unarchive it later.
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" className="btn btn-secondary" onClick={() => setArchiving(null)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={archive} disabled={busy}>{busy ? 'Archiving…' : 'Archive'}</button>
        </div>
      </Modal>
      <Modal isOpen={Boolean(deleting)} onClose={busy ? () => {} : () => setDeleting(null)} title="Delete this KPI?" size="sm">
        <div className="space-y-3 text-sm text-gray-600 dark:text-gray-300">
          <p>
            <strong>{deleting?.name}</strong> will be permanently deleted
            {deleting && deleting.resultCount > 0
              ? <>, together with its {deleting.assigneeCount} current {deleting.assigneeCount === 1 ? 'assignment' : 'assignments'} and {deleting.resultCount === 1 ? 'its 1 recorded period result' : `all ${deleting.resultCount} recorded period results`} (including any values people entered).</>
              : <> and removed from everyone it is assigned to.</>}
          </p>
          <p className="font-medium text-red-600 dark:text-red-400">This can't be undone.</p>
          {!deleting?.isArchived && <p>If you only want it to stop appearing, archive it instead: archiving keeps the history and can be reversed.</p>}
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>{busy ? 'Deleting…' : 'Delete permanently'}</button>
        </div>
      </Modal>
    </div>
  );
};

export default LibraryTab;
