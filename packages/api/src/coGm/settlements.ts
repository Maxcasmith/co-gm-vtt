import type { GmSettlement } from 'shared';
import { listTownMaps, readEntityMeta, readTownMap, readWorldMap, updateEntityMeta, updateTownMap, updateWorldMap } from '../storage.ts';
import { listWorld, readWorld, saveWorld, type WorldSave } from './worldEntities.ts';
import { isSettlement, newTown } from './townEdit.ts';
import { forgetTownGrids } from '../townZones.ts';
import { GmRefusal } from './refusal.ts';

// The GM's settlements (docs/CO-GM.md, Settlements): made in the Settlements tab — a place and its blank town map, off
// the world map until the GM pins it there with the world map's Settlements tool.

/** Every settlement: a place with a town map, or one pinned as a settlement on the world map (older games, full-AI). */
export async function listSettlements(cid: string): Promise<GmSettlement[]> {
  const [map, drawn, places] = await Promise.all([readWorldMap(cid), listTownMaps(cid), listWorld(cid, 'location')]);
  const pinned = Object.entries(map?.locations ?? {}).filter(([, l]) => l.kind === 'settlement').map(([s]) => s);
  const names = new Map(places.map(p => [p.slug, p.name]));
  const slugs = [...new Set([...pinned, ...drawn])].filter(slug => names.has(slug));
  return (await Promise.all(slugs.map(async slug => {
    const at = map?.locations[slug];
    // Pinned, what players see is the pin's own; off the map, what the GM chose for when it's pinned.
    const visible = at ? at.revealed : !!(await readEntityMeta(cid, 'location', slug)).visible;
    return { slug, name: names.get(slug)!, pinned: !!at, visible };
  }))).sort((a, b) => a.name.localeCompare(b.name));
}

/** Saves a settlement's place form: a new one (no slug) gets its blank town map too; a renamed one renames its town map
 * and its pin on the world map. `visible`: the party knows of it from the start — kept for when it's pinned, and set on
 * its pin now if it is. Returns its slug. */
export async function saveSettlement(cid: string, save: WorldSave & { visible?: unknown }): Promise<string> {
  if (save.visible !== undefined && typeof save.visible !== 'boolean') throw new GmRefusal('Say whether the party knows of it');
  const editing = typeof save.slug === 'string' && save.slug !== '';
  if (editing && !(await isSettlement(cid, await readWorldMap(cid), save.slug as string))) throw new GmRefusal("That isn't a settlement");
  const slug = await saveWorld(cid, 'location', save);
  const name = (await readWorld(cid, 'location', slug))!.form.name;
  if (!editing || !(await readTownMap(cid, slug))) {
    const blank = await newTown(cid, await readWorldMap(cid), slug);
    await updateTownMap(cid, slug, async current => current ?? blank);
  }
  await updateTownMap(cid, slug, async t => (t && t.name !== name ? { ...t, name, rev: (t.rev ?? 0) + 1 } : t));
  forgetTownGrids(cid, slug);
  const visible = save.visible as boolean | undefined;
  if (visible !== undefined) await updateEntityMeta(cid, 'location', slug, m => { m.visible = visible; });
  const pin = (await readWorldMap(cid))?.locations[slug];
  if (pin && (pin.name !== name || (visible !== undefined && pin.revealed !== visible))) {
    await updateWorldMap(cid, map => { const at = map.locations[slug]!; at.name = name; if (visible !== undefined) at.revealed = visible; });
  }
  return slug;
}
