import { blankWorldForm, isRecordKind, type ClientToServerEvents, type GmEncounter, type GmTreeItem, type GmTreeKind, type GmWorldEntity, type GmWorldKind } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { saveSettlement } from './settlementSave.ts';

/** How the folder tree makes, renames and deletes the things it lists (its right-click menu and Create): each kind
 * through the same request its own editor uses. Scenes go over the socket; the rest are REST. */
export interface TreeActionsEnv {
  campaignId: string;
  platform: Platform;
  send: (event: keyof ClientToServerEvents, payload?: unknown) => void;
}

/** The world entity behind a kind: a point of interest and a settlement are both places. */
const WORLD: Partial<Record<GmTreeKind, GmWorldKind>> = { npc: 'npc', faction: 'faction', poi: 'location' };

/** Nemeses, quests and sessions are play's records: the tree lists them, and never changes them. */
const noRecords = (kind: GmTreeKind) => { if (isRecordKind(kind)) throw new Error(`The folder tree can't change a ${kind}`); };

/** Makes a blank one with this name. Returns its id once known (a scene's comes back over the socket: null). */
export async function createItem({ campaignId, platform, send }: TreeActionsEnv, kind: GmTreeKind, name: string): Promise<string | null> {
  noRecords(kind);
  const world = WORLD[kind];
  if (world) return (await gmPost<{ slug: string }>(campaignId, `world/${world}`, { form: { ...blankWorldForm(world), name } }, platform)).slug;
  switch (kind) {
    case 'settlement': return saveSettlement(campaignId, platform, '', form => ({ ...form, name }));
    case 'encounter': {
      const encounter: GmEncounter = { id: '', name, difficulty: 'moderate', party: { kind: 'all' }, units: [] };
      return (await gmPost<{ id: string }>(campaignId, 'encounters', { encounter }, platform)).id;
    }
    default: send('gm:arena:new', { name }); return null;
  }
}

/** Gives it a new name, everything else as stored. */
export async function renameItem({ campaignId, platform, send }: TreeActionsEnv, item: GmTreeItem, name: string): Promise<void> {
  noRecords(item.kind);
  const world = WORLD[item.kind];
  if (world) {
    const stored = await gmFetch<GmWorldEntity>(campaignId, `world/${world}/${item.id}`, platform);
    await gmPost(campaignId, `world/${world}`, { slug: item.id, form: { ...stored.form, name } }, platform);
    return;
  }
  switch (item.kind) {
    case 'settlement': await saveSettlement(campaignId, platform, item.id, form => ({ ...form, name })); return;
    case 'encounter': {
      const stored = await gmFetch<GmEncounter>(campaignId, `encounters/${item.id}`, platform);
      await gmPost(campaignId, 'encounters', { encounter: { ...stored, name } }, platform);
      return;
    }
    default: send('gm:arena:edit', { mapId: item.id, ops: [{ op: 'rename', name }] });
  }
}

/** Deletes it. A place still linked from elsewhere is refused by the server, as in its editor. */
export async function deleteItem({ campaignId, platform, send }: TreeActionsEnv, item: GmTreeItem): Promise<void> {
  noRecords(item.kind);
  // shortcut: a settlement goes as its place entity; its drawn town map stays on disk, unlisted. Add a settlement delete
  // route if those pile up.
  const world = item.kind === 'settlement' ? 'location' : WORLD[item.kind];
  if (world) { await gmPost(campaignId, `world/${world}/${item.id}`, {}, platform, 'DELETE'); return; }
  if (item.kind === 'encounter') { await gmPost(campaignId, `encounters/${item.id}`, {}, platform, 'DELETE'); return; }
  send('gm:arena:delete', { arenaId: item.id });
}
