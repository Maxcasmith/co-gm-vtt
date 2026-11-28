// How far each character's storyboard generation has got, 0..1 (1 = done). The pipeline reports with
// setStoryboardProgress; the lobby reads every character's at once (GET /campaigns/:id/storyboard-progress) and draws
// a ring round each portrait. Kept on disk per character so a reload or a server restart still shows it.
import path from 'path';
import { getTextStore } from '@/storage/index.ts';
import { listCharacters, partyDir } from '@/storage.ts';
import { io, campaignRoom } from '@/state.ts';

const FILE = 'storyboard-progress.json';

export async function setStoryboardProgress(campaignId: string, characterId: string, fraction: number): Promise<void> {
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  await getTextStore().put(path.join(partyDir(campaignId, characterId), FILE), JSON.stringify({ fraction: clamped }));
  io.to(campaignRoom(campaignId)).emit('storyboard:progress', { characterId, fraction: clamped });
}

/** Every living character's progress by id. A finished storyboard.json counts as 1; nothing reported yet, 0. */
export async function getStoryboardProgress(campaignId: string): Promise<Record<string, number>> {
  const store = getTextStore();
  const entries = await Promise.all((await listCharacters(campaignId)).map(async c => {
    const dir = partyDir(campaignId, c.id);
    if (await store.exists(path.join(dir, 'storyboard.json'))) return [c.id, 1] as const;
    const raw = await store.get(path.join(dir, FILE));
    const fraction = raw === null ? 0 : Number((JSON.parse(raw) as { fraction?: unknown }).fraction) || 0;
    return [c.id, fraction] as const;
  }));
  return Object.fromEntries(entries);
}
