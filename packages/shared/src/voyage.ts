import { hexDistance, hexSpace, isPort, type Hex, type WorldMapState } from "./worldMap.ts";
import { continentAt, type Landmass } from "./landmass.ts";

// Voyages between continents: a point crawl. Book passage from a port (ship) or a capital or city
// (airship), pay the fare, and the days pass one by one — each a Long Rest that eats rations, each
// a roll for something happening on the way (api voyage.ts). Shared so the client quotes the same
// days, fares and rations the server charges.

export type VoyageMode = "ship" | "airship";

/** ponytail: 2014 PHB/DMG figures (ship's passage 1 sp a mile; a sailing ship 2 mph, an airship
 * 8 mph, both travelling around the clock) — swap for 2024 ones if they differ. */
export const VOYAGE_RULES: Record<VoyageMode, { milesPerDay: number; cpPerMile: number; label: string }> = {
  ship: { milesPerDay: 48, cpPerMile: 10, label: "Ship" },
  airship: { milesPerDay: 192, cpPerMile: 100, label: "Airship" },
};

/** A voyage under way (WorldMapState.voyage). */
export interface Voyage {
  mode: VoyageMode;
  /** The settlement the party left from. */
  from: string;
  /** The destination continent (a LandSeed id). */
  to: string;
  /** Days done, of `days`. */
  day: number;
  days: number;
  /** Something happened today — the voyage waits for the party to play it out and carry on. */
  paused?: boolean | undefined;
  /** Arrived, waiting for the far shore to be ready (its arrival town still generating). */
  landing?: boolean | undefined;
}

export interface VoyageQuote {
  mode: VoyageMode;
  miles: number;
  days: number;
  /** Per traveller, in copper pieces. */
  fareCp: number;
  /** Per traveller: one a day (each day ends in a Long Rest). */
  rations: number;
}

/** Sea or sky miles from a hex to a continent: to its near shore, not its centre (one hex = 3 miles). */
export function voyageMiles(land: Landmass, from: Hex, to: string): number {
  const dest = land.seeds.find(s => s.id === to);
  if (!dest) return 0;
  const p = hexSpace(from);
  const radius = Math.min(dest.rx, dest.ry);
  return Math.round(Math.max(20, Math.hypot(dest.x - p.x, dest.y - p.y) - radius) * 3);
}

export function voyageQuote(land: Landmass, from: Hex, to: string, mode: VoyageMode): VoyageQuote {
  const miles = voyageMiles(land, from, to);
  const days = Math.max(1, Math.ceil(miles / VOYAGE_RULES[mode].milesPerDay));
  return { mode, miles, days, fareCp: miles * VOYAGE_RULES[mode].cpPerMile, rations: days };
}

/** "12 gp 5 sp" — a fare for display. */
export function coinText(cp: number): string {
  const gp = Math.floor(cp / 100), sp = Math.floor((cp % 100) / 10), c = cp % 10;
  return [gp && `${gp} gp`, sp && `${sp} sp`, c && `${c} cp`].filter(Boolean).join(" ") || "0 cp";
}

/** Where a voyage to `to` puts in: its port (ship) or airship city nearest the departure — null
 * until that continent has one (still generating). */
export function arrivalFor(map: Pick<WorldMapState, "seed" | "world" | "locations">, to: string, mode: VoyageMode, from: Hex): string | null {
  const fits = Object.entries(map.locations).filter(([, l]) => (mode === "ship" ? isPort(l) : !!l.airport) && continentAt(map, l.hex) === to);
  fits.sort(([, a], [, b]) => hexDistance(a.hex, from) - hexDistance(b.hex, from));
  return fits[0]?.[0] ?? null;
}
