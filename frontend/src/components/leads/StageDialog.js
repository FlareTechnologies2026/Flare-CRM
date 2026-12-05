import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon } from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { StageBadge, Avatar, Field, describe, MoneyInput, FollowUpPicker, CharCounter } from './LeadUi';
import { LEAD_STAGES, normalizeStage, stageLabel } from '../../utils/leadStages';
import { LOST_REASONS, LOST_NOTE_MAX, todayKey, hasPerm, formatMoney, personName } from '../../utils/leadFormat';
import { leadAPI } from '../../services/api';
import { pdfProblem } from '../../utils/documentFiles';
import toast from 'react-hot-toast';

const panel = 'space-y-4 rounded-3xl border border-white/80 bg-white/70 p-4 dark:border-white/[0.06] dark:bg-white/[0.04]';

// Update Stage: the stages this lead can move to as pill choices, with extra inputs only where a stage needs them.
// `initialTarget` preselects a stage (a lead dropped on a pipeline column opens this with that column's stage).
const StageDialog = ({ lead, user, isOpen, onClose, onDone, initialTarget = '' }) => {
  const current = normalizeStage(lead.stage);
  const clientId = lead.convertedToClient && (lead.convertedToClient._id || lead.convertedToClient);
  const [target, setTarget] = useState(initialTarget && normalizeStage(initialTarget) !== current ? initialTarget : '');
  const [amount, setAmount] = useState(lead.proposal?.amount ? String(lead.proposal.amount) : '');
  const [currency, setCurrency] = useState(lead.proposal?.currency || 'INR');
  const [date, setDate] = useState(lead.proposal?.date || todayKey());
  const [pdf, setPdf] = useState(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const pdfRef = useRef(null);

  const targets = useMemo(() => LEAD_STAGES.filter((s) => s.value !== current), [current]);
  const reopening = current === 'lost' && targets.some((s) => s.value === target && s.open);
  const canCreateClient = hasPerm(user, 'clients.create');

  // Won is final: no stage list, just the way forward
  if (current === 'won') {
    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Update stage" size="md">
        <div className="space-y-4 text-sm text-gray-800 dark:text-gray-100">
          <p>This lead is <strong>Won</strong> and its client already exists, so it cannot move to another stage.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>If the deal later falls through, update the client record instead.</li>
            <li>If it was marked Won by mistake, its owner (with delete permission) or a superadmin can delete it from this page. Deleting removes it from conversion and average-days reports.</li>
          </ul>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={onClose} className={`btn btn-secondary w-full ${clientId ? '' : 'col-span-2'}`}>Close</button>
            {clientId && <Link to={`/clients/${clientId}`} className="btn btn-primary w-full">View client</Link>}
          </div>
        </div>
      </Modal>
    );
  }

  const confirmLabel = !target ? 'Choose a stage'
    : target === 'lost' ? 'Mark as Lost'
      : target === 'won' ? 'Mark as Won and create client'
        : `Move to ${stageLabel(target)}`;

  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    if (!target) found.stage = 'Choose a stage';
    if (target === 'proposal_sent') {
      if (!(Number(amount) > 0)) found.amount = 'Enter the proposal amount';
      if (!date) found.date = 'Enter the proposal date';
      else if (date > todayKey()) found.date = 'The proposal date cannot be in the future';
    }
    if (target === 'lost') {
      if (!reason) found.reason = 'Choose why the lead was lost';
      if (reason === 'other' && !note.trim()) found.note = 'Add a short note when the reason is Other';
      if (note.length > LOST_NOTE_MAX) found.note = `Keep the note to ${LOST_NOTE_MAX} characters`;
    }
    if (reopening && !next) found.next = 'Choose the next follow-up date to reopen this lead';
    if (target === 'won' && !canCreateClient) found.stage = 'Marking a lead Won creates its client, which needs permission to create clients. Ask someone who can, or a superadmin.';
    if (pdf) { const problem = pdfProblem(pdf); if (problem) found.pdf = problem; }
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const body = { stage: target };
      if (target === 'proposal_sent') body.proposal = { amount: Number(amount), currency, date };
      if (target === 'lost') { body.lostReasonCode = reason; if (note.trim()) body.lostNote = note.trim(); }
      if (reopening) body.nextFollowUpDate = next;
      const res = await leadAPI.updateStage(lead._id, body);
      if (pdf && target === 'proposal_sent') {
        try {
          const fd = new FormData();
          fd.append('file', pdf);
          await leadAPI.uploadProposalFile(lead._id, fd);
        } catch (err) {
          toast.error(err.response?.data?.message || 'The stage changed, but the proposal PDF could not be uploaded');
        }
      }
      onDone(res.data);
    } catch (err) {
      const fe = {};
      (err.response?.data?.errors || []).forEach((x) => {
        const key = { lostReasonCode: 'reason', lostNote: 'note', nextFollowUpDate: 'next', 'proposal.amount': 'amount', 'proposal.date': 'date', 'proposal.currency': 'amount' }[x.field] || 'stage';
        fe[key] = x.message;
      });
      setErrors(Object.keys(fe).length ? fe : { stage: err.response?.data?.message || 'Could not update the stage' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={initialTarget ? `Move ${lead.entityType === 'company' ? lead.company : personName(lead) || lead.company}` : 'Update stage'} size="lg">
      <form onSubmit={submit} noValidate className="space-y-5">
        {/* Who is moving, and from where to where (the video's person row) */}
        <div className="flex items-center gap-3 rounded-full border border-white/80 bg-white/80 py-2 pl-2 pr-4 shadow-sm dark:border-white/[0.06] dark:bg-white/[0.05]">
          <Avatar user={lead.entityType === 'company' ? { firstName: lead.company } : lead} size="lg" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink dark:text-white">{lead.entityType === 'company' ? lead.company : personName(lead)}</span>
            {lead.entityType !== 'company' && lead.company && <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{lead.company}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-slate-400">
            <StageBadge stage={current} />
            {target && <><ArrowRightIcon className="h-4 w-4" aria-hidden="true" /><StageBadge stage={target} /></>}
          </span>
        </div>

        <fieldset aria-describedby={errors.stage ? 'stage-error' : undefined}>
          <legend className="label ml-3">Move this lead to</legend>
          <div className="flex flex-wrap gap-2">
            {targets.map((s) => (
              <label
                key={s.value}
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border py-1.5 pl-3 pr-4 text-sm font-medium transition-all focus-within:ring-2 focus-within:ring-primary-500 ${
                  target === s.value
                    ? 'border-ink bg-ink text-white shadow-pill dark:border-white dark:bg-white dark:text-ink'
                    : 'border-ink-line bg-white/80 text-ink hover:-translate-y-0.5 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                }`}
              >
                <input type="radio" name="target-stage" value={s.value} checked={target === s.value} onChange={() => { setTarget(s.value); setErrors({}); }} className="sr-only" />
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${s.value === 'won' ? 'bg-emerald-500' : s.value === 'lost' ? 'bg-rose-500' : target === s.value ? 'bg-primary-300' : 'bg-primary-400'}`} />
                {s.label}
              </label>
            ))}
          </div>
          {errors.stage && <p id="stage-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{errors.stage}</p>}
        </fieldset>

        {target === 'proposal_sent' && (
          <div className={panel}>
            <p className="text-sm text-gray-700 dark:text-gray-300">A proposal needs an amount and the date it was sent. The PDF is optional.</p>
            <Field id="proposal-amount" label="Proposal amount" required error={errors.amount}>
              <MoneyInput id="proposal-amount" amount={amount} currency={currency} onChange={({ amount: a, currency: c }) => { setAmount(a); setCurrency(c); }} error={errors.amount} />
            </Field>
            <Field id="proposal-date" label="Proposal date" required error={errors.date}>
              <input {...describe('proposal-date', { error: errors.date })} type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} className="input sm:max-w-xs" />
            </Field>
            <Field id="proposal-pdf" label="Proposal PDF (optional, up to 1 MB)" error={errors.pdf}>
              <input {...describe('proposal-pdf', { error: errors.pdf })} ref={pdfRef} type="file" accept="application/pdf" onChange={(e) => setPdf(e.target.files?.[0] || null)} className="block w-full text-sm text-gray-800 file:mr-3 file:cursor-pointer file:rounded-full file:border file:border-ink-line file:bg-white file:px-4 file:py-2 file:text-sm file:font-semibold file:text-ink hover:file:bg-slate-50 dark:text-gray-200 dark:file:border-white/10 dark:file:bg-white/[0.06] dark:file:text-white" />
            </Field>
            {lead.proposal?.amount && <p className="text-xs text-gray-600 dark:text-gray-400">Saved proposal: {formatMoney(lead.proposal.amount, lead.proposal.currency)}</p>}
          </div>
        )}

        {target === 'lost' && (
          <div className={panel}>
            <Field id="lost-reason" label="Why was it lost?" required error={errors.reason}>
              <select {...describe('lost-reason', { error: errors.reason })} value={reason} onChange={(e) => setReason(e.target.value)} className="input">
                <option value="">Choose a reason</option>
                {LOST_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </Field>
            <Field id="lost-note" label={reason === 'other' ? 'Note' : 'Note (optional)'} required={reason === 'other'} error={errors.note}>
              <input {...describe('lost-note', { error: errors.note })} type="text" maxLength={LOST_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
              <CharCounter value={note} max={LOST_NOTE_MAX} />
            </Field>
          </div>
        )}

        {reopening && (
          <div className={panel}>
            <p className="text-sm text-gray-700 dark:text-gray-300">Reopening a lost lead needs a follow-up date, so it does not get forgotten.</p>
            <FollowUpPicker id="reopen-next" value={next} onChange={setNext} error={errors.next} />
          </div>
        )}

        {target === 'won' && (
          <div role="note" className="rounded-3xl border border-emerald-200 bg-emerald-50/90 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200">
            Marking this lead Won creates a client record for <strong>{lead.company}</strong>. The lead stays here, linked to the client, and it cannot be moved to another stage afterwards.
            {!canCreateClient && <p className="mt-2 font-medium text-red-800 dark:text-red-300">You do not have permission to create clients. Ask someone who does, or a superadmin.</p>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary w-full !py-3">Cancel</button>
          <button type="submit" disabled={!target || saving} className={`btn w-full !py-3 ${target === 'lost' ? 'btn-danger' : 'btn-primary'}`}>{saving ? 'Saving...' : confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
};

export default StageDialog;
