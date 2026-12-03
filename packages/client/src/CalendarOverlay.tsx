import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { io } from 'socket.io-client';
import type { CalendarSegment, CalendarStart, CalendarSystem, LearnedEvent, Reminder, Sky, SkyState, TempUnit } from 'shared';
import { CALENDARS, calendarDate, describeSky, dueReminders, formatCalendarDate, formatClockTime, formatTemp, holidayOn, timeOfDay, weekdayOf, yearSegments } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { Toasts, type ToastMessage } from './components/Toast/Toast.tsx';
import CalendarMonthView from './CalendarMonthView.tsx';
import CalendarDayView from './CalendarDayView.tsx';
import ReminderForm, { type ReminderDraft } from './ReminderForm.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  calendar: CalendarStart;
  worldTimeSecs: number;
  /** The campaign's sky right now (shared climate.ts skyAt). */
  sky: Sky;
  unit: TempUnit;
  /** Folder of the month artwork (HouseRules.calendarTheme). */
  theme?: string;
  /** For this player's reminders (reminder:get / save / delete). */
  socketRef: RefObject<ReturnType<typeof io> | null>;
}

const SKY_ICONS: Record<SkyState, string> = { clear: '☀', cloudy: '☁', fog: '≋', light: '☂', heavy: '☂' };
const DAY = 86400;

interface MonthPage { month: CalendarSegment; segmentIndex: number; festivals: { segment: CalendarSegment; segmentIndex: number }[] }

/** The year as one page per month, each festival day on the page of the month it follows. */
function monthPages(system: CalendarSystem, year: number): MonthPage[] {
  const pages: MonthPage[] = [];
  yearSegments(system, year).forEach((segment, segmentIndex) => {
    if (!segment.festival) pages.push({ month: segment, segmentIndex, festivals: [] });
    else pages.at(-1)?.festivals.push({ segment, segmentIndex });
  });
  return pages;
}

/** The page a segment sits on. */
const pageOf = (system: CalendarSystem, year: number, segmentIndex: number) =>
  Math.max(0, monthPages(system, year).filter(p => p.segmentIndex <= segmentIndex).length - 1);

/** The calendar: a month of days or one day of hours, with this player's reminders and the party's learned story
 * events on both. Stays mounted while
 * closed, so a reminder still pings (a toast) when the clock passes it. */
export default function CalendarOverlay({ open, onClose, calendar, worldTimeSecs, sky, unit, theme, socketRef }: Props) {
  const today = calendarDate(calendar, worldTimeSecs);
  const todayPage = pageOf(calendar.system, today.year, today.segmentIndex);
  const todayStart = Math.floor(worldTimeSecs / DAY) * DAY;
  const [view, setView] = useState({ year: today.year, page: todayPage });
  /** The day shown in day view, by its midnight; null in month view. */
  const [day, setDay] = useState<number | null>(null);
  const [draft, setDraft] = useState<ReminderDraft | null>(null);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [learned, setLearned] = useState<LearnedEvent[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  /** The month artwork shown full size over the calendar. */
  const [artOpen, setArtOpen] = useState(false);
  const dismiss = useCallback((id: string) => setToasts(ts => ts.filter(t => t.id !== id)), []);
  const cancelDraft = useCallback(() => setDraft(null), []);

  const socket = socketRef.current;
  useEffect(() => {
    if (!socket) return;
    socket.on('reminder:list', setReminders);
    socket.on('calendar:events', setLearned);
    socket.emit('reminder:get');
    return () => { socket.off('reminder:list', setReminders); socket.off('calendar:events', setLearned); };
  }, [socket]);

  // Learned story events change with play (EVENT_LEARNED, a window passing) — fetched fresh each time it opens.
  useEffect(() => { if (open) socket?.emit('calendar:events:get'); }, [open, socket]);

  // Ping what the clock just passed; nothing on the first reading (a join or reload isn't time passing).
  const lastTime = useRef<number | null>(null);
  useEffect(() => {
    const prev = lastTime.current;
    lastTime.current = worldTimeSecs;
    if (prev === null) return;
    const due = dueReminders(calendar, reminders, prev, worldTimeSecs);
    if (due.length) setToasts(ts => [...ts, ...due.map(r => ({ id: `${r.id}-${worldTimeSecs}`, text: `Reminder: ${r.title}` }))]);
  }, [worldTimeSecs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    setView({ year: today.year, page: todayPage });
    setDay(null);
    setDraft(null);
    setArtOpen(false);
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      // Escape shuts the enlarged artwork first, then the calendar.
      setArtOpen(art => { if (!art) onClose(); return false; });
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const toastStack = <Toasts toasts={toasts} onDismiss={dismiss} />;
  if (!open) return toastStack;

  const { era } = CALENDARS[calendar.system];
  const todayWeekday = weekdayOf(calendar.system, today);
  const todayHoliday = today.segment.festival ? undefined : holidayOn(calendar.system, today.segment.name, today.day);
  const night = timeOfDay(worldTimeSecs) === 'night';
  const skyIcon = sky.state === 'clear' && night ? '☾' : sky.snow ? '❄' : SKY_ICONS[sky.state];
  const pages = monthPages(calendar.system, view.year);
  const { month, segmentIndex, festivals } = pages[view.page]!;
  const shownDate = day === null ? null : calendarDate(calendar, day);
  const season = (shownDate?.segment ?? month).season;
  const artPage = shownDate ? pageOf(calendar.system, shownDate.year, shownDate.segmentIndex) : view.page;
  const artUrl = theme && `http://${window.location.hostname}:3001/api/calendar-themes/${theme}/${String(artPage + 1).padStart(2, '0')}.jpg`;

  function turn(by: 1 | -1) {
    if (day !== null) { setDay(day + by * DAY); setDraft(null); return; }
    setView(({ year, page }) => {
      const next = page + by;
      if (next < 0) return { year: year - 1, page: monthPages(calendar.system, year - 1).length - 1 };
      if (next >= monthPages(calendar.system, year).length) return { year: year + 1, page: 0 };
      return { year, page: next };
    });
  }

  function showMonth() {
    if (shownDate) setView({ year: shownDate.year, page: pageOf(calendar.system, shownDate.year, shownDate.segmentIndex) });
    setDay(null);
    setDraft(null);
  }

  function goToday() {
    if (day !== null) setDay(todayStart);
    else setView({ year: today.year, page: todayPage });
    setDraft(null);
  }

  function save(next: ReminderDraft) {
    socket?.emit('reminder:save', next);
    setDraft(null);
  }

  /** A dragged reminder to its new time — shown at once, then saved (the server's list replaces it). */
  function move(r: Reminder, at: number) {
    if (at < 0 || at === r.at) return;
    setReminders(list => list.map(x => x.id === r.id ? { ...x, at } : x));
    socket?.emit('reminder:save', { ...r, at });
  }

  function remove(id: string) {
    socket?.emit('reminder:delete', { id });
    setDraft(null);
  }

  const atToday = day !== null ? day === todayStart : view.year === today.year && view.page === todayPage;
  const unitLabel = day !== null ? 'day' : 'month';

  return (
    <>
      <div className="journal-scrim">
        <div className="journal-panel calendar-panel">
          <div className="journal-header">
            <h2 className="journal-title">Calendar</h2>
            <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
          </div>
          <div className="calendar-today">
            <span className="calendar-today-date">{todayWeekday && `${todayWeekday}, `}{formatCalendarDate(calendar, worldTimeSecs)}</span>
            {todayHoliday && <span className="calendar-today-holiday">{todayHoliday}</span>}
            <span className="calendar-today-time">{formatClockTime(worldTimeSecs)}</span>
            <span className="calendar-weather">
              <span className="calendar-weather-icon" aria-hidden>{skyIcon}</span>
              {describeSky(sky, night)}
              <Tooltip
                className="calendar-temp"
                placement="below"
                tabIndex={0}
                text={`Today's high and low\nHigh ${formatTemp(sky.highC, unit)}\nLow ${formatTemp(sky.lowC, unit)}`}
                aria-label={`${formatTemp(sky.tempC, unit)} — today's high ${formatTemp(sky.highC, unit)}, low ${formatTemp(sky.lowC, unit)}`}
              >{formatTemp(sky.tempC, unit)}</Tooltip>
            </span>
          </div>

          <div className="calendar-body">
            <aside className="calendar-side">
              <div className={`calendar-season calendar-season--${season.toLowerCase()}`}>
                {artUrl && (
                  <button type="button" className="calendar-season-zoom" onClick={() => setArtOpen(true)} aria-label={`Enlarge ${month.name} artwork`}>
                    <img className="calendar-season-art" src={artUrl} alt="" />
                  </button>
                )}
                <span className="calendar-season-label">Season</span>
                <span className="calendar-season-name">{season}</span>
              </div>
            </aside>

            <section className="calendar-month">
              <div className="calendar-month-heading">
                <div className="calendar-view-toggle" role="group" aria-label="Calendar view">
                  <Button size="sm" variant={day === null ? 'fill' : 'outline'} aria-pressed={day === null} onClick={showMonth}>Month</Button>
                  <Button size="sm" variant={day !== null ? 'fill' : 'outline'} aria-pressed={day !== null} onClick={() => setDay(day ?? todayStart)}>Day</Button>
                </div>
                {shownDate ? (
                  <h3 className="calendar-month-name">
                    {weekdayOf(calendar.system, shownDate) && `${weekdayOf(calendar.system, shownDate)}, `}{formatCalendarDate(calendar, day!)}
                  </h3>
                ) : (
                  <>
                    <h3 className="calendar-month-name">{month.name} <span className="calendar-month-year">{view.year} {era}</span></h3>
                    {month.alias && <span className="calendar-month-alias">{month.alias}</span>}
                  </>
                )}
              </div>

              {day === null ? (
                <CalendarMonthView calendar={calendar} year={view.year} month={month} segmentIndex={segmentIndex} festivals={festivals}
                  today={today} reminders={reminders} learned={learned} onPick={setDraft} onMove={move} onPickDay={d => { setDay(d); setDraft(null); }} />
              ) : (
                <CalendarDayView calendar={calendar} dayStart={day} worldTimeSecs={worldTimeSecs} reminders={reminders} learned={learned} onPick={setDraft} onMove={move} />
              )}

              <div className="calendar-month-nav">
                {day !== null && (
                  <Button variant="outline" className="calendar-new-reminder"
                    onClick={() => setDraft({ title: '', at: day + (day === todayStart ? Math.ceil((worldTimeSecs - day) / 3600) % 24 : 9) * 3600, beforeSecs: 0, repeat: 'none' })}>
                    + Reminder
                  </Button>
                )}
                <Button variant="outline" onClick={goToday} disabled={atToday}>Today</Button>
                <Button onClick={() => turn(-1)} aria-label={`Previous ${unitLabel}`}>‹ Previous</Button>
                <Button onClick={() => turn(1)} aria-label={`Next ${unitLabel}`}>Next ›</Button>
              </div>
            </section>
          </div>
        </div>
      </div>
      {artOpen && artUrl && (
        <div className="calendar-art-scrim" onClick={() => setArtOpen(false)}>
          <img className="calendar-art-full" src={artUrl} alt={`${month.name} artwork`} onClick={e => e.stopPropagation()} />
          <Button variant="outline" color="secondary" className="sheet-close calendar-art-close" onClick={() => setArtOpen(false)} aria-label="Close artwork">×</Button>
        </div>
      )}
      {draft && <ReminderForm key={draft.id ?? draft.at} draft={draft} onSave={save} onDelete={remove} onCancel={cancelDraft} />}
      {toastStack}
    </>
  );
}
