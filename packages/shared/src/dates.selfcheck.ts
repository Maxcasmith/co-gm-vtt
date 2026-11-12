// Check the shared date helpers — `npx tsx src/dates.selfcheck.ts` from packages/shared.
import { addDays, addMinutes, addSeconds, formatDate, formatDateTime, formatDuration, isAfter, secondsBetween } from "./dates.ts";

const equal = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${String(a)} !== ${String(b)}`); };
const noon = "2026-11-12T12:00:00.000Z"; // midday UTC: the same calendar day in every time zone from UTC-11 to UTC+11

equal(addDays(noon, 14).toISOString(), "2026-11-26T12:00:00.000Z", "addDays adds whole 24h days");
equal(addDays("2026-03-28T12:00:00Z", 2).getTime() - new Date("2026-03-28T12:00:00Z").getTime(), 2 * 86_400_000, "addDays ignores daylight-saving changes");
equal(addMinutes(noon, 90).toISOString(), "2026-11-12T13:30:00.000Z", "addMinutes");
equal(addSeconds(new Date(noon), -30).toISOString(), "2026-11-12T11:59:30.000Z", "addSeconds (negative)");
equal(isAfter(addSeconds(noon, 1), noon), true, "a later moment is after");
equal(isAfter(noon, noon), false, "the same moment is not after itself");
equal(isAfter(Date.parse(noon) - 1, noon), false, "accepts epoch ms");
equal(secondsBetween(addSeconds(noon, 90.9), noon), 90, "secondsBetween drops fractions");
equal(secondsBetween(noon, addSeconds(noon, 5)), -5, "secondsBetween can be negative");

equal(formatDate(noon), "12 Nov 2026", "formatDate");
equal(formatDate(new Date(noon)), "12 Nov 2026", "formatDate from a Date");
equal(/^12 Nov 2026, \d{2}:00$/.test(formatDateTime(noon)), true, `formatDateTime shape: ${formatDateTime(noon)}`);

equal(formatDuration(0), "1 second", "never below one second");
equal(formatDuration(45), "45 seconds", "seconds");
equal(formatDuration(90), "1 minute", "minutes only under an hour");
equal(formatDuration(600), "10 minutes", "plural minutes");
equal(formatDuration(3600), "1 hour", "zero minutes left out");
equal(formatDuration(3900), "1 hour 5 minutes", "hours and minutes");
equal(formatDuration(7260), "2 hours 1 minute", "plural hours, singular minute");
console.log("dates selfcheck OK");
