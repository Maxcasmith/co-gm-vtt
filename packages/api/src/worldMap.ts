import type { GroupColor, Hex, LandTerrain, MapLocation, Terrain, WaterHint, WorldMapState } from 'shared';
import {
  LAND_TERRAINS, PERMANENT_GROUP_TRACKS, createTerrain, findRoute, hexDistance, hexEquals, hexKey, hexNeighbours,
  hexToPixel, pixelToHex, regionAt, routeHours, seededRandom, terrainAnchors, unrevealedAround,
} from 'shared';

// Server side of the world hex map (shared/src/worldMap.ts has the maths both sides use).

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

interface GenLocation { name?: string; kind?: string; hex?: unknown; known?: unknown; water?: unknown; terrain?: unknown }
interface GenRegion extends GenLocation { keyLocations?: GenLocation[] }
export interface GenGeography { regions?: unknown[]; startingLocation?: GenLocation & { within?: unknown } }

const asHex = (v: unknown): Hex | null => {
  const h = v as { q?: unknown; r?: unknown } | null;
  return h && Number.isFinite(Number(h.q)) && Number.isFinite(Number(h.r)) ? { q: Math.round(Number(h.q)), r: Math.round(Number(h.r)) } : null;
};
const asWater = (v: unknown): WaterHint | undefined => (v === 'coast' || v === 'lake' ? v : undefined);
const asTerrain = (v: unknown): LandTerrain | undefined => (LAND_TERRAINS as readonly unknown[]).includes(v) ? v as LandTerrain : undefined;

/**
 * The initial map.json for a newly generated campaign, from the world-gen JSON's `geography`
 * (prompts.ts buildWorldGenPrompt, campaign branch). Model output is taken as a suggestion:
 * missing hexes get a seeded spot near their region, two places on one hex are pushed apart, and
 * the party starts on the starting location with it and its neighbours lit.
 */
export function buildWorldMap(seed: string, geo: GenGeography | undefined, worldTimeSecs: number): WorldMapState {
  const rand = seededRandom(`${seed}:placement`);
  const locations: Record<string, MapLocation> = {};
  const taken = new Set<string>();

  // Nearest free hex to `want` (spiralling out ring by ring), so no two places share a hex.
  const claim = (want: Hex): Hex => {
    const seen = new Set([hexKey(want)]);
    let frontier = [want];
    while (frontier.length) {
      const free = frontier.find(h => !taken.has(hexKey(h)));
      if (free) { taken.add(hexKey(free)); return free; }
      const next: Hex[] = [];
      for (const h of frontier.flatMap(hexNeighbours)) {
        if (!seen.has(hexKey(h))) { seen.add(hexKey(h)); next.push(h); }
      }
      frontier = next;
    }
    return want;
  };
  const around = (centre: Hex, min: number, max: number): Hex => {
    const angle = rand() * Math.PI * 2, dist = min + rand() * (max - min);
    // Axial from a hex-space offset (inverse of hexToPixel at unit size).
    const x = Math.cos(angle) * dist, y = Math.sin(angle) * dist;
    const r = Math.round(y / (Math.sqrt(3) / 2));
    return { q: Math.round(centre.q + x - r / 2), r: centre.r + r };
  };

  const regions = (geo?.regions ?? []) as GenRegion[];
  regions.forEach((region, i) => {
    if (!region.name) return;
    const slug = slugify(region.name);
    // Regions are areas, not pins — they don't claim a hex, so a town can sit at a region's heart.
    // No hex given: spread them evenly on a ring round the start.
    const angle = (i / Math.max(1, regions.length)) * Math.PI * 2;
    const hex = asHex(region.hex) ?? { q: Math.round(Math.cos(angle) * 20), r: Math.round(Math.sin(angle) * 20) };
    locations[slug] = { name: region.name, hex, kind: 'region', known: region.known !== false, revealed: false, aliases: [] };
    for (const l of region.keyLocations ?? []) {
      if (!l.name) continue;
      const lSlug = slugify(l.name);
      if (locations[lSlug]) continue;
      locations[lSlug] = {
        name: l.name,
        hex: claim(asHex(l.hex) ?? around(hex, 3, 10)),
        kind: l.kind === 'site' ? 'site' : 'settlement',
        parent: slug,
        known: l.known === true,
        water: asWater(l.water),
        terrain: asTerrain(l.terrain),
        revealed: false,
        aliases: [],
      };
    }
  });

  const start = geo?.startingLocation;
  let startHex: Hex = { q: 0, r: 0 };
  if (start?.name) {
    const slug = slugify(start.name);
    const within = typeof start.within === 'string' ? locations[slugify(start.within)] : undefined;
    const withinSlug = within && typeof start.within === 'string' ? slugify(start.within) : undefined;
    if (locations[slug]) {
      // The starting location is itself one of the key locations — already placed.
      startHex = locations[slug].hex;
    } else if (within && withinSlug) {
      startHex = within.hex;
      locations[slug] = { name: start.name, hex: startHex, kind: 'site', parent: withinSlug, known: false, revealed: false, aliases: [] };
    } else {
      startHex = claim(asHex(start.hex) ?? { q: 0, r: 0 });
      const parent = nearestRegion(locations, startHex);
      locations[slug] = {
        name: start.name, hex: startHex, kind: 'settlement', known: false, revealed: false, aliases: [],
        water: asWater(start.water), terrain: asTerrain(start.terrain), ...(parent ? { parent } : {}),
      };
    }
  }

  const map: WorldMapState = { seed, locations, groupHexes: { [PERMANENT_GROUP_TRACKS[0]!]: startHex }, roads: buildRoads(seed, locations) };

  for (const l of Object.values(locations)) {
    if (l.known || hexDistance(l.hex, startHex) <= 1) l.revealed = true;
    if (l.kind !== 'region' && hexDistance(l.hex, startHex) === 0) l.visitedAt = worldTimeSecs;
  }
  return map;
}

function nearestRegion(locations: Record<string, MapLocation>, hex: Hex): string | undefined {
  return Object.entries(locations)
    .filter(([, l]) => l.kind === 'region')
    .sort(([, a], [, b]) => hexDistance(a.hex, hex) - hexDistance(b.hex, hex))[0]?.[0];
}

/** Each settlement joined to its nearest other settlement by the cheapest route over bare terrain.
 * Settlement hexes themselves stay their own terrain. Only run at generation — see the Laterbase. */
function buildRoads(seed: string, locations: Record<string, MapLocation>): string[] {
  const terrainAt = createTerrain({ seed, anchors: terrainAnchors({ seed, locations, groupHexes: {}, roads: [] }), roads: [] });
  const settlements = Object.values(locations).filter(l => l.kind === 'settlement');
  const anchorHexes = new Set(Object.values(locations).map(l => hexKey(l.hex)));
  const roads = new Set<string>();
  const joined = new Set<string>();
  for (const a of settlements) {
    const b = settlements
      .filter(o => o !== a && hexDistance(o.hex, a.hex) > 0)
      .sort((x, y) => hexDistance(x.hex, a.hex) - hexDistance(y.hex, a.hex))[0];
    if (!b) continue;
    const pair = [a.name, b.name].sort().join('|');
    if (joined.has(pair)) continue;
    joined.add(pair);
    for (const h of findRoute(terrainAt, a.hex, b.hex)?.hexes ?? []) {
      if (!anchorHexes.has(hexKey(h))) roads.add(hexKey(h));
    }
  }
  return [...roads];
}

// ── Travel ───────────────────────────────────────────────────────────────────

export const terrainFor = (map: WorldMapState) => createTerrain({ seed: map.seed, anchors: terrainAnchors(map), roads: map.roads });

/** Where a track's group stands. A track with no entry yet (added mid-split before anyone
 * travelled) is still where the party started out. */
export function trackHex(map: WorldMapState, track: GroupColor): Hex {
  return map.groupHexes[track] ?? map.groupHexes[PERMANENT_GROUP_TRACKS[0]!] ?? { q: 0, r: 0 };
}

/** The place a group is "at" when standing on this hex: the outermost non-region location there
 * (the town, not the inn inside it), or null in open country. */
export function placeAt(map: WorldMapState, hex: Hex): string | null {
  const here = Object.entries(map.locations).filter(([, l]) => l.kind !== 'region' && hexEquals(l.hex, hex));
  const outer = here.find(([, l]) => !here.some(([slug]) => slug === l.parent));
  return outer?.[0] ?? null;
}

export interface TravelResult {
  hours: number;
  from: Hex;
  to: Hex;
  terrains: Terrain[];
  /** Where the group ended up, if it's a place. */
  arrivedAt: string | null;
  /** Locations lit along the way. */
  revealed: string[];
}

/**
 * Moves `track` along `hexes` (validated: adjacent steps from the group's hex, no water), lighting
 * every location on or beside each hex passed through and marking the destination visited at
 * `arrivalSecs`. Mutates `map`. Null when the route isn't travellable.
 */
export function travel(map: WorldMapState, track: GroupColor, hexes: Hex[], arrivalSecs: (hours: number) => number): TravelResult | null {
  if (!hexes.length) return null;
  const terrainAt = terrainFor(map);
  const from = trackHex(map, track);
  const hours = routeHours(terrainAt, from, hexes);
  if (hours === null) return null;
  const revealed: string[] = [];
  for (const h of hexes) {
    for (const slug of unrevealedAround(map, h)) { map.locations[slug]!.revealed = true; revealed.push(slug); }
  }
  const to = hexes.at(-1)!;
  map.groupHexes[track] = to;
  const arrivedAt = placeAt(map, to);
  const secs = arrivalSecs(hours);
  for (const l of Object.values(map.locations)) {
    if (l.kind !== 'region' && hexEquals(l.hex, to)) l.visitedAt ??= secs;
  }
  return { hours, from, to, terrains: [...new Set(hexes.map(terrainAt))], arrivedAt, revealed };
}

const COMPASS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];

/** Eight-way compass heading of a screen-space offset (north is up, so dy grows southward). */
export function compassHeading(dx: number, dy: number): string {
  return COMPASS[(Math.round(Math.atan2(-dy, dx) / (Math.PI / 4)) + 8) % 8]!;
}

/** Rough compass heading from one hex to another (north is up the map, negative r). */
export function compassBearing(from: Hex, to: Hex): string {
  const a = hexToPixel(from, 1), b = hexToPixel(to, 1);
  return compassHeading(b.x - a.x, b.y - a.y);
}

/** The travelling player's own chat line — the DM narrates the journey from it. */
export function travelMessage(map: WorldMapState, t: TravelResult): string {
  const leagues = hexDistance(t.from, t.to);
  const ground = t.terrains.map(x => x === 'road' ? 'the road' : x === 'hills' ? 'hills' : x === 'plains' ? 'open plains' : x === 'forest' ? 'forest' : x === 'bog' ? 'bog' : 'mountains');
  const where = t.arrivedAt ? `at ${map.locations[t.arrivedAt]!.name}` : 'in open country';
  const seen = t.revealed.filter(s => s !== t.arrivedAt).map(s => map.locations[s]!.name);
  return `(Travel) We set out ${compassBearing(t.from, t.to)}, ${leagues} league${leagues === 1 ? '' : 's'} by ${ground.join(', ')}, and arrive ${where} after ${t.hours} hour${t.hours === 1 ? '' : 's'} on the move.`
    + (seen.length ? ` Along the way we sight ${seen.join(', ')}.` : '');
}

// ── DM tags: RUMOR / TRAVEL / SCENE_BUILD placement ──────────────────────────

const BEARINGS: Record<string, number> = {
  east: 0, 'north-east': 45, north: 90, 'north-west': 135, west: 180, 'south-west': 225, south: 270, 'south-east': 315,
};
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 };
/** Hexes per unit. A day's travel is 8 hexes (24 miles); an hour roughly half a hex on foot. */
const UNIT_HEXES: Record<string, number> = { league: 1, mile: 1 / 3, day: 8, hour: 0.5 };

/** "two days north-east", "12 miles south of here" → a heading (degrees, 0 = east) and a distance
 * in hexes. Either can be missing. */
export function parseHint(hint: string | undefined): { degrees?: number; hexes?: number } {
  const text = (hint ?? '').toLowerCase().replace(/(north|south)\s*-?\s*(east|west)/g, '$1-$2');
  const dir = Object.keys(BEARINGS).sort((a, b) => b.length - a.length).find(d => new RegExp(`\\b${d}\\b`).test(text));
  const m = text.match(/(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|half)\s*(?:a\s+)?(league|mile|day|hour)s?/);
  const count = m ? (NUMBER_WORDS[m[1]!] ?? Number(m[1])) : undefined;
  return {
    ...(dir ? { degrees: BEARINGS[dir]! } : {}),
    ...(m && count ? { hexes: Math.max(1, Math.round(count * UNIT_HEXES[m[2]!]!)) } : {}),
  };
}

/** Where a place heard of from `from` should go: along the hint if it gives one, else 3–6 hexes
 * out in a seeded direction; never on water or on another place. */
export function hintedHex(map: WorldMapState, from: Hex, hint: string | undefined, key: string): Hex {
  const rand = seededRandom(`${map.seed}:rumor:${key}`);
  const { degrees, hexes } = parseHint(hint);
  const angle = ((degrees ?? rand() * 360) * Math.PI) / 180;
  const dist = hexes ?? 3 + Math.floor(rand() * 4);
  const origin = hexToPixel(from, 1);
  const want = pixelToHex(origin.x + Math.cos(angle) * dist * Math.sqrt(3), origin.y - Math.sin(angle) * dist * Math.sqrt(3), 1);
  const terrainAt = terrainFor(map);
  const taken = new Set(Object.values(map.locations).filter(l => l.kind !== 'region').map(l => hexKey(l.hex)));
  const seen = new Set([hexKey(want)]);
  for (let frontier = [want]; frontier.length;) {
    const ok = frontier.find(h => !taken.has(hexKey(h)) && terrainAt(h) !== 'water');
    if (ok) return ok;
    const next: Hex[] = [];
    for (const h of frontier.flatMap(hexNeighbours)) if (!seen.has(hexKey(h))) { seen.add(hexKey(h)); next.push(h); }
    frontier = next;
  }
  return want;
}

/** RUMOR: light a known place, or put a newly heard-of one on the map. Returns true if it's new
 * (the caller writes its entity file). Mutates `map`. */
export function rumor(map: WorldMapState, slug: string, name: string, hint: string | undefined, from: Hex): boolean {
  const existing = map.locations[slug];
  if (existing) { existing.revealed = true; return false; }
  map.locations[slug] = { name, hex: hintedHex(map, from, hint, slug), kind: 'site', known: false, revealed: true, aliases: [] };
  return true;
}

/** TRAVEL: the narration moved a group to a place already on the map. No clock change — the DM's
 * own CLOCK tag covers time. Returns false for a place not on the map. Mutates `map`. */
export function travelTo(map: WorldMapState, track: GroupColor, slug: string, nowSecs: number): boolean {
  const place = map.locations[slug];
  if (!place || place.kind === 'region') return false;
  map.groupHexes[track] = place.hex;
  for (const s of unrevealedAround(map, place.hex)) map.locations[s]!.revealed = true;
  place.revealed = true;
  place.visitedAt ??= nowSecs;
  return true;
}

/** SCENE_BUILD for a place the map doesn't have yet: it's where the group is standing — inside
 * whatever place already occupies that hex. Mutates `map`. */
export function placeAtGroup(map: WorldMapState, track: GroupColor, slug: string, name: string, nowSecs: number): boolean {
  if (map.locations[slug]) return false;
  const hex = trackHex(map, track);
  const parent = placeAt(map, hex);
  map.locations[slug] = {
    name, hex, kind: 'site', known: false, revealed: true, visitedAt: nowSecs, aliases: [],
    ...(parent ? { parent } : {}),
  };
  return true;
}

// ── Player-facing place details ──────────────────────────────────────────────

const stripFrontmatter = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n?/, '');

/** A markdown file's `## Heading` section body, trimmed ('' if absent). */
export function mdSection(md: string, heading: string): string {
  const parts = stripFrontmatter(md).split(/^## /m);
  const hit = parts.find(p => p.split('\n')[0]!.trim().toLowerCase() === heading.toLowerCase());
  return hit ? hit.slice(hit.indexOf('\n') + 1).trim() : '';
}

/**
 * The parts of a location file players may read: its opening description, minus the DM-only
 * "Elsewhere here:" paragraph (what's behind closed doors — prompts.ts buildWorldGenPrompt) and the
 * per-character "Party standing" list. DM Notes, Current State and Scene Notes are never included.
 */
export function playerDescription(md: string): string {
  const intro = stripFrontmatter(md).split(/^## /m)[0]!.trimStart().replace(/^# .*\n?/, '');
  return intro
    .split(/\n\s*\n/)
    .filter(p => !/^\s*Elsewhere here:/i.test(p))
    .map(p => p.replace(/^Party standing:\n(?:- .*(?:\n|$))*/m, '').trim())
    .filter(Boolean)
    .join('\n\n');
}

/** Every entity slug a file links to — `[[slug]]` or `[[Type:Name]]`. */
export function linkedSlugs(md: string): Set<string> {
  return new Set([...md.matchAll(/\[\[(?:[A-Za-z]+:)?([^\]:|]+)\]\]/g)].map(m => slugify(m[1]!)));
}

/** Whether the party has met this NPC: something was observed of them in play (NPC_BUILD bullets
 * under ## Observed, or session-end notes). World-gen NPCs start with an empty ## Observed.
 * ponytail: heuristic — an NPC only ever mentioned by others can read as met. */
export function npcMet(md: string): boolean {
  return /^- /m.test(mdSection(md, 'Observed')) || mdSection(md, 'Session Notes') !== '';
}

export const npcRole = (md: string): string | undefined => md.match(/\*\*Role:\*\*\s*([^|\n]+)/)?.[1]?.trim() || undefined;
export const npcLocationField = (md: string): string | undefined => md.match(/^location:\s*(.+)$/m)?.[1]?.trim();

// ── DM context ───────────────────────────────────────────────────────────────

/** Where a group stands on the world map, for the DM prompt: the ground, the region, and the
 * places the party knows nearby with rough bearings — so narration fits the map players see. */
export function mapContext(map: WorldMapState, track: GroupColor): string {
  const hex = trackHex(map, track);
  const terrain = terrainFor(map)(hex);
  const region = regionAt(map, hex);
  const at = placeAt(map, hex);
  const nearby = Object.entries(map.locations)
    .filter(([slug, l]) => l.kind !== 'region' && slug !== at && (l.revealed || l.known) && hexDistance(l.hex, hex) > 0 && hexDistance(l.hex, hex) <= 8)
    .sort(([, a], [, b]) => hexDistance(a.hex, hex) - hexDistance(b.hex, hex))
    .slice(0, 8)
    .map(([, l]) => `${l.name} (${hexDistance(l.hex, hex)} league${hexDistance(l.hex, hex) === 1 ? '' : 's'} ${compassBearing(hex, l.hex)})`);
  return [
    `At: ${at ? map.locations[at]!.name : 'open country'}. Ground: ${terrain}. Region: ${region ? map.locations[region]!.name : 'uncharted wilds'}.`,
    nearby.length ? `Known places nearby: ${nearby.join(', ')}.` : 'No known places within a day\'s travel.',
  ].join('\n');
}
