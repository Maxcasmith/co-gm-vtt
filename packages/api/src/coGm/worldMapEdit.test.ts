// The GM's world map editor (docs/CO-GM.md, chunk 4a): a batch of changes to map.json — paint, roads, places, the
// temperature range, seeded land — applied whole or refused whole.
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CLIMATE, hexKey, routeHours, type GmPlaceForm, type Hex } from 'shared';
import { deleteCampaign, readWorldMap, updateWorldMap } from '@/storage.ts';
import { deleteWorld, saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { terrainFor } from '@/worldMap.ts';

const SLUG = '__test-gm-world-map__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (over: Partial<GmPlaceForm> = {}): GmPlaceForm => ({ name: 'The Low Ferry', description: 'A barge on a rope.', kind: 'dock', in: '', people: [], dmNotes: '', ...over });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

afterEach(async () => { await deleteCampaign(SLUG); });

describe('painting', () => {
  it('starts a blank map on the first edit: sea but for what is painted', async () => {
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'forest' }]);
    const map = (await readWorldMap(SLUG))!;
    expect(map.blank).toBe(true);
    expect(map.painted).toEqual({ '0,0': 'forest', '1,0': 'forest' });
    const t = terrainFor(map);
    expect(t(hex(0, 0))).toBe('forest');
    expect(t(hex(5, 5))).toBe('water');
  });

  it('erases, and draws roads only over land', async () => {
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0)], terrain: 'plains' }, { op: 'road', hexes: [hex(0, 0), hex(1, 0)], on: true }]);
    expect((await readWorldMap(SLUG))!.roads).toEqual(['0,0', '1,0']);
    await editWorldMap(SLUG, [{ op: 'road', hexes: [hex(1, 0)], on: false }, { op: 'erase', hexes: [hex(2, 0)] }]);
    const map = (await readWorldMap(SLUG))!;
    expect(map.roads).toEqual(['0,0']);
    expect(map.painted).toEqual({ '0,0': 'plains', '1,0': 'plains' });
    expect(await refusal(editWorldMap(SLUG, [{ op: 'road', hexes: [hex(9, 9)], on: true }]))).toBe("A road can't run over water");
  });

  it('runs a road through a place, whichever went down first, at the road\'s hour; off it, the terrain\'s', async () => {
    const inn = await saveWorld(SLUG, 'location', { form: place() });
    const mill = await saveWorld(SLUG, 'location', { form: place({ name: 'Old Mill' }) });
    await editWorldMap(SLUG, [
      { op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0)], terrain: 'forest' },
      { op: 'road', hexes: [hex(1, 0)], on: true },
      { op: 'pin', slug: inn, hex: hex(1, 0), kind: 'site' },
      { op: 'pin', slug: mill, hex: hex(2, 0), kind: 'settlement' },
      { op: 'road', hexes: [hex(2, 0)], on: true },
    ]);
    const hours = async () => routeHours(terrainFor((await readWorldMap(SLUG))!), hex(0, 0), [hex(1, 0), hex(2, 0)]);
    expect(await hours()).toBe(2);
    await editWorldMap(SLUG, [{ op: 'road', hexes: [hex(1, 0), hex(2, 0)], on: false }]);
    expect(await hours()).toBe(8);
  });

  it('erasing or painting sea takes the road with it: a road draws over paint', async () => {
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(4, 0), hex(5, 0), hex(6, 0)], terrain: 'plains' }, { op: 'road', hexes: [hex(4, 0), hex(5, 0), hex(6, 0)], on: true }]);
    await editWorldMap(SLUG, [{ op: 'erase', hexes: [hex(4, 0)] }, { op: 'paint', hexes: [hex(5, 0)], terrain: 'water' }, { op: 'paint', hexes: [hex(6, 0)], terrain: 'forest' }]);
    const map = (await readWorldMap(SLUG))!;
    expect(map.roads).toEqual(['6,0']);
    const t = terrainFor(map);
    expect(t(hex(4, 0))).toBe('water');
    expect(t(hex(5, 0))).toBe('water');
  });
});

describe('places', () => {
  it("pins the GM's places, inside one another, and unpins them", async () => {
    await saveWorld(SLUG, 'location', { form: place({ name: 'Marrow Vale' }) });
    await saveWorld(SLUG, 'location', { form: place() });
    await editWorldMap(SLUG, [
      { op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'plains' },
      { op: 'pin', slug: 'marrow-vale', hex: hex(1, 0), kind: 'region' },
      { op: 'pin', slug: 'the-low-ferry', hex: hex(0, 0), kind: 'settlement', parent: 'marrow-vale', revealed: true },
    ]);
    const map = (await readWorldMap(SLUG))!;
    expect(map.locations['the-low-ferry']).toEqual({ name: 'The Low Ferry', hex: hex(0, 0), kind: 'settlement', parent: 'marrow-vale', known: false, revealed: true, aliases: [] });
    // Renamed, the pin keeps up.
    await saveWorld(SLUG, 'location', { slug: 'the-low-ferry', form: place({ name: 'The High Ferry' }) });
    expect((await readWorldMap(SLUG))!.locations['the-low-ferry']!.name).toBe('The High Ferry');
    await editWorldMap(SLUG, [{ op: 'unpin', slug: 'the-low-ferry' }]);
    expect((await readWorldMap(SLUG))!.locations['the-low-ferry']).toBeUndefined();
  });

  it('puts an unpinned place back as it was, what sat inside it too, and only once', async () => {
    await saveWorld(SLUG, 'location', { form: place({ name: 'Marrow Vale' }) });
    await saveWorld(SLUG, 'location', { form: place() });
    await editWorldMap(SLUG, [
      { op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'plains' },
      { op: 'pin', slug: 'marrow-vale', hex: hex(1, 0), kind: 'region' },
      { op: 'pin', slug: 'the-low-ferry', hex: hex(0, 0), kind: 'settlement', parent: 'marrow-vale', revealed: true },
    ]);
    await updateWorldMap(SLUG, map => { map.locations['marrow-vale']!.scene = 'crypt'; map.locations['marrow-vale']!.known = true; return {}; });
    const was = (await readWorldMap(SLUG))!.locations;
    await editWorldMap(SLUG, [{ op: 'unpin', slug: 'marrow-vale' }]);
    expect((await readWorldMap(SLUG))!.locations['the-low-ferry']!.parent).toBeUndefined();
    await editWorldMap(SLUG, [{ op: 'repin', slug: 'marrow-vale' }]);
    const map = (await readWorldMap(SLUG))!;
    expect(map.locations).toEqual(was);
    expect(map.unpinned).toEqual([]);
    expect(await refusal(editWorldMap(SLUG, [{ op: 'repin', slug: 'marrow-vale' }]))).toBe("marrow-vale can't be put back");
  });

  it('refuses a place on the sea, one that does not exist, and a parent off the map — and saves nothing', async () => {
    await saveWorld(SLUG, 'location', { form: place() });
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' }]);
    expect(await refusal(editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(3, 3)], terrain: 'hills' }, { op: 'pin', slug: 'the-low-ferry', hex: hex(7, 7), kind: 'site' }]))).toBe('That hex is sea');
    expect((await readWorldMap(SLUG))!.painted).toEqual({ '0,0': 'plains' });
    expect(await refusal(editWorldMap(SLUG, [{ op: 'pin', slug: 'nowhere', hex: hex(0, 0), kind: 'site' }]))).toBe('No such place: nowhere');
    expect(await refusal(editWorldMap(SLUG, [{ op: 'pin', slug: 'the-low-ferry', hex: hex(0, 0), kind: 'site', parent: 'nowhere' }]))).toBe('Put nowhere on the map first');
  });

  it('pins several places on free land around one already on the map, nearest first', async () => {
    for (const name of ['Marrow Vale', 'Reedmouth', 'Gull Rock']) await saveWorld(SLUG, 'location', { form: place({ name }) });
    const land = [hex(0, 0), hex(1, 0), hex(0, 1), hex(2, 0), hex(5, 0)];
    await editWorldMap(SLUG, [
      { op: 'paint', hexes: land, terrain: 'plains' },
      { op: 'pin', slug: 'marrow-vale', hex: hex(0, 0), kind: 'region' },
      { op: 'pinNear', slugs: ['reedmouth', 'gull-rock'], near: 'marrow-vale', kind: 'settlement' },
    ]);
    const map = (await readWorldMap(SLUG))!;
    for (const s of ['reedmouth', 'gull-rock']) {
      const l = map.locations[s]!;
      expect(l).toMatchObject({ kind: 'settlement', parent: 'marrow-vale' });
      expect([hexKey(hex(1, 0)), hexKey(hex(0, 1))]).toContain(hexKey(l.hex));
    }
    expect(hexKey(map.locations.reedmouth!.hex)).not.toBe(hexKey(map.locations['gull-rock']!.hex));
    expect(await refusal(editWorldMap(SLUG, [{ op: 'pinNear', slugs: ['reedmouth'], near: 'nowhere', kind: 'site' }]))).toBe('Put nowhere on the map first');
    // Round a settlement is beside it on the world map, not inside its town.
    await editWorldMap(SLUG, [{ op: 'pinNear', slugs: ['gull-rock'], near: 'reedmouth', kind: 'site' }]);
    expect((await readWorldMap(SLUG))!.locations['gull-rock']).not.toHaveProperty('parent');
  });

  it('says so when there is no free land near enough', async () => {
    for (const name of ['Marrow Vale', 'Reedmouth']) await saveWorld(SLUG, 'location', { form: place({ name }) });
    expect(await refusal(editWorldMap(SLUG, [
      { op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' },
      { op: 'pin', slug: 'marrow-vale', hex: hex(0, 0), kind: 'region' },
      { op: 'pinNear', slugs: ['reedmouth'], near: 'marrow-vale', kind: 'site' },
    ]))).toBe('No free land near Marrow Vale — paint some first');
  });

  it("won't delete a place while it's on the map", async () => {
    await saveWorld(SLUG, 'location', { form: place() });
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' }, { op: 'pin', slug: 'the-low-ferry', hex: hex(0, 0), kind: 'site' }]);
    expect(await refusal(deleteWorld(SLUG, 'location', 'the-low-ferry'))).toBe('Still linked from: the world map. Change those first');
  });
});

describe('factions', () => {
  it("paints a faction's territory over hexes, lifts it, and refuses a faction that does not exist", async () => {
    await saveWorld(SLUG, 'faction', { form: { name: 'The Rope Guild', description: '', region: '', seat: '', goals: '', methods: '', extra: '' } });
    await editWorldMap(SLUG, [{ op: 'faction', hexes: [hex(0, 0), hex(1, 0)], faction: 'the-rope-guild' }]);
    expect((await readWorldMap(SLUG))!.factions).toEqual({ '0,0': 'the-rope-guild', '1,0': 'the-rope-guild' });
    await editWorldMap(SLUG, [{ op: 'faction', hexes: [hex(1, 0)], faction: null }]);
    expect((await readWorldMap(SLUG))!.factions).toEqual({ '0,0': 'the-rope-guild' });
    expect(await refusal(editWorldMap(SLUG, [{ op: 'faction', hexes: [hex(0, 0)], faction: 'nobody' }]))).toBe('No such faction: nobody');
  });
});

describe('the world', () => {
  it('sets the temperature range, within bounds and the right way round', async () => {
    await editWorldMap(SLUG, [{ op: 'climate', climate: { coldC: -20, hotC: 25 } }]);
    expect((await readWorldMap(SLUG))!.climate).toEqual({ coldC: -20, hotC: 25 });
    expect(await refusal(editWorldMap(SLUG, [{ op: 'climate', climate: { coldC: 30, hotC: 10 } }]))).toBe('The coldest must be colder than the warmest');
    expect(await refusal(editWorldMap(SLUG, [{ op: 'climate', climate: { coldC: -90, hotC: 10 } }]))).toBe('Keep it between -60°C and 60°C');
    expect(DEFAULT_CLIMATE.coldC).toBeLessThan(DEFAULT_CLIMATE.hotC);
  });

  it('seeds land under the painting with a fresh seed, and clears back to blank', async () => {
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'bog' }, { op: 'road', hexes: [hex(0, 0)], on: true }]);
    const blankSeed = (await readWorldMap(SLUG))!.seed;
    await editWorldMap(SLUG, [{ op: 'seed' }]);
    const seeded = (await readWorldMap(SLUG))!;
    expect(seeded.blank).toBeUndefined();
    expect(seeded.world).toBeTruthy();
    expect(seeded.seed).not.toBe(blankSeed);
    expect(seeded.painted).toEqual({ '0,0': 'bog' });
    await editWorldMap(SLUG, [{ op: 'clear' }]);
    const cleared = (await readWorldMap(SLUG))!;
    expect(cleared).toMatchObject({ blank: true, painted: {}, roads: [] });
    expect(cleared.world).toBeUndefined();
  });

  it('refuses an edit that would leave the party standing in the sea', async () => {
    await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'plains' }]);
    await updateWorldMap(SLUG, map => { map.groupHexes = { blue: hex(1, 0) } as never; return {}; });
    expect(await refusal(editWorldMap(SLUG, [{ op: 'erase', hexes: [hex(1, 0)] }]))).toBe('The party would be standing in the sea');
    expect((await readWorldMap(SLUG))!.painted![hexKey(hex(1, 0))]).toBe('plains');
  });

  it('refuses anything it does not know', async () => {
    expect(await refusal(editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'lava' as never }]))).toBe("That isn't a terrain");
    expect(await refusal(editWorldMap(SLUG, [{ op: 'nope' } as never]))).toBe("That isn't a world map change");
    expect(await refusal(editWorldMap(SLUG, []))).toBe('Nothing to change');
  });
});
