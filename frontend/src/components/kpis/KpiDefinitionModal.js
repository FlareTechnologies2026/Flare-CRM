import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import EmployeePicker from '../common/EmployeePicker';
import { kpiAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import { FREQUENCY_LABEL, UNIT_LABEL, UNIT_ADORNMENT } from './kpiStatus';

const LOCK_HINT = 'This KPI already has results. Archive it and create a new one to change how it is measured.';
const Err = ({ children }) => (children ? <p role="alert" className="mt-1 text-sm text-red-600">{children}</p> : null);

// Create or edit a KPI definition. Three sections: basics, how it is measured, target.
// While editing a KPI that already has results, the "how it is measured" fields are locked (the server enforces it too).
const KpiDefinitionModal = ({ isOpen, onClose, definition, defaultJobRole = null, meta, onSaved }) => {
  const { jobRoles: JOB_ROLES } = useJobRoles();
  const editing = Boolean(definition);
  const locked = editing && Boolean(definition.hasResults);

  const [name, setName] = useState(definition?.name || '');
  const [description, setDescription] = useState(definition?.description || '');
  const [appliesTo, setAppliesTo] = useState(editing ? (definition.jobRole ? 'role' : 'people') : (defaultJobRole === 'none' ? 'people' : 'role'));
  const [jobRole, setJobRole] = useState(editing ? (definition.jobRole || '') : (defaultJobRole && defaultJobRole !== 'none' ? defaultJobRole : ''));
  const [owners, setOwners] = useState([]);
  const [frequency, setFrequency] = useState(definition?.frequency || 'monthly');
  const [source, setSource] = useState(definition?.source || '');
  const [metricKey, setMetricKey] = useState(definition?.metricKey || '');
  const [leadSource, setLeadSource] = useState(definition?.metricParams?.source || '');
  const [unit, setUnit] = useState(definition?.source === 'manual' ? definition.unit : 'count');
  const [direction, setDirection] = useState(definition?.source === 'manual' ? definition.direction : 'higher_is_better');
  const [accumulates, setAccumulates] = useState(definition?.source === 'manual' ? definition.accumulates : null);
  const [defaultTarget, setDefaultTarget] = useState(definition?.defaultTarget == null ? '' : String(definition.defaultTarget));
  const [tolerance, setTolerance] = useState(String(definition?.tolerancePct ?? 10));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [submitted, setSubmitted] = useState(false); // after the first attempt, field errors update live as the person fixes them
  const [saving, setSaving] = useState(false);

  const metric = useMemo(() => (meta ? meta.metrics.find((m) => m.key === metricKey) : null), [meta, metricKey]);
  const effUnit = source === 'auto' ? (metric ? metric.unit : 'number') : unit;
  const effDirection = source === 'auto' ? (metric ? metric.direction : 'higher_is_better') : direction;
  const adorn = UNIT_ADORNMENT[effUnit];

  const validate = () => {
    const e = {};
    if (!name.trim()) e.name = 'Name is required';
    if (!description.trim()) e.description = 'Say why this KPI matters';
    if (appliesTo === 'role' && !jobRole) e.jobRole = 'Choose a job role';
    if (!editing && appliesTo === 'people' && owners.length === 0) e.owners = 'Choose at least one person, or pick a job role instead';
    if (!source) e.source = 'Choose how this KPI is measured';
    if (source === 'auto' && !metricKey) e.metricKey = 'Choose a metric';
    if (source === 'manual' && accumulates === null) e.accumulates = 'Choose Yes or No';
    if (defaultTarget !== '' && !Number.isFinite(Number(defaultTarget))) e.defaultTarget = 'Enter a number';
    const t = Number(tolerance);
    if (tolerance === '' || !Number.isFinite(t) || t < 0 || t > 50) e.tolerancePct = 'Enter a number from 0 to 50';
    return e;
  };
  const errors = { ...(submitted ? validate() : {}), ...serverErrors };

  const submit = async (ev) => {
    ev.preventDefault();
    setSubmitted(true);
    setServerErrors({});
    const e = validate();
    if (e.tolerancePct) setShowAdvanced(true); // the field lives under Advanced: open it so the error is visible
    if (Object.keys(e).length) return;

    const common = {
      name: name.trim(), description: description.trim(),
      defaultTarget: defaultTarget === '' ? null : Number(defaultTarget),
      tolerancePct: Number(tolerance),
    };
    const measured = source === 'auto'
      ? { source: 'auto', metricKey, metricParams: leadSource ? { source: leadSource } : {} }
      : { source: 'manual', unit, direction, accumulates };
    const body = locked
      ? common
      : { ...common, ...measured, frequency, jobRole: appliesTo === 'role' ? jobRole : null };

    setSaving(true);
    try {
      let res;
      if (editing) res = await kpiAPI.updateDefinition(definition._id, body);
      else res = await kpiAPI.createDefinition({ ...body, ...(appliesTo === 'people' && owners.length ? { owners: owners.map((o) => ({ owner: o._id })) } : {}) });
      const failed = res.data.data.failed || [];
      if (failed.length) toast.error(`Saved, but ${failed.length} ${failed.length === 1 ? 'person' : 'people'} could not be assigned: ${failed[0].message}`);
      else toast.success(editing ? 'KPI updated' : appliesTo === 'role' ? 'KPI created and assigned to everyone with that role' : 'KPI created');
      onSaved();
      onClose();
    } catch (err) {
      const fe = {};
      (err.response?.data?.errors || []).forEach((x) => { fe[String(x.field).split('.')[0]] = x.message; });
      if (Object.keys(fe).length) setServerErrors(fe);
      else setServerErrors({ form: err.response?.data?.message || 'Could not save the KPI. Try again.' });
    } finally { setSaving(false); }
  };

  const toleranceNote = `Shown as At risk when within ${Number(tolerance) || 0}% of target (${effDirection === 'lower_is_better' ? 'above' : 'below'} it).`;
  const radioCard = (active, disabled) => `flex cursor-pointer flex-col rounded-xl border p-3 text-left ${active ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-200 dark:border-gray-600'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`;
  const sectionTitle = 'mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400';

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={editing ? 'Edit KPI' : 'New KPI'} size="lg">
      <form onSubmit={submit} noValidate className="space-y-6">
        {/* 1. Basics */}
        <section>
          <h4 className={sectionTitle}>Basics</h4>
          <div className="space-y-3">
            <div>
              <label htmlFor="kd-name" className="label">Name *</label>
              <input id="kd-name" className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cards completed" aria-invalid={Boolean(errors.name)} />
              <Err>{errors.name}</Err>
            </div>
            <div>
              <label htmlFor="kd-why" className="label">Why it matters *</label>
              <textarea id="kd-why" className="input" rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What good looks like, and why this number is worth watching" aria-invalid={Boolean(errors.description)} />
              <div className="flex justify-between"><Err>{errors.description}</Err><span className="ml-auto text-xs text-gray-400">{description.length}/300</span></div>
            </div>
            <fieldset disabled={locked} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <span className="label">Applies to</span>
                <div className="flex gap-4 py-2 text-sm">
                  <label className="inline-flex items-center gap-1.5"><input type="radio" name="kd-applies" checked={appliesTo === 'role'} onChange={() => setAppliesTo('role')} /> A job role</label>
                  <label className="inline-flex items-center gap-1.5"><input type="radio" name="kd-applies" checked={appliesTo === 'people'} onChange={() => setAppliesTo('people')} /> Specific people</label>
                </div>
              </div>
              <div>
                <label htmlFor="kd-freq" className="label">Frequency</label>
                <select id="kd-freq" className="input" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
                  {Object.entries(FREQUENCY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </fieldset>
            {appliesTo === 'role' ? (
              <div>
                <label htmlFor="kd-role" className="label">Job role</label>
                <select id="kd-role" className="input" value={jobRole} disabled={locked} onChange={(e) => setJobRole(e.target.value)} aria-invalid={Boolean(errors.jobRole)}>
                  <option value="">Choose a job role…</option>
                  {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Everyone with this job role gets the KPI automatically, with the default target below.</p>
                <Err>{errors.jobRole}</Err>
              </div>
            ) : editing ? (
              <p className="text-xs text-gray-500 dark:text-gray-400">People are added and removed from the "Manage assignees" dialog.</p>
            ) : (
              <div>
                <EmployeePicker value={owners} onChange={setOwners} label="People" />
                <Err>{errors.owners}</Err>
              </div>
            )}
            {locked && <p className="text-xs text-amber-700 dark:text-amber-300">{LOCK_HINT}</p>}
          </div>
        </section>

        {/* 2. How it is measured */}
        <section>
          <h4 className={sectionTitle}>How is it measured?</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Measurement source">
            <label className={radioCard(source === 'auto', locked)}>
              <input type="radio" name="kd-source" className="sr-only" disabled={locked} checked={source === 'auto'} onChange={() => setSource('auto')} />
              <span className="text-sm font-medium text-gray-900 dark:text-white">Automatically from CRM data</span>
              <span className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">Calculated for you from cards, projects or leads. Nobody enters a number.</span>
            </label>
            <label className={radioCard(source === 'manual', locked)}>
              <input type="radio" name="kd-source" className="sr-only" disabled={locked} checked={source === 'manual'} onChange={() => setSource('manual')} />
              <span className="text-sm font-medium text-gray-900 dark:text-white">Entered manually</span>
              <span className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">The owner types the number in (for things the CRM can't see).</span>
            </label>
          </div>
          <Err>{errors.source}</Err>

          {source === 'auto' && (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="kd-metric" className="label">Metric</label>
                <select id="kd-metric" className="input" value={metricKey} disabled={locked} onChange={(e) => { setMetricKey(e.target.value); setLeadSource(''); }} aria-invalid={Boolean(errors.metricKey)}>
                  <option value="">Choose a metric…</option>
                  {(meta?.metrics || []).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                </select>
                <Err>{errors.metricKey}</Err>
              </div>
              {metric && (
                <div className="rounded-xl bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-700/40 dark:text-gray-200">
                  <p>{metric.description}</p>
                  <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    {UNIT_LABEL[metric.unit]} · {metric.direction === 'lower_is_better' ? 'Lower is better' : 'Higher is better'} · {metric.accumulates ? 'Builds up over the period' : 'Measured at one point in the period'}
                    {metric.teamOutcome && ' · Team outcome: every owner sees the same number'}
                  </p>
                </div>
              )}
              {metric && metric.params.source && (
                <div>
                  <label htmlFor="kd-leadsource" className="label">Lead source <span className="font-normal text-gray-400">(optional)</span></label>
                  <select id="kd-leadsource" className="input" value={leadSource} disabled={locked} onChange={(e) => setLeadSource(e.target.value)}>
                    <option value="">All sources</option>
                    {metric.params.source.values.map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}
                  </select>
                </div>
              )}
            </div>
          )}

          {source === 'manual' && (
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="kd-unit" className="label">Unit</label>
                  <select id="kd-unit" className="input" value={unit} disabled={locked} onChange={(e) => setUnit(e.target.value)}>
                    {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div>
                  <span className="label">Better when the number is</span>
                  <div className="inline-flex rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700">
                    {[['higher_is_better', 'Higher'], ['lower_is_better', 'Lower']].map(([v, l]) => (
                      <button key={v} type="button" disabled={locked} onClick={() => setDirection(v)} aria-pressed={direction === v}
                        className={`rounded-lg px-4 py-1.5 text-sm font-medium ${direction === v ? 'bg-white shadow-sm dark:bg-gray-800 dark:text-white' : 'text-gray-600 dark:text-gray-300'}`}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <span className="label">Does this number build up over the period?</span>
                <div className="flex gap-4 py-1 text-sm" role="radiogroup">
                  <label className="inline-flex items-center gap-1.5"><input type="radio" name="kd-accum" disabled={locked} checked={accumulates === true} onChange={() => setAccumulates(true)} /> Yes</label>
                  <label className="inline-flex items-center gap-1.5"><input type="radio" name="kd-accum" disabled={locked} checked={accumulates === false} onChange={() => setAccumulates(false)} /> No</label>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">Posts published: yes. Engagement rate: no. Yes means progress is judged against where it should be by today.</p>
                <Err>{errors.accumulates}</Err>
              </div>
            </div>
          )}
          {locked && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{LOCK_HINT}</p>}
        </section>

        {/* 3. Target */}
        <section>
          <h4 className={sectionTitle}>Target</h4>
          <div className="max-w-xs">
            <label htmlFor="kd-target" className="label">Default target <span className="font-normal text-gray-400">(blank = tracking only)</span></label>
            <div className="relative">
              {adorn && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">{adorn}</span>}
              <input id="kd-target" type="number" step="any" className={`input ${adorn ? 'pl-8' : ''}`} value={defaultTarget} onChange={(e) => setDefaultTarget(e.target.value)} aria-invalid={Boolean(errors.defaultTarget)} />
            </div>
            <Err>{errors.defaultTarget}</Err>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">New assignments start with this target. Each person's own target can be changed afterwards.</p>
          </div>
          <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="mt-3 text-sm text-primary-700 hover:underline dark:text-primary-300" aria-expanded={showAdvanced}>
            {showAdvanced ? 'Hide advanced' : 'Advanced'}
          </button>
          {showAdvanced && (
            <div className="mt-2 max-w-xs">
              <label htmlFor="kd-tol" className="label">Tolerance %</label>
              <input id="kd-tol" type="number" min="0" max="50" step="any" className="input" value={tolerance} onChange={(e) => setTolerance(e.target.value)} aria-invalid={Boolean(errors.tolerancePct)} />
              <Err>{errors.tolerancePct}</Err>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{toleranceNote}</p>
            </div>
          )}
        </section>

        {errors.form && <p role="alert" className="text-sm text-red-600">{errors.form}</p>}
        <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create KPI'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default KpiDefinitionModal;
