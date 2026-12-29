import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { boardAPI, reportAPI } from '../../services/api';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import PeriodModeControl from '../analytics/PeriodModeControl';
import useReport from '../analytics/useReport';
import { formatIst } from '../kpis/kpiStatus';
import { TrelloTag } from '../kpis/SourceTag';

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2 text-gray-700 dark:text-gray-200';
const onTimeText = (r) => (r.withDeadline > 0 ? `${r.onTime} of ${r.withDeadline} (${r.onTimePct}%)` : '—');

const Table = ({ caption, head, children, empty }) => (
  <div>
    <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">{caption}</h3>
    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
      <table className="w-full min-w-[32rem] text-sm">
        <thead className="bg-gray-50 dark:bg-gray-700/50"><tr>{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/70 dark:divide-white/[0.06]">
          {children}
          {empty && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-gray-500">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  </div>
);

// Delivery: which boards and people are completing work on time, and what is overdue right now. Built from the
// card-completion history, with the same rules as the KPI metrics (a card with several assignees counts fully for each).
const DeliveryReport = ({ state, setState }) => {
  const [boards, setBoards] = useState([]);
  const seenPeople = useRef(new Map());

  useEffect(() => {
    boardAPI.getAll({}).then((res) => setBoards(res.data.data || [])).catch(() => setBoards([]));
  }, []);

  const params = useMemo(() => ({
    frequency: state.frequency,
    ...(state.date ? { date: state.date } : {}),
    ...(state.board ? { board: state.board } : {}),
    ...(state.owner ? { owner: state.owner } : {}),
  }), [state.frequency, state.date, state.board, state.owner]);
  const { data, loading, error, reload } = useReport(reportAPI.getDelivery, params);

  if (data && !state.owner) data.byPerson.forEach((p) => seenPeople.current.set(p.userId, p.name));
  const people = [...seenPeople.current.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodModeControl allowNow={false} value={{ mode: 'period', frequency: state.frequency }} period={data && data.period} onChange={(p) => setState({ frequency: p.frequency, date: p.date })} />
        <select value={state.board} onChange={(e) => setState({ board: e.target.value })} aria-label="Board" className="input w-auto">
          <option value="">All boards</option>
          {boards.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
        </select>
        <select value={state.owner} onChange={(e) => setState({ owner: e.target.value })} aria-label="Person" className="input w-auto">
          <option value="">Everyone</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3}>
        {data && (
          <div className={`space-y-5 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{data.period.label}</h2>
              <FreshnessNote live={data.period.live} generatedAt={data.generatedAt} />
            </div>

            <Table caption="By board" head={['Board', 'Completed', 'On time', 'Overdue now']} empty={data.byBoard.length === 0 ? 'No completed or overdue cards in this period.' : null}>
              {data.byBoard.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">{r.boardId ? <Link to={`/boards/${r.boardId}`} className="text-gray-900 hover:underline dark:text-white">{r.name}</Link> : <span className="text-gray-600 dark:text-gray-300">{r.name}{r.source === 'trello' ? ' (Trello)' : ''}</span>}</th>
                  <td className={td}>{r.completed}</td><td className={td}>{onTimeText(r)}</td><td className={td}>{r.overdueNow || '—'}</td>
                </tr>
              ))}
            </Table>

            <Table caption="By person" head={['Person', 'Completed', 'On time', 'Overdue now']} empty={data.byPerson.length === 0 ? 'No one completed cards in this period.' : null}>
              {data.byPerson.map((r) => (
                <tr key={r.userId}>
                  <th scope="row" className="px-3 py-2 text-left font-normal"><Link to={`/team/${r.userId}`} className="text-gray-900 hover:underline dark:text-white">{r.name}</Link></th>
                  <td className={td}>{r.completed}</td><td className={td}>{onTimeText(r)}</td><td className={td}>{r.overdueNow || '—'}</td>
                </tr>
              ))}
            </Table>

            <Table caption={`Overdue now${data.overdueTotal > data.overdueNow.length ? ` (showing ${data.overdueNow.length} of ${data.overdueTotal})` : ` (${data.overdueTotal})`}`}
              head={['Card', 'Board', 'Assigned to', 'Due date', 'Overdue']} empty={data.overdueNow.length === 0 ? 'Nothing is overdue.' : null}>
              {data.overdueNow.map((c) => (
                <tr key={c.cardId}>
                  <th scope="row" className="px-3 py-2 text-left font-normal text-gray-900 dark:text-white">{c.source === 'trello' ? <>{c.title} <TrelloTag url={c.url} /></> : <Link to={`/boards/${c.boardId}/cards/${c.cardId}`} className="hover:underline">{c.title}</Link>}</th>
                  <td className={td}>{c.boardId ? <Link to={`/boards/${c.boardId}`} className="hover:underline">{c.boardName}</Link> : c.boardName}</td>
                  <td className={td}>{c.assignees.join(', ') || '—'}</td>
                  <td className={td}>{formatIst(c.deadline, { time: true })}</td>
                  <td className={td}>{c.daysOverdue} {c.daysOverdue === 1 ? 'day' : 'days'}</td>
                </tr>
              ))}
            </Table>

            <p className="text-xs text-gray-500 dark:text-gray-400">
              A card with several assignees counts fully for each of them.{data.cardHistoryStart ? ` Card history starts ${formatIst(data.cardHistoryStart, { year: true })}.` : ''}
            </p>
          </div>
        )}
      </DataState>
    </div>
  );
};

export default DeliveryReport;
