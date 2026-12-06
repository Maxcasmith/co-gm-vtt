// The GM's magic item library (gm-items/<id>.json), in the game's own data (docs/CO-GM.md, chunk 3b): each file a design
// built from parts like the players' (shared types/magicItems.ts), with no price and no point cap.
import path from 'path';
import { designPoints, type GmMagicItem, type GmMagicItemEntry } from 'shared';
import { campaignDir, writeCampaignFile } from './storage.ts';
import { readCampaignFile } from './storageWorld.ts';
import { getTextStore } from './storage/index.ts';
import { safe } from './storageArenas.ts';

const LIBRARY = 'gm-items';

export async function saveGmMagicItem(slug: string, item: GmMagicItem): Promise<void> {
  if (!safe(item.id)) throw new Error(`Not a safe item id: ${item.id}`);
  await writeCampaignFile(slug, `${LIBRARY}/${item.id}.json`, JSON.stringify(item, null, 2));
}

export async function readGmMagicItem(slug: string, id: string): Promise<GmMagicItem | null> {
  if (!safe(id)) return null;
  const raw = await readCampaignFile(slug, `${LIBRARY}/${id}.json`);
  return raw === null ? null : JSON.parse(raw) as GmMagicItem;
}

/** Every saved item, by name, with its points (the builder's rarity bands). */
export async function listGmMagicItems(slug: string): Promise<GmMagicItemEntry[]> {
  const names = (await getTextStore().list(path.join(campaignDir(slug), LIBRARY)).catch(() => [] as string[])).filter(n => n.endsWith('.json'));
  const items = await Promise.all(names.map(n => readGmMagicItem(slug, n.slice(0, -'.json'.length))));
  return items.filter((i): i is GmMagicItem => !!i).map(i => ({ id: i.id, name: i.design.name, points: designPoints(i.design) })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteGmMagicItem(slug: string, id: string): Promise<void> {
  if (!safe(id)) return;
  await getTextStore().delete(path.join(campaignDir(slug), LIBRARY, `${id}.json`));
}
