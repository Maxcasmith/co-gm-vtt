import { useEffect, useState } from 'react';
import type { CalendarSegment, CalendarStart, CalendarSystem, Sky, SkyState, TempUnit } from 'shared';
import { CALENDARS, calendarDate, describeSky, formatCalendarDate, formatClockTime, formatTemp, holidayOn, timeOfDay, weekdayOf, yearSegments } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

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
}

const SKY_ICONS: Record<SkyState, string> = { clear: '☀', cloudy: '☁', fog: '≋', light: '☂', heavy: '☂' };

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

export default function CalendarOverlay({ open, onClose, calendar, worldTimeSecs, sky, unit, theme }: Props) {
  const today = calendarDate(calendar, worldTimeSecs);
  const todayPage = monthPages(calendar.system, today.year).filter(p => p.segmentIndex <= today.segmentIndex).length - 1;
  const [view, setView] = useState({ year: today.year, page: todayPage });

  useEffect(() => {
    if (!open) return;
    setView({ year: today.year, page: todayPage });
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const { weekLength, weekdays, era } = CALENDARS[calendar.system];
  const todayWeekday = weekdayOf(calendar.system, today);
  const todayHoliday = today.segment.festival ? undefined : holidayOn(calendar.system, today.segment.name, today.day);
  const night = timeOfDay(worldTimeSecs) === 'night';
  const skyIcon = sky.state === 'clear' && night ? '☾' : sky.snow ? '❄' : SKY_ICONS[sky.state];
  const pages = monthPages(calendar.system, view.year);
  const { month, segmentIndex, festivals } = pages[view.page]!;
  const isTodaySegment = (i: number) => view.year === today.year && i === today.segmentIndex;

  function turn(by: 1 | -1) {
    setView(({ year, page }) => {
      const next = page + by;
      if (next < 0) return { year: year - 1, page: monthPages(calendar.system, year - 1).length - 1 };
      if (next >= monthPages(calendar.system, year).length) return { year: year + 1, page: 0 };
      return { year, page: next };
    });
  }

  return (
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
              text={`Today's high ${formatTemp(sky.highC, unit)}\nToday's low ${formatTemp(sky.lowC, unit)}`}
              aria-label={`${formatTemp(sky.tempC, unit)} — today's high ${formatTemp(sky.highC, unit)}, low ${formatTemp(sky.lowC, unit)}`}
            >{formatTemp(sky.tempC, unit)}</Tooltip>
          </span>
        </div>

        <div className="calendar-body">
          <aside className="calendar-side">
            <div className={`calendar-season calendar-season--${month.season.toLowerCase()}`}>
              {theme && <img className="calendar-season-art" src={`http://${window.location.hostname}:3001/api/calendar-themes/${theme}/${String(view.page + 1).padStart(2, '0')}.jpg`} alt="" />}
              <span className="calendar-season-label">Season</span>
              <span className="calendar-season-name">{month.season}</span>
            </div>
          </aside>

          <section className="calendar-month">
            <div className="calendar-month-heading">
              <h3 className="calendar-month-name">{month.name} <span className="calendar-month-year">{view.year} {era}</span></h3>
              {month.alias && <span className="calendar-month-alias">{month.alias}</span>}
            </div>

            <div className={`calendar-grid calendar-grid--week-${weekLength}${weekdays ? ' calendar-grid--named' : ''}`}>
              {weekdays?.map(name => <span key={name} className="calendar-weekday">{name}</span>)}
              {Array.from({ length: month.days }, (_, d) => {
                const holiday = holidayOn(calendar.system, month.name, d + 1);
                return (
                  <div key={d} className={`calendar-day${isTodaySegment(segmentIndex) && d + 1 === today.day ? ' calendar-day--today' : ''}${holiday ? ' calendar-day--holiday' : ''}`}>
                    <span className="calendar-day-num">{d + 1}</span>
                    {holiday && <span className="calendar-day-holiday">{holiday}</span>}
                  </div>
                );
              })}
            </div>

            {festivals.map(f => (
              <div key={f.segment.name} className={`calendar-festival${isTodaySegment(f.segmentIndex) ? ' calendar-day--today' : ''}`}>
                <span className="calendar-day-num">{f.segment.name}</span>
              </div>
            ))}

            <div className="calendar-month-nav">
              <Button variant="outline" onClick={() => setView({ year: today.year, page: todayPage })} disabled={view.year === today.year && view.page === todayPage}>Today</Button>
              <Button onClick={() => turn(-1)} aria-label="Previous month">‹ Previous</Button>
              <Button onClick={() => turn(1)} aria-label="Next month">Next ›</Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
