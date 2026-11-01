// The client's conversation portrait: who each group is talking to, and that NPC's generated face if it has one
// (npcFaces.ts). Sent when a talk starts or ends (effects.ts applyConversation) and to a player on (re)connect.
import type { GroupColor, NpcConversation } from 'shared';
import { campaignRoom, campaignPlayers, dungeonOf, io } from '@/state.ts';
import { listEntitySlugs, readEntity, readEntityMeta, readManifest, updateEntityMeta } from '@/storage.ts';
import { audienceTracks, sceneFor } from '@/partyGroups.ts';
import { isFaceUrl, readFaceMap, worldNpcFace } from '@/npcFaces.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';

/** The face of the dungeon creature by that name, when it wears one. */
function dungeonFace(cid: string, npc: string): string | undefined {
  const name = npc.trim().toLowerCase();
  for (const player of campaignPlayers.get(cid) ?? []) {
    const src = dungeonOf(cid, player)?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name)?.statBlock?.portraitSrc;
    if (isFaceUrl(src)) return src;
  }
  return undefined;
}

/** A world NPC's face: picked from its profile's race and gender the first time it's talked to, then kept in its meta.
 * No two NPCs in the campaign share one while the pool lasts. */
async function worldFace(cid: string, npc: string): Promise<string | undefined> {
  const slug = toSlug(npc);
  const kept = (await readEntityMeta(cid, 'npc', slug)).face;
  if (kept) return kept;
  const md = await readEntity(cid, 'npc', slug);
  if (!md) return undefined;
  const others = await Promise.all((await listEntitySlugs(cid, 'npc')).filter(s => s !== slug).map(s => readEntityMeta(cid, 'npc', s)));
  const face = worldNpcFace(md, await readFaceMap(), new Set(others.flatMap(m => m.face ?? [])));
  if (face) await updateEntityMeta(cid, 'npc', slug, meta => { meta.face ??= face; });
  return face;
}

const payload = async (cid: string, tracks: GroupColor[] | null, npc: string | null): Promise<NpcConversation> => {
  const portraitSrc = npc ? dungeonFace(cid, npc) ?? await worldFace(cid, npc).catch(err => { logError('conversationPortrait:worldFace', err); return undefined; }) : undefined;
  return { tracks, npc, ...(portraitSrc ? { portraitSrc } : {}) };
};

/** Everyone in the campaign hears it; each client keeps it only when `tracks` covers its own group. */
export async function emitConversation(cid: string, tracks: GroupColor[] | null, npc: string | null): Promise<void> {
  io.to(campaignRoom(cid)).emit('npc:conversation', await payload(cid, tracks, npc));
}

/** A (re)connecting player's group's current talk, so the portrait survives a refresh. Call once their dungeon is registered. */
export async function conversationFor(cid: string, player: string): Promise<NpcConversation | undefined> {
  const manifest = await readManifest(cid);
  if (!manifest) return undefined;
  const tracks = await audienceTracks(cid, [player]);
  return payload(cid, tracks, (await sceneFor(cid, manifest, tracks)).conversation?.npc ?? null);
}
