import React from 'react';
import { format } from 'date-fns';
import { Avatar } from '../leads/LeadUi';
import { personName } from '../leaves/leaveUtils';

const HOUR_PX = 72;
const LANE_PX = 40;
const DAY_START = 8;
const DAY_END = 21;
const AWAY = { on_leave: 'On leave', day_off: 'Day off', wfh: 'WFH' };

const time = (iso) => format(new Date(iso), 'h:mm a');
const hourLabel = (h) => format(new Date(2000, 0, 1, h), 'h a');

// A person is in a meeting when invited as a team member, or when they organised it
const includes = (meeting, id) => meeting.internalParticipants.some((p) => p.user === id) || meeting.createdBy?.id === id;

// Meetings that overlap go on separate lines of the same row
const inLanes = (blocks) => {
  const ends = [];
  const placed = blocks.map((b) => {
    let lane = ends.findIndex((end) => end <= b.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = b.to;
    return { ...b, lane };
  });
  return { placed, lanes: Math.max(1, ends.length) };
};

// The chosen day with one row per team member and their meetings on a time axis, in the viewer's time zone.
// `items` are the day's meetings (sorted by start), `date` the day, `onOpen(meeting)` shows one in the list.
const DayByPerson = ({ people, items, date, onOpen }) => {
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const hoursInto = (iso) => Math.min(24, Math.max(0, (new Date(iso).getTime() - midnight) / 3600000));
  const spans = items.map((m) => ({ meeting: m, from: hoursInto(m.startTime), to: hoursInto(m.endTime) }));
  const first = Math.floor(Math.min(DAY_START, ...spans.map((s) => s.from)));
  const last = Math.ceil(Math.max(DAY_END, ...spans.map((s) => s.to)));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const width = hours.length * HOUR_PX;

  if (!people.length) return <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">No team members to show.</p>;

  return (
    <div className="overflow-x-auto" role="region" aria-label="Meetings by person, scrolls sideways" tabIndex={0}>
      <div style={{ minWidth: `calc(9rem + ${width}px)` }}>
        <div className="flex text-[11px] text-gray-500 dark:text-gray-400" aria-hidden="true">
          <div className="sticky left-0 z-10 w-28 flex-shrink-0 sm:w-36" />
          <div className="flex flex-1">{hours.map((h) => <div key={h} className="flex-1 border-l border-transparent py-1 pl-1">{hourLabel(h)}</div>)}</div>
        </div>
        <ul className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-white/10 dark:border-white/10">
          {people.map((person) => {
            const name = personName(person);
            const { placed, lanes } = inLanes(spans.filter((s) => includes(s.meeting, person._id)));
            return (
              <li key={person._id} className="flex">
                <div className="sticky left-0 z-10 flex w-28 flex-shrink-0 items-center sm:w-36 gap-2 bg-white py-2 pr-2 dark:bg-[#15171d]">
                  <span className="hidden sm:inline-flex"><Avatar user={person} /></span>
                  <span className="min-w-0 text-xs font-medium text-gray-900 dark:text-white">
                    <span className="block truncate" title={name}>{name}</span>
                    {AWAY[person.dayStatus] && <span className="block truncate font-normal text-amber-700 dark:text-amber-300">{AWAY[person.dayStatus]}</span>}
                  </span>
                </div>
                <div className="relative flex-1" style={{ height: lanes * LANE_PX + 16 }}>
                  <div className="absolute inset-0 flex" aria-hidden="true">{hours.map((h) => <div key={h} className="flex-1 border-l border-gray-100 dark:border-white/[0.06]" />)}</div>
                  {placed.length === 0 && <span className="sr-only">No meetings</span>}
                  {placed.map(({ meeting, from, to, lane }) => {
                    const label = `${meeting.title}, ${time(meeting.startTime)} to ${time(meeting.endTime)}`;
                    return (
                      <button key={meeting.id} type="button" onClick={() => onOpen(meeting)} title={label} aria-label={`${label}, ${name}. Show in list`}
                        className="absolute overflow-hidden rounded-md border border-white bg-primary-100 px-1.5 text-left text-xs text-primary-800 hover:bg-primary-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-[#15171d] dark:bg-primary-900/60 dark:text-primary-100 dark:hover:bg-primary-900"
                        style={{ left: `${((from - first) / hours.length) * 100}%`, width: `max(${((to - from) / hours.length) * 100}%, 1.5rem)`, top: 8 + lane * LANE_PX, height: LANE_PX - 4 }}>
                        <span className="block truncate font-medium">{meeting.title}</span>
                        <span className="block truncate text-[10px]">{time(meeting.startTime)}</span>
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

export default DayByPerson;
