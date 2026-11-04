// The client's conversation portrait: who each group is talking to, and that NPC's generated face if it has one
// (npcFaces.ts). Sent when a talk starts or ends (effects.ts applyConversation) and to a player on (re)connect.
import type { GroupColor, NpcConversation } from 'shared';
import { campaignRoom, campaignPlayers, dungeonOf, io } from '@/state.ts';
import { listEntitySlugs, readEntity, readEntityMeta, readManifest, updateEntityMeta, writeEntityPart } from '@/storage.ts';
import { audienceTracks, sceneFor } from '@/partyGroups.ts';
import { isFaceUrl, lookOnTheSpot, readFaceMap, worldNpcFace } from '@/npcFaces.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';

/** The dungeon creature by that name, if one is anywhere the party is. */
function dungeonCreature(cid: string, npc: string) {
  const name = npc.trim().toLowerCase();
  for (const player of campaignPlayers.get(cid) ?? []) {
    const found = dungeonOf(cid, player)?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name);
    if (found) return found;
  }
  return undefined;
}

/** A world NPC's face: picked from its profile's race and gender the first time it's talked to, then kept in its meta.
 * No two NPCs in the campaign share one while the pool lasts. */
async function worldFace(cid: string, npc: string, seen?: string): Promise<string | undefined> {
  const slug = toSlug(npc);
  const kept = (await readEntityMeta(cid, 'npc', slug)).face;
  if (kept) return kept;
  let md = await readEntity(cid, 'npc', slug);
  if (!md) return undefined;
  // Nobody known by that name (a shopkeeper the DM made up): built on the spot — their look from the words, the rest
  // picked from the faces there are — and written to their profile, so they keep it.
  if (!/\*\*Race:\*\*/.test(md)) {
    const look = lookOnTheSpot(npc, seen ?? '', await readFaceMap());
    if (look) {
      const profile = (await readEntity(cid, 'npc', slug, ['profile'])) ?? `# ${npc}\n`;
      await writeEntityPart(cid, 'npc', slug, 'profile', `${profile.trimEnd()}\n**Race:** ${look.race} | **Gender:** ${look.gender}\n`);
      md = await readEntity(cid, 'npc', slug) ?? md;
    }
  }
  const others = await Promise.all((await listEntitySlugs(cid, 'npc')).filter(s => s !== slug).map(s => readEntityMeta(cid, 'npc', s)));
  const face = worldNpcFace(md, await readFaceMap(), new Set(others.flatMap(m => m.face ?? [])));
  if (face) await updateEntityMeta(cid, 'npc', slug, meta => { meta.face ??= face; });
  return face;
}

const payload = async (cid: string, tracks: GroupColor[] | null, npc: string | null, seen?: string): Promise<NpcConversation> => {
  // A dungeon creature wears its own face or none — never one built on the spot (a goblin isn't given a human face).
  const creature = npc ? dungeonCreature(cid, npc) : undefined;
  const portraitSrc = !npc ? undefined : creature ? (isFaceUrl(creature.statBlock?.portraitSrc) ? creature.statBlock!.portraitSrc : undefined)
    : await worldFace(cid, npc, seen).catch(err => { logError('conversationPortrait:worldFace', err); return undefined; });
  return { tracks, npc, ...(portraitSrc ? { portraitSrc } : {}) };
};

/** Everyone in the campaign hears it; each client keeps it only when `tracks` covers its own group. */
export async function emitConversation(cid: string, tracks: GroupColor[] | null, npc: string | null, seen?: string): Promise<void> {
  io.to(campaignRoom(cid)).emit('npc:conversation', await payload(cid, tracks, npc, seen));
}

/** A (re)connecting player's group's current talk, so the portrait survives a refresh. Call once their dungeon is registered. */
export async function conversationFor(cid: string, player: string): Promise<NpcConversation | undefined> {
  const manifest = await readManifest(cid);
  if (!manifest) return undefined;
  const tracks = await audienceTracks(cid, [player]);
  return payload(cid, tracks, (await sceneFor(cid, manifest, tracks)).conversation?.npc ?? null);
}
