import type { Character, GroupColor, MapLocation, VoyageEvent, VoyageMode, WorldMapState } from 'shared';
import {
  PERMANENT_GROUP_TRACKS, activeSplit, arrivalFor, coinText, continentAt, isPort, landmassOf, payCoins,
  eatFood, pickFood, trackOf, trackTown, voyageQuote, type VoyageQuote,
} from 'shared';
import { io, playerSocketIds } from './state.ts';
import { getHouseRules, listCharacters, readManifest, readWorldMap, updateCharacter, updateWorldMap } from './storage.ts';
import { advanceClock } from './effects.ts';
import { getPartyGroups, postChat, updateScene } from './partyGroups.ts';
import { applyLongRest } from './rest.ts';
import { MOTIVES } from './travelEvents.ts';
import { continentEvents, startContinent } from './continentGen.ts';
import { broadcastWorldMap, exhaustionDeath } from './socketHandlers/worldMap.ts';
import { tickWorldForRest } from './socketHandlers/rest.ts';
import { dispatchDMResponse } from './session.ts';
import { logError } from './logger.ts';

// Voyages (shared voyage.ts has the rules both sides quote): the whole party books passage from a
// port or an airship city to another continent. Quiet days pass in one go; each is a Long Rest that
// eats a ration. A day with an event stops the voyage there — the DM plays it from a brief — until
// the party carries on. On arrival the party walks off in the far shore's port or city; if that
// continent is still being generated (continentGen.ts), the ship waits offshore until it's ready.

/** Chance a day at sea or in the air brings something — a few per crossing. */
const DAILY_CHANCE = 0.25;
const HOSTILE_SHARE = 0.4;

// ponytail: small fixed tables — genre-aware ones when these start to repeat in play.
const ACTORS: Record<VoyageMode, Record<VoyageEvent['kind'], string[]>> = {
  ship: {
    hostile: ['pirates', 'a sea monster', 'raiders from the deep', 'mutineers among the crew', 'a cursed ship and its crew'],
    peaceful: ['castaways adrift', 'a merchant ship in distress', 'a fellow passenger with a secret', 'a strange creature following the ship', 'a storm the crew needs every hand for'],
  },
  airship: {
    hostile: ['sky pirates', 'a winged beast', 'a saboteur aboard', 'a storm spirit', 'raiders from a cloud-top eyrie'],
    peaceful: ['a stowaway', 'a fellow passenger with a secret', 'another airship signalling for help', 'a crewman fallen ill with something strange', 'a storm front the crew must fly through'],
  },
};
const pick = <T>(xs: readonly T[], rand: () => number): T => xs[Math.floor(rand() * xs.length)]!;

/** Today's event, or null for a quiet day. */
export function rollVoyageDay(mode: VoyageMode, day: number, rand: () => number = Math.random, force = false): VoyageEvent | null {
  if (!force && rand() >= DAILY_CHANCE) return null;
  const kind = rand() < HOSTILE_SHARE ? 'hostile' : 'peaceful';
  return { kind, actor: pick(ACTORS[mode][kind], rand), motive: pick(MOTIVES[kind], rand), day };
}

/** Where the party stands to set out: its town, if that's a port (ship) or an airship city. */
export function departure(map: WorldMapState, track: GroupColor, mode: VoyageMode): { slug: string; place: MapLocation } | string {
  const slug = trackTown(map, track);
  const place = slug ? map.locations[slug] : undefined;
  if (!slug || !place) return 'You have to be in a port or a city to book passage';
  if (mode === 'ship' && !isPort(place)) return `${place.name} isn't a port — ships sail from the coast`;
  if (mode === 'airship' && !place.airport) return `No airships fly from ${place.name} — they leave from capitals and cities`;
  return { slug, place };
}

/** Everyone still alive travels — and pays. */
const travellers = async (cid: string) => (await listCharacters(cid)).filter(c => !c.deathState);

/** Why the party can't book this voyage right now, or the quote it would pay. */
export async function voyageCheck(cid: string, player: string, to: string, mode: VoyageMode): Promise<string | { quote: VoyageQuote; from: string; party: Character[] }> {
  if (mode !== 'ship' && mode !== 'airship') return 'Unknown way to travel';
  const [map, groups] = await Promise.all([readWorldMap(cid), getPartyGroups(cid)]);
  if (!map?.world) return 'This world has no other continents';
  if (map.voyage) return 'The party is already under way';
  if (activeSplit(groups)) return 'The whole party has to sail together — regroup first';
  const dest = map.world.continents.find(c => c.id === to);
  if (!dest) return 'No such land';
  const track = trackOf(groups, player);
  const from = departure(map, track, mode);
  if (typeof from === 'string') return from;
  if (continentAt(map, from.place.hex) === to) return `You're already on ${dest.name}`;
  const quote = voyageQuote(landmassOf(map.seed), from.place.hex, to, mode);
  const party = await travellers(cid);
  const broke = party.filter(c => !payCoins(c, quote.fareCp)).map(c => c.name);
  if (broke.length) return `${broke.join(', ')} can't pay the ${coinText(quote.fareCp)} fare`;
  return { quote, from: from.slug, party };
}

/** Takes the fares, puts the party aboard and sets out. Starts the far shore's generation if it
 * has none yet. Refusal string, or null once under way. */
export async function setSail(cid: string, player: string, to: string, mode: VoyageMode): Promise<string | null> {
  listenForLandfall();
  const check = await voyageCheck(cid, player, to, mode);
  if (typeof check === 'string') return check;
  const { quote, from, party } = check;
  for (const c of party) {
    await updateCharacter(cid, c.id, fresh => ({ ...fresh, ...(payCoins(fresh, quote.fareCp) ?? {}) }));
    const sid = playerSocketIds.get(c.id);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: c.id });
  }
  const map = await updateWorldMap(cid, m => {
    m.voyage = { mode, from, to, day: 0, days: quote.days };
    m.towns = {};
    return m;
  });
  if (!map) return 'The campaign has no map';
  await updateScene(cid, null, scene => { scene.currentLocation = null; scene.npcs = []; scene.factions = []; scene.connectedZones = []; });
  const dest = map.world!.continents.find(c => c.id === to)!;
  await postChat(cid, {
    text: `The party boards ${mode === 'ship' ? 'a ship' : 'an airship'} at ${map.locations[from]?.name}, bound for ${dest.name} — ${quote.days} day${quote.days === 1 ? '' : 's'} ${mode === 'ship' ? 'at sea' : 'in the air'}. Each paid ${coinText(quote.fareCp)}.`,
    senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true,
  }, 'all');
  if (!arrivalFor(map, to, mode, map.locations[from]!.hex)) void startContinent(cid, to, mode).catch(err => logError('voyage:startContinent', err));
  await sailOn(cid);
  return null;
}

/** One serialised voyage driver per campaign — a continue and a landing can't race each other. */
const sailing = new Map<string, Promise<void>>();
export function sailOn(cid: string, force = false): Promise<void> {
  const next = (sailing.get(cid) ?? Promise.resolve()).then(() => sail(cid, force)).catch(err => logError('voyage:sail', err));
  sailing.set(cid, next);
  return next;
}

/** Days pass until something happens or the voyage arrives. Each day: a day on the clock, a Long
 * Rest for everyone (fed from the whole party's packs, smallest food first — rules/food.ts), a roll for an event. */
async function sail(cid: string, force: boolean): Promise<void> {
  const start = (await readWorldMap(cid))?.voyage;
  if (!start || start.paused || start.landing) return;
  const { foodPerHead } = await getHouseRules(cid);
  let hungry = 0;
  let day = start.day, event: VoyageEvent | null = null;
  while (day < start.days && !event) {
    day++;
    await advanceClock(cid, 24 * 3600);
    const aboard = await travellers(cid);
    const eaten = pickFood(aboard.flatMap(c => (c.inventory ?? []).map(item => ({ item, charId: c.id }))), foodPerHead * aboard.length);
    if (!eaten) hungry++;
    for (const c of aboard) {
      const picks = (eaten ?? []).filter(e => e.entry.charId === c.id).map(e => ({ itemId: e.entry.item.id, qty: e.qty }));
      const outcome = applyLongRest({ ...c, inventory: eatFood(c.inventory ?? [], picks) }, !!eaten);
      await updateCharacter(cid, c.id, fresh => ({ ...fresh, ...outcome }));
      await exhaustionDeath(cid, { ...c, ...outcome });
      const sid = playerSocketIds.get(c.id);
      if (sid) io.to(sid).emit('character:reward:update', { characterId: c.id });
    }
    event = rollVoyageDay(start.mode, day, Math.random, force && day === start.day + 1);
  }
  const passed = day - start.day;
  const map = await updateWorldMap(cid, m => {
    if (!m.voyage) return null;
    m.voyage = { ...m.voyage, day, ...(event ? { paused: true, event } : {}) };
    m.marchHours = {};
    return m;
  });
  if (!map?.voyage) return;
  const worldEvents = await tickWorldForRest(cid, passed * 24);
  const where = start.mode === 'ship' ? 'at sea' : 'in the air';
  const hungryText = hungry ? `The party went hungry ${hungry === 1 ? 'one night' : `${hungry} nights`}.` : '';
  const lines = [
    passed > (event ? 1 : 0) ? `${event ? passed - 1 : passed} quiet day${passed - (event ? 1 : 0) === 1 ? '' : 's'} pass ${where}.` : '',
    event ? `Day ${day} of ${start.days}: something happens.` : '',
    hungryText ? `Not enough food: ${hungryText}` : '',
    worldEvents ? `Meanwhile: ${worldEvents}` : '',
  ].filter(Boolean);
  if (lines.length) await postChat(cid, { text: lines.join(' '), senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true }, 'all');
  await broadcastWorldMap(cid);
  if (event) { dispatchDMResponse(cid, 'all'); return; }
  await land(cid);
}

/** The event's been played: the voyage carries on. */
export async function carryOn(cid: string): Promise<string | null> {
  const map = await updateWorldMap(cid, m => {
    if (!m.voyage?.paused) return null;
    delete m.voyage.event;
    m.voyage.paused = false;
    return m;
  });
  if (!map?.voyage || map.voyage.paused) return 'Nothing to carry on from';
  await sailOn(cid);
  return null;
}

/** Arrived: the party walks off at the far shore's port or airship city — or, if it has none yet
 * (still generating), the voyage waits offshore and lands when continentGen says it's ready. */
async function land(cid: string): Promise<void> {
  const map = await readWorldMap(cid);
  const v = map?.voyage;
  if (!map || !v || v.paused || v.day < v.days) return;
  const fromHex = map.locations[v.from]?.hex ?? { q: 0, r: 0 };
  const arrival = arrivalFor(map, v.to, v.mode, fromHex);
  const dest = map.world?.continents.find(c => c.id === v.to);
  if (!arrival) {
    if (!v.landing) {
      await updateWorldMap(cid, m => { if (m.voyage) m.voyage.landing = true; });
      await postChat(cid, { text: `${dest?.name ?? 'The far shore'} is in sight — the ${v.mode === 'ship' ? 'ship' : 'airship'} waits to make landfall.`, senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true }, 'all');
      await broadcastWorldMap(cid);
    }
    return;
  }
  const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
  const groups = await getPartyGroups(cid);
  await updateWorldMap(cid, m => {
    const place = m.locations[arrival]!;
    for (const track of new Set<GroupColor>([...groups.tracks, PERMANENT_GROUP_TRACKS[0]!])) {
      m.groupHexes[track] = place.hex;
      m.towns = { ...m.towns, [track]: arrival };
    }
    place.revealed = true;
    place.visitedAt ??= now;
    delete m.voyage;
  });
  await updateScene(cid, null, scene => { scene.currentLocation = arrival; scene.npcs = []; scene.factions = []; scene.connectedZones = []; });
  await postChat(cid, {
    text: `After ${v.days} day${v.days === 1 ? '' : 's'} ${v.mode === 'ship' ? 'at sea' : 'in the air'}, the party arrives at ${map.locations[arrival]!.name} on ${dest?.name ?? 'a new continent'}.`,
    senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true,
  }, 'all');
  await broadcastWorldMap(cid);
  dispatchDMResponse(cid, 'all');
}

/** A voyage waiting offshore whose far shore is ready now puts in. */
export async function landIfReady(cid: string): Promise<void> {
  const map = await readWorldMap(cid);
  const v = map?.voyage;
  if (!map || !v?.landing || !arrivalFor(map, v.to, v.mode, map.locations[v.from]?.hex ?? { q: 0, r: 0 })) return;
  await updateWorldMap(cid, m => { if (m.voyage) m.voyage.landing = false; });
  await sailOn(cid);
}

// The far shore finished its first pass while the party waited offshore: land now. Registered on
// first use (setSail, a socket joining) rather than at load, so import order can't matter.
let listening = false;
export function listenForLandfall(): void {
  if (listening) return;
  listening = true;
  continentEvents.on('ready', cid => { void landIfReady(cid).catch(err => logError('voyage:ready', err)); });
}
