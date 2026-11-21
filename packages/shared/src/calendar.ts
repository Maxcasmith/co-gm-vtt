/** In-world calendars. The clock (SessionManifest.worldTimeSecs) only counts seconds since Day 1 midnight; a campaign's
 * CalendarStart says which date Day 1 is, so the date rolls over with the clock at midnight and is never stored twice. */

export type CalendarSystem = 'common' | 'harptos';

/** What a new campaign uses — and one from before the calendar existed. */
export const DEFAULT_CALENDAR: CalendarSystem = 'common';

/** Which date the campaign's Day 1 is. dayOfYear is 0-based, festivals and leap days counted. */
export interface CalendarStart { system: CalendarSystem; year: number; dayOfYear: number }

/** A run of days in the year — a month, or a festival day that sits outside the months and weeks. */
export interface CalendarSegment { name: string; days: number; season: Season; alias?: string; festival?: boolean; leapOnly?: boolean }

export type Season = 'Winter' | 'Spring' | 'Summer' | 'Autumn';

/** A named day that falls on an ordinary day of a month (unlike a festival segment, which sits between months). */
export interface Holiday { month: string; day: number; name: string }

interface CalendarDef {
  /** What the settings page lists it as. */
  name: string;
  era: string;
  weekLength: number;
  /** One name per day of the week, if the calendar names them. Weeks restart with each month. */
  weekdays?: string[];
  holidays?: Holiday[];
  segments: CalendarSegment[];
  isLeap: (year: number) => boolean;
  /** Start years a new campaign rolls between, inclusive. */
  startYears: [number, number];
}

const month = (name: string, alias: string, season: Season): CalendarSegment => ({ name, alias, season, days: 30 });
const festival = (name: string, season: Season, leapOnly?: boolean): CalendarSegment => ({ name, season, days: 1, festival: true, ...(leapOnly ? { leapOnly } : {}) });

export const CALENDARS: Record<CalendarSystem, CalendarDef> = {
  // Our own, setting-neutral: twelve 30-day months of five 6-day weeks (so every month starts on Dawnsday), a
  // 360-day year with no leap day, and holidays on ordinary days. Years are the Common Reckoning.
  common: {
    name: 'Common Reckoning',
    era: 'CR',
    weekLength: 6,
    weekdays: ['Dawnsday', 'Hearthday', 'Marketday', 'Stoneday', 'Starday', 'Restday'],
    isLeap: () => false,
    startYears: [480, 520],
    segments: [
      month('Hollowfrost', 'The Hollow Cold', 'Winter'),
      month('Thawmere', 'The Breaking Ice', 'Winter'),
      month('Seedwake', 'The First Green', 'Spring'),
      month('Rainsong', 'The Wet Months', 'Spring'),
      month('Bloomtide', 'The Flowering', 'Spring'),
      month('Suncrest', 'The Long Light', 'Summer'),
      month('Emberheat', 'The High Heat', 'Summer'),
      month('Goldfield', 'The Ripening', 'Summer'),
      month('Reapsend', 'The Gathering', 'Autumn'),
      month('Leafturn', 'The Falling Leaves', 'Autumn'),
      month('Duskmere', 'The Closing Dark', 'Autumn'),
      month('Longnight', 'The Deep Dark', 'Winter'),
    ],
    holidays: [
      { month: 'Hollowfrost', day: 1, name: 'Festival of First Light' },
      { month: 'Thawmere', day: 14, name: 'Festival of the Thaw' },
      { month: 'Seedwake', day: 20, name: 'Festival of the Sowing' },
      { month: 'Bloomtide', day: 15, name: 'Festival of Blossoms' },
      { month: 'Suncrest', day: 21, name: 'Festival of the Long Day' },
      { month: 'Goldfield', day: 12, name: 'Festival of Lanterns' },
      { month: 'Reapsend', day: 22, name: 'Festival of the Harvest' },
      { month: 'Duskmere', day: 30, name: 'Festival of the Veil' },
      { month: 'Longnight', day: 21, name: 'Festival of the Long Night' },
    ],
  },
  // Forgotten Realms' Calendar of Harptos: twelve 30-day months of three tendays, five festival days between them,
  // and Shieldmeet after Midsummer every fourth year. Years are Dale Reckoning; 1485–1495 is the 5e-era Realms.
  // ponytail: a whole month takes the season its equinox/solstice opens (Ches 19, Kythorn 20, Eleint 21, Nightal 20) —
  // split at those days if the season ever needs to be exact.
  harptos: {
    name: 'Calendar of Harptos (Forgotten Realms)',
    era: 'DR',
    weekLength: 10,
    isLeap: year => year % 4 === 0,
    startYears: [1485, 1495],
    segments: [
      month('Hammer', 'Deepwinter', 'Winter'),
      festival('Midwinter', 'Winter'),
      month('Alturiak', 'The Claw of Winter', 'Winter'),
      month('Ches', 'The Claw of the Sunsets', 'Spring'),
      month('Tarsakh', 'The Claw of the Storms', 'Spring'),
      festival('Greengrass', 'Spring'),
      month('Mirtul', 'The Melting', 'Spring'),
      month('Kythorn', 'The Time of Flowers', 'Summer'),
      month('Flamerule', 'Summertide', 'Summer'),
      festival('Midsummer', 'Summer'),
      festival('Shieldmeet', 'Summer', true),
      month('Eleasis', 'Highsun', 'Summer'),
      month('Eleint', 'The Fading', 'Autumn'),
      festival('Highharvestide', 'Autumn'),
      month('Marpenoth', 'Leaffall', 'Autumn'),
      month('Uktar', 'The Rotting', 'Autumn'),
      festival('Feast of the Moon', 'Autumn'),
      month('Nightal', 'The Drawing Down', 'Winter'),
    ],
  },
};

/** The year's segments in order, the leap day only in a leap year. */
export function yearSegments(system: CalendarSystem, year: number): CalendarSegment[] {
  const cal = CALENDARS[system];
  return cal.segments.filter(s => !s.leapOnly || cal.isLeap(year));
}

const yearLength = (system: CalendarSystem, year: number) => yearSegments(system, year).reduce((n, s) => n + s.days, 0);

export interface CalendarDate {
  year: number;
  /** Index into yearSegments(system, year). */
  segmentIndex: number;
  segment: CalendarSegment;
  /** 1-based day within the segment. */
  day: number;
  /** 0-based day within the year, and how many days the year has — where in the year this is (climate.ts). */
  dayOfYear: number;
  yearLength: number;
}

/** The date at a clock reading. */
export function calendarDate(start: CalendarStart, worldTimeSecs: number): CalendarDate {
  let year = start.year;
  let d = start.dayOfYear + Math.floor(worldTimeSecs / 86400);
  // ponytail: walks a year at a time — fine for campaigns that span decades, not millennia.
  while (d < 0) { year--; d += yearLength(start.system, year); }
  while (d >= yearLength(start.system, year)) { d -= yearLength(start.system, year); year++; }
  const dayOfYear = d;
  const segments = yearSegments(start.system, year);
  let segmentIndex = 0;
  while (d >= segments[segmentIndex]!.days) { d -= segments[segmentIndex]!.days; segmentIndex++; }
  return { year, segmentIndex, segment: segments[segmentIndex]!, day: d + 1, dayOfYear, yearLength: yearLength(start.system, year) };
}

/** The clock reading at midnight starting a date — calendarDate the other way round. Negative before Day 1. */
export function dayStartSecs(start: CalendarStart, year: number, segmentIndex: number, day: number): number {
  let days = -start.dayOfYear;
  for (let y = start.year; y < year; y++) days += yearLength(start.system, y);
  for (let y = year; y < start.year; y++) days -= yearLength(start.system, y);
  const segments = yearSegments(start.system, year);
  for (let i = 0; i < segmentIndex; i++) days += segments[i]!.days;
  return (days + day - 1) * 86400;
}

/** The weekday's name, if the calendar names them — none on a festival segment. */
export function weekdayOf(system: CalendarSystem, date: CalendarDate): string | undefined {
  return date.segment.festival ? undefined : CALENDARS[system].weekdays?.[(date.day - 1) % CALENDARS[system].weekLength];
}

/** The holiday on a month's day, if any. */
export function holidayOn(system: CalendarSystem, month: string, day: number): string | undefined {
  return CALENDARS[system].holidays?.find(h => h.month === month && h.day === day)?.name;
}

/** "14 Kythorn, 1492 DR", or "Midsummer, 1492 DR" on a festival day. */
export function formatCalendarDate(start: CalendarStart, worldTimeSecs: number): string {
  const { year, segment, day } = calendarDate(start, worldTimeSecs);
  return `${segment.festival ? segment.name : `${day} ${segment.name}`}, ${year} ${CALENDARS[start.system].era}`;
}

/** A random start date for a new campaign. */
export function randomCalendarStart(rand: () => number, system: CalendarSystem = DEFAULT_CALENDAR): CalendarStart {
  const [min, max] = CALENDARS[system].startYears;
  const year = min + Math.floor(rand() * (max - min + 1));
  return { system, year, dayOfYear: Math.floor(rand() * yearLength(system, year)) };
}

/** The same Day 1 on another calendar: as far through the year (so the season holds) and as many years into its start
 * range. Elapsed days don't change, so today moves with it. */
export function convertCalendar(start: CalendarStart, to: CalendarSystem): CalendarStart {
  if (start.system === to) return start;
  const from = CALENDARS[start.system], target = CALENDARS[to];
  const year = target.startYears[0] + (start.year - from.startYears[0]);
  const fraction = start.dayOfYear / yearLength(start.system, start.year);
  return { system: to, year, dayOfYear: Math.min(yearLength(to, year) - 1, Math.floor(fraction * yearLength(to, year))) };
}
