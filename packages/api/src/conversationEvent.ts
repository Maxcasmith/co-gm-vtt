// Who each group is talking to, so the game knows when a talk starts and ends. Sent when a talk starts or ends
// (effects.ts applyConversation) and to a player on (re)connect.
import type { GroupColor, NpcConversation } from 'shared';
import { campaignRoom, io } from '@/state.ts';
import { readManifest } from '@/storage.ts';
import { audienceTracks, sceneFor } from '@/partyGroups.ts';

/** Everyone in the campaign hears it; each client keeps it only when `tracks` covers its own group. */
export function emitConversation(cid: string, tracks: GroupColor[] | null, npc: string | null): void {
  io.to(campaignRoom(cid)).emit('npc:conversation', { tracks, npc });
}

/** A (re)connecting player's group's current talk, so it survives a refresh. Call once their dungeon is registered. */
export async function conversationFor(cid: string, player: string): Promise<NpcConversation | undefined> {
  const manifest = await readManifest(cid);
  if (!manifest) return undefined;
  const tracks = await audienceTracks(cid, [player]);
  return { tracks, npc: (await sceneFor(cid, manifest, tracks)).conversation?.npc ?? null };
}
