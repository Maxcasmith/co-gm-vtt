// The GM's saved encounters (gm-encounters/<id>.json), in the game's own data (docs/CO-GM.md, Encounter Design). Each
// file is the designer's whole encounter: its units as written and bought, its difficulty and the party it's priced for.
import path from 'path';
import type { GmEncounter, GmEncounterEntry } from 'shared';
import { campaignDir, writeCampaignFile } from './storage.ts';
import { readCampaignFile } from './storageWorld.ts';
import { getTextStore } from './storage/index.ts';
import { safe } from './storageArenas.ts';

const LIBRARY = 'gm-encounters';

export async function saveGmEncounter(slug: string, enc: GmEncounter): Promise<void> {
  if (!safe(enc.id)) throw new Error(`Not a safe encounter id: ${enc.id}`);
  await writeCampaignFile(slug, `${LIBRARY}/${enc.id}.json`, JSON.stringify(enc, null, 2));
}

export async function readGmEncounter(slug: string, id: string): Promise<GmEncounter | null> {
  if (!safe(id)) return null;
  const raw = await readCampaignFile(slug, `${LIBRARY}/${id}.json`);
  return raw === null ? null : JSON.parse(raw) as GmEncounter;
}

/** Every saved encounter, by name. */
export async function listGmEncounters(slug: string): Promise<GmEncounterEntry[]> {
  const names = (await getTextStore().list(path.join(campaignDir(slug), LIBRARY)).catch(() => [] as string[])).filter(n => n.endsWith('.json'));
  const all = await Promise.all(names.map(n => readGmEncounter(slug, n.slice(0, -'.json'.length))));
  return all.filter((e): e is GmEncounter => !!e)
    .map(e => ({ id: e.id, name: e.name, difficulty: e.difficulty, units: e.units.reduce((t, u) => t + u.count, 0) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteGmEncounter(slug: string, id: string): Promise<void> {
  if (!safe(id)) return;
  await getTextStore().delete(path.join(campaignDir(slug), LIBRARY, `${id}.json`));
}
