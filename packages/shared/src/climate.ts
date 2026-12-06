/**
 * The campaign's sky and temperature, worked out from the clock — never stored. Everything is a pure function of the
 * campaign's seed (its id), its calendar start and worldTimeSecs, so a rest or a jump in the clock simply lands on the
 * weather of that moment, and the client and the server always agree.
 *
 * Weather moves in 3-hour blocks through neighbouring states only — clear ↔ cloudy ↔ light ↔ heavy, with fog off clear
 * and cloudy at night and dawn — so a sky drifts (rain, rain, rain, overcast) rather than flipping clear → downpour.
 * The season sets the odds that a change goes wetter or drier.
 *
 * Temperature follows a daily curve — coldest just before sunrise, warmest mid-afternoon, both hours set per month
 * (Climate.dailyCurve), eased into the next day's low. Each day's mean
 * steps up or down from yesterday's; the season sets the odds of which — the further below the season's normal, the
 * likelier a warmer day. Cloud and rain flatten the day's curve, clear skies widen it, and precipitation at or below
 * SNOW_AT_C falls as snow.
 */
import type { CalendarStart, Season } from "./calendar.ts";
import { calendarDate } from "./calendar.ts";
import type { EnvironmentVfx } from "./types/dungeon.ts";
import { ENV_VFX_DEFAULTS } from "./types/dungeon.ts";
import { seededRandom } from "./worldMap.ts";

/** light / heavy = precipitation; whether it's rain or snow is the temperature's call (Sky.snow). */
export type SkyState = "clear" | "cloudy" | "fog" | "light" | "heavy";
export type TempUnit = "C" | "F";

interface Climate {
  /** Daily mean °C over the year: midpoint, how far it swings either way, and the year fraction of the coldest day. */
  meanC: number;
  seasonalSwingC: number;
  coldestAt: number;
  /** Half the high–low range of a clear day, in deep winter and high summer. */
  dailySwingC: [number, number];
  /** Per twelfth of the year from its start: the hour the day is coldest (just before sunrise) and warmest. */
  dailyCurve: [lowHour: number, highHour: number][];
  /** Per season: the chance a change in the sky goes wetter (else drier), and the chance a calm night turns to fog. */
  wetness: Record<Season, number>;
  fogginess: Record<Season, number>;
}

// ponytail: one temperate climate (a Sword Coast city's) for the whole world — per-region climates are in the Laterbase.
const TEMPERATE: Climate = {
  meanC: 10.5,
  seasonalSwingC: 8.5,
  coldestAt: 0.05,
  dailySwingC: [3, 6],
  // Short winter days bottom out late and peak early; long summer ones bottom out at first light and peak late.
  dailyCurve: [[7.5, 14], [7, 14], [6, 14.5], [5.5, 15], [5, 15.5], [4.5, 16], [4.5, 16], [5, 15.5], [5.5, 15], [6, 14.5], [7, 14], [7.5, 14]],
  wetness: { Winter: 0.55, Spring: 0.55, Summer: 0.35, Autumn: 0.5 },
  fogginess: { Winter: 0.25, Spring: 0.15, Summer: 0.05, Autumn: 0.3 },
};

export const SNOW_AT_C = 1;
const BLOCK_SECS = 3 * 3600;
const BLOCKS_PER_DAY = 8;
/** Chance a block keeps the last one's sky. */
const STAY: Record<SkyState, number> = { clear: 0.85, cloudy: 0.7, fog: 0.55, light: 0.7, heavy: 0.6 };
const WETTER: Partial<Record<SkyState, SkyState>> = { clear: "cloudy", cloudy: "light", light: "heavy" };
const DRIER: Partial<Record<SkyState, SkyState>> = { cloudy: "clear", fog: "clear", light: "cloudy", heavy: "light" };
/** How much of the sun each sky shuts out — what flattens the day's temperature curve. */
const COVER: Record<SkyState, number> = { clear: 0, fog: 0.5, cloudy: 0.7, light: 0.9, heavy: 1 };

interface Day { meanC: number; highC: number; lowC: number; lowHour: number; highHour: number; wind: number }
interface Run { rng: () => number; days: Day[]; blocks: SkyState[] }

// ponytail: one run per campaign, kept for the process's life — a few numbers a day; evict if servers ever hold thousands.
const runs = new Map<string, Run>();

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** 0 at the coldest day of the year, 1 at the warmest. */
const warmth = (c: Climate, yearFraction: number) => (1 - Math.cos(2 * Math.PI * (yearFraction - c.coldestAt))) / 2;
/** Fog forms only in the blocks from 21:00 to 09:00. */
const foggyBlock = (b: number) => b <= 2 || b === BLOCKS_PER_DAY - 1;

function nextSky(state: SkyState, block: number, season: Season, c: Climate, rng: () => number): SkyState {
  const wet = c.wetness[season];
  if (state === "fog" && !foggyBlock(block)) return rng() < wet ? "cloudy" : "clear"; // the morning burns it off
  if (rng() < STAY[state]) return state;
  if ((state === "clear" || state === "cloudy") && foggyBlock(block) && rng() < c.fogginess[season]) return "fog";
  return (rng() < wet ? WETTER[state] : DRIER[state]) ?? state;
}

function runFor(seed: string, calendar: CalendarStart): Run {
  const key = `${seed}|${calendar.system}|${calendar.year}|${calendar.dayOfYear}`;
  let run = runs.get(key);
  // Draws are seeded on the campaign alone, so switching its calendar (convertCalendar) keeps much the same weather.
  if (!run) runs.set(key, run = { rng: seededRandom(`${seed}:climate`), days: [], blocks: [] });
  return run;
}

/** Steps the run forward, a day at a time, until it holds day n. */
function extend(run: Run, calendar: CalendarStart, n: number, c: Climate): void {
  const { rng, days, blocks } = run;
  while (days.length <= n) {
    const d = days.length;
    const date = calendarDate(calendar, d * 86400);
    const season = date.segment.season;
    const w = warmth(c, date.dayOfYear / date.yearLength);
    const normal = c.meanC + c.seasonalSwingC * (2 * w - 1);
    const prev = days[d - 1];
    let meanC: number;
    if (!prev) meanC = normal + (rng() - 0.5) * 4;
    else {
      const pWarmer = clamp(0.5 + 0.12 * (normal - prev.meanC), 0.15, 0.85);
      const step = 0.3 + rng() * 1.7;
      meanC = prev.meanC + (rng() < pWarmer ? step : -step);
    }
    for (let b = 0; b < BLOCKS_PER_DAY; b++) {
      const last = blocks.at(-1);
      if (last) { blocks.push(nextSky(last, b, season, c, rng)); continue; }
      const r = rng(), wet = c.wetness[season];
      blocks.push(r < wet * 0.4 ? "light" : r < wet * 0.4 + 0.3 ? "cloudy" : "clear");
    }
    const cover = blocks.slice(-BLOCKS_PER_DAY).reduce((s, b) => s + COVER[b], 0) / BLOCKS_PER_DAY;
    const swing = (c.dailySwingC[0] + (c.dailySwingC[1] - c.dailySwingC[0]) * w) * (1 - 0.6 * cover);
    const [lowHour, highHour] = c.dailyCurve[Math.min(11, Math.floor((date.dayOfYear / date.yearLength) * 12))]!;
    days.push({ meanC, highC: meanC + swing, lowC: meanC - swing, lowHour, highHour, wind: rng() * 60 - 30 });
  }
}

const ease = (a: number, b: number, p: number) => a + (b - a) * (1 - Math.cos(Math.PI * p)) / 2;

export interface Sky {
  state: SkyState;
  /** Precipitation falling as snow — the air at or below SNOW_AT_C. */
  snow: boolean;
  tempC: number;
  /** Today's high and low (at the month's dailyCurve hours). */
  highC: number;
  lowC: number;
  /** What to draw over anything open to the sky. */
  vfx: EnvironmentVfx[];
}

/** °C added per unit of landmass warmth away from the temperate middle (heat 0.5): the poles about 18°C
 * colder than the base climate, the equatorial lowlands about 18°C hotter. */
const HEAT_SWING_C = 36;

/** A world's temperature range (the co-GM's world controls, docs/CO-GM.md chunk 4a): the yearly mean °C of its
 * coldest land (heat 0) and its warmest (heat 1). */
export interface WorldClimate { coldC: number; hotC: number }
/** The range every world had before it could be set: the temperate climate, swung HEAT_SWING_C across the land. */
export const DEFAULT_CLIMATE: WorldClimate = { coldC: TEMPERATE.meanC - HEAT_SWING_C / 2, hotC: TEMPERATE.meanC + HEAT_SWING_C / 2 };
/** Land warmth `raw` (0–1) re-read through a world's range, as the heat skyAt and the snow line take. Unset: unchanged. */
export const climateHeat = (raw: number, climate?: WorldClimate | undefined): number =>
  !climate ? raw : (climate.coldC + raw * (climate.hotC - climate.coldC) - TEMPERATE.meanC) / HEAT_SWING_C + 0.5;

/** The sky over a campaign at a clock reading. `heat` (the landmass's 0–1 warmth where the party is)
 * shifts the temperature for latitude and height; without it, the base temperate climate. */
export function skyAt(seed: string, calendar: CalendarStart, worldTimeSecs: number, heat?: number): Sky {
  const c = TEMPERATE;
  const run = runFor(seed, calendar);
  const n = Math.floor(worldTimeSecs / 86400);
  extend(run, calendar, n + 1, c);
  const today = run.days[n]!, yesterday = run.days[n - 1] ?? today, tomorrow = run.days[n + 1]!;
  const h = (worldTimeSecs % 86400) / 3600;
  // Each stretch runs between the same two points the neighbouring day's does, so midnight never jumps.
  const shift = heat === undefined ? 0 : (heat - 0.5) * HEAT_SWING_C;
  const tempC = shift + (h < today.lowHour ? ease(yesterday.highC, today.lowC, (h + 24 - yesterday.highHour) / (today.lowHour + 24 - yesterday.highHour))
    : h < today.highHour ? ease(today.lowC, today.highC, (h - today.lowHour) / (today.highHour - today.lowHour))
    : ease(today.highC, tomorrow.lowC, (h - today.highHour) / (tomorrow.lowHour + 24 - today.highHour)));
  const state = run.blocks[Math.floor(worldTimeSecs / BLOCK_SECS)]!;
  const snow = (state === "light" || state === "heavy") && tempC <= SNOW_AT_C;
  return { state, snow, tempC, highC: today.highC + shift, lowC: today.lowC + shift, vfx: skyVfx(state, snow, today.wind) };
}

/** The same sky with its state, temperature and/or rain-or-snow swapped (dev preview) — the drawn weather
 * follows, with the wind dead calm. Snow follows the temperature unless `snow` forces it. */
export function skyWith(sky: Sky, { state = sky.state, tempC = sky.tempC, snow: forceSnow }: { state?: SkyState | undefined; tempC?: number | undefined; snow?: boolean | undefined }): Sky {
  const snow = (state === "light" || state === "heavy") && (forceSnow ?? tempC <= SNOW_AT_C);
  return { ...sky, state, tempC, snow, vfx: skyVfx(state, snow, 0) };
}

function skyVfx(state: SkyState, snow: boolean, wind: number): EnvironmentVfx[] {
  if (state === "fog") return [{ kind: "fog", ...ENV_VFX_DEFAULTS.fog, intensity: 0.55 }];
  if (state !== "light" && state !== "heavy") return [];
  const kind = snow ? "snow" : "rain";
  const d = ENV_VFX_DEFAULTS[kind];
  const heavy = state === "heavy";
  return [{ kind, ...d, intensity: heavy ? 0.8 : 0.3, speed: clamp(d.speed + (heavy ? 0.15 : 0), 0, 1), direction: (d.direction + wind + 360) % 360 }];
}

/** "Light rain", "Heavy snow", "Fog", "Overcast", "Clear" / "Clear night". */
export function describeSky(sky: Sky, night: boolean): string {
  switch (sky.state) {
    case "light": return sky.snow ? "Light snow" : "Light rain";
    case "heavy": return sky.snow ? "Heavy snow" : "Heavy rain";
    case "fog": return "Fog";
    case "cloudy": return "Overcast";
    case "clear": return night ? "Clear night" : "Clear";
  }
}

/** "8°C" / "46°F". */
export function formatTemp(c: number, unit: TempUnit): string {
  return unit === "F" ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
}

/** The sky as one prompt line: "Light rain, 8°C / 46°F (cold) — today 4–11°C". */
export function skyLine(sky: Sky, night: boolean): string {
  return `${describeSky(sky, night)}, ${formatTemp(sky.tempC, "C")} / ${formatTemp(sky.tempC, "F")} (${feelOf(sky.tempC)}) — today ${Math.round(sky.lowC)}–${formatTemp(sky.highC, "C")}`;
}

/** How the air feels — freezing to hot. */
export function feelOf(c: number): string {
  return c <= 0 ? "freezing" : c <= 8 ? "cold" : c <= 14 ? "cool" : c <= 20 ? "mild" : c <= 26 ? "warm" : "hot";
}
