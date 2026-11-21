import { useState, type DragEvent, type ReactNode } from 'react';
import type { CalendarDate, CalendarSegment, CalendarStart, LearnedEvent, Reminder } from 'shared';
import { CALENDARS, dayStartSecs, holidayOn, learnedEventTimes, reminderTimes } from 'shared';
import type { ReminderDraft } from './ReminderForm.tsx';

const DAY = 86400;
/** Blocks a day cell shows before "+N more". */
const SHOWN = 3;
const pad = (n: number) => String(n).padStart(2, '0');
/** Time of day of a world time (negative before Day 1). */
const clockOf = (secs: number) => { const tod = ((secs % DAY) + DAY) % DAY; return `${pad(Math.floor(tod / 3600))}:${pad(Math.floor(tod % 3600 / 60))}`; };

interface Props {
  calendar: CalendarStart;
  year: number;
  month: CalendarSegment;
  segmentIndex: number;
  festivals: { segment: CalendarSegment; segmentIndex: number }[];
  today: CalendarDate;
  reminders: Reminder[];
  /** The party's learned story events, by what they were told. */
  learned: LearnedEvent[];
  /** Opens a day in day view, by its midnight. */
  onPickDay: (dayStart: number) => void;
  /** Opens a reminder's form. */
  onPick: (draft: ReminderDraft) => void;
  /** A reminder dropped on another day (its first occurrence's world time). */
  onMove: (reminder: Reminder, at: number) => void;
}

/** A block on a day: a reminder (draggable to another day), or a learned story event (read-only). */
interface Entry { key: string; text: string; t: number; reminder?: Reminder }

/** A reminder being dragged, and the occurrence it was picked up from. */
interface Drag { r: Reminder; t: number }

/** A month's days as a grid (festival days under it), each with its holiday, learned story events and reminders as
 * blocks. A day opens on click; a reminder block opens its form, or drags to another day at the same time. */
export default function CalendarMonthView({ calendar, year, month, segmentIndex, festivals, today, reminders, learned, onPickDay, onPick, onMove }: Props) {
  const { weekLength, weekdays } = CALENDARS[calendar.system];
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The midnight of the day the drag is over. */
  const [over, setOver] = useState<number | null>(null);
  const isToday = (i: number, day: number) => year === today.year && i === today.segmentIndex && day === today.day;

  /** What's on a segment's days, by 0-based day: learned story events first, then reminders, each by time. */
  function entriesOn(i: number, days: number): Entry[][] {
    const from = dayStartSecs(calendar, year, i, 1), to = from + days * DAY;
    const out: Entry[][] = Array.from({ length: days }, () => []);
    const put = (entry: Entry) => out[Math.floor((entry.t - from) / DAY)]!.push(entry);
    for (const e of learned) for (const t of learnedEventTimes(e, from, to)) put({ key: `e-${e.id}`, text: e.told, t });
    for (const r of reminders) for (const t of reminderTimes(calendar, r, from, to)) put({ key: `r-${r.id}`, text: r.title, t, reminder: r });
    for (const list of out) list.sort((a, b) => (a.reminder ? 1 : 0) - (b.reminder ? 1 : 0) || a.t - b.t);
    return out;
  }

  function drop(e: DragEvent, dayStart: number) {
    e.preventDefault();
    // The whole series moves by the days this occurrence moved; its time of day stays.
    if (drag) onMove(drag.r, drag.r.at + dayStart - Math.floor(drag.t / DAY) * DAY);
    setDrag(null);
    setOver(null);
  }

  // A render function, not a component: a component defined in here would remount every render and drop the drag.
  function cell(key: string, dayStart: number, className: string, label: string, entries: Entry[], children: ReactNode) {
    return (
      <div key={key} className={`${className}${over === dayStart ? ' calendar-day--drop' : ''}`}
        onDragOver={e => { if (drag) { e.preventDefault(); if (over !== dayStart) setOver(dayStart); } }}
        onDrop={e => drop(e, dayStart)}>
        <button type="button" className="calendar-day-open" aria-label={`Open ${label}`} onClick={() => onPickDay(dayStart)} />
        {children}
        {entries.length > 0 && (
          <ul className="calendar-day-blocks">
            {entries.slice(0, SHOWN).map(x => (
              <li key={x.key}>
                {x.reminder ? (
                  <button type="button" draggable className="calendar-block"
                    onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.text); setDrag({ r: x.reminder!, t: x.t }); }}
                    onDragEnd={() => { setDrag(null); setOver(null); }}
                    onClick={() => onPick(x.reminder!)}>
                    <span className="calendar-block-time">{clockOf(x.t)}</span> {x.text}
                  </button>
                ) : (
                  <span className="calendar-block calendar-block--event"><span className="calendar-block-time">{clockOf(x.t)}</span> {x.text}</span>
                )}
              </li>
            ))}
            {entries.length > SHOWN && <li className="calendar-day-more">+{entries.length - SHOWN} more</li>}
          </ul>
        )}
      </div>
    );
  }

  const monthEntries = entriesOn(segmentIndex, month.days);
  return (
    <>
      <div className={`calendar-grid calendar-grid--week-${weekLength}${weekdays ? ' calendar-grid--named' : ''}`}>
        {weekdays?.map(name => <span key={name} className="calendar-weekday">{name}</span>)}
        {Array.from({ length: month.days }, (_, d) => {
          const holiday = holidayOn(calendar.system, month.name, d + 1);
          return (
            cell(String(d), dayStartSecs(calendar, year, segmentIndex, d + 1),
              `calendar-day${isToday(segmentIndex, d + 1) ? ' calendar-day--today' : ''}${holiday ? ' calendar-day--holiday' : ''}`,
              `${d + 1} ${month.name}`, monthEntries[d]!,
              <>
                <span className="calendar-day-num">{d + 1}</span>
                {holiday && <span className="calendar-day-holiday">{holiday}</span>}
              </>)
          );
        })}
      </div>

      {festivals.map(f => (
        cell(f.segment.name, dayStartSecs(calendar, year, f.segmentIndex, 1), `calendar-festival${isToday(f.segmentIndex, 1) ? ' calendar-day--today' : ''}`,
          f.segment.name, entriesOn(f.segmentIndex, 1)[0]!, <span className="calendar-day-num">{f.segment.name}</span>)
      ))}
    </>
  );
}
