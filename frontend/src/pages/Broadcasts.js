import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Menu } from '@headlessui/react';
import { format } from 'date-fns';
import {
  PlusIcon, EllipsisVerticalIcon, EnvelopeIcon, PaperClipIcon, ExclamationTriangleIcon, CheckIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card, CardBody } from '../components/common/Card';
import Modal from '../components/common/Modal';
import BroadcastModal from '../components/broadcasts/BroadcastModal';
import BroadcastViewModal from '../components/broadcasts/BroadcastViewModal';
import { STATUS, statusClasses } from '../components/broadcasts/broadcastUtils';
import { broadcastAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const fmt = (iso) => (iso ? format(new Date(iso), 'MMM d, yyyy h:mm a') : '');

const StatusBadge = ({ status }) => (
  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium rounded-full ${statusClasses(status)}`}>
    {status === 'sent' && <CheckIcon className="h-3 w-3" />}
    {STATUS[status]?.label || status}
  </span>
);

const Broadcasts = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);

  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ emailConfigured: true, sender: null, senders: [], maxManualRecipients: 10, leadCount: 0 });
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState({ open: false, broadcast: null });
  const [viewing, setViewing] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind: 'send'|'retry'|'delete', item }
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async (quiet) => {
    try {
      const res = await broadcastAPI.getAll();
      if (!mounted.current) return;
      const { items: list, ...rest } = res.data.data;
      setItems(list);
      setMeta(rest);
    } catch (err) {
      if (!quiet) toast.error(err.response?.data?.message || 'Failed to load broadcasts');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => { mounted.current = false; };
  }, [load]);

  // Poll while anything is sending, so progress shows up without a manual refresh.
  const anySending = items.some((b) => b.status === 'sending');
  useEffect(() => {
    if (!anySending) return undefined;
    const t = setInterval(() => load(true), 8000);
    return () => clearInterval(t);
  }, [anySending, load]);

  const openEditor = async (item) => {
    if (!item) { setEditor({ open: true, broadcast: null }); return; }
    try {
      const res = await broadcastAPI.getOne(item.id);
      setEditor({ open: true, broadcast: res.data.data });
    } catch (err) { /* interceptor already toasted */ }
  };

  const openView = async (item) => {
    try {
      const res = await broadcastAPI.getOne(item.id);
      setViewing(res.data.data);
    } catch (err) { /* interceptor already toasted */ }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    const { kind, item } = confirm;
    setBusy(true);
    try {
      if (kind === 'delete') {
        await broadcastAPI.delete(item.id);
        toast.success('Broadcast deleted');
      } else if (kind === 'send') {
        const res = await broadcastAPI.send(item.id);
        const b = res.data.data;
        toast.success(b.status === 'sending' ? 'Sending started — it will finish in the background' : b.status === 'failed' ? (b.lastError || 'Sending failed') : `Sent to ${b.sentCount} recipients`);
      } else if (kind === 'retry') {
        const res = await broadcastAPI.retry(item.id);
        const b = res.data.data;
        toast.success(b.status === 'sending' ? 'Resumed — it will finish in the background' : `Retry finished: ${b.sentCount} sent`);
      }
      setConfirm(null);
      setViewing(null);
    } catch (err) {
      if (err.response?.status !== 403 && err.response?.status < 500) {
        toast.error(err.response?.data?.message || 'Action failed');
      }
      setConfirm(null);
    } finally {
      setBusy(false);
      load(true);
    }
  };

  const actionsFor = (b) => {
    const editable = b.status === 'draft' || b.status === 'scheduled';
    return {
      edit: editable && can('broadcasts.edit'),
      send: editable && can('broadcasts.send'),
      retry: (b.status === 'failed' || (b.status === 'sent' && b.failedCount > 0)) && can('broadcasts.send'),
      remove: (b.status === 'draft' || b.status === 'scheduled' || (b.status === 'failed' && b.sentCount === 0)) && can('broadcasts.delete'),
    };
  };

  const menuItem = (label, onClick, danger) => (
    <Menu.Item>
      {({ active }) => (
        <button type="button" onClick={onClick}
          className={`block w-full text-left px-4 py-2 text-sm ${active ? 'bg-slate-100 dark:bg-slate-700' : ''} ${danger ? 'text-red-600' : 'text-slate-700 dark:text-slate-200'}`}>
          {label}
        </button>
      )}
    </Menu.Item>
  );

  const confirmText = () => {
    if (!confirm) return {};
    const { kind, item } = confirm;
    if (kind === 'send') return {
      title: 'Broadcast now?',
      body: item.audienceMode === 'selected'
        ? `This email will be sent immediately from ${item.senderEmail} to ${item.audienceSummary.unique.toLocaleString()} ${item.audienceSummary.unique === 1 ? 'recipient' : 'recipients'}. Everyone gets it once, even if they appear more than once in your selection. This can't be undone.`
        : `This email will be sent immediately to all existing leads (about ${meta.leadCount} recipients). This can't be undone.`,
      cta: 'Send now', cls: 'btn-primary',
    };
    if (kind === 'retry') return {
      title: 'Retry sending?',
      body: 'Only recipients who have not received this email yet will be sent it. Nobody gets it twice.',
      cta: 'Retry', cls: 'btn-primary',
    };
    return { title: 'Delete broadcast?', body: `"${item.subject}" will be permanently deleted.`, cta: 'Delete', cls: 'btn-danger' };
  };
  const ct = confirmText();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Broadcasts</h1>
          <p className="text-sm text-slate-500">Email every active lead at once, now or on a schedule.</p>
        </div>
        {can('broadcasts.create') && (
          <button type="button" className="btn btn-primary flex items-center gap-2" onClick={() => openEditor(null)}>
            <PlusIcon className="h-5 w-5" /> Add new mail broadcast
          </button>
        )}
      </div>

      {!meta.emailConfigured && (
        <div role="alert" className="flex items-start gap-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 text-sm">
          <ExclamationTriangleIcon className="h-5 w-5 flex-shrink-0 mt-0.5" />
          <span>Email sending isn't configured yet (SES_REGION / SES_CONFIGURATION_SET / sender address). You can write and schedule broadcasts, but nothing will be sent until it's set up.</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl bg-slate-200 dark:bg-slate-700 animate-pulse" />)}</div>
      ) : items.length === 0 ? (
        <Card><CardBody>
          <div className="text-center py-10">
            <EnvelopeIcon className="h-10 w-10 mx-auto text-slate-400" />
            <p className="mt-2 font-semibold text-slate-900 dark:text-white">No broadcasts yet</p>
            <p className="text-sm text-slate-500">Create your first email to send to all leads.</p>
          </div>
        </CardBody></Card>
      ) : (
        <div className="space-y-3">
          {items.map((b) => {
            const a = actionsFor(b);
            const pct = b.recipientCount > 0 ? Math.min(100, Math.round(((b.sentCount + b.failedCount) / b.recipientCount) * 100)) : 0;
            return (
              <Card key={b.id}>
                <CardBody className="!p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button type="button" onClick={() => openView(b)} className="font-semibold text-slate-900 dark:text-white hover:underline truncate text-left">{b.subject}</button>
                        <StatusBadge status={b.status} />
                        {b.attachments.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500"><PaperClipIcon className="h-3.5 w-3.5" />{b.attachments.length}</span>
                        )}
                      </div>
                      <p className="text-sm text-slate-500 truncate">{b.preview}</p>
                      {(b.status === 'draft' || b.status === 'scheduled') && (
                        <p className="text-xs text-slate-500 mt-1">
                          {b.audienceMode === 'selected'
                            ? <>{b.senderEmail ? <>From {b.senderEmail}</> : <span className="text-amber-700">No sender chosen</span>} · {b.audienceSummary.unique > 0 ? `${b.audienceSummary.unique.toLocaleString()} ${b.audienceSummary.unique === 1 ? 'recipient' : 'recipients'}` : <span className="text-amber-700">No recipients yet</span>}</>
                            : 'Goes to all active leads (choose recipients when you edit)'}
                        </p>
                      )}
                      {(b.status === 'sending' || b.status === 'sent' || b.status === 'failed') && b.fromEmail && (
                        <p className="text-xs text-slate-500 mt-1">From {b.fromEmail}</p>
                      )}
                      <p className="text-xs text-slate-500 mt-1">
                        {b.status === 'scheduled' && `Scheduled for ${fmt(b.scheduledAt)}`}
                        {b.status === 'draft' && `Draft · updated ${fmt(b.updatedAt)}`}
                        {b.status === 'sent' && `Sent ${fmt(b.sentAt)} · ${b.sentCount} sent${b.failedCount > 0 ? ` · ${b.failedCount} rejected` : ''}`}
                        {b.status === 'sending' && `Sending… ${b.sentCount + b.failedCount} of ${b.recipientCount || '…'}`}
                        {b.status === 'failed' && (b.sentCount > 0 ? `${b.sentCount} sent · ` : '')}
                      </p>
                      {b.status === 'sending' && (
                        <div className="mt-2 h-1.5 w-full max-w-xs rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-live="polite">
                          <div className="h-1.5 rounded-full bg-blue-600 transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      {b.lastError && (b.status === 'failed' || b.status === 'sending') && (
                        <p role="alert" className="mt-1 text-xs text-red-600">{b.lastError}</p>
                      )}
                    </div>
                    <Menu as="div" className="relative">
                      <Menu.Button aria-label={`Actions for ${b.subject}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
                        <EllipsisVerticalIcon className="h-5 w-5" />
                      </Menu.Button>
                      <Menu.Items className="absolute right-0 z-20 mt-1 w-44 origin-top-right rounded-xl bg-white dark:bg-slate-800 shadow-lg ring-1 ring-black/10 py-1 focus:outline-none">
                        {menuItem('View email', () => openView(b))}
                        {a.edit && menuItem('Edit', () => openEditor(b))}
                        {a.send && menuItem('Broadcast now', () => setConfirm({ kind: 'send', item: b }))}
                        {a.retry && menuItem('Retry', () => setConfirm({ kind: 'retry', item: b }))}
                        {a.remove && menuItem('Delete', () => setConfirm({ kind: 'delete', item: b }), true)}
                      </Menu.Items>
                    </Menu>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      {editor.open && (
        <BroadcastModal
          isOpen
          // remount per record so the form state always matches what was opened
          key={editor.broadcast?.id || 'new'}
          broadcast={editor.broadcast}
          allBroadcasts={items}
          canSchedule={can('broadcasts.send')}
          senders={meta.senders}
          maxManual={meta.maxManualRecipients}
          onClose={() => setEditor({ open: false, broadcast: null })}
          onSaved={() => { setEditor({ open: false, broadcast: null }); load(true); }}
        />
      )}

      <BroadcastViewModal
        isOpen={!!viewing}
        broadcast={viewing}
        onClose={() => setViewing(null)}
        actions={viewing && (() => {
          const a = actionsFor(viewing);
          return (
            <>
              {a.edit && <button type="button" className="btn btn-secondary" onClick={() => { const v = viewing; setViewing(null); setEditor({ open: true, broadcast: v }); }}>Edit</button>}
              {a.send && <button type="button" className="btn btn-primary" onClick={() => setConfirm({ kind: 'send', item: viewing })}>Broadcast now</button>}
              {a.retry && <button type="button" className="btn btn-primary" onClick={() => setConfirm({ kind: 'retry', item: viewing })}>Retry</button>}
            </>
          );
        })()}
      />

      <Modal isOpen={!!confirm} onClose={busy ? () => {} : () => setConfirm(null)} title={busy && confirm?.kind !== 'delete' ? 'Sending broadcast…' : ct.title} size="sm">
        <p className="text-sm text-slate-600 dark:text-slate-300" aria-live="polite">
          {busy && confirm?.kind !== 'delete' ? 'Please keep this window open while the first batch goes out.' : ct.body}
        </p>
        <div className="flex justify-end gap-3 mt-6">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className={`btn ${ct.cls}`} disabled={busy} onClick={runConfirmed}>{busy ? 'Working…' : ct.cta}</button>
        </div>
      </Modal>
    </div>
  );
};

export default Broadcasts;
