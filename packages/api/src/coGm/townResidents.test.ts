// A settlement's people (docs/CO-GM.md, Settlements): placing an NPC in a building is their Found at; a plain house is
// made a place, named by its address, the first time someone is placed in it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, type GmNpcForm, type GmPlaceForm, type Hex } from 'shared';
import { deleteCampaign, readTownMap, writeWorldMeta } from '@/storage.ts';
import { readWorld, saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { editTown } from '@/coGm/townEdit.ts';
import { townResident } from '@/coGm/townResidents.ts';

const SLUG = '__test-gm-town-residents__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const npc: GmNpcForm = { name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' };
const box = (x: number, y: number) => ({ x, y, w: 10, h: 8, a: 0 });
const foundAt = async () => (await readWorld(SLUG, 'npc', 'odile-varn'))!.form.foundAt;

beforeEach(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Residents', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  for (const n of ['Ferrytown', 'The Low Ferry']) await saveWorld(SLUG, 'location', { form: place(n) });
  await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' }, { op: 'pin', slug: 'ferrytown', hex: hex(0, 0), kind: 'settlement' }]);
  await saveWorld(SLUG, 'npc', { form: npc });
  await editTown(SLUG, 'ferrytown', [{ op: 'building', box: box(0, 0) }, { op: 'building', box: box(30, 0) }, { op: 'assign', at: 1, place: 'the-low-ferry' }]);
});
afterEach(async () => { await deleteCampaign(SLUG); });

describe('placing people in buildings', () => {
  it("is their Found at, and taking them out leaves them found nowhere", async () => {
    await townResident(SLUG, 'ferrytown', 1, 'odile-varn', true);
    expect(await foundAt()).toBe('the-low-ferry');
    expect((await readWorld(SLUG, 'location', 'the-low-ferry'))!.form.people).toEqual(['odile-varn']);
    await townResident(SLUG, 'ferrytown', 1, 'odile-varn', false);
    expect(await foundAt()).toBe('');
  });

  it('makes a plain house a place of its own, inside the town, the first time', async () => {
    const t = await townResident(SLUG, 'ferrytown', 0, 'odile-varn', true);
    const house = t.buildings[0]!.place!;
    expect(house).toMatch(/^ferrytown-house-/);
    expect((await readTownMap(SLUG, 'ferrytown'))!.buildings[0]!.place).toBe(house);
    expect(await foundAt()).toBe(house);
    expect((await readWorld(SLUG, 'location', house))!.form).toMatchObject({ kind: 'house', in: 'ferrytown', people: ['odile-varn'] });
  });

  it("moves them from one building to the next; taking them out of a building they aren't in changes nothing", async () => {
    await townResident(SLUG, 'ferrytown', 1, 'odile-varn', true);
    await townResident(SLUG, 'ferrytown', 0, 'odile-varn', true);
    const house = (await readTownMap(SLUG, 'ferrytown'))!.buildings[0]!.place!;
    expect(await foundAt()).toBe(house);
    await townResident(SLUG, 'ferrytown', 1, 'odile-varn', false);
    expect(await foundAt()).toBe(house);
  });

  it('refuses a building or a person that does not exist', async () => {
    await expect(townResident(SLUG, 'ferrytown', 9, 'odile-varn', true)).rejects.toThrow('No such building');
    await expect(townResident(SLUG, 'ferrytown', 0, 'nobody', true)).rejects.toThrow('No such person');
  });
});
