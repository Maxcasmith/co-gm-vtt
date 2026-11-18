import type { VfxElement, VfxShape } from 'shared';

/** A point in map pixels at zoom 1 (cell (gx, gy)'s centre = ((gx + 0.5) * CELL, (gy + 0.5) * CELL)) — the overlay applies pan/zoom itself. */
export interface VfxPoint { x: number; y: number }

export interface VfxCast {
  shape: VfxShape;
  element: VfxElement;
  /** Where the effect starts — the caster for missiles/cones/lines/self bursts, the area centre for a placed explosion. */
  from: VfxPoint;
  /** Each target's centre (missile, strike). */
  to: VfxPoint[];
  /** Where a cone/line points. */
  aim?: VfxPoint | undefined;
  /** The area's reach in map pixels (cone/line length, explosion radius). */
  sizePx?: number | undefined;
}

/**
 * The element-effects seam. Canvas calls these on every cast/hit whatever the VFX setting is; "basic" plugs in a
 * no-op (its visuals — swings, floats, flashes — are drawn by useCombatEffects either way), "cinematic" the WebGL module.
 */
export interface VfxProvider {
  cast(e: VfxCast): void;
  /** The small element flare + flash on a token that just took typed damage. */
  hit(element: VfxElement, at: VfxPoint): void;
  /** A green rising glow on a token that was just healed (any source: potion, spell, ability). */
  heal(at: VfxPoint): void;
  dispose(): void;
}

/** One die to throw: its size (d100 = the tens die, 00–90) and the face it must land on. */
export interface DieThrow { sides: 4 | 6 | 8 | 10 | 12 | 20 | 100; value: number }

/** The 3D-dice seam — a no-op unless the dice3d setting is on. One call = one throw, held then faded. */
export interface DiceProvider {
  roll(dice: DieThrow[]): void;
  dispose(): void;
}

/** How the map is shown right now — read by the overlay every frame so effects stay pinned while panning/zooming. */
export interface VfxView { panX: number; panY: number; zoom: number }
