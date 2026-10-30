import type { Dungeon } from "./types/dungeon.ts";
import { timeOfDay } from "./types/world.ts";
import { findRoomAt } from "./rooms.ts";

/** A fixed-or-moving light on the dungeon grid: centre cell + radius in feet. */
export interface Emitter { gx: number; gy: number; rangeFt: number }

/** A burning object sheds light like a torch. 2024 gives the Burning hazard no radius — this is ours. */
export const BURNING_EMISSION_FT = 20;

/**
 * Every light the dungeon itself gives off — everything except what characters carry or cast
 * (Dungeon.lightSources, which the caller adds). Derived, never stored, so it can't drift from the
 * things casting it:
 *  - hand-placed `pointLights`;
 *  - any entity with an `emission` (props copy theirs from the catalogue) or a statBlock one
 *    (creatures — at their live token in `positions`, keyed by entity id, else their map spot);
 *  - burning objects, at least BURNING_EMISSION_FT;
 *  - hazard cells with an `emission` (Create Bonfire).
 * Multi-cell entities light from their centre cell.
 */
export function emitters(dungeon: Dungeon, positions: Record<string, { gx: number; gy: number }> = {}): Emitter[] {
  const out: Emitter[] = [...(dungeon.pointLights ?? [])];
  for (const e of dungeon.entities) {
    const rangeFt = Math.max(e.emission ?? 0, e.statBlock?.emission ?? 0, e.burning ? BURNING_EMISSION_FT : 0);
    if (rangeFt <= 0) continue;
    const pos = positions[e.id];
    // ponytail: floor to one centre cell — an even-sized prop lights from just off its true centre.
    out.push(pos
      ? { gx: pos.gx, gy: pos.gy, rangeFt }
      : { gx: e.x + Math.floor(((e.width ?? 1) - 1) / 2), gy: e.y + Math.floor(((e.height ?? 1) - 1) / 2), rangeFt });
  }
  for (const h of dungeon.hazardCells ?? []) if (h.emission) out.push({ gx: h.gx, gy: h.gy, rangeFt: h.emission });
  return out;
}

/** The sky's light by hour: full by day, half at dawn and dusk, moonlight at night. Tuning knob. */
export const DAYLIGHT = { day: 1, dawn: 0.55, dusk: 0.55, night: 0.15 } as const;
/** The share of the sky's light a windowed room gets. Tuning knob. */
export const WINDOW_SHARE = 0.6;
export const daylightAt = (worldTimeSecs: number): number => DAYLIGHT[timeOfDay(worldTimeSecs)];

/**
 * The ambient light at one cell, 0-1, before torches and lit props (litAt, the canvas's light sources): an open-air
 * room has the sky's (`daylight`), a windowed one the brighter of the place's own and WINDOW_SHARE of the sky's, and
 * anything else — an enclosed room, a corridor between rooms, a dungeon made before rooms had an exposure — the place's
 * own `illumination`. A room's own `light` (a boss setback's) wins over all of it. Castle Black 2026-10-19: one 0.3 for the whole castle left its courtyard dark at noon.
 * A cell in no room (the doorways and walls in the gap between two rooms) takes the brightest room it borders, so a
 * courtyard's door isn't a dark seam in daylight; a corridor away from any room keeps the place's own.
 */
export function illuminationAt(dungeon: Pick<Dungeon, "illumination" | "daylight" | "rooms">, gx: number, gy: number): number {
  const base = dungeon.illumination ?? 1;
  const sky = dungeon.daylight;
  const roomAt = (x: number, y: number) => findRoomAt(dungeon.rooms, x, y);
  const lightOf = (room: Dungeon["rooms"][number] | undefined) =>
    room?.light ?? (sky === undefined ? base : room?.exposure === "open" ? sky : room?.exposure === "windowed" ? Math.max(base, sky * WINDOW_SHARE) : base);
  const room = roomAt(gx, gy);
  if (room) return lightOf(room);
  return Math.max(base, ...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => lightOf(roomAt(gx + dx!, gy + dy!))));
}

/** The darkest any cell of the dungeon gets — whether there is darkness anywhere to draw or to see through. */
export function darkestIllumination(dungeon: Pick<Dungeon, "illumination" | "daylight" | "rooms">): number {
  const base = dungeon.illumination ?? 1;
  const lit = dungeon.rooms.filter(r => r.light !== undefined || (dungeon.daylight !== undefined && (r.exposure === "open" || r.exposure === "windowed"))).map(r => illuminationAt(dungeon, r.x + Math.floor(r.width / 2), r.y + Math.floor(r.height / 2))); // the centre: a shaped room's corner may be a notch
  return Math.min(base, ...lit);
}
