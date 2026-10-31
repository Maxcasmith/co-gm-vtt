// The client's conversation portrait: who each group is talking to, and that NPC's generated face if it has one
// (npcFaces.ts). Sent when a talk starts or ends (effects.ts applyConversation) and to a player on (re)connect.
import type { GroupColor, NpcConversation } from 'shared';
import { campaignRoom, campaignPlayers, dungeonOf, io } from '@/state.ts';
import { readManifest } from '@/storage.ts';
import { audienceTracks, sceneFor } from '@/partyGroups.ts';
import { isFaceUrl } from '@/npcFaces.ts';

/** The face of the dungeon creature by that name, when it wears one — only dungeon NPCs get faces for now. */
function faceOf(cid: string, npc: string): string | undefined {
  const name = npc.trim().toLowerCase();
  for (const player of campaignPlayers.get(cid) ?? []) {
    const src = dungeonOf(cid, player)?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name)?.statBlock?.portraitSrc;
    if (isFaceUrl(src)) return src;
  }
  return undefined;
}

const payload = (cid: string, tracks: GroupColor[] | null, npc: string | null): NpcConversation => {
  const portraitSrc = npc ? faceOf(cid, npc) : undefined;
  return { tracks, npc, ...(portraitSrc ? { portraitSrc } : {}) };
};

/** Everyone in the campaign hears it; each client keeps it only when `tracks` covers its own group. */
export function emitConversation(cid: string, tracks: GroupColor[] | null, npc: string | null): void {
  io.to(campaignRoom(cid)).emit('npc:conversation', payload(cid, tracks, npc));
}

/** A (re)connecting player's group's current talk, so the portrait survives a refresh. Call once their dungeon is registered. */
export async function conversationFor(cid: string, player: string): Promise<NpcConversation | undefined> {
  const manifest = await readManifest(cid);
  if (!manifest) return undefined;
  const tracks = await audienceTracks(cid, [player]);
  return payload(cid, tracks, (await sceneFor(cid, manifest, tracks)).conversation?.npc ?? null);
}
