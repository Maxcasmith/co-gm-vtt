// Directions in a town, worked out by the game from the town map, never by the narrator: who or what the party asked
// for (a place, a person's home, a street), then the way there along the named streets — the turns, the corners
// passed, and which house on which side. The DM only puts it in the speaker's mouth, so what an NPC says is what the
// map shows. Pure geometry here; townDirectionsFor is the campaign glue (actions.ts `directions`).
import { TOWN_WALK_MPS, isVisibleLocation, levenshtein, trackTown, type GroupColor, type TownMap, type TownPoint, type WorldMapState } from 'shared';
import { listEntitySlugs, readEntity, readManifest, readTownMap, readWorldMap, updateTownMap } from './storage.ts';
import { groupTrack, sceneFor } from './partyGroups.ts';
import { along, nameTown, nearestWay, streetPart, wayNamed } from './townAddresses.ts';
import { claimBuilding, hubOf, townHubs } from './townMap.ts';
import { compassHeading, linkedSlugs, npcMet } from './worldMap.ts';
import { typeOf } from './establishments/index.ts';

// ── Who or what they mean ────────────────────────────────────────────────────

const FILLER = new Set(['the', 'and', 'house', 'home', 'place', 'where', 'lives', 'live', 'living', 'find', 'mister', 'mistress', 'master', 'miss', 'mrs', 'old', 'young', 'their', 'his', 'her', 'from', 'here', 'way']);
const nameWords = (s: string) => s.toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z]+/).filter(w => w.length > 2 && !FILLER.has(w)).map(w => w.replace(/s$/, ''));
/** One word heard as another: the same, or a near-miss with the same first letter ("Emmet" for "Ennet", "Quil" for
 * "Quill") — never on a word of three letters, and never a different first letter ("hill" is not "mill"). */
const sounds = (a: string, b: string) => {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  return a[0] === b[0] && short >= 4 && levenshtein(a, b) <= (short >= 5 ? 2 : 1);
};

/** How much of `name` the words `said` name: the share of its words heard, 0–1. */
export function nameScore(said: string, name: string): number {
  const heard = nameWords(said), own = nameWords(name);
  return own.length ? own.filter(w => heard.some(h => sounds(h, w))).length / own.length : 0;
}

/** `met`: a person the party has met (or one off a notice they read) — whose name they'd know. */
export interface Candidate { kind: 'place' | 'person'; slug: string; name: string; names: string[]; place: string; met?: boolean }
export type Target = { kind: 'street'; way: number } | (Candidate & { score: number });

/** What `said` asks for: a street by its name alone, else the best-named place or person (half their name at least). */
export function resolveTarget(town: TownMap, candidates: Candidate[], said: string): Target | null {
  const bare = said.trim().replace(/^the\s+/i, '');
  const way = wayNamed(town, bare);
  if (way !== undefined && streetPart(bare) === bare.split(/\s+/).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ')) return { kind: 'street', way };
  const best = candidates
    .map(c => ({ ...c, score: Math.max(...c.names.map(n => nameScore(said, n))) }))
    .filter(c => c.score >= 0.5)
    .sort((a, b) => b.score - a.score)[0];
  if (best) return best;
  if (way !== undefined) return { kind: 'street', way };
  // An address, "number nine on Fern Anvil Row": the place at that number, else the street — never a building rolled
  // for the words (autoplay 2026-11-25: it made up "Stonehaven" for the Split Bell's own door).
  const on = bare.match(/^(?:.*?\b(?:number|no\.?|#)\s*([a-z]+|\d+)\s+)?.*?\b(?:on|along|down|up|off)\s+(?:the\s+)?(.+)$/i);
  const street = on ? wayNamed(town, on[2]!) : undefined;
  if (street === undefined) return null;
  const no = on![1] && (/^\d+$/.test(on![1]) ? Number(on![1]) : NUMBER_WORDS.indexOf(on![1].toLowerCase()) + 1);
  const at = no ? town.buildings.find(b => b.way === street && b.no === no)?.place : undefined;
  const there = at && candidates.find(c => c.kind === 'place' && c.place === at);
  return there ? { ...there, score: 1 } : { kind: 'street', way: street };
}
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

// ── The way there ────────────────────────────────────────────────────────────

/** A way's end this close to another way's line (metres) is a junction between them. */
const MEETS = 6;
/** A known place this close to a corner names it ("at the corner by the Mill"). */
const LANDMARK = 30;

type Junction = { to: number; at: TownPoint };

export function junctions(town: TownMap): Junction[][] {
  const ways = town.ways ?? [];
  const out: Junction[][] = ways.map(() => []);
  for (let i = 0; i < ways.length; i++) for (let j = 0; j < ways.length; j++) {
    if (i === j) continue;
    for (const end of [ways[j]!.path[0]!, ways[j]!.path.at(-1)!]) {
      if (along(end, ways[i]!.path).off >= MEETS) continue;
      if (!out[i]!.some(x => x.to === j)) out[i]!.push({ to: j, at: end });
      if (!out[j]!.some(x => x.to === i)) out[j]!.push({ to: i, at: end });
    }
  }
  return out;
}

/** The fewest-turns way through the street graph: each step the way taken and the corner it was entered at. */
function wayRoute(graph: Junction[][], from: number, to: number): Array<{ way: number; at: TownPoint | null }> | null {
  const prev = new Map<number, { from: number; at: TownPoint }>([[from, { from: -1, at: { x: 0, y: 0 } }]]);
  for (let queue = [from]; queue.length && !prev.has(to);) {
    const next: number[] = [];
    for (const w of queue) for (const j of graph[w] ?? []) if (!prev.has(j.to)) { prev.set(j.to, { from: w, at: j.at }); next.push(j.to); }
    queue = next;
  }
  if (!prev.has(to)) return null;
  const legs: Array<{ way: number; at: TownPoint | null }> = [];
  for (let w = to; w !== from; w = prev.get(w)!.from) legs.unshift({ way: w, at: prev.get(w)!.at });
  legs.unshift({ way: from, at: null });
  return legs;
}

const sub = (a: TownPoint, b: TownPoint) => ({ x: a.x - b.x, y: a.y - b.y });
/** The direction of travel along `path` at `s`, going up the path (`up`) or down it. */
function heading(path: TownPoint[], s: number, up: boolean): TownPoint {
  let run = 0;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!, b = path[k]!, seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (s <= run + seg || k === path.length - 1) { const d = sub(b, a), l = Math.hypot(d.x, d.y) || 1; return up ? { x: d.x / l, y: d.y / l } : { x: -d.x / l, y: -d.y / l }; }
    run += seg;
  }
  return { x: 1, y: 0 };
}
/** +y is south, so a positive cross product is a turn to the right. */
const cross = (a: TownPoint, b: TownPoint) => a.x * b.y - a.y * b.x;
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (n: number) => ORDINAL[n - 1] ?? `${n}th`;

export interface Route { text: string; metres: number }

/**
 * Directions from `start` (on way `startWay`) to building `target` of the town, or onto a street (`target` a way).
 * `names` (slug → name) are the places the party knows, for corners. Null when no streets join them.
 */
export function route(town: TownMap, start: TownPoint, startWay: number, target: { building: number } | { way: number }, names: Record<string, string>): Route | null {
  const ways = town.ways!;
  const goalWay = 'way' in target ? target.way : town.buildings[target.building]!.way!;
  const legs = wayRoute(junctions(town), startWay, goalWay);
  if (!legs) return null;
  // A corner is named once, and never by where they start or where they're going.
  const startPlace = town.buildings.find(b => Math.hypot(b.x - start.x, b.y - start.y) < 0.5)?.place;
  const used = new Set<string>(startPlace ? [startPlace] : []);
  const corner = (p: TownPoint, not?: string) => town.buildings
    .filter(b => b.place && names[b.place] && b.place !== not && !used.has(b.place) && Math.hypot(b.x - p.x, b.y - p.y) < LANDMARK)
    .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
  const goal = 'building' in target ? town.buildings[target.building]! : null;
  const parts: string[] = [];
  let at = start, metres = 0;
  for (let k = 0; k < legs.length - 1; k++) {
    const way = ways[legs[k]!.way]!, next = legs[k + 1]!, turnAt = next.at!;
    const s0 = along(at, way.path).s, s1 = along(turnAt, way.path).s;
    metres += Math.abs(s1 - s0);
    const by = corner(turnAt, goal?.place);
    if (by) used.add(by.place!);
    const short = Math.abs(s1 - s0) < LANDMARK;
    // Which way they turn: along this street into the corner, then along the next one out of it, toward what's next.
    const inDir = heading(way.path, s1, s1 >= s0);
    const nextWay = ways[next.way]!, sIn = along(turnAt, nextWay.path).s;
    const toward = legs[k + 2]?.at ?? goal ?? nextWay.path.at(-1)!;
    const sOut = along(toward, nextWay.path).s;
    const outDir = heading(nextWay.path, sIn, sOut >= sIn);
    const turn = Math.atan2(cross(inDir, outDir), inDir.x * outDir.x + inDir.y * outDir.y);
    const how = Math.abs(turn) < 0.5 ? 'carry straight on into' : turn > 0 ? 'turn right into' : 'turn left into';
    parts.push(short
      ? `${k ? '' : `from ${way.name}, `}${how} ${nextWay.name}${by ? ` by ${names[by.place!]}` : ''}`
      : `${k ? 'follow' : 'head'} ${compassHeading(turnAt.x - at.x, turnAt.y - at.y)} along ${way.name}${by ? ` to the corner by ${names[by.place!]}` : ''}, then ${how} ${nextWay.name}`);
    at = turnAt;
  }
  const last = ways[goalWay]!;
  if (!goal) {
    const text = parts.length ? `${parts.join('; ')}.` : `They're on ${last.name} already.`;
    return { text, metres };
  }
  // The house: counted along its own side from where they come onto the street, as anyone would point it out.
  const sFrom = along(at, last.path).s, sTo = along(goal, last.path).s, up = sTo >= sFrom;
  metres += Math.abs(sTo - sFrom);
  const dir = heading(last.path, sTo, up);
  const sideOf = (b: { x: number; y: number }) => Math.sign(cross(dir, sub(b, along(b, last.path).foot)));
  const side = sideOf(goal);
  const passed = town.buildings.filter(b => b.way === goalWay && b !== goal && sideOf(b) === side && (() => { const s = along(b, last.path).s; return up ? s > sFrom && s < sTo : s < sFrom && s > sTo; })()).length;
  const lr = side > 0 ? 'right' : 'left';
  const compass = compassHeading(goal.x - along(goal, last.path).foot.x, goal.y - along(goal, last.path).foot.y);
  const house = `the ${ordinal(passed + 1)} house on the ${lr} (the ${compass} side) — number ${goal.no} ${last.name}`;
  const text = parts.length
    ? `${parts.join('; ')}; it's ${house}.`
    : `It's on ${last.name}, the street they're on: ${up ? 'one way' : 'the other way'} along it, ${house}.`;
  return { text, metres };
}

export const walkMinutes = (metres: number) => Math.max(1, Math.round(metres / TOWN_WALK_MPS / 60));

// ── Campaign glue ────────────────────────────────────────────────────────────

/** The places of the town (any — a local knows where the hidden ones are) and the people living in them. */
// A world starts with thousands of NPCs: only those whose slug the words name are read (a slug is its name, kebab-cased).
async function candidatesIn(cid: string, map: WorldMapState, settlement: string, said: string): Promise<Candidate[]> {
  const places = new Set(townHubs(map, settlement));
  const out: Candidate[] = [...places].map(slug => ({ kind: 'place' as const, slug, name: map.locations[slug]!.name, names: [map.locations[slug]!.name, ...map.locations[slug]!.aliases], place: slug }));
  for (const slug of (await listEntitySlugs(cid, 'npc')).filter(s => nameScore(said, s.replace(/-\d+$/, '').replace(/-/g, ' ')) >= 0.5)) {
    const md = await readEntity(cid, 'npc', slug, ['profile']);
    const home = md?.match(/\*\*Found at:\*\*\s*\[\[([^\]]+)\]\]/)?.[1] ?? [...linkedSlugs(md ?? '')].find(s => places.has(s));
    const name = md?.match(/^# (.+)$/m)?.[1]?.trim();
    if (md && name && home && places.has(home)) out.push({ kind: 'person', slug, name, names: [name], place: home, met: npcMet(md) || /\*\*Posted a missive:\*\*/.test(md) });
  }
  return out;
}

/** `kind`: they asked for a kind of place ("a smithy"), not one by name — the caller shows the doors nearby instead. */
export interface Directions { line: string; light?: string; kind?: true }

/** `directions`: the way from where the group stands to what `said` asks for, as a Game result line for the DM. `light`
 * is a hidden place the answer puts on the party's map (the caller applies it, as a RUMOR would). */
export async function townDirectionsFor(cid: string, tracks: GroupColor[] | null, speaker: string, said: string): Promise<Directions> {
  const [map, manifest, track] = await Promise.all([readWorldMap(cid), readManifest(cid), groupTrack(cid, tracks)]);
  const settlement = map && trackTown(map, track);
  if (!map || !settlement || !manifest) return { line: `${speaker} asked the way, but the group is not in a town — answer from what is plainly there` };
  const townName = map.locations[settlement]?.name ?? settlement;
  const unknown = { line: `${speaker} asked the way to "${said}". The game knows no such place, person or street in ${townName}: whoever they asked has never heard of it and says so — no directions, nothing invented, no [[RUMOR]]` };
  const candidates = await candidatesIn(cid, map, settlement, said);
  const hub = hubOf(map, settlement, (await sceneFor(cid, manifest, tracks)).currentLocation ?? null);
  let found: Target | null = null, building = -1, result: Route | null = null;
  await updateTownMap(cid, settlement, async town => {
    if (!town) return town;
    // A town saved before streets had names, asked about before anyone's map showed it: named now, as townStateFor would.
    nameTown(town, Object.fromEntries(townHubs(map, settlement).map(h => [h, map.locations[h]!.name])));
    found = resolveTarget(town, candidates, said);
    if (!found) return town;
    const from = town.buildings.find(b => hub && b.place === hub);
    const start = from ?? { x: 0, y: 0 };
    const startWay = from?.way ?? nearestWay(town.ways!, start)!.i;
    if (found.kind !== 'street') {
      // A hidden address nobody has seen gets its building now — on its own street when its name has one; a point of
      // interest (a well, a bell post) its street spot instead.
      const b = claimBuilding(town, found.place, start, wayNamed(town, map.locations[found.place]!.name), map.locations[found.place]!.poi);
      building = town.buildings.indexOf(b);
    }
    const lit = (slug: string) => !!map.locations[slug] && isVisibleLocation(map.locations[slug]!);
    const names = Object.fromEntries(town.buildings.filter(b => b.place && lit(b.place)).map(b => [b.place!, map.locations[b.place!]!.name]));
    result = route(town, start, startWay, found.kind === 'street' ? { way: found.way } : { building }, names);
    return town;
  });
  const target = found as Target | null, way = result as Route | null;
  if (!target) {
    if (namedWords(said).length) return unknown;
    if (typeOf(said)) return { line: '', kind: true };
    return { line: `${speaker} asked the way to ${said.trim()} — not a place in ${townName} the game knows. Answer from what is plainly there and the world map; name no street, house or place of your own` };
  }
  const what = target.kind === 'street' ? `the street ${said.trim()}` : target.kind === 'person' ? `${target.name}'s home, ${map.locations[target.place]!.name}` : map.locations[target.place]!.name;
  if (!way) return { line: `${speaker} asked the way to ${what}. The game found no way through the streets to it — whoever they asked points vaguely and admits they're not sure; nothing invented, no [[RUMOR]]` };
  const light = target.kind !== 'street' && !isVisibleLocation(map.locations[target.place]!) ? map.locations[target.place]!.name : undefined;
  return {
    line: `${speaker} asked the way to ${what}, here in ${townName}. Whoever answers knows it and gives these directions in their own voice — the game's, true to the town map: round them off if they like, but never change a street, a turn, the side or the house, and add no street or landmark of their own. ${way.text} About ${walkMinutes(way.metres)} minute${walkMinutes(way.metres) === 1 ? '' : 's'}' walk.${light ? ` ${light} is now on the party's town map — no [[RUMOR]] for it.` : ''}`,
    ...(light ? { light } : {}),
  };
}

// ── Going somewhere by name ──────────────────────────────────────────────────

/** Capitalised words that aren't a kind of building ("the Inn"), or a "Name's" — a particular someone or somewhere. */
export function namedWords(into: string): string[] {
  const caps = [...into.matchAll(/\b([A-Z][a-z'’]{2,})\b/g)].map(m => m[1]!.replace(/['’]s$/, '')).filter(w => !/^(The|A|An)$/.test(w) && !typeOf(w));
  const owners = [...into.matchAll(/(?:^|\s)(?!the\s|a\s)(\w+)['’]s\b/gi)].map(m => m[1]!).filter(w => !/^(the|a|an|my|our|his|her|their)$/i.test(w) && !typeOf(w));
  return [...new Set([...caps, ...owners.map(w => w[0]!.toUpperCase() + w.slice(1).toLowerCase())])];
}

export type TravelTarget = { go: string } | { ooc: string } | { street: string } | null;

/** travel `into` something the party names: a place they know, or the home of someone they know, is where they go; a
 * name the game has never given them — or one it has, without saying where — is answered out of character, so nothing
 * is made up. Null for anything else (a kind of building, a street): the establishment tables handle it. */
export async function travelTarget(cid: string, tracks: GroupColor[] | null, into: string): Promise<TravelTarget> {
  const [map, track] = await Promise.all([readWorldMap(cid), groupTrack(cid, tracks)]);
  const settlement = map && trackTown(map, track);
  if (!map || !settlement) return null;
  const town = await readTownMap(cid, settlement);
  if (!town?.ways?.length) return null;
  const lit = (slug: string) => !!map.locations[slug] && isVisibleLocation(map.locations[slug]!);
  const candidates = await candidatesIn(cid, map, settlement, into);
  const target = resolveTarget(town, candidates, into);
  // A street of the town by name is walked to, never a building rolled for it ("Old Water Mews" read as a stable —
  // a mews is one — and the party was put in a made-up stable, autoplay 2026-11-23).
  if (target?.kind === 'street') return { street: town.ways![target.way]!.name };
  if (target) {
    if (lit(target.place)) return { go: map.locations[target.place]!.name };
    return { ooc: target.kind === 'person' && target.met
      ? `(Out of character: you don't know where ${target.name} lives yet — ask someone the way.)`
      : "(Out of character: you don't know where that is yet — ask someone the way.)" };
  }
  // Nothing matched: a name of its own that the game never gave them is made up.
  const known = [map.locations[settlement]!.name, ...(town.ways ?? []).map(w => w.name), ...candidates.filter(c => c.kind === 'place' ? lit(c.place) : c.met).flatMap(c => c.names)];
  const heard = new Set(known.flatMap(n => n.toLowerCase().split(/[^a-z]+/)));
  const unknown = namedWords(into).filter(w => !heard.has(w.toLowerCase()));
  if (!unknown.length) return null;
  const what = into.trim().replace(/^(the|a|an)\s+/i, '');
  return { ooc: `(Out of character: where are you trying to go? I haven't mentioned ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}.)` };
}

/** Arriving, in narration: the party reaching, entering or standing at a place. */
const ARRIVES = /\b(?:reach|reaches|reached|arrive|arrives|arrived|step|steps|stepped|walk|walks|walked|come|comes|came|enter|enters|entered|push|pushes|pushed|stand|stands|standing|duck|ducks|ducked|find yourselves|find yourself)\b/i;

/** Backup for TRAVEL: narration that brings the party to a place of their town by name ("you reach the stone archway of
 * Candle Court") with no TRAVEL — the game still had them where they were, so the people there and the quests theirs
 * weren't (autoplay 2026-11-24). The place's name when one the party knows is named within a clause of an arrival, and
 * it isn't where they already are; else null. */
export async function arrivedAt(cid: string, tracks: GroupColor[] | null, narration: string): Promise<string | null> {
  const [map, manifest, track] = await Promise.all([readWorldMap(cid), readManifest(cid), groupTrack(cid, tracks)]);
  const settlement = map && trackTown(map, track);
  if (!map || !settlement || !manifest) return null;
  const here = (await sceneFor(cid, manifest, tracks)).currentLocation;
  // Said aloud is directions, not where the party went (autoplay 2026-11-25: "until you reach the corner by The Split
  // Bell" in a merchant's directions moved them there).
  const prose = narration.replace(/\[\[[^\]]*\]\]/g, '').replace(/["“]([^"”]*)["”]/g, (_q, inner: string) => inner.trim().split(/\s+/).length > 4 ? ' ' : inner); // speech, not a sign's few words
  const sentences = prose.split(/[.;!?]/);
  for (const slug of townHubs(map, settlement)) {
    const loc = map.locations[slug];
    if (!loc || slug === here || !isVisibleLocation(loc)) continue;
    const name = loc.name.replace(/^the\s+/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const named = new RegExp(`\\b${name}\\b`, 'i');
    // The party's own arrival, and the place named there or in the sentence after ("You turn onto West Fold Row. The
    // first building is Stoneforge Cottage") — never one they pass or head for.
    for (const [i, s] of sentences.entries()) {
      if (!ARRIVES.test(s) || !/\byou\b/i.test(s)) continue;
      const at = [s, sentences[i + 1] ?? ''].find(t => named.test(t));
      // "You step out from the Weigh House yard onto …" is the place left, not reached (autoplay 2026-11-25).
      if (at && !/\b(?:past|toward|towards|away from|leav\w*|behind|beyond|from|out of)\b/i.test(at)) return loc.name;
    }
  }
  return null;
}

/** The RUMOR backup: a place of the world map the party hasn't heard of, named in full in the narration or an NPC's
 * words ("into Splitcap Cave", said twice with no RUMOR — autoplay 2026-11-25). Its name, else null; one per reply.
 * Matched as written (a proper name, case kept), so "a cave" is never a site. */
export async function heardOf(cid: string, text: string): Promise<string | null> {
  const map = await readWorldMap(cid);
  if (!map) return null;
  const plain = text.replace(/\[\[[^\]]*\]\]/g, ' ');
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hit = Object.values(map.locations).filter(l => !isVisibleLocation(l) && l.name.replace(/^the\s+/i, '').length >= 5)
    .find(l => new RegExp(`\\b${esc(l.name.replace(/^the\s+/i, ''))}\\b`).test(plain));
  return hit?.name ?? null;
}
