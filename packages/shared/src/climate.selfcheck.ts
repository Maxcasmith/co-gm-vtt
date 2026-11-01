// Runnable check for the campaign climate: `tsx src/climate.selfcheck.ts` from packages/shared.
import type { CalendarStart } from './calendar.ts';
import { calendarDate } from './calendar.ts';
import { skyAt, skyWith, SNOW_AT_C, type SkyState } from './climate.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }
const DAY = 86400, BLOCK = 3 * 3600;
const calendar: CalendarStart = { system: 'harptos', year: 1491, dayOfYear: 0 };
const YEARS = 3;

// Neighbouring skies only — never clear straight into precipitation, never a downpour straight out of overcast.
const NEXT: Record<SkyState, SkyState[]> = {
  clear: ['clear', 'cloudy', 'fog'], cloudy: ['cloudy', 'clear', 'light', 'fog'], fog: ['fog', 'clear', 'cloudy'],
  light: ['light', 'cloudy', 'heavy'], heavy: ['heavy', 'light'],
};
for (const seed of ['alpha', 'beta', 'gamma']) {
  let last: SkyState | null = null;
  const wetBySeason: Record<string, [number, number]> = {};
  const byHour = { 5: 0, 15: 0 };
  const monthMean: Record<string, number[]> = {};
  let prevTemp: number | null = null;
  for (let t = 0; t < YEARS * 365 * DAY; t += 600) {
    const sky = skyAt(seed, calendar, t);
    if (t % BLOCK === 0) {
      if (last) check(NEXT[last].includes(sky.state), `${seed}: ${last} → ${sky.state} at ${t}`);
      last = sky.state;
      const season = calendarDate(calendar, t).segment.season;
      const tally = wetBySeason[season] ??= [0, 0];
      tally[0] += sky.state === 'light' || sky.state === 'heavy' ? 1 : 0;
      tally[1]++;
    }
    check(!sky.snow || sky.tempC <= SNOW_AT_C, `${seed}: snow at ${sky.tempC.toFixed(1)}°C`);
    check(sky.snow || sky.tempC > SNOW_AT_C || (sky.state !== 'light' && sky.state !== 'heavy'), `${seed}: rain at ${sky.tempC.toFixed(1)}°C`);
    if (prevTemp !== null) check(Math.abs(sky.tempC - prevTemp) < 0.6, `${seed}: temperature jumped ${prevTemp.toFixed(1)} → ${sky.tempC.toFixed(1)} at ${t}`);
    prevTemp = sky.tempC;
    const h = (t % DAY) / 3600;
    if (h === 5) byHour[5] += sky.tempC;
    if (h === 15) byHour[15] += sky.tempC;
    if (h === 12) (monthMean[calendarDate(calendar, t).segment.name] ??= []).push(sky.tempC);
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  check(byHour[15] > byHour[5], `${seed}: afternoons warmer than dawns`);
  check(Math.abs(skyAt(seed, calendar, 10 * DAY + 7.5 * 3600).tempC - skyAt(seed, calendar, 10 * DAY).lowC) < 0.01, `${seed}: a Hammer day bottoms out at 07:30`);
  check(Math.abs(skyAt(seed, calendar, 190 * DAY + 16 * 3600).tempC - skyAt(seed, calendar, 190 * DAY).highC) < 0.01, `${seed}: a midsummer day peaks at 16:00`);
  check(avg(monthMean.Flamerule!) - avg(monthMean.Hammer!) > 8, `${seed}: Flamerule ${avg(monthMean.Flamerule!).toFixed(1)} vs Hammer ${avg(monthMean.Hammer!).toFixed(1)}`);
  const share = (s: string) => wetBySeason[s]![0] / wetBySeason[s]![1];
  check(share('Summer') < share('Winter'), `${seed}: summer drier than winter (${share('Summer').toFixed(2)} vs ${share('Winter').toFixed(2)})`);
  console.log(`${seed}: Hammer ${avg(monthMean.Hammer!).toFixed(1)}°C, Flamerule ${avg(monthMean.Flamerule!).toFixed(1)}°C, wet share winter ${share('Winter').toFixed(2)} / summer ${share('Summer').toFixed(2)}`);
}

check(JSON.stringify(skyAt('alpha', calendar, 1234567)) === JSON.stringify(skyAt('alpha', calendar, 1234567)), 'same moment, same sky');
check(JSON.stringify(skyAt('alpha', { ...calendar }, 50 * DAY)) === JSON.stringify(skyAt('alpha', calendar, 50 * DAY)), 'a jump lands where walking would');
// Latitude: a polar hex is colder than the base climate, an equatorial one hotter; heat 0.5 is the base.
const at = (heat?: number) => skyAt('alpha', calendar, 100 * DAY + 12 * 3600, heat).tempC;
check(Math.abs(at(0.5) - at()) < 1e-9 && at(0) < at() - 15 && at(1) > at() + 15, `latitude shifts temperature (${at(0).toFixed(1)} / ${at().toFixed(1)} / ${at(1).toFixed(1)})`);
check(skyWith(skyAt('alpha', calendar, 0), { state: 'heavy', snow: true }).vfx[0]?.kind === 'snow', 'forced snow draws snow');
console.log('climate selfcheck: ok');
