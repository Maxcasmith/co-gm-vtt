// NPC tokens the GM stands on a map (docs/CO-GM.md, "NPC tokens"): on a scene an `npc` entity (arenaEdit.ts), in a
// settlement an entry of TownMap.npcs (townEdit.ts). A person is in one spot at a time, so being put somewhere takes
// them off every other map — and out of those maps' undo, so Ctrl+Z there never brings a second one back.
import type { Dungeon, DungeonEntity } from 'shared';
import { dungeonsIn, gmRoom, io } from '../state.ts';
import { listTownMaps, readEntity, readTownMap, saveDungeon, updateTownMap } from '../storage.ts';
import { listLibraryArenas, readLibraryArena, saveLibraryArena } from '../storageArenas.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { broadcastWorldMap } from '../socketHandlers/worldMap.ts';
import { npcMet } from '../worldMap.ts';
import { forgetArenaNpcs } from './arenaEdit.ts';
import { forgetTownNpcs } from './townEdit.ts';
import { readCodex } from './codex.ts';
import { readWorld } from './worldEntities.ts';

/** What a token shows of its person. `known`: the players see their name — any one of them was revealed the NPC in the
 * codex, or the party has met them. A map is shared, so it's one answer for the whole table. */
export interface NpcLook { name: string; portrait?: string; known: boolean }

export async function npcLook(cid: string, slug: unknown): Promise<NpcLook | null> {
  const person = typeof slug === 'string' ? await readWorld(cid, 'npc', slug) : null;
  if (!person) return null;
  const [codex, md] = await Promise.all([readCodex(cid), readEntity(cid, 'npc', person.slug)]);
  const { name, portrait } = person.form;
  return { name: name || person.slug, ...(portrait ? { portrait } : {}), known: !!codex[`npc/${person.slug}`]?.length || (!!md && npcMet(md)) };
}

/** Writes the person's name, face and whether players know them onto their token. */
export function wearLook(e: DungeonEntity, look: NpcLook): void {
  e.name = look.name;
  if (look.portrait) e.spriteSrc = look.portrait; else delete e.spriteSrc;
  if (look.known) e.known = true; else delete e.known;
}

/** Brings a map's NPC tokens up to date with their people; one whose person is gone goes too. */
export async function freshNpcs(cid: string, d: Dungeon): Promise<void> {
  const gone = new Set<string>();
  for (const e of d.entities) {
    if (e.type !== 'npc') continue;
    const look = await npcLook(cid, e.npc);
    if (look) wearLook(e, look); else gone.add(e.id);
  }
  if (gone.size) d.entities = d.entities.filter(e => !gone.has(e.id));
}

const holds = (d: Dungeon, slugs: Set<string>) => d.entities.some(e => e.type === 'npc' && slugs.has(e.npc ?? ''));

/** Every map with one of these people on it: the live ones, and the library's that aren't live. */
async function mapsWith(cid: string, slugs: Set<string>): Promise<{ map: Dungeon; live: boolean }[]> {
  const live = dungeonsIn(cid);
  const saved = await Promise.all((await listLibraryArenas(cid)).filter(a => !live.some(d => d.id === a.id)).map(a => readLibraryArena(cid, a.id)));
  return [...live.map(map => ({ map, live: true })), ...saved.filter((d): d is Dungeon => !!d).map(map => ({ map, live: false }))].filter(m => holds(m.map, slugs));
}

async function saveMap(cid: string, map: Dungeon, live: boolean): Promise<void> {
  if (live) { await saveDungeon(cid, map); broadcastDungeon(cid, map); return; }
  await saveLibraryArena(cid, map);
  io.to(gmRoom(cid)).emit('gm:npcs:changed', { arena: map });
}

/** Takes these people's tokens off every map but the one kept. A fight's throwaway copy of a scene isn't a place of its
 * own: it keeps them while they're put somewhere else. */
export async function takeFromMaps(cid: string, people: string[], keep: { map?: string; town?: string } = {}): Promise<void> {
  if (!people.length) return;
  const slugs = new Set(people);
  forgetArenaNpcs(cid, slugs, keep.map);
  forgetTownNpcs(cid, slugs, keep.town);
  for (const { map, live } of await mapsWith(cid, slugs)) {
    if (map.id === keep.map || (live && map.arena && (keep.map || keep.town))) continue;
    map.entities = map.entities.filter(e => !(e.type === 'npc' && slugs.has(e.npc ?? '')));
    await saveMap(cid, map, live);
  }
  let left = false;
  for (const slug of await listTownMaps(cid)) {
    if (slug === keep.town || !(await readTownMap(cid, slug))?.npcs?.some(n => slugs.has(n.slug))) continue;
    const town = await updateTownMap(cid, slug, async t => t && { ...t, npcs: (t.npcs ?? []).filter(n => !slugs.has(n.slug)) });
    if (town) io.to(gmRoom(cid)).emit('gm:npcs:changed', { town: { slug, town } });
    left = true;
  }
  if (left) await broadcastWorldMap(cid);
}

/** A person was revealed, saved over or deleted: their token follows. */
export async function syncNpc(cid: string, slug: string): Promise<void> {
  if (!(await npcLook(cid, slug))) { await takeFromMaps(cid, [slug]); return; }
  for (const { map, live } of await mapsWith(cid, new Set([slug]))) {
    await freshNpcs(cid, map);
    await saveMap(cid, map, live);
  }
  // A town's tokens are read from their people on every send (eventFigures.ts).
  for (const town of await listTownMaps(cid)) {
    if ((await readTownMap(cid, town))?.npcs?.some(n => n.slug === slug)) { await broadcastWorldMap(cid); return; }
  }
}
