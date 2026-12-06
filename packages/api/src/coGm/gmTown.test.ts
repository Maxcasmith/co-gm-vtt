// A co-GM game's towns (docs/CO-GM.md, chunk 4b): blank until the GM draws them — gates where the roads come in, and
// nothing else. A full-AI game still lays its towns out itself.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, type GmPlaceForm, type Hex } from 'shared';
import { deleteCampaign, readTownMap, readWorldMap, writeWorldMeta } from '@/storage.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { moveParty } from '@/coGm/partyMove.ts';
import { townStateFor } from '@/socketHandlers/worldMap.ts';

const SLUG = '__test-gm-town__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const meta = (mode?: 'co-gm') => writeWorldMeta(SLUG, {
  id: SLUG, name: 'Town Test', campaignDir: SLUG, type: 'campaign',
  ...(mode ? { mode, gm: { ai: AI_GROUPS_OFF, vdmTagged: false } } : {}),
});

beforeEach(async () => {
  await saveWorld(SLUG, 'location', { form: place('Ferrytown') });
  await saveWorld(SLUG, 'location', { form: place('The Low Ferry') });
  await editWorldMap(SLUG, [
    { op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0), hex(3, 0)], terrain: 'plains' },
    { op: 'road', hexes: [hex(1, 0), hex(2, 0)], on: true },
    { op: 'pin', slug: 'ferrytown', hex: hex(1, 0), kind: 'settlement' },
    { op: 'pin', slug: 'the-low-ferry', hex: hex(1, 0), kind: 'site', parent: 'ferrytown' },
  ]);
});
afterEach(async () => { await deleteCampaign(SLUG); });

describe('a co-GM town', () => {
  it('starts blank, with a gate where the road comes in', async () => {
    await meta('co-gm');
    await moveParty(SLUG, 'blue', { place: 'ferrytown' });
    const state = await townStateFor(SLUG, (await readWorldMap(SLUG))!, 'blue', 'ferrytown');
    const town = (await readTownMap(SLUG, 'ferrytown'))!;
    expect(town.name).toBe('Ferrytown');
    expect(town.buildings).toEqual([]);
    expect(town.streets).toEqual([]);
    expect(town.lanes).toEqual([]);
    expect(town.water).toEqual([]);
    expect(town.gates.map(g => g.toward)).toEqual(['east']);
    expect(state.town?.buildings).toEqual([]);
  });

  it('is a town even with no places inside it', async () => {
    await meta('co-gm');
    await editWorldMap(SLUG, [{ op: 'unpin', slug: 'the-low-ferry' }]);
    await moveParty(SLUG, 'blue', { place: 'ferrytown' });
    const state = await townStateFor(SLUG, (await readWorldMap(SLUG))!, 'blue', 'ferrytown');
    expect(state.town?.name).toBe('Ferrytown');
  });

  it('is still laid out by itself in a full-AI game', async () => {
    await meta();
    await moveParty(SLUG, 'blue', { place: 'ferrytown' });
    await townStateFor(SLUG, (await readWorldMap(SLUG))!, 'blue', 'ferrytown');
    expect((await readTownMap(SLUG, 'ferrytown'))!.buildings.length).toBeGreaterThan(0);
  });
});
