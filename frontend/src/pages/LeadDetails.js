import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftIcon, PencilIcon, TrashIcon, CheckIcon, XCircleIcon, ArrowPathIcon, EnvelopeIcon, PhoneIcon, LinkIcon,
  DocumentArrowUpIcon, LockClosedIcon
} from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import EmailActivity from '../components/common/EmailActivity';
import DocumentFileActions from '../components/common/DocumentFileActions';
import Modal from '../components/common/Modal';
import { CategoryBadge } from '../components/leads/CategoryBadge';
import LeadForm, { leadToForm } from '../components/leads/LeadForm';
import StageDialog from '../components/leads/StageDialog';
import LeadDocuments from '../components/leads/LeadDocuments';
import { ActivityCard } from '../components/leads/ActivityTimeline';
import { StageBadge, FollowUpChip, LeadFlags, OwnerCell, Field, describe, MoneyInput, OwnerPicker, FollowUpPicker } from '../components/leads/LeadUi';
import { OPEN_STAGES, normalizeStage, stageLabel } from '../utils/leadStages';
import {
  formatMoney, shortDate, sourceLabel, lostReasonText, canEditLead, canDeleteLead, canAssignLead, ownerId, personName, todayKey
} from '../utils/leadFormat';
import { pdfProblem } from '../utils/documentFiles';
import { leadAPI, serviceAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

// The pipeline as an accessible list of steps. Lost is a separate end state, not a step.
const Stepper = ({ stage }) => {
  const steps = [...OPEN_STAGES, 'won'];
  const lost = stage === 'lost';
  const index = steps.indexOf(stage);
  return (
    <nav aria-label="Pipeline progress">
      <p className="sm:hidden text-sm font-medium text-gray-800 dark:text-gray-200">
        {lost ? 'Lost' : `${stageLabel(stage)} · step ${index + 1} of ${steps.length}`}
      </p>
      <ol className="hidden sm:flex items-center">
        {steps.map((s, i) => {
          const done = !lost && i < index;
          const current = !lost && i === index;
          return (
            <li key={s} aria-current={current ? 'step' : undefined} className={`flex items-center ${i < steps.length - 1 ? 'flex-1' : ''}`}>
              <span className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold border-2 ${
                  done ? 'bg-green-700 border-green-700 text-white'
                    : current ? 'bg-ink border-ink text-white shadow-pill dark:bg-white dark:border-white dark:text-ink'
                      : 'border-ink-line bg-white/70 text-slate-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400'
                }`}>
                  {done ? <CheckIcon className="h-4 w-4" aria-hidden="true" /> : i + 1}
                </span>
                <span className={`text-sm ${current ? 'font-semibold text-ink dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                  {stageLabel(s)}{done && <span className="sr-only"> (done)</span>}{current && <span className="sr-only"> (current step)</span>}
                </span>
              </span>
              {i < steps.length - 1 && <span aria-hidden="true" className={`mx-3 h-0.5 flex-1 rounded-full ${done ? 'bg-green-700' : 'bg-ink-line dark:bg-white/10'}`} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

const Fact = ({ label, children }) => (
  <div>
    <dt className="text-xs font-medium uppercase tracking-wide text-gray-600 dark:text-gray-400">{label}</dt>
    <dd className="mt-0.5 text-sm text-gray-900 dark:text-white break-words">{children || <span className="text-gray-500">&mdash;</span>}</dd>
  </div>
);

const LeadDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [lead, setLead] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [services, setServices] = useState([]);
  const [dialog, setDialog] = useState(null); // 'stage' | 'edit' | 'delete' | 'assign' | 'proposal' | 'followup'

  const fetchLead = useCallback(async () => {
    try {
      const response = await leadAPI.getOne(id);
      setLead(response.data.data);
      setDuplicates(response.data.possibleDuplicates || []);
    } catch (error) {
      toast.error('Lead not found');
      navigate('/leads');
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => { fetchLead(); }, [fetchLead]);
  useEffect(() => { serviceAPI.getActive().then((r) => setServices(r.data.data || [])).catch(() => {}); }, []);

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading lead">
        <div className="h-10 w-1/2 rounded-full bg-white/60 dark:bg-white/[0.06] animate-pulse" />
        <div className="h-24 rounded-3xl bg-white/60 dark:bg-white/[0.06] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6"><div className="lg:col-span-2 h-96 rounded-3xl bg-white/60 dark:bg-white/[0.06] animate-pulse" /><div className="h-96 rounded-3xl bg-white/60 dark:bg-white/[0.06] animate-pulse" /></div>
      </div>
    );
  }
  if (!lead) return null;

  const stage = normalizeStage(lead.stage);
  const open = OPEN_STAGES.includes(stage);
  const canEdit = canEditLead(user, lead);
  const canDelete = canDeleteLead(user, lead);
  const canAssign = canAssignLead(user, lead);
  const owner = lead.assignedTo;
  const clientId = lead.convertedToClient && (lead.convertedToClient._id || lead.convertedToClient);
  const proposalPdf = (lead.documentation || []).find((d) => d.isProposal);

  const afterStage = (data) => {
    setDialog(null);
    if (data?.converted && data?.data?.client) {
      toast.success((t) => (
        <span className="text-sm">
          Client created.{' '}
          <button type="button" className="underline font-semibold ml-1" onClick={() => { toast.dismiss(t.id); navigate(`/clients/${data.data.client._id}`); }}>View client</button>
        </span>
      ), { duration: 8000 });
    } else {
      toast.success('Stage updated');
    }
    fetchLead();
  };

  const assignTo = async (userId) => {
    try {
      await leadAPI.update(id, { assignedTo: userId });
      toast.success('Owner updated');
      setDialog(null);
      fetchLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not change the owner');
    }
  };

  const handleDelete = async () => {
    try {
      await leadAPI.delete(id);
      toast.success('Lead deleted');
      navigate('/leads');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not delete the lead');
    }
  };

  const dismiss = async (otherId) => {
    try {
      await leadAPI.dismissDuplicate(id, otherId);
      toast.success('Marked as not a duplicate');
      fetchLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <button type="button" onClick={() => navigate('/leads')} aria-label="Back to leads" className="mt-1 p-2 -ml-2 text-gray-600 hover:text-gray-900 dark:text-gray-300 rounded"><ArrowLeftIcon className="h-6 w-6" /></button>
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white break-words">{lead.fullName || lead.company}</h1>
            <p className="text-gray-700 dark:text-gray-300 flex flex-wrap items-center gap-2">
              {lead.entityType !== 'company' && <span>{lead.company}</span>}
              <CategoryBadge value={lead.category} />
              <StageBadge stage={stage} />
              {open && <FollowUpChip lead={lead} onClick={canEdit ? () => setDialog('followup') : undefined} />}
            </p>
            <p className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">Owner: <OwnerCell owner={owner} /></p>
            <LeadFlags lead={lead} duplicates={duplicates.length > 0} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {clientId && <Link to={`/clients/${clientId}`} className="btn btn-secondary inline-flex items-center">View client</Link>}
          {canEdit && <button type="button" onClick={() => setDialog('stage')} className="btn btn-primary">Update stage</button>}
          {canEdit && <button type="button" onClick={() => setDialog('edit')} className="btn btn-secondary inline-flex items-center"><PencilIcon className="h-4 w-4 mr-2" aria-hidden="true" />Edit</button>}
          {canDelete && <button type="button" onClick={() => setDialog('delete')} className="btn btn-danger inline-flex items-center"><TrashIcon className="h-4 w-4 mr-2" aria-hidden="true" />Delete</button>}
        </div>
      </div>

      {/* Read-only explanation, never a silent no-op */}
      {!canEdit && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/80 bg-white/70 px-5 py-3 text-sm text-gray-800 backdrop-blur dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-gray-100">
          <span className="flex items-center gap-2">
            <LockClosedIcon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            {owner ? `Only ${personName(owner)} or a superadmin can edit this lead.` : 'This lead has no owner yet. Assign it before making other changes.'}
          </span>
          {canAssign && (
            <span className="flex gap-2">
              <button type="button" onClick={() => assignTo(user._id || user.id)} className="btn btn-primary !py-1.5">Assign to me</button>
              <button type="button" onClick={() => setDialog('assign')} className="btn btn-secondary !py-1.5">Assign...</button>
            </span>
          )}
        </div>
      )}

      {duplicates.length > 0 && (
        <div role="status" className="rounded-3xl border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <p className="font-semibold">Possible duplicates</p>
          <ul className="mt-1 space-y-1">
            {duplicates.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <Link to={`/leads/${d.id}`} className="underline font-medium">{d.name}</Link> <span>(same {d.matching === 'linkedin' ? 'LinkedIn profile' : d.matching})</span>
                {canEdit && <button type="button" onClick={() => dismiss(d.id)} className="underline">Not a duplicate</button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Pipeline progress */}
      <Card><CardBody className="py-4">
        <Stepper stage={stage} />
        {stage === 'lost' && (
          <p className="mt-3 flex items-start gap-2 text-sm text-red-800 dark:text-red-300">
            <XCircleIcon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            <span><strong>Lost.</strong> {lostReasonText(lead) || 'No reason was recorded.'}</span>
          </p>
        )}
      </CardBody></Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <ActivityCard lead={lead} canEdit={canEdit} onChanged={fetchLead} />
        </div>

        <div className="space-y-6">
          {/* Deal */}
          <Card>
            <CardHeader action={canEdit ? <button type="button" onClick={() => setDialog('proposal')} className="btn btn-secondary text-sm">{lead.proposal?.amount ? 'Edit' : 'Add proposal'}</button> : null}>
              <h2 className="text-lg font-semibold">Deal</h2>
            </CardHeader>
            <CardBody className="space-y-4">
              <dl className="grid grid-cols-2 gap-4">
                <Fact label="Proposal">{lead.proposal?.amount ? <span className="font-semibold text-base">{formatMoney(lead.proposal.amount, lead.proposal.currency)}</span> : null}</Fact>
                <Fact label="Proposal date">{lead.proposal?.date ? shortDate(lead.proposal.date, true) : null}</Fact>
                <Fact label="Expected close">{lead.expectedCloseDate ? shortDate(lead.expectedCloseDate, true) : null}</Fact>
                <Fact label="Source">{sourceLabel(lead.source)}</Fact>
                <Fact label="Priority"><StatusBadge status={lead.priority} /></Fact>
                <Fact label="Score">
                  <span className="inline-flex items-center gap-2"><span className="font-semibold">{lead.score}</span>
                    <span className="inline-block h-2 w-16 rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true"><span className={`block h-2 rounded-full ${lead.score >= 70 ? 'bg-green-600' : lead.score >= 40 ? 'bg-yellow-500' : 'bg-red-600'}`} style={{ width: `${lead.score}%` }} /></span>
                  </span>
                </Fact>
              </dl>
              {proposalPdf && (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-600 dark:text-gray-400 mb-1">Proposal PDF</p>
                  <DocumentFileActions doc={proposalPdf} fetchFile={(docId, inline) => leadAPI.downloadDocumentationFile(id, docId, { inline })} />
                </div>
              )}
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-600 dark:text-gray-400 mb-1">Services</p>
                <div className="flex flex-wrap gap-2">
                  {(lead.servicesInterested || []).length ? lead.servicesInterested.map((s) => <span key={s._id} className="badge badge-primary">{s.name}</span>) : <span className="text-sm text-gray-500">None chosen</span>}
                </div>
              </div>
              {stage === 'won' && lead.wonDate && <p className="text-sm text-green-800 dark:text-green-300">Won on {shortDate(todayKeyOf(lead.wonDate), true)}</p>}
            </CardBody>
          </Card>

          {/* Contact */}
          <Card>
            <CardHeader><h2 className="text-lg font-semibold">Contact</h2></CardHeader>
            <CardBody>
              <dl className="space-y-3">
                <Fact label="Email"><a className="inline-flex items-center gap-1 text-primary-800 dark:text-primary-300 underline" href={`mailto:${lead.email}`}><EnvelopeIcon className="h-4 w-4" aria-hidden="true" />{lead.email}</a></Fact>
                <Fact label="Phone">{lead.phone ? <a className="inline-flex items-center gap-1 text-primary-800 dark:text-primary-300 underline" href={`tel:${lead.phone.replace(/[^+\d]/g, '')}`}><PhoneIcon className="h-4 w-4" aria-hidden="true" />{lead.phone}</a> : null}</Fact>
                <Fact label="LinkedIn">{lead.linkedinUrl ? <a className="inline-flex items-center gap-1 text-primary-800 dark:text-primary-300 underline break-all" href={lead.linkedinUrl} target="_blank" rel="noopener noreferrer"><LinkIcon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />{lead.linkedinUrl.replace(/^https?:\/\/(www\.)?/, '')}</a> : null}</Fact>
                {lead.entityType !== 'company' && <Fact label="Job title">{lead.jobTitle}</Fact>}
                <Fact label="Company size">{lead.companySize}</Fact>
                <Fact label="Industry">{lead.industry}</Fact>
                <Fact label="Website">{lead.website}</Fact>
              </dl>
            </CardBody>
          </Card>

          <LeadDocuments leadId={id} documentation={lead.documentation} canEdit={canEdit} onChanged={(documentation) => setLead((p) => ({ ...p, documentation }))} />

          <Card>
            <CardHeader><h2 className="text-lg font-semibold">Email activity</h2></CardHeader>
            <CardBody><EmailActivity kind="lead" id={id} /></CardBody>
          </Card>
        </div>
      </div>

      {dialog === 'stage' && <StageDialog lead={lead} user={user} isOpen onClose={() => setDialog(null)} onDone={afterStage} />}

      <Modal isOpen={dialog === 'edit'} onClose={() => setDialog(null)} title="Edit lead" size="xl">
        {dialog === 'edit' && (
          <LeadForm
            mode="edit" initial={leadToForm(lead)} original={lead} services={services} me={user}
            canReassign={canAssign} reassignNote={`Only ${owner ? personName(owner) : 'the owner'} or a superadmin can change the owner.`}
            onSubmit={async (body) => { await leadAPI.update(id, body); toast.success('Lead updated'); setDialog(null); fetchLead(); }}
            onCancel={() => setDialog(null)}
          />
        )}
      </Modal>

      <Modal isOpen={dialog === 'assign'} onClose={() => setDialog(null)} title={owner ? 'Reassign lead' : 'Assign lead'} size="md">
        {dialog === 'assign' && <AssignForm current={ownerId(lead) || ''} me={user} onSave={assignTo} onCancel={() => setDialog(null)} />}
      </Modal>

      <Modal isOpen={dialog === 'delete'} onClose={() => setDialog(null)} title="Delete lead" size="sm">
        <div className="space-y-4 text-sm text-gray-800 dark:text-gray-100">
          <p>Delete <strong>{lead.fullName || lead.company}</strong>? It disappears from lists and reports.</p>
          {stage === 'won' && <p className="text-amber-900 dark:text-amber-200">This lead is Won. Deleting it removes it from conversion and average-days reports. The client record stays.</p>}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setDialog(null)} className="btn btn-secondary">Cancel</button>
            <button type="button" onClick={handleDelete} className="btn btn-danger">Delete lead</button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={dialog === 'proposal'} onClose={() => setDialog(null)} title="Proposal" size="md">
        {dialog === 'proposal' && <ProposalForm lead={lead} proposalPdf={proposalPdf} onDone={() => { setDialog(null); fetchLead(); }} onCancel={() => setDialog(null)} />}
      </Modal>

      <Modal isOpen={dialog === 'followup'} onClose={() => setDialog(null)} title="Reschedule follow-up" size="md">
        {dialog === 'followup' && <FollowUpForm lead={lead} onDone={() => { setDialog(null); fetchLead(); }} onCancel={() => setDialog(null)} />}
      </Modal>
    </div>
  );
};

const todayKeyOf = (value) => todayKey(new Date(value));

const AssignForm = ({ current, me, onSave, onCancel }) => {
  const [value, setValue] = useState(current);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (value) onSave(value); }} className="space-y-4">
      <OwnerPicker id="assign-owner" value={value} onChange={setValue} me={me} />
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="btn btn-secondary">Cancel</button>
        <button type="submit" disabled={!value || value === current} className="btn btn-primary">Save owner</button>
      </div>
    </form>
  );
};

const FollowUpForm = ({ lead, onDone, onCancel }) => {
  const [date, setDate] = useState(lead.nextFollowUpDate && lead.nextFollowUpDate >= todayKey() ? lead.nextFollowUpDate : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (!date) { setError('Choose the next follow-up date'); return; }
    setSaving(true);
    try { await leadAPI.setFollowUp(lead._id, date); toast.success('Follow-up rescheduled'); onDone(); } catch (err) { setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not reschedule'); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <FollowUpPicker id="followup-date" value={date} onChange={(v) => { setDate(v); setError(''); }} error={error} />
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="btn btn-secondary">Cancel</button>
        <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : 'Reschedule'}</button>
      </div>
    </form>
  );
};

const ProposalForm = ({ lead, proposalPdf, onDone, onCancel }) => {
  const [amount, setAmount] = useState(lead.proposal?.amount ? String(lead.proposal.amount) : '');
  const [currency, setCurrency] = useState(lead.proposal?.currency || 'INR');
  const [date, setDate] = useState(lead.proposal?.date || todayKey());
  const [pdf, setPdf] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    const found = {};
    if (!(Number(amount) > 0)) found.amount = 'Enter the proposal amount';
    if (!date) found.date = 'Enter the proposal date'; else if (date > todayKey()) found.date = 'The proposal date cannot be in the future';
    if (pdf) { const p = pdfProblem(pdf); if (p) found.pdf = p; }
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await leadAPI.update(lead._id, { proposal: { amount: Number(amount), currency, date } });
      if (pdf) { const fd = new FormData(); fd.append('file', pdf); await leadAPI.uploadProposalFile(lead._id, fd); }
      toast.success('Proposal saved');
      onDone();
    } catch (err) {
      setErrors({ form: err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save the proposal' });
    } finally { setSaving(false); }
  };
  const removePdf = async () => {
    if (!proposalPdf || !window.confirm('Remove the proposal PDF? An admin can recover it for 30 days.')) return;
    try { await leadAPI.deleteDocumentation(lead._id, proposalPdf._id); toast.success('Proposal PDF removed'); onDone(); } catch (err) { toast.error(err.response?.data?.message || 'Could not remove the PDF'); }
  };
  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <Field id="prop-amount" label="Amount" required error={errors.amount} hint="Dollar amounts are converted to rupees in reports at the current exchange rate.">
        <MoneyInput id="prop-amount" amount={amount} currency={currency} onChange={({ amount: a, currency: c }) => { setAmount(a); setCurrency(c); }} error={errors.amount} />
      </Field>
      <Field id="prop-date" label="Proposal date" required error={errors.date}>
        <input {...describe('prop-date', { error: errors.date })} type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} className="input sm:max-w-xs" />
      </Field>
      <Field id="prop-pdf" label={proposalPdf ? 'Replace proposal PDF (up to 1 MB)' : 'Proposal PDF (optional, up to 1 MB)'} error={errors.pdf}>
        <input {...describe('prop-pdf', { error: errors.pdf })} type="file" accept="application/pdf" onChange={(e) => setPdf(e.target.files?.[0] || null)} className="block w-full text-sm text-gray-800 dark:text-gray-200" />
      </Field>
      {proposalPdf && (
        <p className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-2">
          <DocumentArrowUpIcon className="h-4 w-4" aria-hidden="true" /> Current: {proposalPdf.file?.filename}
          <button type="button" onClick={removePdf} className="underline text-red-800 dark:text-red-300">Remove</button>
        </p>
      )}
      {errors.form && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{errors.form}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="btn btn-secondary">Cancel</button>
        <button type="submit" disabled={saving} className="btn btn-primary inline-flex items-center">{saving && <ArrowPathIcon className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />}{saving ? 'Saving...' : 'Save proposal'}</button>
      </div>
    </form>
  );
};

export default LeadDetails;
