import type { GroupColor, Hex, MapLocation, PlaceType, Terrain, TravelEvent, TravelEventKind, TravelEventSign, WorldMapState } from 'shared';
import { hexDistance, hexEquals, hexKey } from 'shared';
import { toSlug } from './combat/dice.ts';

// Travel events: while on the move, a group can run into something. The server decides the
// structure — what kind, who, why, what it's tied to on the map, whether the party noticed — and
// the DM fills in the specifics. Every event is anchored to something real (a wilderness site, the
// Nemesis, or a new site placed for it), so the randomness always leads somewhere.

/** About one event per safe day's march (8 hours) — the 2024 DMG's handful of challenges per journey. */
const HOURLY_CHANCE = 1 / 8;
/** Roads are patrolled and busy — half as eventful. */
const ROAD_FACTOR = 0.5;
/** Hours of travel after an event before the next can strike. */
export const EVENT_COOLDOWN_HOURS = 4;
const HOSTILE_SHARE = 0.4;
/** How far an existing site can be and still anchor an event. */
const ANCHOR_RADIUS = 3;
/** A hostile event's chance of being the Nemesis's doing, when one is free to act. */
const NEMESIS_SHARE = 0.25;

/** Chance of an event on a hex that takes `hours` to cross. */
export function eventChance(hours: number, terrain: Terrain): number {
  return (1 - (1 - HOURLY_CHANCE) ** hours) * (terrain === 'road' ? ROAD_FACTOR : 1);
}

/** Whether an event strikes on this hex. `hoursSince` is the travel since the group's last event
 * (undefined: never had one), before this hex's hours are added. */
export function eventStrikes(hoursSince: number | undefined, hours: number, terrain: Terrain, rand: () => number, force = false): boolean {
  if (force) return true;
  if (hoursSince !== undefined && hoursSince < EVENT_COOLDOWN_HOURS) return false;
  return rand() < eventChance(hours, terrain);
}

interface Actor { actor: string; site: PlaceType; siteName: string }
type Ground = Exclude<Terrain, 'water'>;

// ponytail: small fixed tables — region/genre-aware tables when these start to repeat in play.
// `snow` stands in for whatever the ground is when it lies under snow.
const HOSTILE: Record<Ground | 'snow', Actor[]> = {
  road: [
    { actor: 'bandits', site: 'hideout', siteName: 'Bandit Hideout' },
    { actor: 'deserters', site: 'camp', siteName: 'Deserters\' Camp' },
    { actor: 'toll-takers who answer to no lord', site: 'fort', siteName: 'Broken Tollhouse' },
  ],
  beach: [
    { actor: 'smugglers', site: 'hideout', siteName: 'Smugglers\' Cove' },
    { actor: 'wreckers', site: 'camp', siteName: 'Wreckers\' Camp' },
    { actor: 'giant crabs', site: 'lair', siteName: 'Crab Shoals' },
  ],
  plains: [
    { actor: 'bandits', site: 'camp', siteName: 'Raiders\' Camp' },
    { actor: 'gnolls', site: 'lair', siteName: 'Gnoll Den' },
    { actor: 'wolves', site: 'lair', siteName: 'Wolf Den' },
  ],
  hills: [
    { actor: 'goblinoids', site: 'cave', siteName: 'Goblin Warren' },
    { actor: 'an ogre', site: 'lair', siteName: 'Ogre\'s Hollow' },
    { actor: 'bandits', site: 'hideout', siteName: 'Hillside Hideout' },
  ],
  forest: [
    { actor: 'goblinoids', site: 'cave', siteName: 'Goblin Cave' },
    { actor: 'wild beasts', site: 'lair', siteName: 'Thicket Lair' },
    { actor: 'fey', site: 'grove', siteName: 'Hidden Grove' },
    { actor: 'cultists', site: 'shrine', siteName: 'Forest Shrine' },
  ],
  bog: [
    { actor: 'lizardfolk', site: 'camp', siteName: 'Stilt Camp' },
    { actor: 'restless dead', site: 'grave', siteName: 'Drowned Barrow' },
    { actor: 'a hag', site: 'lair', siteName: 'Hag\'s Hut' },
  ],
  mountain: [
    { actor: 'orcs', site: 'hideout', siteName: 'Orc Hold' },
    { actor: 'harpies', site: 'lair', siteName: 'Harpy Eyrie' },
    { actor: 'a giant', site: 'cave', siteName: 'Giant\'s Cave' },
  ],
  snow: [
    { actor: 'winter wolves', site: 'lair', siteName: 'Wolf Den' },
    { actor: 'a yeti', site: 'cave', siteName: 'Ice Cave' },
    { actor: 'frost-starved raiders', site: 'camp', siteName: 'Raiders\' Camp' },
  ],
  desert: [
    { actor: 'desert raiders', site: 'camp', siteName: 'Raiders\' Camp' },
    { actor: 'giant scorpions', site: 'lair', siteName: 'Scorpion Nest' },
    { actor: 'gnolls', site: 'ruin', siteName: 'Sand-Buried Ruin' },
  ],
};

const PEACEFUL: Actor[] = [
  { actor: 'a lone traveller', site: 'ruin', siteName: 'Abandoned Waystation' },
  { actor: 'a merchant caravan', site: 'camp', siteName: 'Caravan Camp' },
  { actor: 'pilgrims', site: 'shrine', siteName: 'Wayside Shrine' },
  { actor: 'a hermit', site: 'spring', siteName: 'Hermit\'s Spring' },
  { actor: 'hunters', site: 'camp', siteName: 'Hunters\' Lodge' },
  { actor: 'refugees', site: 'ruin', siteName: 'Burned Farmstead' },
  { actor: 'a wounded scout', site: 'tower', siteName: 'Lonely Watchtower' },
];

export const MOTIVES: Record<TravelEventKind, string[]> = {
  hostile: [
    'territorial — the party strayed too close to their lair',
    'desperate need — they have no other way to get what they need',
    'under orders — someone sent them',
    'fleeing something worse, and the party is in the way',
    'protecting something nearby',
    'mistaken identity — they think the party is someone else',
    'revenge — for a wrong the party may not know about',
  ],
  peaceful: [
    'seeking help with a trouble of their own',
    'fleeing something, and warning others off',
    'guarding a secret',
    'lost, and far from where they meant to be',
    'trading — with something unusual to offer',
    'on an errand that has gone wrong',
  ],
};

const pick = <T>(xs: readonly T[], rand: () => number): T => xs[Math.floor(rand() * xs.length)]!;

/** Inside a settlement: under one (any parent up the chain), or on a settlement's hex. Quests and
 * places there belong to that settlement's story, not the open road — skipped until city maps exist. */
export function inSettlement(map: WorldMapState, slug: string): boolean {
  const l = map.locations[slug];
  if (!l) return false;
  for (let p = l.parent; p; p = map.locations[p]?.parent) if (map.locations[p]?.kind === 'settlement') return true;
  return Object.values(map.locations).some(o => o.kind === 'settlement' && hexEquals(o.hex, l.hex));
}

/** Unlit wilderness sites within ANCHOR_RADIUS that no event has used yet, nearest first. */
export function wildSitesNear(map: WorldMapState, hex: Hex): string[] {
  const used = new Set(map.usedAnchors ?? []);
  return Object.entries(map.locations)
    .filter(([slug, l]) => l.kind === 'site' && !l.revealed && !used.has(slug) && hexDistance(l.hex, hex) <= ANCHOR_RADIUS && !inSettlement(map, slug))
    .sort(([, a], [, b]) => hexDistance(a.hex, hex) - hexDistance(b.hex, hex))
    .map(([slug]) => slug);
}

/** A free land hex 1–3 away for a new site: not water, not already a place. Null if none. */
function freeHexNear(map: WorldMapState, hex: Hex, terrainAt: (h: Hex) => Terrain, rand: () => number): Hex | null {
  const taken = new Set(Object.values(map.locations).map(l => hexKey(l.hex)));
  const ring: Hex[] = [];
  for (let dq = -ANCHOR_RADIUS; dq <= ANCHOR_RADIUS; dq++) for (let dr = -ANCHOR_RADIUS; dr <= ANCHOR_RADIUS; dr++) {
    const h = { q: hex.q + dq, r: hex.r + dr };
    const d = hexDistance(h, hex);
    if (d >= 1 && d <= ANCHOR_RADIUS && !taken.has(hexKey(h)) && terrainAt(h) !== 'water') ring.push(h);
  }
  return ring.length ? pick(ring, rand) : null;
}

export interface EventContext {
  hex: Hex;
  terrain: Ground;
  snowy: boolean;
  nowSecs: number;
  terrainAt: (h: Hex) => Terrain;
  /** Active nemeses free to act this session. */
  nemeses: { id: string; name: string }[];
  rand: () => number;
}

/** Rolls up an event at `ctx.hex` and makes it the track's active one. May place a new hidden site
 * on the map (returned as `created`, so the caller writes its entity file). Mutates `map`. */
export function startEvent(map: WorldMapState, track: GroupColor, ctx: EventContext): { event: TravelEvent; created: string | null } {
  const { rand } = ctx;
  const kind: TravelEventKind = rand() < HOSTILE_SHARE ? 'hostile' : 'peaceful';
  const who = pick(kind === 'hostile' ? HOSTILE[ctx.snowy ? 'snow' : ctx.terrain] : PEACEFUL, rand);
  const motive = pick(MOTIVES[kind], rand);
  const used = new Set(map.usedAnchors ?? []);

  let anchor: string | undefined;
  let anchorName = '';
  let created: string | null = null;
  const nemesis = ctx.nemeses.find(n => !used.has(`nemesis:${n.id}`));
  if (kind === 'hostile' && nemesis && rand() < NEMESIS_SHARE) { anchor = `nemesis:${nemesis.id}`; anchorName = nemesis.name; }
  anchor ??= wildSitesNear(map, ctx.hex)[0];
  if (!anchor) {
    const at = freeHexNear(map, ctx.hex, ctx.terrainAt, rand) ?? ctx.hex;
    let slug = toSlug(who.siteName);
    for (let n = 2; map.locations[slug]; n++) slug = `${toSlug(who.siteName)}-${n}`;
    const site: MapLocation = { name: who.siteName, hex: at, kind: 'site', type: who.site, known: false, revealed: false, addedInPlay: true, aliases: [] };
    map.locations[slug] = site;
    anchor = created = slug;
  }
  if (!anchor.startsWith('nemesis:')) anchorName = map.locations[anchor]!.name;

  // One sign for each skill (so whichever check passes has something to spot), sometimes a third.
  const seen = (): TravelEventSign => ({ sense: pick(['sight', 'sound'] as const, rand), skill: 'Perception' });
  const signs: TravelEventSign[] = kind === 'hostile'
    ? [seen(), { sense: 'tracks', skill: 'Survival' }, ...(rand() < 0.5 ? [seen()] : [])]
    : [];

  const event: TravelEvent = {
    kind, hex: ctx.hex, atSecs: ctx.nowSecs, anchor, anchorName, anchorCreated: created !== null,
    actor: who.actor, motive, stealthDc: 11 + Math.floor(rand() * 6), signs,
  };
  map.events = { ...map.events, [track]: event };
  map.usedAnchors = [...used, anchor];
  map.hoursSinceEvent = { ...map.hoursSinceEvent, [track]: 0 };
  return { event, created };
}

/** A party member's skill modifiers, for noticing trouble. */
export interface Watcher { name: string; perception: number; survival: number }

/**
 * Did the party see a hostile event coming? The best Passive Perception (10 + modifier) meeting the
 * DC spots it outright. Failing that, the best at Perception and the best at Survival each roll
 * (silently — `roll` returns the check's total); either meeting the DC spots it. Otherwise: ambush.
 * Returns the outcome and the signs marked with who spotted each.
 */
export function noticeTrouble(
  watchers: Watcher[], dc: number, signs: TravelEventSign[], roll: (name: string, skill: TravelEventSign['skill']) => number,
): { outcome: 'passive' | 'rolled' | 'ambush'; signs: TravelEventSign[] } {
  if (!watchers.length) return { outcome: 'ambush', signs };
  const best = (skill: 'perception' | 'survival') => watchers.reduce((a, b) => b[skill] > a[skill] ? b : a);
  const eyes = best('perception'), tracker = best('survival');
  const by = (skill: TravelEventSign['skill']) => skill === 'Perception' ? eyes.name : tracker.name;

  if (10 + eyes.perception >= dc) return { outcome: 'passive', signs: signs.map(s => ({ ...s, spottedBy: by(s.skill) })) };

  const passed = new Set((['Perception', 'Survival'] as const).filter(skill => roll(by(skill), skill) >= dc));
  if (!passed.size) return { outcome: 'ambush', signs };
  return { outcome: 'rolled', signs: signs.map(s => passed.has(s.skill) ? { ...s, spottedBy: by(s.skill) } : s) };
}
