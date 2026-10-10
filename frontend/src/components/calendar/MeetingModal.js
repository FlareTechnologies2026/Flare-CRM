import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { ClipboardIcon, LinkIcon, MagnifyingGlassIcon, UserPlusIcon, VideoCameraIcon, XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { calendarAPI, userAPI } from '../../services/api';

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return 'UTC'; } })();
const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/;
const SOURCE_LABEL = { lead: 'Lead', investor: 'Investor', client_contact: 'Client', manual: 'Guest' };

const toIso = (dateStr, timeStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
};

const FieldError = ({ children }) => (children ? <p role="alert" className="mt-1 text-sm text-red-600">{children}</p> : null);

const Chip = ({ label, sub, onRemove, tone = 'slate' }) => (
  <span className={`inline-flex items-center gap-1.5 max-w-full rounded-full pl-2.5 pr-1 py-0.5 text-sm ${tone === 'blue' ? 'bg-blue-100 text-blue-900 dark:bg-blue-900/30 dark:text-blue-200' : 'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-100'}`}>
    <span className="truncate">{label}</span>
    {sub && <span className="text-xs opacity-70 flex-shrink-0">{sub}</span>}
    <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="rounded-full p-0.5 hover:bg-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
      <XMarkIcon className="h-3.5 w-3.5" />
    </button>
  </span>
);

// Search box with a results list. `search(q)` resolves to [{ key, title, subtitle, tag, item }].
const SearchPicker = ({ id, label, placeholder, search, onPick, minChars = 1 }) => {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const req = useRef(0);

  useEffect(() => {
    if (q.trim().length < minChars) { setResults([]); setLoading(false); return undefined; }
    const my = ++req.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await search(q.trim());
        if (my === req.current) setResults(r);
      } catch (e) { if (my === req.current) setResults([]); }
      finally { if (my === req.current) setLoading(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, search, minChars]);

  return (
    <div className="relative">
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <MagnifyingGlassIcon className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input id={id} type="search" autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder={placeholder} className="input !py-2 pl-9 text-sm" />
      </div>
      {open && q.trim().length >= minChars && (
        <ul role="listbox" className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-lg">
          {loading ? <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>
            : results.length === 0 ? <li className="px-3 py-2 text-sm text-slate-500">No matches</li>
              : results.map((r) => (
                <li key={r.key} role="option" aria-selected="false">
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(r.item); setQ(''); setResults([]); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 focus:bg-slate-50 dark:focus:bg-slate-700 focus:outline-none flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-900 dark:text-white">{r.title}</span>
                      <span className="block truncate text-xs text-slate-500">{r.subtitle}</span>
                    </span>
                    {r.tag && <span className="flex-shrink-0 rounded-full bg-slate-100 dark:bg-slate-700 px-2 py-0.5 text-xs text-slate-600 dark:text-slate-300">{r.tag}</span>}
                  </button>
                </li>
              ))}
        </ul>
      )}
    </div>
  );
};

// Create a meeting on `date` (a Date). Participants: team members, CRM contacts (Leads / Investors / Client contacts)
// and manual guests. The video link can be generated here before saving.
const MeetingModal = ({ isOpen, onClose, date, videoConfigured, onCreated, meeting }) => {
  // `meeting` present = editing it (the same form, pre-filled). Saving re-sends an updated invite for the same event.
  const editing = !!meeting;
  const [title, setTitle] = useState(meeting ? meeting.title : '');
  const [dateStr, setDateStr] = useState(format(meeting ? new Date(meeting.startTime) : date, 'yyyy-MM-dd'));
  const [start, setStart] = useState(meeting ? format(new Date(meeting.startTime), 'HH:mm') : '10:00');
  const [end, setEnd] = useState(meeting ? format(new Date(meeting.endTime), 'HH:mm') : '10:30');
  const [internal, setInternal] = useState(() => (meeting ? meeting.internalParticipants.filter((p) => p.user).map((p) => ({ id: p.user, name: p.name, email: p.email })) : []));   // [{ id, name, email }]
  const [external, setExternal] = useState(() => (meeting ? meeting.externalParticipants.map((p) => ({ key: `${p.sourceType}-${p.id || p.contact || p.email}`, ...p })) : []));   // [{ key, sourceType, id?, client?, contact?, name, email }]
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [room, setRoom] = useState(meeting && meeting.dailyRoomUrl ? { url: meeting.dailyRoomUrl } : null); // { url, name? }
  const [roomIsNew, setRoomIsNew] = useState(false); // true once a link was generated in this form (an existing link is kept as is)
  const [roomBusy, setRoomBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const times = useMemo(() => {
    if (!dateStr || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return null;
    return { startIso: toIso(dateStr, start), endIso: toIso(dateStr, end) };
  }, [dateStr, start, end]);

  // A generated room expires based on the end time, so changing the time invalidates it
  const timeKey = `${dateStr} ${start} ${end}`;
  const roomForKey = useRef(timeKey);
  // (An existing link needs no regenerating when the time moves: the server extends its expiry.)
  useEffect(() => { if (room && roomIsNew && roomForKey.current !== timeKey) { setRoom(null); setRoomIsNew(false); } }, [timeKey, room, roomIsNew]);

  const searchUsers = useMemo(() => async (q) => {
    const res = await userAPI.getAssignable({ search: q });
    return (res.data.data || []).map((u) => ({ key: u._id, title: `${u.firstName} ${u.lastName}`, subtitle: u.email, tag: 'Team', item: { id: u._id, name: `${u.firstName} ${u.lastName}`, email: u.email } }));
  }, []);
  const searchContacts = useMemo(() => async (q) => {
    const res = await calendarAPI.searchContacts({ q });
    return res.data.data.map((c) => ({ key: `${c.sourceType}-${c.id}`, title: c.name, subtitle: `${c.email}${c.subtitle ? ` · ${c.subtitle}` : ''}`, tag: SOURCE_LABEL[c.sourceType], item: c }));
  }, []);

  const addInternal = (u) => setInternal((p) => (p.some((x) => x.id === u.id) ? p : [...p, u]));
  const addExternal = (c) => setExternal((p) => (p.some((x) => x.email.toLowerCase() === c.email.toLowerCase()) ? p : [...p, { ...c, key: `${c.sourceType}-${c.id || c.email}` }]));

  const addGuest = () => {
    if (!EMAIL_RE.test(guestEmail.trim())) { setErrors((e) => ({ ...e, guest: 'Enter a valid email address' })); return; }
    addExternal({ sourceType: 'manual', name: guestName.trim() || guestEmail.trim(), email: guestEmail.trim().toLowerCase() });
    setGuestName(''); setGuestEmail(''); setErrors((e) => ({ ...e, guest: undefined }));
  };

  const generate = async () => {
    const e = {};
    if (!times) e.time = 'Choose the date and times first';
    else if (new Date(times.endIso) <= new Date(times.startIso)) e.time = 'The end time must be after the start time';
    if (e.time) { setErrors((p) => ({ ...p, ...e })); return; }
    setRoomBusy(true);
    try {
      const res = await calendarAPI.createRoom({ endTime: times.endIso });
      roomForKey.current = timeKey;
      setRoom(res.data.data);
      setRoomIsNew(true);
      setErrors((p) => ({ ...p, time: undefined, room: undefined }));
    } catch (err) {
      setErrors((p) => ({ ...p, room: err.response?.data?.message || 'Could not generate a link' }));
    } finally { setRoomBusy(false); }
  };

  const copy = async () => { try { await navigator.clipboard.writeText(room.url); toast.success('Link copied'); } catch (e) { toast.error('Could not copy'); } };

  const submit = async (ev) => {
    ev.preventDefault();
    const e = {};
    if (!title.trim()) e.title = 'Event title is required';
    if (!times) e.time = 'Choose the date and times';
    else if (new Date(times.endIso) <= new Date(times.startIso)) e.time = 'The end time must be after the start time';
    else if (new Date(times.endIso) <= new Date()) e.time = 'Choose a time in the future';
    setErrors(e);
    if (Object.keys(e).length) return;

    setSaving(true);
    try {
      const body = {
        title: title.trim(), startTime: times.startIso, endTime: times.endIso, timezone: TZ,
        ...(room && (roomIsNew || !editing) ? { dailyRoomUrl: room.url, dailyRoomName: room.name } : {}),
        internalParticipants: internal.map((u) => ({ user: u.id })),
        externalParticipants: external.map((x) => (x.sourceType === 'manual'
          ? { sourceType: 'manual', name: x.name, email: x.email }
          : x.sourceType === 'client_contact' ? { sourceType: 'client_contact', client: x.client, contact: x.contact } : { sourceType: x.sourceType, id: x.id })),
      };
      const res = editing ? await calendarAPI.updateEvent(meeting.id, body) : await calendarAPI.createEvent(body);
      const { inviteFailures } = res.data.data;
      if (inviteFailures > 0) toast.error(`Meeting ${editing ? 'updated' : 'created'}, but ${inviteFailures} email${inviteFailures === 1 ? '' : 's'} could not be sent.`);
      else toast.success(editing ? 'Meeting updated and participants notified' : 'Meeting created and invites sent');
      onCreated(new Date(times.startIso));
    } catch (err) {
      const fe = {};
      (err.response?.data?.errors || []).forEach((x) => { fe[x.field.split('.')[0]] = x.message; });
      if (fe.startTime || fe.endTime) fe.time = fe.startTime || fe.endTime;
      if (fe.dailyRoomUrl) { setRoom(null); setRoomIsNew(false); fe.room = fe.dailyRoomUrl; }
      if (err.response?.status === 409) toast.error(err.response?.data?.message || 'This meeting can no longer be edited');
      if (Object.keys(fe).length) setErrors(fe);
      else if (err.response?.status !== 403 && (err.response?.status || 500) < 500) toast.error(err.response?.data?.message || 'Could not create the meeting');
      else if (err.response?.status === 502 || err.response?.status === 503) toast.error(err.response?.data?.message || 'Could not create the meeting link');
    } finally { setSaving(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={editing ? 'Edit event' : 'Add event'} size="lg">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="mt-title" className="label">Event title *</label>
          <input id="mt-title" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!errors.title} placeholder="e.g. Project kickoff" />
          <FieldError>{errors.title}</FieldError>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="mt-date" className="label">Date</label>
            <input id="mt-date" type="date" className="input" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
          </div>
          <div>
            <label htmlFor="mt-start" className="label">Start time</label>
            <input id="mt-start" type="time" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div>
            <label htmlFor="mt-end" className="label">End time</label>
            <input id="mt-end" type="time" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <p className="-mt-2 text-xs text-slate-500">Times are in your time zone ({TZ}). Invites carry the exact time, so it shows correctly in everyone's calendar.</p>
        <FieldError>{errors.time}</FieldError>

        <SearchPicker id="mt-team" label="Team members" placeholder="Search by name or email" search={searchUsers} onPick={addInternal} />
        {internal.length > 0 && (
          <div className="flex flex-wrap gap-1.5 -mt-2">{internal.map((u) => <Chip key={u.id} tone="blue" label={u.name} onRemove={() => setInternal((p) => p.filter((x) => x.id !== u.id))} />)}</div>
        )}
        <FieldError>{errors.internalParticipants}</FieldError>

        <SearchPicker id="mt-contacts" label="Leads, investors & client contacts" placeholder="Search by name, email or company (2+ letters)" search={searchContacts} onPick={addExternal} minChars={2} />
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_auto] gap-2 items-end">
          <div>
            <label htmlFor="mt-gname" className="label !mb-1 text-xs">Or add a guest</label>
            <input id="mt-gname" className="input !py-2 text-sm" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Name" />
          </div>
          <div>
            <label htmlFor="mt-gemail" className="sr-only">Guest email</label>
            <input id="mt-gemail" type="email" className="input !py-2 text-sm" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGuest(); } }} placeholder="email@company.com" />
          </div>
          <button type="button" onClick={addGuest} className="btn btn-secondary !py-2 inline-flex items-center gap-1"><UserPlusIcon className="h-4 w-4" />Add</button>
        </div>
        <FieldError>{errors.guest}</FieldError>
        {external.length > 0 && (
          <div className="flex flex-wrap gap-1.5">{external.map((x) => <Chip key={x.key} label={x.name} sub={SOURCE_LABEL[x.sourceType]} onRemove={() => setExternal((p) => p.filter((y) => y.key !== x.key))} />)}</div>
        )}
        <FieldError>{errors.externalParticipants}</FieldError>
        {internal.length + external.length === 0 && <p className="text-xs text-slate-500">{editing ? 'A meeting always keeps at least one participant: the organiser stays if you remove everyone.' : "If you don't add anyone, you'll be invited as the only participant."}</p>}

        <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white"><VideoCameraIcon className="h-5 w-5" aria-hidden="true" />Video meeting link</div>
            {(!room || (editing && !roomIsNew)) && (
              <button type="button" onClick={generate} disabled={roomBusy || !videoConfigured} className="btn btn-secondary !py-1.5 inline-flex items-center gap-1.5">
                <LinkIcon className="h-4 w-4" />{roomBusy ? 'Generating…' : room ? 'Replace link' : 'Generate meeting link'}
              </button>
            )}
          </div>
          {!videoConfigured && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Video links aren't set up yet (an administrator needs to add the Daily.co key). You can still create the meeting.</p>}
          {room ? (
            <div className="mt-2 flex items-center gap-2 rounded-lg bg-slate-50 dark:bg-slate-700/50 px-3 py-2 text-sm">
              <a href={room.url} target="_blank" rel="noreferrer" className="truncate text-blue-600 hover:underline">{room.url}</a>
              <button type="button" onClick={copy} aria-label="Copy link" className="ml-auto p-1 rounded hover:bg-black/10"><ClipboardIcon className="h-4 w-4" /></button>
              {(!editing || roomIsNew) && <button type="button" onClick={() => { setRoom(editing && meeting.dailyRoomUrl ? { url: meeting.dailyRoomUrl } : null); setRoomIsNew(false); }} aria-label={editing ? 'Keep the original link' : 'Remove link'} className="p-1 rounded hover:bg-black/10"><XMarkIcon className="h-4 w-4" /></button>}
            </div>
          ) : videoConfigured && <p className="mt-2 text-xs text-slate-500">Optional here: if you skip this, a link is created automatically when you save.</p>}
          <FieldError>{errors.room}</FieldError>
        </div>

        {editing && <p className="text-xs text-slate-500">Saving sends an updated invitation for this same event, so it moves in everyone's calendar. People you remove are sent a cancellation; people you add get an invitation.</p>}
        <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-700">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? (editing ? 'Saving…' : 'Creating…') : editing ? 'Save & notify' : 'Create & send invites'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default MeetingModal;
