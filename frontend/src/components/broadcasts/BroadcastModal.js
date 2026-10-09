import React, { useMemo, useRef, useState } from 'react';
import { format, differenceInCalendarDays } from 'date-fns';
import { PaperClipIcon, XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import RichTextEditor from './RichTextEditor';
import CalendarPicker from './CalendarPicker';
import { broadcastAPI } from '../../services/api';
import {
  STATUS, statusClasses, ATTACHMENT_ACCEPT, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES,
  attachmentProblem, fileToBase64, formatBytes, htmlIsEmpty, tzName,
} from './broadcastUtils';

const pad = (n) => String(n).padStart(2, '0');

const FieldError = ({ id, children }) =>
  children ? <p id={id} role="alert" className="mt-1 text-sm text-red-600">{children}</p> : null;

// Create / edit a broadcast. Stage 1 = content, stage 2 = schedule.
// `broadcast` is the full record (with content) when editing, null when creating.
const BroadcastModal = ({ isOpen, onClose, broadcast, allBroadcasts, canSchedule, onSaved }) => {
  const editing = !!broadcast;
  const initialSchedule = broadcast?.scheduledAt ? new Date(broadcast.scheduledAt) : null;

  const [stage, setStage] = useState(1);
  const [subject, setSubject] = useState(broadcast?.subject || '');
  const [preview, setPreview] = useState(broadcast?.preview || '');
  const [content, setContent] = useState(broadcast?.content || '');
  const [files, setFiles] = useState(
    (broadcast?.attachments || []).map((a) => ({ key: a.id, id: a.id, filename: a.filename, size: a.size }))
  );
  const [date, setDate] = useState(initialSchedule);
  const [time, setTime] = useState(initialSchedule ? `${pad(initialSchedule.getHours())}:${pad(initialSchedule.getMinutes())}` : '10:00');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const fileInput = useRef(null);

  const scheduledDate = useMemo(() => {
    if (!date || !/^\d{2}:\d{2}$/.test(time)) return null;
    const [h, m] = time.split(':').map(Number);
    const d = new Date(date);
    d.setHours(h, m, 0, 0);
    return d;
  }, [date, time]);

  // Other broadcasts, oldest first, for the "Previous broadcasts" timeline.
  const others = useMemo(() => {
    const when = (b) => new Date(b.scheduledAt || b.sentAt || b.createdAt).getTime();
    return (allBroadcasts || []).filter((b) => b.id !== broadcast?.id).sort((a, b) => when(a) - when(b));
  }, [allBroadcasts, broadcast]);

  const markedDays = useMemo(
    () => others.filter((b) => b.scheduledAt || b.sentAt).map((b) => new Date(b.scheduledAt || b.sentAt)),
    [others]
  );

  const previousForSchedule = useMemo(() => {
    if (!scheduledDate) return null;
    const before = others
      .filter((b) => (b.scheduledAt || b.sentAt) && new Date(b.scheduledAt || b.sentAt) < scheduledDate)
      .pop();
    return before || null;
  }, [others, scheduledDate]);

  const validateContent = () => {
    const e = {};
    if (!subject.trim()) e.subject = 'Subject is required';
    if (!preview.trim()) e.preview = 'Preview is required';
    if (htmlIsEmpty(content)) e.content = 'Email content is required';
    setErrors((prev) => ({ ...prev, ...e }));
    return Object.keys(e).length === 0;
  };

  const addFiles = (list) => {
    const incoming = Array.from(list);
    const next = [...files];
    const e = {};
    for (const f of incoming) {
      if (next.length >= MAX_ATTACHMENTS) { e.attachments = `You can attach up to ${MAX_ATTACHMENTS} files`; break; }
      const problem = attachmentProblem(f);
      if (problem) { e.attachments = problem; continue; }
      next.push({ key: `${f.name}-${f.size}-${Date.now()}-${next.length}`, file: f, filename: f.name, size: f.size });
    }
    setFiles(next);
    setErrors((prev) => ({ ...prev, attachments: e.attachments }));
    if (fileInput.current) fileInput.current.value = '';
  };

  const goToSchedule = () => {
    setErrors({});
    if (validateContent()) setStage(2);
  };

  const submit = async (mode) => {
    // mode: 'draft' | 'schedule'
    setErrors({});
    if (!validateContent()) { setStage(1); return; }
    if (mode === 'schedule') {
      if (!scheduledDate) { setErrors({ scheduledAt: 'Choose a date and time' }); return; }
      if (scheduledDate.getTime() <= Date.now()) { setErrors({ scheduledAt: 'Choose a date and time in the future' }); return; }
    }

    setSaving(true);
    try {
      const attachments = await Promise.all(
        files.map(async (f) => (f.id ? { id: f.id } : { filename: f.filename, data: await fileToBase64(f.file) }))
      );
      const payload = { subject: subject.trim(), preview: preview.trim(), content };
      if (mode === 'schedule') payload.scheduledAt = scheduledDate.toISOString();
      else if (editing) payload.scheduledAt = null; // saving as draft un-schedules
      if (attachments.length || editing) payload.attachments = attachments;

      const res = editing
        ? await broadcastAPI.update(broadcast.id, payload)
        : await broadcastAPI.create(payload);
      toast.success(mode === 'schedule' ? 'Broadcast scheduled' : 'Draft saved');
      onSaved(res.data.data);
    } catch (err) {
      const fieldErrors = {};
      (err.response?.data?.errors || []).forEach((e) => { fieldErrors[e.field.split('.')[0]] = e.message; });
      if (Object.keys(fieldErrors).length) {
        setErrors(fieldErrors);
        if (fieldErrors.scheduledAt) setStage(2);
        else setStage(1);
      } else if (err.response?.status !== 403 && err.response?.status < 500) {
        toast.error(err.response?.data?.message || 'Could not save the broadcast');
      }
    } finally {
      setSaving(false);
    }
  };

  const tz = tzName();

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={`${editing ? 'Edit' : 'New'} mail broadcast — ${stage === 1 ? 'Content' : 'Schedule'}`} size="xl">
      <div className="text-xs text-slate-500 mb-4">Step {stage} of 2</div>

      {/* Stage 1 stays mounted (hidden) on stage 2 so the editor keeps its content when going Back */}
      <div className={stage === 1 ? 'space-y-4' : 'hidden'}>
        <div>
          <label htmlFor="bc-subject" className="label">Subject</label>
          <input id="bc-subject" className="input" maxLength={300} value={subject} onChange={(e) => setSubject(e.target.value)}
            aria-invalid={!!errors.subject} aria-describedby="bc-subject-err" placeholder="e.g. Quick hello from Flare, {{first_name}}" />
          <FieldError id="bc-subject-err">{errors.subject}</FieldError>
        </div>
        <div>
          <label htmlFor="bc-preview" className="label">Preview</label>
          <input id="bc-preview" className="input" maxLength={300} value={preview} onChange={(e) => setPreview(e.target.value)}
            aria-invalid={!!errors.preview} aria-describedby="bc-preview-err" placeholder="Short line shown next to the subject in the inbox" />
          <FieldError id="bc-preview-err">{errors.preview}</FieldError>
        </div>
        <div>
          <label htmlFor="bc-content" className="label">Email content</label>
          <RichTextEditor id="bc-content" value={content} onChange={setContent} invalid={!!errors.content} />
          <p className="mt-1 text-xs text-slate-500">Use <code>{'{{first_name}}'}</code> to greet each lead by name ("there" if we don't have one).</p>
          <FieldError>{errors.content}</FieldError>
        </div>
        <div>
          <span className="label">Attachments <span className="font-normal text-slate-500">(optional)</span></span>
          <ul className="space-y-1 mb-2">
            {files.map((f) => (
              <li key={f.key} className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-700/50 px-3 py-2 text-sm">
                <span className="flex items-center gap-2 min-w-0"><PaperClipIcon className="h-4 w-4 flex-shrink-0" /><span className="truncate">{f.filename}</span><span className="text-slate-500 flex-shrink-0">{formatBytes(f.size)}</span></span>
                <button type="button" aria-label={`Remove ${f.filename}`} onClick={() => setFiles(files.filter((x) => x.key !== f.key))} className="text-slate-400 hover:text-red-600">
                  <XMarkIcon className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <input ref={fileInput} type="file" multiple accept={ATTACHMENT_ACCEPT} className="hidden" onChange={(e) => addFiles(e.target.files)} />
          <button type="button" className="btn btn-secondary" disabled={files.length >= MAX_ATTACHMENTS} onClick={() => fileInput.current?.click()}>
            Add file
          </button>
          <span className="ml-3 text-xs text-slate-500">Up to {MAX_ATTACHMENTS} files, {formatBytes(MAX_ATTACHMENT_BYTES)} each. Sending with files is slower.</span>
          <FieldError>{errors.attachments}</FieldError>
        </div>
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-secondary" onClick={() => submit('draft')} disabled={saving}>{saving ? 'Saving…' : 'Save as draft'}</button>
          <button type="button" className="btn btn-primary" onClick={goToSchedule} disabled={saving}>Next: Schedule</button>
        </div>
      </div>

      {stage === 2 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6">
            <div className="min-w-0">
              <span className="label">Date</span>
              <CalendarPicker value={date} onChange={setDate} markedDays={markedDays} />
              <p className="mt-1 text-xs text-slate-500"><span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500 mr-1" />Days that already have a broadcast</p>
              <div className="mt-4">
                <label htmlFor="bc-time" className="label">Time {tz && <span className="font-normal text-slate-500">({tz})</span>}</label>
                <input id="bc-time" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
              <FieldError>{errors.scheduledAt}</FieldError>
            </div>
            <div className="min-w-0 space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4" aria-live="polite">
                {scheduledDate ? (
                  <>
                    <p className="text-lg font-semibold text-slate-900 dark:text-white">{format(scheduledDate, 'MMMM d, yyyy')}</p>
                    <p className="text-slate-600 dark:text-slate-300">{format(scheduledDate, 'h:mm a')}</p>
                    {previousForSchedule && (
                      <p className="mt-2 text-sm text-slate-500">
                        {differenceInCalendarDays(scheduledDate, new Date(previousForSchedule.scheduledAt || previousForSchedule.sentAt))} days after "{previousForSchedule.subject}"
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-slate-500">Pick a date to schedule this email.</p>
                )}
              </div>
              <div>
                <span className="label">Previous broadcasts</span>
                {others.length === 0 ? (
                  <p className="text-sm text-slate-500">No other broadcasts yet.</p>
                ) : (
                  <ol className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {others.map((b, i) => (
                      <li key={b.id} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-700/50 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500">Email {i + 1}</p>
                          <p className="truncate font-medium">{b.subject}</p>
                          <p className="text-xs text-slate-500">{(b.scheduledAt || b.sentAt) ? format(new Date(b.scheduledAt || b.sentAt), 'MMM d, yyyy h:mm a') : 'Not scheduled'}</p>
                        </div>
                        <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full flex-shrink-0 ${statusClasses(b.status)}`}>{STATUS[b.status]?.label}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
          {!canSchedule && (
            <p role="alert" className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
              You don't have permission to schedule broadcasts. You can still save this as a draft.
            </p>
          )}
          <div className="flex justify-between gap-3 pt-2">
            <button type="button" className="btn btn-secondary" onClick={() => setStage(1)} disabled={saving}>Back</button>
            <div className="flex gap-3">
              <button type="button" className="btn btn-secondary" onClick={() => submit('draft')} disabled={saving}>Save as draft</button>
              <button type="button" className="btn btn-primary" onClick={() => submit('schedule')} disabled={saving || !canSchedule}>
                {saving ? 'Saving…' : 'Schedule broadcast'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default BroadcastModal;
