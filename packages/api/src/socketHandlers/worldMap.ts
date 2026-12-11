import type { GroupColor, Hex, LocationDetail, TownState, TravelEventSign, WorldMapState } from 'shared';
import { endSummonsOfDead } from '@/combat/runtime/summons.ts';
import { EXHAUSTION_MAX, MARCH_STEP_MS, hexEquals, isVisibleLocation, playerWorldMap, regionAt, routeHours, trackOf, trackTown } from 'shared';
import { io, campaignRoom, gmRoom, fightOf, locationOf, playerSocketIds, availableNemeses, getStateEngine } from '../state.ts';
import { getCharacter, listCharacters, listEntitySlugs, placeNameKey, readCampaignFile, readEntity, readManifest, readNemeses, readNotes, readQuests, VISIBLE_QUEST_STATUSES, readTownMap, readWorldMap, updateCharacter, updateTownMap, updateWorldMap, writeEntityPart } from '../storage.ts';
import { advanceClock } from '../effects.ts';
import { audienceTracks, getPartyGroups, postChat, toTracks, updateScene } from '../partyGroups.ts';
import { endCombatDefeated } from '../combat/runtime/lifecycle.ts';
import {
  exhaustionMessage, forcedMarchExhaustion, linkedSlugs, marchRefusal, mdSection, npcLocationField, npcMet, npcRole, playerDescription,
  searchHex, searchMessage, terrainFor, trackHex, travel, travelMessage, travelTo, type EventRoll, type StartedEvent,
} from '../worldMap.ts';
import { openPoll, openPollOf } from '../polls.ts';
import { noticeTrouble, type Watcher } from '../travelEvents.ts';
import { nameTown, wayNamed } from '../townAddresses.ts';
import { ensureBoard } from '../missives.ts';
import { playerQuest } from '../quests/questLog.ts';
import { claimBuilding, entityField, hubOf, namedNeighbour, layoutTown, playerTownMap, townGates, townEntrance, townHubs, townRivers, townTier } from '../townMap.ts';
import { townFigures } from '@/eventFigures.ts';
import { onMarch } from '@/storyEvents/engine.ts';
import { rollCheck } from '../combat/runtime/rolls.ts';
import { seatTokens } from '../townZones.ts';
import { keptDie } from '../combat/dice.ts';
import { dispatchDMResponse } from '../session.ts';
import { logError } from '../logger.ts';
import { LLM_STUB } from '../providers/stub.ts';
import { inSession, type JoinContext } from './context.ts';
import { cachedMeta } from '@/coGm/gateCache.ts';
import { newTown } from '@/coGm/townEdit.ts';

/** Hex travel and search are for the open world — in town the Adventure Log moves the party. */
const IN_TOWN = 'You\'re in town — tell the DM where you\'re heading';
const KNOWN_PLACE = 'Nothing left to find here — this place is already known';

/** Sends every player the map as they may see it, and each group its town. No-op for a campaign
 * without a map. The whole party shares one map even while split — a place one group lights stays
 * lit for everyone. */
export async function broadcastWorldMap(cid: string): Promise<void> {
  const map = await readWorldMap(cid);
  if (!map) return;
  io.to(campaignRoom(cid)).emit('map:state', playerWorldMap(map));
  // A co-GM game's GM seat gets the whole map — hidden places, and the travel event a group just met (docs/CO-GM.md).
  io.to(gmRoom(cid)).emit('gm:world', map);
  const [groups, manifest] = await Promise.all([getPartyGroups(cid), readManifest(cid)]);
  for (const track of groups.tracks) {
    const location = (groups.scenes?.[track] ?? manifest)?.currentLocation ?? null;
    (await toTracks(cid, [track])).emit('town:state', await townStateFor(cid, map, track, location));
  }
}

/** A group's town as its players see it — laid out and saved the first time it's asked for (once
 * the town has places), with any place added since moved into a building near where the group is.
 * Null town out in the world, or while the town's places are still being generated. */
export async function townStateFor(cid: string, map: WorldMapState, track: GroupColor, location: string | null): Promise<TownState> {
  const groups = await getPartyGroups(cid);
  const settlement = trackTown(map, track);
  const hubs = settlement ? townHubs(map, settlement) : [];
  // A co-GM game's GM draws its towns (docs/CO-GM.md, chunk 4b): blank at first, places put in buildings by hand.
  const drawn = cachedMeta(cid)?.mode === 'co-gm';
  if (!settlement || !map.locations[settlement] || (!hubs.length && !drawn)) return { town: null, hub: null };
  const hub = hubOf(map, settlement, location);
  const town = await updateTownMap(cid, settlement, async current => {
    const t = current ?? (drawn ? await newTown(cid, map, settlement) : layoutTown({
      slug: settlement, name: map.locations[settlement]!.name, seed: `${map.seed}:${settlement}`, water: map.locations[settlement]!.water,
      tier: townTier(map, settlement, await readEntity(cid, 'location', settlement)),
      hubs: await Promise.all(hubs.map(async slug => ({ slug, kind: entityField(await readEntity(cid, 'location', slug), 'Kind'), poi: map.locations[slug]!.poi }))),
      gates: townGates(map, settlement), rivers: townRivers(map, settlement),
    }));
    const near = t.buildings.find(b => hub && b.place === hub) ?? { x: 0, y: 0 };
    const names = Object.fromEntries(hubs.map(h => [h, map.locations[h]!.name]));
    // A town saved before streets had names gets them now, once — a place already named for a street keeps it.
    nameTown(t, names);
    // A place whose address names one of the town's streets ("Weirside Cot, Mill Lane" — its name or an alias) stands on that street.
    const wayOf = (h: string) => [names[h]!, ...(map.locations[h]!.aliases ?? [])].map(n => wayNamed(t, n)).find(w => w !== undefined);
    // A point of interest (a well, a bell post — MapLocation.poi) gets a street spot, not a house.
    if (!drawn) for (const h of hubs) claimBuilding(t, h, namedNeighbour(t, names, h) ?? near, wayOf(h), map.locations[h]!.poi);
    seatTokens(cid, t, (await listCharacters(cid)).map(c => c.name).filter(name => trackOf(groups, name) === track), hub, townEntrance(t, map, track));
    return t;
  });
  // People a world event has standing in the streets right now (eventFigures.ts).
  const figures = town ? await townFigures(cid, map, town, settlement) : [];
  return { town: town && playerTownMap(town, map, drawn ? null : await ensureBoard(cid, map, settlement)), hub, ...(figures.length ? { figures } : {}) };
}

/** A visible place's (or region's) panel — null for anything hidden, so nothing about an unseen
 * place ever reaches a player. */
export async function locationDetail(cid: string, map: WorldMapState, slug: string): Promise<LocationDetail | null> {
  const place = map.locations[slug];
  if (!place || !isVisibleLocation(place)) return null;
  const ref = (s: string | null | undefined) => {
    const l = s ? map.locations[s] : undefined;
    return l && isVisibleLocation(l) ? { slug: s!, name: l.name } : undefined;
  };
  const children = Object.entries(map.locations)
    .filter(([, l]) => l.parent === slug && isVisibleLocation(l))
    .map(([s, l]) => ({ slug: s, name: l.name, visited: l.visitedAt !== undefined }));
  // A place's NPCs, quests and notes include those of the places inside it.
  const places = new Set([slug, ...children.map(c => c.slug)]);
  const placeKeys = new Set([...places].map(s => placeNameKey(map.locations[s]!.name)));

  const [md, quests, notes, npcSlugs, placeFiles] = await Promise.all([
    readEntity(cid, 'location', slug),
    readQuests(cid, VISIBLE_QUEST_STATUSES),
    readNotes(cid),
    listEntitySlugs(cid, 'npc'),
    Promise.all([...places].map(s => readEntity(cid, 'location', s))),
  ]);
  const linkedFromPlaces = new Set(placeFiles.flatMap(f => [...linkedSlugs(f ?? '')]));
  const npcs = (await Promise.all(npcSlugs.map(async s => {
    const npc = await readEntity(cid, 'npc', s);
    if (!npc || !npcMet(npc)) return null;
    const field = npcLocationField(npc);
    const here = linkedFromPlaces.has(s)
      || [...linkedSlugs(npc)].some(l => places.has(l))
      || (field !== undefined && placeKeys.has(placeNameKey(field)));
    if (!here) return null;
    const role = npcRole(npc);
    return { slug: s, name: npc.match(/^# (.+)$/m)?.[1]?.trim() ?? s, ...(role ? { role } : {}) };
  }))).filter(n => n !== null);

  const parent = ref(place.parent);
  const region = place.kind === 'region' ? undefined : ref(regionAt(map, place.hex));
  return {
    slug, name: place.name, kind: place.kind, visited: place.visitedAt !== undefined,
    description: playerDescription(md ?? ''),
    sessionNotes: mdSection(md ?? '', 'Session Notes'),
    ...(parent ? { parent } : {}),
    ...(region && region.slug !== parent?.slug ? { region } : {}),
    children,
    npcs,
    quests: quests
      .filter(q => q.status !== 'undiscovered' && q.relatedLocation && places.has(q.relatedLocation))
      .map(playerQuest).map(q => ({ id: q.id, name: q.name, status: q.status, description: q.description })),
    notes: notes.filter(n => n.locationSlug && places.has(n.locationSlug)),
  };
}

/** Adds Exhaustion levels to a character (capped at 6 — which kills them, 2024 PHB). Returns the
 * new level. A death here is outside combat, so it runs the same wipe check a trap death does. */
async function addExhaustion(cid: string, charId: string, levels: number): Promise<number> {
  const updated = await updateCharacter(cid, charId, c => {
    const exhaustion = Math.min(EXHAUSTION_MAX, (c.exhaustion ?? 0) + levels);
    return { ...c, exhaustion, ...(exhaustion >= EXHAUSTION_MAX ? { currentHp: 0, deathState: 'dead' as const } : {}) };
  });
  if (!updated) return 0;
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
  await exhaustionDeath(cid, updated);
  return updated.exhaustion ?? 0;
}

/** A character Exhaustion just killed outside combat (forced march, going hungry): announced, then
 * the same wipe check a trap death runs. No-op for anyone still alive. */
export async function exhaustionDeath(cid: string, c: { id: string; name: string; deathState?: string | undefined }): Promise<void> {
  if (c.deathState !== 'dead') return;
  io.to(campaignRoom(cid)).emit('combat:player:dead', { characterId: c.id, characterName: c.name });
  await endSummonsOfDead(cid, c.id);
  const alive = await listCharacters(cid);
  if (!alive.some(a => (a.currentHp ?? 1) > 0)) endCombatDefeated(cid);
}

/** After a trip or search: rolls the forced march's Exhaustion for everyone in the group and
 * returns the line to append to the Virtual DM's message. */
async function forcedMarch(cid: string, track: GroupColor, overtime: number): Promise<string> {
  if (!overtime) return '';
  const groups = await getPartyGroups(cid);
  const members = (await listCharacters(cid)).filter(c => trackOf(groups, c.name) === track);
  const gained = forcedMarchExhaustion(members.map(c => c.name), overtime);
  const levels: Record<string, number> = {};
  for (const c of members) if (gained[c.name]) levels[c.name] = await addExhaustion(cid, c.id, gained[c.name]!);
  return exhaustionMessage(gained, levels);
}

const isHexList = (v: unknown): v is Hex[] =>
  Array.isArray(v) && v.length <= 500 && v.every(h => Number.isInteger((h as Hex)?.q) && Number.isInteger((h as Hex)?.r));


/** `forceEvent` is Dev Tools' switch — honoured in development only. */
async function eventRoll(cid: string, forceEvent: unknown): Promise<EventRoll> {
  const [nemeses, manifest, chars] = await Promise.all([readNemeses(cid), readManifest(cid), listCharacters(cid)]);
  const free = availableNemeses(nemeses, manifest?.sessionsPlayed ?? 0, chars.map(c => c.name));
  const force = forceEvent === true && process.env.NODE_ENV === 'development';
  // Stubbed runs (integration checks) never roll an event by chance — only a forced one — so their
  // trips end where they're told to. 0.999, not 1: the roll also picks table entries.
  return { rand: LLM_STUB ? () => 0.999 : Math.random, force, nemeses: free.map(n => ({ id: n.id, name: n.name })) };
}

/** A travel event just struck: writes a new anchor site's entity file, and for a hostile one works
 * out whether the group saw it coming (Passive Perception, then the best Perception and Survival
 * rolled silently — see noticeTrouble) and stores the outcome for the DM's brief. */
async function settleEvent(cid: string, track: GroupColor, started: StartedEvent): Promise<void> {
  const { event, created } = started;
  if (created && !(await readEntity(cid, 'location', created))) {
    const site = (await readWorldMap(cid))?.locations[created];
    if (site) await writeEntityPart(cid, 'location', created, 'profile', `# ${site.name}\n\n## DM Notes\n- Home or haunt of ${event.actor} — ${event.motive}. Met on the road; not yet found by the party.\n`);
  }
  if (event.kind !== 'hostile') return;

  const groups = await getPartyGroups(cid);
  const members = (await listCharacters(cid)).filter(c => trackOf(groups, c.name) === track);
  const engine = getStateEngine(cid);
  // One silent roll per member per skill: the modifier (total less the kept die) gives the passive
  // score, and the total is the active roll noticeTrouble uses if the passive falls short.
  const rolls = new Map<string, number>();
  // Secret rolls, so not through the roll stages (rollPipeline.ts): an offer popping up would tell the party something is out there.
  const watchers: Watcher[] = members.map(c => {
    const mod = (skill: TravelEventSign['skill']) => { // both Wisdom skills
      const b = rollCheck(engine, c.id, c.stats, c, c, 'wis', skill);
      rolls.set(`${c.name}:${skill}`, b.total);
      return b.total - keptDie(b);
    };
    return { name: c.name, perception: mod('Perception'), survival: mod('Survival') };
  });
  const noticed = noticeTrouble(watchers, event.stealthDc, event.signs, (name, skill) => rolls.get(`${name}:${skill}`) ?? 0);
  await updateWorldMap(cid, map => {
    const current = map.events?.[track];
    if (current) map.events = { ...map.events, [track]: { ...current, outcome: noticed.outcome, signs: noticed.signs } };
  });
}

export function registerWorldMapHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId, player } = ctx;

  void (async () => {
    let map = await readWorldMap(campaignId);
    if (!map) return;
    // Continent maps from before the world's name was stored get it from worldgen.json, once.
    if (map.world && !map.world.name) {
      const raw = await readCampaignFile(campaignId, 'worldgen.json');
      const name = raw ? (JSON.parse(raw) as { world?: { name?: string } }).world?.name : undefined;
      if (name) map = (await updateWorldMap(campaignId, m => { if (m.world) m.world.name = name; return m; })) ?? map;
    }
    socket.emit('map:state', playerWorldMap(map));
    const [groups, manifest] = await Promise.all([getPartyGroups(campaignId), readManifest(campaignId)]);
    const track = trackOf(groups, player);
    socket.emit('town:state', await townStateFor(campaignId, map, track, (groups.scenes?.[track] ?? manifest)?.currentLocation ?? null));
  })().catch(err => logError('worldMap:join', err));

  const blocked = (reason: string) => socket.emit('combat:attack:blocked', { reason });

  // Hours are recomputed here, never trusted from the client — its terrain maths is the same
  // shared code, but the payload is untrusted.
  socket.on('map:route:preview', ({ hexes }) => {
    void (async () => {
      if (!isHexList(hexes)) return;
      const map = await readWorldMap(campaignId);
      if (!map) return;
      const track = trackOf(await getPartyGroups(campaignId), player);
      const hours = hexes.length ? routeHours(terrainFor(map), trackHex(map, track), hexes) : 0;
      if (hours === null) return;
      (await toTracks(campaignId, [track])).emit('map:route:preview', { player, track, hexes, hours });
    })().catch(err => logError('worldMap:preview', err));
  });

  socket.on('map:location:get', ({ slug }) => {
    void (async () => {
      if (typeof slug !== 'string') return;
      const map = await readWorldMap(campaignId);
      const detail = map && await locationDetail(campaignId, map, slug);
      if (detail) socket.emit('map:location', detail);
    })().catch(err => logError('worldMap:location', err));
  });

  socket.on('map:place:get', ({ slug }, ack) => {
    void (async () => {
      if (typeof slug !== 'string' || typeof ack !== 'function') return;
      const map = await readWorldMap(campaignId);
      ack(map && await locationDetail(campaignId, map, slug));
    })().catch(err => logError('worldMap:place', err));
  });

  // Read-only: a town nobody has reached yet stays unlaid (World overlay shows it on the world map instead).
  socket.on('map:town:get', ({ slug }, ack) => {
    void (async () => {
      if (typeof slug !== 'string' || typeof ack !== 'function') return;
      const map = await readWorldMap(campaignId);
      const place = map?.locations[slug];
      if (!map || !place || place.kind !== 'settlement' || !isVisibleLocation(place)) { ack(null); return; }
      const town = await readTownMap(campaignId, slug);
      ack(town && playerTownMap(town, map));
    })().catch(err => logError('worldMap:town', err));
  });

  // Travel and search both need the group free to act: in a session, out of a fight and a dungeon.
  function travelBlocked(): boolean {
    if (!inSession(ctx)) return true;
    if (fightOf(campaignId, charId)) { blocked('You can\'t travel mid-fight'); return true; }
    if (locationOf(campaignId, player)) { blocked('Leave the dungeon before setting out'); return true; }
    return false;
  }

  // The Virtual DM reports the trip — no LLM round trip (Max: deterministic travel lines).
  // A travel event hands straight over to the DM, who narrates it from the event brief.
  async function report(track: GroupColor, hours: number, overtime: number, message: string, event?: StartedEvent): Promise<void> {
    if (event) await settleEvent(campaignId, track, event);
    await advanceClock(campaignId, hours * 3600);
    await broadcastWorldMap(campaignId);
    const worn = await forcedMarch(campaignId, track, overtime);
    await postChat(campaignId, { text: message + worn, senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true }, [player]);
    if (event) dispatchDMResponse(campaignId, [player]);
  }

  socket.on('map:travel', ({ hexes, forceEvent }) => {
    void (async () => {
      if (!isHexList(hexes) || !hexes.length || travelBlocked()) return;
      const track = trackOf(await getPartyGroups(campaignId), player);
      const now = (await readManifest(campaignId))?.worldTimeSecs ?? 43200;
      const events = await eventRoll(campaignId, forceEvent);

      const result = await updateWorldMap(campaignId, map => {
        if (trackTown(map, track)) return { refusal: IN_TOWN };
        const active = map.marches?.[track];
        if (active && Date.now() < active.startedAt + active.walked.length * MARCH_STEP_MS) return { refusal: 'The group is still marching' };
        const hours = routeHours(terrainFor(map), trackHex(map, track), hexes);
        const refusal = hours === null ? 'That route can\'t be travelled' : marchRefusal(map, track, hours);
        if (refusal) return { refusal };
        const t = travel(map, track, hexes, h => now + h * 3600, events)!;
        map.marches = { ...map.marches, [track]: { from: t.from, walked: t.walked, remaining: t.remaining, startedAt: Date.now() } };
        const next = t.remaining.length ? routeHours(terrainFor(map), t.to, t.remaining) ?? 0 : 0;
        return { t, next, message: travelMessage(map, t) };
      });
      if (!result) return;
      if ('refusal' in result) return blocked(result.refusal!);
      const { t, next, message } = result;

      // Leaving a place leaves its NPCs behind. Open country has no location entity of its own.
      if (!hexEquals(t.from, t.to)) {
        await updateScene(campaignId, await audienceTracks(campaignId, [player]), scene => {
          scene.currentLocation = t.arrivedAt;
          scene.npcs = [];
          scene.factions = [];
          scene.connectedZones = [];
        });
      }
      // Stopped short: the rest of the route stays drawn, ready to continue.
      (await toTracks(campaignId, [track])).emit('map:route:preview', { player, track, hexes: t.remaining, hours: next });
      await report(track, t.hours, t.overtime, message, t.event);
      // What waits at a place for whoever comes (an arrival event): every hex walked is a step past it.
      await onMarch(campaignId, track, t.walked);
    })().catch(err => logError('worldMap:travel', err));
  });

  // ENTER: a group standing outside a settlement (on its hex, after leaving) walks back in once the party votes yes.
  socket.on('map:town:enter', ({ slug }) => {
    void (async () => {
      if (typeof slug !== 'string' || travelBlocked() || openPollOf(campaignId, 'town-enter')) return;
      const track = trackOf(await getPartyGroups(campaignId), player);
      const map = await readWorldMap(campaignId);
      const place = map?.locations[slug];
      if (!map || !place || place.kind !== 'settlement' || !isVisibleLocation(place)) return;
      if (trackTown(map, track)) return blocked('You\'re already in town');
      if (!hexEquals(trackHex(map, track), place.hex)) return blocked(`March to ${place.name} first`);
      const me = (await getCharacter(campaignId, charId))?.name ?? player;
      const r = await openPoll(campaignId, { kind: 'town-enter', question: `${me} wants to enter ${place.name}. Go in?`, options: ['Yes', 'No'], rule: 'majority' });
      if (r.outcome !== 'decided' || r.winner !== 'Yes') return;
      const now = (await readManifest(campaignId))?.worldTimeSecs ?? 43200;
      // Re-checked: the group may have marched off while the vote was open.
      const entered = await updateWorldMap(campaignId, m => !trackTown(m, track) && hexEquals(trackHex(m, track), place.hex) && travelTo(m, track, slug, now));
      if (!entered) return;
      await updateScene(campaignId, await audienceTracks(campaignId, [player]), scene => {
        scene.currentLocation = slug;
        scene.npcs = [];
        scene.factions = [];
        scene.connectedZones = [];
      });
      await broadcastWorldMap(campaignId);
      await postChat(campaignId, { text: `The group walks into ${place.name}.`, senderName: 'Virtual DM', timestamp: Date.now(), mapNote: true }, [player]);
    })().catch(err => logError('worldMap:enter', err));
  });

  socket.on('map:search', payload => {
    void (async () => {
      if (travelBlocked()) return;
      const track = trackOf(await getPartyGroups(campaignId), player);
      const now = (await readManifest(campaignId))?.worldTimeSecs ?? 43200;
      const events = await eventRoll(campaignId, payload?.forceEvent);
      const result = await updateWorldMap(campaignId, map => {
        if (trackTown(map, track)) return { refusal: IN_TOWN };
        // Mirrors the client hiding Search on a hex whose settlement or site is already known.
        const here = trackHex(map, track);
        if (Object.values(map.locations).some(l => l.kind !== 'region' && isVisibleLocation(l) && hexEquals(l.hex, here))) return { refusal: KNOWN_PLACE };
        const r = searchHex(map, track, now, events);
        return r ? { r, message: searchMessage(map, r) } : { refusal: 'Too exhausted to search — the group needs a long rest' };
      });
      if (!result) return;
      if ('refusal' in result) return blocked(result.refusal!);
      await report(track, result.r.hours, result.r.overtime, result.message, result.r.event);
    })().catch(err => logError('worldMap:search', err));
  });
}
