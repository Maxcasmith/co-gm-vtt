import type { GroupColor, Hex, LandTerrain, MapLocation, PlaceType, Terrain, TravelEvent, WaterHint, WorldMapState } from 'shared';
import {
  LAND_TERRAINS, MAX_MARCH_HOURS, PERMANENT_GROUP_TRACKS, PLACE_TYPES, TRAVEL_HOURS, createTerrain, findRoute, hexDistance,
  hexEquals, hexKey, hexNeighbours, hexToPixel, hiddenAt, isConcealed, marchUsed, overtimeHours, pixelToHex, regionAt,
  routeHours, seededRandom, terrainAnchors, unrevealedAround,
} from 'shared';
import { eventStrikes, startEvent } from './travelEvents.ts';

// Server side of the world hex map (shared/src/worldMap.ts has the maths both sides use).

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

interface GenLocation { name?: string; kind?: string; type?: unknown; hex?: unknown; known?: unknown; water?: unknown; terrain?: unknown }
interface GenRegion extends GenLocation { keyLocations?: GenLocation[] }
export interface GenGeography { regions?: unknown[]; startingLocation?: GenLocation & { within?: unknown } }

const asHex = (v: unknown): Hex | null => {
  const h = v as { q?: unknown; r?: unknown } | null;
  return h && Number.isFinite(Number(h.q)) && Number.isFinite(Number(h.r)) ? { q: Math.round(Number(h.q)), r: Math.round(Number(h.r)) } : null;
};
const asWater = (v: unknown): WaterHint | undefined => (v === 'coast' || v === 'lake' ? v : undefined);
const asTerrain = (v: unknown): LandTerrain | undefined => (LAND_TERRAINS as readonly unknown[]).includes(v) ? v as LandTerrain : undefined;
/** Unknown or missing type = seen in passing (isConcealed is false for it). */
const asType = (v: unknown): PlaceType | undefined => (PLACE_TYPES as readonly unknown[]).includes(v) ? v as PlaceType : undefined;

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
        type: asType(l.type),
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
    if (l.known || (!isConcealed(l) && hexDistance(l.hex, startHex) <= 1)) l.revealed = true;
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
  /** Hexes actually walked (the route up to where the group stopped). */
  walked: Hex[];
  /** The rest of the route when the group stopped early (a discovery or an event) — empty on arrival. */
  remaining: Hex[];
  terrains: Terrain[];
  /** Where the group ended up, if it's a place. */
  arrivedAt: string | null;
  /** Locations lit along the way. */
  revealed: string[];
  /** Hours of this trip past the safe march — each one risks Exhaustion. */
  overtime: number;
  /** The travel event that stopped the group, and the site placed for it (if any). */
  event?: StartedEvent | undefined;
}

export interface StartedEvent { event: TravelEvent; created: string | null }

/** What a trip or search rolls travel events with. Omitted: no events (DM-driven moves, tests). */
export interface EventRoll {
  rand: () => number;
  /** Dev Tools "Force event": the next hex entered or searched always has one. */
  force: boolean;
  /** Active nemeses free to act this session. */
  nemeses: { id: string; name: string }[];
}

/** Why a trip or search can't happen, or null if it can. */
export function marchRefusal(map: WorldMapState, track: GroupColor, hours: number): string | null {
  return marchUsed(map, track) + hours > MAX_MARCH_HOURS ? 'Too exhausted to go on — the group needs a long rest' : null;
}

function spendMarch(map: WorldMapState, track: GroupColor, hours: number): number {
  const used = marchUsed(map, track);
  map.marchHours = { ...map.marchHours, [track]: used + hours };
  return overtimeHours(used, hours);
}

/** Rolls for a travel event on a hex that took `hours`; on a strike it becomes the track's active
 * event, otherwise the hours count toward the cooldown. Mutates `map`. */
function rollEvent(map: WorldMapState, track: GroupColor, hex: Hex, hours: number, nowSecs: number, roll: EventRoll | undefined): StartedEvent | undefined {
  if (!roll) return undefined;
  const terrainAt = terrainFor(map);
  const terrain = terrainAt(hex);
  const since = map.hoursSinceEvent?.[track];
  if (terrain !== 'water' && eventStrikes(since, hours, terrain, roll.rand, roll.force)) {
    return startEvent(map, track, { hex, terrain, nowSecs, terrainAt, nemeses: roll.nemeses, rand: roll.rand });
  }
  if (since !== undefined) map.hoursSinceEvent = { ...map.hoursSinceEvent, [track]: since + hours };
  return undefined;
}

/**
 * Moves `track` along `hexes` (validated: adjacent steps from the group's hex, no water, within the
 * march cap), lighting every passing place beside each hex walked. The group stops on the first
 * hex short of the destination that lights something new, or on any hex a travel event strikes —
 * the rest comes back as `remaining`. Setting out leaves the last event behind. Only walked hours
 * count. Mutates `map`. Null when the route isn't travellable.
 */
export function travel(map: WorldMapState, track: GroupColor, hexes: Hex[], arrivalSecs: (hours: number) => number, events?: EventRoll): TravelResult | null {
  if (!hexes.length) return null;
  const terrainAt = terrainFor(map);
  const from = trackHex(map, track);
  const total = routeHours(terrainAt, from, hexes);
  if (total === null || marchRefusal(map, track, total)) return null;
  if (map.events?.[track]) map.events = { ...map.events, [track]: undefined };
  const revealed: string[] = [];
  let stop = hexes.length - 1;
  let event: StartedEvent | undefined;
  let elapsed = 0;
  for (const [i, h] of hexes.entries()) {
    const lit = unrevealedAround(map, h);
    for (const slug of lit) { map.locations[slug]!.revealed = true; revealed.push(slug); }
    const hexHours = TRAVEL_HOURS[terrainAt(h) as Exclude<Terrain, 'water'>]; // routeHours rejected water
    elapsed += hexHours;
    event = rollEvent(map, track, h, hexHours, arrivalSecs(elapsed), events);
    if (event || (lit.length && i < hexes.length - 1)) { stop = i; break; }
  }
  const walked = hexes.slice(0, stop + 1);
  const hours = routeHours(terrainAt, from, walked)!; // a prefix of a valid route is valid
  const to = walked.at(-1)!;
  map.groupHexes[track] = to;
  const overtime = spendMarch(map, track, hours);
  const arrivedAt = placeAt(map, to);
  const secs = arrivalSecs(hours);
  for (const l of Object.values(map.locations)) {
    if (l.kind !== 'region' && hexEquals(l.hex, to)) l.visitedAt ??= secs;
  }
  return { hours, from, to, walked, remaining: hexes.slice(stop + 1), terrains: [...new Set(walked.map(terrainAt))], arrivedAt, revealed, overtime, event };
}

export interface SearchResult { hours: number; terrain: Terrain; found: string[]; overtime: number; event?: StartedEvent | undefined }

/** Searches the group's own hex: costs what crossing it would, reveals the concealed places on it,
 * and rolls for a travel event like entering the hex would. Mutates `map`. Null when the group is
 * too tired (see marchRefusal). */
export function searchHex(map: WorldMapState, track: GroupColor, nowSecs = 0, events?: EventRoll): SearchResult | null {
  const hex = trackHex(map, track);
  const terrain = terrainFor(map)(hex);
  if (terrain === 'water') return null;
  const hours = TRAVEL_HOURS[terrain];
  if (marchRefusal(map, track, hours)) return null;
  const found = hiddenAt(map, hex);
  for (const slug of found) map.locations[slug]!.revealed = true;
  const event = rollEvent(map, track, hex, hours, nowSecs + hours * 3600, events);
  return { hours, terrain, found, overtime: spendMarch(map, track, hours), event };
}

/** Each overtime hour, every member separately has a 50% chance of a level of Exhaustion
 * (house rule on the 2024 Forced March). Returns levels gained per name, gainers only. */
export function forcedMarchExhaustion(names: string[], overtime: number, rand: () => number = Math.random): Record<string, number> {
  const gained: Record<string, number> = {};
  for (const name of names) {
    let n = 0;
    for (let h = 0; h < overtime; h++) if (rand() < 0.5) n++;
    if (n) gained[name] = n;
  }
  return gained;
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

const GROUND: Record<Terrain, string> = { road: 'the road', plains: 'open plains', hills: 'hills', forest: 'forest', bog: 'bog', mountain: 'mountains', water: 'water' };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const names = (map: WorldMapState, slugs: string[]) => slugs.map(s => map.locations[s]!.name).join(', ');

/** The Virtual DM's line for a trip — deterministic, no LLM. */
export function travelMessage(map: WorldMapState, t: TravelResult): string {
  const trip = `The party travelled ${plural(t.walked.length, 'league')} ${compassBearing(t.from, t.to)} by ${t.terrains.map(x => GROUND[x]).join(', ')} (${plural(t.hours, 'hour')})`;
  // A travel event: the DM narrates what they've run into, straight after this line.
  if (t.event) return `${trip}, when something on the way brings them up short.${t.remaining.length ? ' The rest of the route is still marked.' : ''}`;
  if (t.remaining.length) return `${trip} and discovered ${names(map, t.revealed)}. They stop to take it in — the rest of the route is still marked.`;
  const where = t.arrivedAt ? `arriving at ${map.locations[t.arrivedAt]!.name}` : 'stopping in open country';
  const seen = t.revealed.filter(s => s !== t.arrivedAt);
  return `${trip}, ${where}.${seen.length ? ` From here they can see ${names(map, seen)}.` : ''}`;
}

/** What an empty search turns up. Deliberately its own function: the place to hang a procedural or
 * LLM-written find later. */
export const emptySearchText = (): string => 'finds nothing of note';

/** The Virtual DM's line for a search — deterministic, no LLM. */
export function searchMessage(map: WorldMapState, r: SearchResult): string {
  const search = `The party spends ${plural(r.hours, 'hour')} searching the ${GROUND[r.terrain]}`;
  if (r.event) return `${search}${r.found.length ? ` and finds ${names(map, r.found)}` : ''}, when something brings them up short.`;
  return `${search} and ${r.found.length ? `finds ${names(map, r.found)}` : emptySearchText()}.`;
}

/** Appended to a travel/search line: who the forced march wore down. */
export function exhaustionMessage(gained: Record<string, number>, levels: Record<string, number>): string {
  return Object.entries(gained)
    .map(([name, n]) => levels[name]! >= 6 ? ` ${name} collapses and dies of exhaustion.` : ` ${name} gains ${plural(n, 'level')} of Exhaustion (now ${levels[name]}).`)
    .join('');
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

/** The DM's brief for a group's active travel event: the structure the server fixed, the blanks it
 * leaves for the DM, and how to play each outcome. Hidden from players — the DM reveals it in play. */
export function eventBrief(map: WorldMapState, track: GroupColor): string | null {
  const e = map.events?.[track];
  if (!e) return null;
  const site = e.anchor.startsWith('nemesis:') ? undefined : map.locations[e.anchor];
  const here = trackHex(map, track);
  const tie = site
    ? `${site.name}${site.type ? ` (a ${site.type})` : ''}, ${hexDistance(here, site.hex) ? `${plural(hexDistance(here, site.hex), 'league')} ${compassBearing(here, site.hex)}` : 'right here'} — ${site.revealed ? 'known to the party' : 'the party hasn\'t found it'}`
    : `the party's Nemesis, ${e.anchorName} — these are their agents or their handiwork`;
  const spotted = e.signs.filter(s => s.spottedBy).map(s => `${s.spottedBy} (${s.skill}) — ${s.sense === 'tracks' ? 'tracks' : `something by ${s.sense}`}`);
  const play = e.fought
    ? 'A fight has already broken out over this — don\'t start another. Carry on from where it stands.'
    : e.kind === 'peaceful'
    ? 'A peaceful meeting: they approach openly. Play the scene; no combat unless the party starts it.'
    : e.outcome === 'ambush'
      ? 'AMBUSH — nobody saw it coming. Narrate the attack springing on the party and emit [[COMBAT_INIT:...]] naming the attackers. The party is Surprised.'
      : `The party spotted the signs before anything happened. Narrate ONLY these clues, each credited to who noticed it: ${spotted.join('; ')}. Nothing has attacked yet — do NOT emit [[COMBAT_INIT]] now. Let the players choose (approach, avoid, parley); combat only if it breaks out.`;
  return [
    `Kind: ${e.kind}. Who: ${e.actor}. Why: ${e.motive}.`,
    `Tied to: ${tie}.`,
    play,
    'You fill the blanks: who exactly they are, names, the specifics of their motive. Through the encounter (fight or talk), give the party the exposition behind it and a hook that leads to what it\'s tied to. Don\'t name a hidden place outright unless the encounter would reveal it.',
    'When the party\'s own words show they\'ve taken the hook up, emit [[QUEST_ADD:new-quest-id|Quest Name|what they\'ve taken on]] — the quest is tied to this place automatically. Never add it just because they heard the hook.',
  ].join('\n');
}
