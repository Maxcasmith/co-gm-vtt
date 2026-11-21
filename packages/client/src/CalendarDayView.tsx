import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { CalendarStart, LearnedEvent, Reminder } from 'shared';
import { learnedEventTimes, reminderTimes } from 'shared';
import type { ReminderDraft } from './ReminderForm.tsx';

const DAY = 86400;
/** Dragging snaps to this, in seconds (15 minutes). */
const SNAP = 900;
/** How far the pointer moves before a press is a drag, not a click. */
const DRAG_PX = 4;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const pad = (n: number) => String(n).padStart(2, '0');
const clockOf = (secs: number) => `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs % 3600 / 60))}`;

interface Props {
  calendar: CalendarStart;
  /** World time of the day's midnight. */
  dayStart: number;
  worldTimeSecs: number;
  reminders: Reminder[];
  /** The party's learned story events — shown, not editable. */
  learned: LearnedEvent[];
  /** Opens the form: a reminder to edit, or a new one at an hour. */
  onPick: (draft: ReminderDraft) => void;
  /** A reminder dragged to a new time (its first occurrence's world time). */
  onMove: (reminder: Reminder, at: number) => void;
}

/** A reminder being dragged: which, the occurrence grabbed, where the press began and the time it would drop at. */
interface Drag { r: Reminder; t: number; startY: number; tod: number; moved: boolean }

/** One day as 24 hour rows, its learned story events and reminders in their hours and a line at the time it is now
 * (on today). Clicking an empty hour starts a reminder there; a reminder drags up and down in 15-minute steps. */
export default function CalendarDayView({ calendar, dayStart, worldTimeSecs, reminders, learned, onPick, onMove }: Props) {
  const nowRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Set by a drag's release so the click that follows it doesn't open the form. */
  const justDragged = useRef(false);
  const hits = reminders
    .flatMap(r => reminderTimes(calendar, r, dayStart, dayStart + DAY).map(t => ({ r, t })))
    .sort((a, b) => a.t - b.t);
  const events = learned.flatMap(e => learnedEventTimes(e, dayStart, dayStart + DAY).map(t => ({ e, t })));
  const isToday = worldTimeSecs >= dayStart && worldTimeSecs < dayStart + DAY;

  useEffect(() => { nowRef.current?.scrollIntoView({ block: 'center' }); }, [dayStart]);

  /** The time of day under a screen y: its hour row, and the quarter of the row within it. Rows grow with what's in
   * them, so each is measured rather than assumed. */
  function timeAt(y: number): number {
    const rows = rowRefs.current;
    let h = rows.findIndex(row => !!row && y < row.getBoundingClientRect().bottom);
    if (h < 0) h = 23;
    const rect = rows[h]!.getBoundingClientRect();
    const within = Math.min(Math.max((y - rect.top) / rect.height, 0), 0.999);
    return h * 3600 + Math.floor(within * 3600 / SNAP) * SNAP;
  }

  function onDown(e: PointerEvent<HTMLButtonElement>, r: Reminder, t: number) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ r, t, startY: e.clientY, tod: t - dayStart, moved: false });
  }

  function onDragMove(e: PointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    const moved = drag.moved || Math.abs(e.clientY - drag.startY) > DRAG_PX;
    if (moved) setDrag({ ...drag, moved, tod: timeAt(e.clientY) });
  }

  function onUp() {
    if (!drag) return;
    if (drag.moved) {
      justDragged.current = true;
      // The whole series moves by what this occurrence moved — a repeating reminder keeps its days.
      onMove(drag.r, drag.r.at + drag.tod - (drag.t - dayStart));
    }
    setDrag(null);
  }

  function onClick(r: Reminder) {
    if (justDragged.current) { justDragged.current = false; return; }
    onPick(r);
  }

  const dropHour = drag?.moved ? Math.floor(drag.tod / 3600) : null;

  return (
    <div className="calendar-hours">
      <div className={`calendar-hours-track${drag?.moved ? ' calendar-hours-track--dragging' : ''}`}>
        {HOURS.map(h => (
          <div key={h} className="calendar-hour" ref={el => { rowRefs.current[h] = el; }}>
            <button type="button" className="calendar-hour-slot" aria-label={`New reminder at ${pad(h)}:00`}
              onClick={() => onPick({ title: '', at: dayStart + h * 3600, beforeSecs: 0, repeat: 'none' })}>
              <span className="calendar-hour-label">{pad(h)}:00</span>
            </button>
            {events.filter(x => Math.floor((x.t - dayStart) / 3600) === h).map(x => (
              <span key={x.e.id} className="calendar-reminder calendar-event" title={x.e.questName}>
                <span className="calendar-reminder-time">{clockOf(x.t - dayStart)}–{clockOf(Math.min(DAY, x.t - dayStart + x.e.to - x.e.from))}</span> {x.e.told}
              </span>
            ))}
            {hits.filter(x => Math.floor((x.t - dayStart) / 3600) === h).map(x => {
              const dragging = drag?.moved && drag.r.id === x.r.id;
              return (
                <button key={x.r.id} type="button" className={`calendar-reminder${dragging ? ' calendar-reminder--dragging' : ''}`}
                  onPointerDown={e => onDown(e, x.r, x.t)} onPointerMove={onDragMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}
                  onClick={() => onClick(x.r)}>
                  <span className="calendar-reminder-time">{clockOf(x.t - dayStart)}</span> {x.r.title}
                </button>
              );
            })}
            {dropHour === h && (
              <span className="calendar-reminder calendar-reminder--ghost" aria-hidden>
                <span className="calendar-reminder-time">{clockOf(drag!.tod)}</span> {drag!.r.title}
              </span>
            )}
          </div>
        ))}
        {isToday && (
          <div className="calendar-now" aria-label={`Now, ${clockOf(worldTimeSecs - dayStart)}`}
            ref={el => { nowRef.current = el; el?.style.setProperty('--now', `${(worldTimeSecs - dayStart) / DAY * 100}%`); }} />
        )}
      </div>
    </div>
  );
}
