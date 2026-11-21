// Runnable check for reminder dates: `tsx src/reminders.selfcheck.ts` from packages/shared.
import type { CalendarStart } from './calendar.ts';
import { calendarDate, dayStartSecs } from './calendar.ts';
import type { Reminder } from './reminders.ts';
import { dueReminders, learnedEventTimes, reminderTimes } from './reminders.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }
const DAY = 86400;
const common: CalendarStart = { system: 'common', year: 500, dayOfYear: 40 };
const harptos: CalendarStart = { system: 'harptos', year: 1491, dayOfYear: 200 };
const rem = (at: number, repeat: Reminder['repeat'], beforeSecs = 0): Reminder => ({ id: 'r', title: 't', at, beforeSecs, repeat });

// dayStartSecs is calendarDate the other way round, across year ends and leap years.
for (const start of [common, harptos]) {
  for (let t = -2000 * DAY; t < 3000 * DAY; t += 37 * DAY) {
    const d = calendarDate(start, t + 5000);
    check(dayStartSecs(start, d.year, d.segmentIndex, d.day) === t, `${start.system} round trip at day ${t / DAY}`);
  }
}

// Once: only in range.
check(reminderTimes(common, rem(10 * DAY, 'none'), 0, 20 * DAY).length === 1, 'once in range');
check(reminderTimes(common, rem(10 * DAY, 'none'), 11 * DAY, 20 * DAY).length === 0, 'once out of range');

// Weekly keeps the calendar's week: 6 days on the Common Reckoning, a tenday in Harptos.
check(reminderTimes(common, rem(DAY, 'weekly'), 0, 20 * DAY).join() === [1, 7, 13, 19].map(d => d * DAY).join(), 'common week');
check(reminderTimes(harptos, rem(DAY, 'weekly'), 0, 25 * DAY).join() === [1, 11, 21].map(d => d * DAY).join(), 'harptos tenday');

// Monthly: same day number and time each month; Harptos festival days skipped.
const at = dayStartSecs(harptos, 1492, 0, 30) + 3600;
const monthly = reminderTimes(harptos, rem(at, 'monthly'), 0, at + 400 * DAY);
check(monthly.length > 12 && monthly.every(t => { const d = calendarDate(harptos, t); return d.day === 30 && !d.segment.festival && t % DAY === 3600; }), 'harptos monthly on the 30th');

// Yearly: same month and day.
const yearly = reminderTimes(common, rem(5 * DAY + 7200, 'yearly'), 0, 1200 * DAY);
const d0 = calendarDate(common, 5 * DAY);
check(yearly.length === 4 && yearly.every(t => { const d = calendarDate(common, t); return d.segment.name === d0.segment.name && d.day === d0.day; }), 'yearly same day');

// Due: the ping (an hour ahead) falls in (prev, now], once per crossing.
const r = rem(10 * DAY, 'daily', 3600);
check(dueReminders(common, [r], 10 * DAY - 7200, 10 * DAY - 3600).length === 1, 'ping lands on now');
check(dueReminders(common, [r], 10 * DAY - 3600, 10 * DAY).length === 0, 'already pinged');
check(dueReminders(common, [r], 11 * DAY - 3601, 11 * DAY - 3600).length === 1, 'next day pings again');
check(dueReminders(common, [r], 0, 5 * DAY).length === 0, 'before first occurrence');

console.log('reminders selfcheck ok');

// Learned events: a once one on its start; a live daily one every day from it; a done daily one only on its start.
const ev = { id: 'e', told: 'x', from: 3 * DAY + 3600, to: 3 * DAY + 7200, repeat: 'daily' as const, done: false };
check(learnedEventTimes(ev, 0, 6 * DAY).length === 3, 'daily learned event repeats');
check(learnedEventTimes({ ...ev, done: true }, 0, 6 * DAY).length === 1, 'done daily stops');
check(learnedEventTimes({ ...ev, repeat: 'once' }, 4 * DAY, 6 * DAY).length === 0, 'once out of range');
console.log('learned events selfcheck ok');
