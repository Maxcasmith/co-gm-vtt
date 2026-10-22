// Runnable check for the calendar date math: `tsx src/calendar.selfcheck.ts` from packages/shared.
import { calendarDate, convertCalendar, formatCalendarDate, holidayOn, randomCalendarStart, weekdayOf } from './calendar.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }
const DAY = 86400;
const at = (year: number, dayOfYear: number, days: number, secs = 0) => formatCalendarDate({ system: 'harptos', year, dayOfYear }, days * DAY + secs);

check(at(1491, 0, 0) === '1 Hammer, 1491 DR', 'day 0 is 1 Hammer');
check(at(1491, 0, 0, DAY - 1) === '1 Hammer, 1491 DR', 'still the same day at 23:59:59');
check(at(1491, 0, 1) === '2 Hammer, 1491 DR', 'midnight turns the day');
check(at(1491, 0, 30) === 'Midwinter, 1491 DR', 'Midwinter follows Hammer');
check(at(1491, 0, 31) === '1 Alturiak, 1491 DR', 'Alturiak follows Midwinter');
// Hammer, Midwinter, Alturiak, Ches, Tarsakh, Greengrass, Mirtul, Kythorn, Flamerule = 30·7 + 2 = 212
check(at(1491, 212, 0) === 'Midsummer, 1491 DR', 'Midsummer after Flamerule');
check(at(1491, 213, 0) === '1 Eleasis, 1491 DR', 'no Shieldmeet in a common year');
check(at(1492, 213, 0) === 'Shieldmeet, 1492 DR', 'Shieldmeet in a leap year');
check(at(1492, 214, 0) === '1 Eleasis, 1492 DR', 'Eleasis after Shieldmeet');
check(at(1491, 273, 0) === 'Highharvestide, 1491 DR', 'Highharvestide after Eleint');
check(at(1491, 334, 0) === 'Feast of the Moon, 1491 DR', 'Feast of the Moon after Uktar');
check(at(1491, 364, 0) === '30 Nightal, 1491 DR', 'last day of a common year');
check(at(1491, 364, 1) === '1 Hammer, 1492 DR', 'year rolls over');
check(at(1492, 365, 0) === '30 Nightal, 1492 DR', 'a leap year has 366 days');
check(calendarDate({ system: 'harptos', year: 1491, dayOfYear: 0 }, (365 + 366) * DAY).year === 1493, 'spans a leap year');

for (let i = 0; i < 200; i++) {
  const s = randomCalendarStart(Math.random, 'harptos');
  check(s.year >= 1485 && s.year <= 1495 && s.dayOfYear >= 0 && s.dayOfYear < 366, `start in range: ${JSON.stringify(s)}`);
  calendarDate(s, 0);
}
// Common Reckoning: 360 days, no leap year, weeks restart each month, holidays on ordinary days.
const common = (year: number, dayOfYear: number, days: number) => formatCalendarDate({ system: 'common', year, dayOfYear }, days * DAY);
check(common(500, 0, 0) === '1 Hollowfrost, 500 CR', 'day 0 is 1 Hollowfrost');
check(common(500, 0, 30) === '1 Thawmere, 500 CR', 'no festival days between months');
check(common(500, 359, 0) === '30 Longnight, 500 CR' && common(500, 359, 1) === '1 Hollowfrost, 501 CR', '360-day year');
check(common(504, 359, 1) === '1 Hollowfrost, 505 CR', 'no leap day');
const d = calendarDate({ system: 'common', year: 500, dayOfYear: 0 }, 37 * DAY); // 8 Thawmere
check(weekdayOf('common', d) === 'Hearthday', `8 Thawmere is a Hearthday: ${weekdayOf('common', d)}`);
check(weekdayOf('harptos', calendarDate({ system: 'harptos', year: 1491, dayOfYear: 30 }, 0)) === undefined, 'a festival day has no weekday');
check(holidayOn('common', 'Hollowfrost', 1) === 'Festival of First Light' && holidayOn('common', 'Hollowfrost', 2) === undefined, 'holiday lookup');
const s = randomCalendarStart(Math.random);
check(s.system === 'common' && s.year >= 480 && s.year <= 520, `new campaigns default to the Common Reckoning: ${JSON.stringify(s)}`);

// Switching calendars keeps the season.
const summer = { system: 'harptos' as const, year: 1490, dayOfYear: 200 };
const converted = convertCalendar(summer, 'common');
check(calendarDate(converted, 0).segment.season === 'Summer' && converted.year === 485, `still summer: ${JSON.stringify(converted)}`);
check(convertCalendar(converted, 'harptos').dayOfYear >= 199, 'and back');

console.log('calendar selfcheck: ok');
