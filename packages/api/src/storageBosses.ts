// The GM's boss library (gm-bosses/<id>.json), in the game's own data (docs/CO-GM.md, chunk 2c). Each file is the
// builder's whole draft: the boss as last priced, what was bought, and the party it was priced against.
import path from 'path';
import type { GmBossDraft, GmBossEntry } from 'shared';
import { campaignDir, writeCampaignFile } from './storage.ts';
import { readCampaignFile } from './storageWorld.ts';
import { getTextStore } from './storage/index.ts';
import { safe } from './storageArenas.ts';

const LIBRARY = 'gm-bosses';

export async function saveGmBoss(slug: string, draft: GmBossDraft): Promise<void> {
  if (!safe(draft.boss.id)) throw new Error(`Not a safe boss id: ${draft.boss.id}`);
  await writeCampaignFile(slug, `${LIBRARY}/${draft.boss.id}.json`, JSON.stringify(draft, null, 2));
}

export async function readGmBoss(slug: string, id: string): Promise<GmBossDraft | null> {
  if (!safe(id)) return null;
  const raw = await readCampaignFile(slug, `${LIBRARY}/${id}.json`);
  return raw === null ? null : JSON.parse(raw) as GmBossDraft;
}

/** Every saved boss, by name. */
export async function listGmBosses(slug: string): Promise<GmBossEntry[]> {
  const names = (await getTextStore().list(path.join(campaignDir(slug), LIBRARY)).catch(() => [] as string[])).filter(n => n.endsWith('.json'));
  const drafts = await Promise.all(names.map(n => readGmBoss(slug, n.slice(0, -'.json'.length))));
  return drafts.filter((d): d is GmBossDraft => !!d).map(d => ({ id: d.boss.id, name: d.boss.name, cr: d.boss.cr })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteGmBoss(slug: string, id: string): Promise<void> {
  if (!safe(id)) return;
  await getTextStore().delete(path.join(campaignDir(slug), LIBRARY, `${id}.json`));
}
