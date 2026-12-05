import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { kpiAPI } from '../../services/api';
import { formatIst } from './kpiStatus';

// Chart.js plugin: a dashed vertical line and a short label for each event, at the period (category) it falls in.
// options.plugins.eventMarkers = { markers: [{ index, label }], color }
export const eventMarkersPlugin = {
  id: 'eventMarkers',
  afterDatasetsDraw(chart, args, opts) {
    const markers = (opts && opts.markers) || [];
    if (!markers.length) return;
    const { ctx, chartArea, scales } = chart;
    ctx.save();
    ctx.strokeStyle = opts.color || '#9ca3af';
    ctx.fillStyle = opts.color || '#9ca3af';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    const seen = new Map();
    markers.forEach((m) => {
      const x = scales.x.getPixelForValue(m.index);
      if (!Number.isFinite(x)) return;
      const n = seen.get(m.index) || 0;
      seen.set(m.index, n + 1);
      if (n === 0) { ctx.beginPath(); ctx.moveTo(x, chartArea.top); ctx.lineTo(x, chartArea.bottom); ctx.stroke(); }
      const label = m.label.length > 22 ? `${m.label.slice(0, 21)}…` : m.label;
      ctx.fillText(label, x, chartArea.top + 10 + n * 12);
    });
    ctx.restore();
  }
};

// The list of events under a KPI's history chart; people with kpis.manage can add and remove them.
const KpiEvents = ({ events, definitionId, canManage, onChanged }) => {
  const [form, setForm] = useState(null); // { title, date, scope }
  const [saving, setSaving] = useState(false);

  const add = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await kpiAPI.createEvent({ title: form.title.trim(), date: `${form.date}T00:00:00+05:30`, definition: form.scope === 'kpi' ? definitionId : null });
      toast.success('Event added');
      setForm(null);
      onChanged();
    } catch (err) {
      toast.error(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not add the event.');
    } finally { setSaving(false); }
  };
  const remove = async (ev) => {
    try { await kpiAPI.deleteEvent(ev.id); toast.success('Event removed'); onChanged(); } catch (err) { toast.error('Could not remove the event.'); }
  };

  if (!events.length && !canManage) return null;
  return (
    <div className="mb-4">
      {events.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-xs">
          {events.map((ev) => (
            <li key={ev.id} className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-2.5 py-1 text-gray-700 dark:border-gray-600 dark:text-gray-200">
              <span className="text-gray-500 dark:text-gray-400">{formatIst(ev.date, { year: true })}</span> {ev.title}
              {!ev.definition && <span className="text-gray-400">(all KPIs)</span>}
              {canManage && <button type="button" aria-label={`Remove event ${ev.title}`} className="ml-0.5 text-gray-400 hover:text-red-600" onClick={() => remove(ev)}>×</button>}
            </li>
          ))}
        </ul>
      )}
      {canManage && (form === null ? (
        <button type="button" className="mt-2 text-sm text-primary-700 hover:underline dark:text-primary-300" onClick={() => setForm({ title: '', date: '', scope: 'kpi' })}>Mark an event on the chart</button>
      ) : (
        <form onSubmit={add} className="mt-2 flex flex-wrap items-end gap-2">
          <div><label htmlFor="ev-title" className="label">Event</label><input id="ev-title" className="input !py-1.5 text-sm" maxLength={80} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Campaign launched" autoFocus /></div>
          <div><label htmlFor="ev-date" className="label">Date</label><input id="ev-date" type="date" className="input !py-1.5 text-sm" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          <div><label htmlFor="ev-scope" className="label">Show on</label>
            <select id="ev-scope" className="input !py-1.5 text-sm" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
              <option value="kpi">This KPI</option><option value="all">Every KPI</option>
            </select>
          </div>
          <button type="submit" className="btn btn-primary !py-1.5 text-sm" disabled={saving || !form.title.trim() || !form.date}>Add</button>
          <button type="button" className="btn btn-secondary !py-1.5 text-sm" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
        </form>
      ))}
    </div>
  );
};

export default KpiEvents;
