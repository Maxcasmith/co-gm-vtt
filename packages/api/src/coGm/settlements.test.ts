// The GM's settlements (docs/CO-GM.md, Settlements): made in the Settlements tab off the world map — a place and its
// blank town map, drawn on before it's pinned — then pinned with the world map's Settlements tool, its places with it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, type GmPlaceForm, type Hex } from 'shared';
import { deleteCampaign, readTownMap, readWorldMap, writeWorldMeta } from '@/storage.ts';
import { readWorld, saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { editTown, gmTown } from '@/coGm/townEdit.ts';
import { listSettlements, saveSettlement } from '@/coGm/settlements.ts';

const SLUG = '__test-gm-settlements__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string, over: Partial<GmPlaceForm> = {}): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '', ...over });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

beforeEach(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Settlements', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
});
afterEach(async () => { await deleteCampaign(SLUG); });

describe('a settlement made off the map', () => {
  it('is a place with a blank town map, listed unpinned, drawn on before it is pinned', async () => {
    const slug = await saveSettlement(SLUG, { form: place('Ashford', { description: 'A mill town.' }) });
    expect((await readWorld(SLUG, 'location', slug))!.form).toMatchObject({ name: 'Ashford', description: 'A mill town.' });
    expect(await readTownMap(SLUG, slug)).toMatchObject({ name: 'Ashford', gates: [], buildings: [] });
    expect(await listSettlements(SLUG)).toEqual([{ slug, name: 'Ashford', pinned: false, visible: false }]);
    expect((await gmTown(SLUG, slug)).name).toBe('Ashford');
    await editTown(SLUG, slug, [{ op: 'building', box: { x: 0, y: 0, w: 10, h: 8, a: 0 } }, { op: 'premise', at: 0, n: 0 }]);
    const t = (await readTownMap(SLUG, slug))!;
    // A place made in it is written but pinned nowhere: there's no world map spot yet.
    expect(t.buildings[0]!.place).toBeTruthy();
    expect(await readWorld(SLUG, 'location', t.buildings[0]!.place!)).not.toBeNull();
    expect((await readWorldMap(SLUG))?.locations[t.buildings[0]!.place!]).toBeUndefined();
  });

  it('the party knows of it or not, as the GM chose in it: its pin takes that, and changing it changes the pin', async () => {
    const slug = await saveSettlement(SLUG, { form: place('Ashford'), visible: true });
    expect(await listSettlements(SLUG)).toEqual([{ slug, name: 'Ashford', pinned: false, visible: true }]);
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' }, { op: 'pin', slug, hex: hex(0, 0), kind: 'settlement' }]);
    expect((await readWorldMap(SLUG))!.locations[slug]!.revealed).toBe(true);
    await saveSettlement(SLUG, { slug, form: place('Ashford'), visible: false });
    expect((await readWorldMap(SLUG))!.locations[slug]!.revealed).toBe(false);
    expect(await refusal(saveSettlement(SLUG, { slug, form: place('Ashford'), visible: 'yes' }))).toBe('Say whether the party knows of it');
  });

  it('renamed, renames its town map', async () => {
    const slug = await saveSettlement(SLUG, { form: place('Ashford') });
    await saveSettlement(SLUG, { slug, form: place('Ashby') });
    expect((await readTownMap(SLUG, slug))!.name).toBe('Ashby');
    expect(await listSettlements(SLUG)).toEqual([{ slug, name: 'Ashby', pinned: false, visible: false }]);
  });

  it('refuses to save over a place that is not a settlement', async () => {
    const mill = await saveWorld(SLUG, 'location', { form: place('Old Mill') });
    expect(await refusal(saveSettlement(SLUG, { slug: mill, form: place('Old Mill') }))).toBe("That isn't a settlement");
    expect(await refusal(gmTown(SLUG, mill))).toBe("old-mill isn't a settlement");
  });

  it('pinned with the Settlements tool, takes its places with it, hidden; moved, they go along', async () => {
    const slug = await saveSettlement(SLUG, { form: place('Ashford') });
    await editTown(SLUG, slug, [{ op: 'building', box: { x: 0, y: 0, w: 10, h: 8, a: 0 } }, { op: 'premise', at: 0, n: 0 }]);
    const inside = (await readTownMap(SLUG, slug))!.buildings[0]!.place!;
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'plains' }, { op: 'pin', slug, hex: hex(0, 0), kind: 'settlement' }]);
    expect((await readWorldMap(SLUG))!.locations[inside]).toMatchObject({ kind: 'site', parent: slug, revealed: false, hex: hex(0, 0) });
    expect(await listSettlements(SLUG)).toEqual([{ slug, name: 'Ashford', pinned: true, visible: false }]);
    await editWorldMap(SLUG, [{ op: 'pin', slug, hex: hex(1, 0), kind: 'settlement' }]);
    expect((await readWorldMap(SLUG))!.locations[inside]!.hex).toEqual(hex(1, 0));
  });
});
