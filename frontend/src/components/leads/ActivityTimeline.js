import React, { useMemo, useState } from 'react';
import {
  PhoneIcon, EnvelopeIcon, ChatBubbleLeftRightIcon, UsersIcon, DocumentTextIcon, ArrowsRightLeftIcon, UserPlusIcon,
  SparklesIcon, BanknotesIcon, CalendarDaysIcon, DocumentDuplicateIcon, PencilIcon, TrashIcon
} from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { Card, CardHeader, CardBody } from '../common/Card';
import { Field, describe, CharCounter, FollowUpPicker } from './LeadUi';
import { leadAPI } from '../../services/api';
import { dayKeyOf, formatTimeIst, formatDateTimeIst, shortDate, toLocalInput, todayKey, LOST_REASONS, personName } from '../../utils/leadFormat';
import { stageLabel } from '../../utils/leadStages';
import toast from 'react-hot-toast';

export const MANUAL_TYPES = [
  { value: 'call', label: 'Call', Icon: PhoneIcon },
  { value: 'email', label: 'Email', Icon: EnvelopeIcon },
  { value: 'whatsapp', label: 'WhatsApp', Icon: ChatBubbleLeftRightIcon },
  { value: 'meeting', label: 'Meeting', Icon: UsersIcon },
  { value: 'note', label: 'Note', Icon: DocumentTextIcon },
];
const SYSTEM_TYPES = {
  status_change: { label: 'Stage change', Icon: ArrowsRightLeftIcon },
  assignment: { label: 'Assignment', Icon: UserPlusIcon },
  lead_created: { label: 'Created', Icon: SparklesIcon },
  proposal: { label: 'Proposal', Icon: BanknotesIcon },
  follow_up: { label: 'Follow-up', Icon: CalendarDaysIcon },
  duplicate_dismissed: { label: 'Duplicate check', Icon: DocumentDuplicateIcon },
};
const INTERACTIONS = ['call', 'email', 'whatsapp', 'meeting'];
const NOTE_MAX = 10000;
const isManual = (type) => MANUAL_TYPES.some((t) => t.value === type);
const typeInfo = (type) => MANUAL_TYPES.find((t) => t.value === type) || SYSTEM_TYPES[type] || { label: type, Icon: DocumentTextIcon };

const lostReasonLabel = (code) => (LOST_REASONS.find((r) => r.value === code) || {}).label || code;

// What a system entry says. Stage changes read "Contacted → Proposal Sent" whatever names were stored; Lost adds its reason.
function systemText(a) {
  if (a.type === 'status_change' && a.metadata?.newStage) {
    const base = `${stageLabel(a.metadata.previousStage)} → ${stageLabel(a.metadata.newStage)}`;
    if (a.metadata.reasonCode) return `${base}. Reason: ${lostReasonLabel(a.metadata.reasonCode)}${a.metadata.note ? ` (${a.metadata.note})` : ''}`;
    return base;
  }
  if (a.type === 'follow_up' && a.metadata?.next) {
    return a.metadata.previous
      ? `Next follow-up moved from ${shortDate(a.metadata.previous)} to ${shortDate(a.metadata.next)}`
      : `Next follow-up set to ${shortDate(a.metadata.next)}`;
  }
  return a.description;
}

// ---- composer ---------------------------------------------------------------------------------------------------

export const ActivityComposer = ({ lead, canEdit, onAdded }) => {
  const open = lead.stage !== 'won' && lead.stage !== 'lost';
  const [type, setType] = useState('call');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(toLocalInput());
  const [subject, setSubject] = useState('');
  const [link, setLink] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const needsNext = open && INTERACTIONS.includes(type);

  if (!canEdit) return null;

  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    if (!note.trim()) found.note = 'Write what happened';
    if (when && new Date(when) > new Date()) found.when = 'The date and time cannot be in the future';
    if (needsNext && !next) found.next = 'Choose the next follow-up date';
    if (link && !/^https?:\/\/\S+$/i.test(link.trim())) found.link = 'Enter a link starting with http:// or https://';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const body = { type, description: note.trim(), occurredAt: when ? new Date(when).toISOString() : undefined };
      if (type === 'email') { if (subject.trim()) body.subject = subject.trim(); if (link.trim()) body.link = link.trim(); }
      if (next) body.nextFollowUpDate = next;
      const res = await leadAPI.addActivity(lead._id, body);
      onAdded(res.data.data);
      setNote(''); setSubject(''); setLink(''); setNext(''); setWhen(toLocalInput()); setErrors({});
      toast.success(`${typeInfo(type).label} logged`);
    } catch (err) {
      const fe = {};
      (err.response?.data?.errors || []).forEach((x) => { fe[{ description: 'note', occurredAt: 'when', nextFollowUpDate: 'next' }[x.field] || x.field] = x.message; });
      setErrors(Object.keys(fe).length ? fe : { form: err.response?.data?.message || 'Could not log the activity' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-3xl border border-white/80 bg-white/60 p-4 dark:border-white/[0.06] dark:bg-white/[0.03]" aria-label="Log activity">
      <div role="radiogroup" aria-label="Activity type" className="flex w-fit flex-wrap gap-1 rounded-full border border-ink-line bg-white/80 p-1 dark:border-white/10 dark:bg-white/[0.04]">
        {MANUAL_TYPES.map(({ value, label, Icon }) => (
          <button
            key={value} type="button" role="radio" aria-checked={type === value} onClick={() => setType(value)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
              type === value ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <Field id="act-when" label="When did it happen?" error={errors.when}>
        <input {...describe('act-when', { error: errors.when })} type="datetime-local" max={toLocalInput()} value={when} onChange={(e) => setWhen(e.target.value)} className="input sm:max-w-xs" />
      </Field>
      {type === 'email' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field id="act-subject" label="Subject (optional)">
            <input id="act-subject" type="text" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} className="input" />
          </Field>
          <Field id="act-link" label="Link to the email (optional)" error={errors.link}>
            <input {...describe('act-link', { error: errors.link })} type="url" value={link} onChange={(e) => setLink(e.target.value)} className="input" placeholder="https://" />
          </Field>
        </div>
      )}
      <Field id="act-note" label="What happened?" required error={errors.note}>
        <textarea {...describe('act-note', { error: errors.note })} rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => { setNote(e.target.value); setErrors((er) => ({ ...er, note: undefined })); }} className="input" />
        <CharCounter value={note} max={NOTE_MAX} />
      </Field>
      {open && (
        <FollowUpPicker id="act-next" value={next} onChange={(v) => { setNext(v); setErrors((e) => ({ ...e, next: undefined })); }} error={errors.next} required={needsNext} label={needsNext ? 'Next follow-up date' : 'Next follow-up date (optional)'} />
      )}
      {errors.form && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{errors.form}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : `Log ${typeInfo(type).label.toLowerCase()}`}</button>
      </div>
    </form>
  );
};

// ---- editing a manual entry --------------------------------------------------------------------------------------

const EditActivityModal = ({ lead, activity, onClose, onSaved }) => {
  const [type, setType] = useState(activity.type);
  const [note, setNote] = useState(activity.description);
  const [when, setWhen] = useState(toLocalInput(new Date(activity.occurredAt || activity.createdAt)));
  const [subject, setSubject] = useState(activity.subject || '');
  const [link, setLink] = useState(activity.link || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (!note.trim()) { setError('Write what happened'); return; }
    if (new Date(when) > new Date()) { setError('The date and time cannot be in the future'); return; }
    setSaving(true);
    try {
      const res = await leadAPI.updateActivity(lead._id, activity._id, { type, description: note.trim(), occurredAt: new Date(when).toISOString(), subject: subject.trim(), link: link.trim() });
      onSaved(res.data.data);
      toast.success('Activity updated');
    } catch (err) {
      setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not update the activity');
    } finally { setSaving(false); }
  };
  return (
    <Modal isOpen onClose={onClose} title="Edit activity" size="md">
      <form onSubmit={save} noValidate className="space-y-4">
        <Field id="edit-type" label="Type">
          <select id="edit-type" value={type} onChange={(e) => setType(e.target.value)} className="input">
            {MANUAL_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field id="edit-when" label="When did it happen?"><input id="edit-when" type="datetime-local" max={toLocalInput()} value={when} onChange={(e) => setWhen(e.target.value)} className="input" /></Field>
        {type === 'email' && (
          <>
            <Field id="edit-subject" label="Subject"><input id="edit-subject" type="text" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} className="input" /></Field>
            <Field id="edit-link" label="Link"><input id="edit-link" type="url" value={link} onChange={(e) => setLink(e.target.value)} className="input" /></Field>
          </>
        )}
        <Field id="edit-note" label="What happened?" required>
          <textarea id="edit-note" rows={4} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
          <CharCounter value={note} max={NOTE_MAX} />
        </Field>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};

// ---- the timeline -----------------------------------------------------------------------------------------------

const dayHeading = (key) => {
  const today = todayKey();
  if (key === today) return 'Today';
  const y = new Date(`${today}T00:00:00Z`); y.setUTCDate(y.getUTCDate() - 1);
  if (key === y.toISOString().slice(0, 10)) return 'Yesterday';
  return shortDate(key, true);
};

const ActivityTimeline = ({ lead, canEdit, onChanged }) => {
  const [editing, setEditing] = useState(null);
  const groups = useMemo(() => {
    const items = [...(lead.activities || [])]
      .map((a) => ({ ...a, at: a.occurredAt || a.createdAt }))
      .sort((a, b) => new Date(b.at) - new Date(a.at));
    const map = new Map();
    items.forEach((a) => {
      const key = dayKeyOf(a.at);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(a);
    });
    return [...map.entries()];
  }, [lead.activities]);

  const remove = async (a) => {
    if (!window.confirm('Delete this activity? This cannot be undone.')) return;
    try {
      const res = await leadAPI.deleteActivity(lead._id, a._id);
      onChanged(res.data.data);
      toast.success('Activity deleted');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not delete the activity');
    }
  };

  if (!groups.length) return <p className="text-sm text-gray-600 dark:text-gray-400 text-center py-6">No activity yet. Log a call, email, WhatsApp, meeting or note above.</p>;

  return (
    <div className="space-y-6">
      {groups.map(([key, items]) => (
        <section key={key} aria-label={dayHeading(key)}>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400 mb-2">{dayHeading(key)}</h4>
          <ol className="ml-2 space-y-3 border-l-2 border-dashed border-primary-200 dark:border-primary-400/20">
            {items.map((a) => {
              const manual = isManual(a.type);
              const { label, Icon } = typeInfo(a.type);
              const loggedLater = a.createdAt && a.occurredAt && new Date(a.createdAt) - new Date(a.occurredAt) > 10 * 60 * 1000;
              return (
                <li key={a._id || `${a.type}-${a.at}`} className="pl-4 relative">
                  <span className={`absolute -left-[13px] top-0.5 flex h-6 w-6 items-center justify-center rounded-full ${manual ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'border border-ink-line bg-white text-slate-600 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-300'}`}>
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className={manual ? '' : 'opacity-90'}>
                    <div className="flex items-start justify-between gap-2">
                      <p className={`${manual ? 'text-sm text-gray-900 dark:text-white' : 'text-xs text-gray-700 dark:text-gray-300'}`}>
                        <span className="font-semibold">{label}</span>{a.subject ? <> &middot; <span>{a.subject}</span></> : null}
                      </p>
                      {manual && canEdit && (
                        <span className="flex items-center gap-1 flex-shrink-0">
                          <button type="button" onClick={() => setEditing(a)} aria-label={`Edit ${label.toLowerCase()} entry`} className="p-2 text-gray-500 hover:text-primary-700 rounded"><PencilIcon className="h-4 w-4" /></button>
                          <button type="button" onClick={() => remove(a)} aria-label={`Delete ${label.toLowerCase()} entry`} className="p-2 text-gray-500 hover:text-red-700 rounded"><TrashIcon className="h-4 w-4" /></button>
                        </span>
                      )}
                    </div>
                    <p className={`${manual ? 'text-sm text-gray-800 dark:text-gray-100' : 'text-xs text-gray-700 dark:text-gray-300'} whitespace-pre-wrap break-words`}>{manual ? a.description : systemText(a)}</p>
                    {a.link && <a href={a.link} target="_blank" rel="noopener noreferrer" className="text-xs text-primary-700 dark:text-primary-300 underline break-all">Open email link</a>}
                    <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                      {personName(a.user) || 'System'} &middot; {formatTimeIst(a.at)}
                      {loggedLater && <> &middot; logged {formatDateTimeIst(a.createdAt)}</>}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {editing && <EditActivityModal lead={lead} activity={editing} onClose={() => setEditing(null)} onSaved={(l) => { setEditing(null); onChanged(l); }} />}
    </div>
  );
};

export const ActivityCard = ({ lead, canEdit, onChanged }) => (
  <Card>
    <CardHeader><h2 className="text-lg font-semibold">Activity</h2></CardHeader>
    <CardBody className="space-y-6">
      <ActivityComposer lead={lead} canEdit={canEdit} onAdded={onChanged} />
      <ActivityTimeline lead={lead} canEdit={canEdit} onChanged={onChanged} />
    </CardBody>
  </Card>
);

export default ActivityTimeline;
