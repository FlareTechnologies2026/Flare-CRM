import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from '../common/Modal';
import { StageBadge, Field, describe, MoneyInput, FollowUpPicker, CharCounter } from './LeadUi';
import { LEAD_STAGES, normalizeStage, stageLabel } from '../../utils/leadStages';
import { LOST_REASONS, LOST_NOTE_MAX, todayKey, hasPerm, formatMoney } from '../../utils/leadFormat';
import { leadAPI } from '../../services/api';
import { pdfProblem } from '../../utils/documentFiles';
import toast from 'react-hot-toast';

// Update Stage: a radio list of the stages this lead can move to, with extra inputs only where a stage needs them.
const StageDialog = ({ lead, user, isOpen, onClose, onDone }) => {
  const current = normalizeStage(lead.stage);
  const clientId = lead.convertedToClient && (lead.convertedToClient._id || lead.convertedToClient);
  const [target, setTarget] = useState('');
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
          <div className="flex justify-end gap-3">
            {clientId && <Link to={`/clients/${clientId}`} className="btn btn-primary">View client</Link>}
            <button type="button" onClick={onClose} className="btn btn-secondary">Close</button>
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
    <Modal isOpen={isOpen} onClose={onClose} title="Update stage" size="lg">
      <form onSubmit={submit} noValidate className="space-y-5">
        <p className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-2">Currently <StageBadge stage={current} /></p>

        <fieldset aria-describedby={errors.stage ? 'stage-error' : undefined}>
          <legend className="text-sm font-medium text-gray-800 dark:text-gray-200 mb-2">Move this lead to</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {targets.map((s) => (
              <label
                key={s.value}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 min-h-[44px] cursor-pointer focus-within:ring-2 focus-within:ring-primary-500 ${
                  target === s.value ? 'border-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-300 dark:border-gray-600 hover:border-gray-400'
                }`}
              >
                <input type="radio" name="target-stage" value={s.value} checked={target === s.value} onChange={() => { setTarget(s.value); setErrors({}); }} className="h-4 w-4 text-primary-700 focus:ring-primary-500" />
                <StageBadge stage={s.value} />
              </label>
            ))}
          </div>
          {errors.stage && <p id="stage-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{errors.stage}</p>}
        </fieldset>

        {target === 'proposal_sent' && (
          <div className="space-y-4 rounded-lg bg-gray-50 dark:bg-gray-900/30 p-4">
            <p className="text-sm text-gray-700 dark:text-gray-300">A proposal needs an amount and the date it was sent. The PDF is optional.</p>
            <Field id="proposal-amount" label="Proposal amount" required error={errors.amount}>
              <MoneyInput id="proposal-amount" amount={amount} currency={currency} onChange={({ amount: a, currency: c }) => { setAmount(a); setCurrency(c); }} error={errors.amount} />
            </Field>
            <Field id="proposal-date" label="Proposal date" required error={errors.date}>
              <input {...describe('proposal-date', { error: errors.date })} type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} className="input sm:max-w-xs" />
            </Field>
            <Field id="proposal-pdf" label="Proposal PDF (optional, up to 1 MB)" error={errors.pdf}>
              <input {...describe('proposal-pdf', { error: errors.pdf })} ref={pdfRef} type="file" accept="application/pdf" onChange={(e) => setPdf(e.target.files?.[0] || null)} className="block w-full text-sm text-gray-800 dark:text-gray-200" />
            </Field>
            {lead.proposal?.amount && <p className="text-xs text-gray-600 dark:text-gray-400">Saved proposal: {formatMoney(lead.proposal.amount, lead.proposal.currency)}</p>}
          </div>
        )}

        {target === 'lost' && (
          <div className="space-y-4 rounded-lg bg-gray-50 dark:bg-gray-900/30 p-4">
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
          <div className="rounded-lg bg-gray-50 dark:bg-gray-900/30 p-4">
            <p className="text-sm text-gray-700 dark:text-gray-300 mb-3">Reopening a lost lead needs a follow-up date, so it does not get forgotten.</p>
            <FollowUpPicker id="reopen-next" value={next} onChange={setNext} error={errors.next} />
          </div>
        )}

        {target === 'won' && (
          <div role="note" className="rounded-lg border border-green-300 bg-green-50 dark:bg-green-900/20 dark:border-green-800 p-4 text-sm text-green-900 dark:text-green-200">
            Marking this lead Won creates a client record for <strong>{lead.company}</strong>. The lead stays here, linked to the client, and it cannot be moved to another stage afterwards.
            {!canCreateClient && <p className="mt-2 font-medium text-red-800 dark:text-red-300">You do not have permission to create clients. Ask someone who does, or a superadmin.</p>}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-3 border-t border-gray-200 dark:border-gray-700">
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={!target || saving} className={`btn ${target === 'lost' ? 'btn-danger' : 'btn-primary'}`}>{saving ? 'Saving...' : confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
};

export default StageDialog;
