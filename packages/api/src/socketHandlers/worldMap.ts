import type { Hex, LocationDetail, WorldMapState } from 'shared';
import { hexEquals, isVisibleLocation, playerWorldMap, regionAt, routeHours, trackOf } from 'shared';
import { io, campaignRoom, fightOf, locationOf } from '../state.ts';
import { listEntitySlugs, placeNameKey, readEntity, readManifest, readNotes, readQuests, readWorldMap, updateWorldMap } from '../storage.ts';
import { advanceClock } from '../effects.ts';
import { audienceTracks, getPartyGroups, postChat, toTracks, updateScene } from '../partyGroups.ts';
import { dispatchDMResponse } from '../session.ts';
import { linkedSlugs, mdSection, npcLocationField, npcMet, npcRole, playerDescription, terrainFor, trackHex, travel, travelMessage } from '../worldMap.ts';
import { logError } from '../logger.ts';
import { inSession, type JoinContext } from './context.ts';

/** Sends every player the map as they may see it. No-op for a campaign without a map. The whole
 * party shares one map even while split — a place one group lights stays lit for everyone. */
export async function broadcastWorldMap(cid: string): Promise<void> {
  const map = await readWorldMap(cid);
  if (map) io.to(campaignRoom(cid)).emit('map:state', playerWorldMap(map));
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
    readQuests(cid),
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
      .map(q => ({ id: q.id, name: q.name, status: q.status, description: q.description })),
    notes: notes.filter(n => n.locationSlug && places.has(n.locationSlug)),
  };
}

const isHexList = (v: unknown): v is Hex[] =>
  Array.isArray(v) && v.length <= 500 && v.every(h => Number.isInteger((h as Hex)?.q) && Number.isInteger((h as Hex)?.r));

export function registerWorldMapHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId, player } = ctx;

  void readWorldMap(campaignId).then(map => { if (map) socket.emit('map:state', playerWorldMap(map)); });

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

  socket.on('map:travel', ({ hexes }) => {
    void (async () => {
      if (!isHexList(hexes) || !inSession(ctx)) return;
      if (fightOf(campaignId, charId)) return blocked('You can\'t travel mid-fight');
      if (locationOf(campaignId, player)) return blocked('Leave the dungeon before setting out');
      const track = trackOf(await getPartyGroups(campaignId), player);
      const now = (await readManifest(campaignId))?.worldTimeSecs ?? 43200;

      const result = await updateWorldMap(campaignId, map => {
        const t = travel(map, track, hexes, hours => now + hours * 3600);
        return t && { t, message: travelMessage(map, t) };
      });
      if (!result) return blocked('That route can\'t be travelled');
      const { t, message } = result;

      await advanceClock(campaignId, t.hours * 3600);
      // Leaving a place leaves its NPCs behind. Open country has no location entity of its own.
      const tracks = await audienceTracks(campaignId, [player]);
      if (!hexEquals(t.from, t.to)) {
        await updateScene(campaignId, tracks, scene => {
          scene.currentLocation = t.arrivedAt;
          scene.npcs = [];
          scene.factions = [];
          scene.connectedZones = [];
        });
      }
      (await toTracks(campaignId, [track])).emit('map:route:preview', { player, track, hexes: [], hours: 0 });
      await broadcastWorldMap(campaignId);

      await postChat(campaignId, { text: message, senderName: player, timestamp: Date.now() }, [player]);
      dispatchDMResponse(campaignId, [player]);
    })().catch(err => logError('worldMap:travel', err));
  });
}
