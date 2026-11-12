// Date helpers for every package (api, payments, web, client). Built on the platform's own Intl API
// and plain millisecond arithmetic — no date library.

/** Anything we store or receive a moment as: a Date, an ISO string, or epoch milliseconds. */
export type DateInput = Date | string | number;

const toDate = (value: DateInput): Date => (value instanceof Date ? value : new Date(value));

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

export function addSeconds(date: DateInput, seconds: number): Date {
  return new Date(toDate(date).getTime() + seconds * SECOND_MS);
}

export function addMinutes(date: DateInput, minutes: number): Date {
  return new Date(toDate(date).getTime() + minutes * MINUTE_MS);
}

/**
 * Exact 24-hour days, not calendar days: "14 days after payment" is then one fixed instant for
 * everyone, whatever their time zone, and a daylight-saving change can't shorten or stretch it.
 */
export function addDays(date: DateInput, days: number): Date {
  return new Date(toDate(date).getTime() + days * DAY_MS);
}

/**
 * Calendar months, as a monthly subscription counts them: 12 Nov + 1 = 12 Dec. When the target month
 * is shorter, the last day of that month is used (31 Jan + 1 = 28 or 29 Feb), never spilling into
 * the month after. Works in UTC so the answer doesn't depend on the server's time zone.
 */
export function addMonths(date: DateInput, months: number): Date {
  const from = toDate(date);
  const result = new Date(from.getTime());
  result.setUTCDate(1);
  result.setUTCMonth(from.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return result;
}

/** Is `date` strictly later than `than`? */
export function isAfter(date: DateInput, than: DateInput): boolean {
  return toDate(date).getTime() > toDate(than).getTime();
}

/** Whole seconds from `earlier` to `later` (negative if `later` is actually earlier), fractions dropped. */
export function secondsBetween(later: DateInput, earlier: DateInput): number {
  return Math.trunc((toDate(later).getTime() - toDate(earlier).getTime()) / SECOND_MS);
}

// Formatters are built once — creating an Intl formatter is the expensive part.
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** "12 Nov 2026", in the viewer's time zone. */
export function formatDate(date: DateInput): string {
  return DATE.format(toDate(date));
}

/** "12 Nov 2026, 16:30" (24-hour), in the viewer's time zone. */
export function formatDateTime(date: DateInput): string {
  return DATE_TIME.format(toDate(date));
}

const unitFormat = (unit: "hour" | "minute" | "second") => new Intl.NumberFormat("en", { style: "unit", unit, unitDisplay: "long" });
const HOURS = unitFormat("hour");
const MINUTES = unitFormat("minute");
const SECONDS = unitFormat("second");

/**
 * A rough length of time, to the precision a person cares about: "1 hour 5 minutes", "1 hour",
 * "3 minutes", "45 seconds". Under a minute shows seconds; under an hour, whole minutes; above,
 * hours and minutes. Never less than "1 second".
 */
export function formatDuration(totalSeconds: number): string {
  const secs = Math.max(Math.floor(totalSeconds), 1);
  if (secs < 60) return SECONDS.format(secs);
  if (secs < 3600) return MINUTES.format(Math.floor(secs / 60));
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  return minutes ? `${HOURS.format(hours)} ${MINUTES.format(minutes)}` : HOURS.format(hours);
}
