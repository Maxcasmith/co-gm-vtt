// Stairs between scenes (docs/CO-GM.md, chunk 4c). The GM pairs two stairs — on one scene or across two — and both
// sides know it; a player taking them goes alone: into a group already on the far scene, or off as a group of their
// own, or with their whole group when it's only them.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, compileArena, type Dungeon, type DungeonEntity, type WorldMeta } from 'shared';
import { bootFixture, dungeon, shutdownFixture, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, loadDungeons, writeWorldMeta } from '@/storage.ts';
import { readLibraryArena, saveLibraryArena } from '@/storageArenas.ts';
import { campaignPlayers, dungeonById, unregisterDungeon } from '@/state.ts';
import { getPartyGroups, savePartyGroups, setTrackLocations } from '@/partyGroups.ts';
import { editArena, newArena } from '@/coGm/arenaEdit.ts';
import { tableScene } from '@/coGm/scenes.ts';
import { useStairs } from '@/dungeon/runtime.ts';

let original: WorldMeta;
let crypt: Dungeon, hall: Dungeon;
const stairs = (id: string, x: number, y: number): DungeonEntity => ({ id, type: 'stairs', name: 'Stairs', x, y, discovered: true });
const noop = () => {};
const link = (map: Dungeon, id: string, toScene: string, toId: string) => editArena(SLUG, map.id, [{ op: 'linkStairs', id, toScene, toId }], noop);
const saved = async (map: Dungeon, id: string) => (dungeonById(SLUG, map.id) ?? (await readLibraryArena(SLUG, map.id))!).entities.find(e => e.id === id)!;
const pair = (e: DungeonEntity) => ({ linkTo: e.linkTo, linkScene: e.linkScene });

beforeAll(async () => {
  await bootFixture('cogm-scene-stairs');
  original = (await getWorldMeta(SLUG))!;
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  const tiles: Record<string, { theme: string; material: string }> = {};
  for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 8; gx++) tiles[`${gx},${gy}`] = { theme: 'crypt', material: 'stone' };
  crypt = await newArena(SLUG, 'Crypt', 8, 8);
  hall = await newArena(SLUG, 'Hall', 8, 8);
  crypt.entities.push(stairs('down', 1, 1), stairs('side', 6, 6));
  hall.entities.push(stairs('up', 2, 2), stairs('back', 5, 5));
  for (const s of [crypt, hall]) { s.layers![0]!.tiles = tiles; await saveLibraryArena(SLUG, compileArena(s)); }
});
afterEach(async () => {
  for (const s of [crypt, hall]) unregisterDungeon(SLUG, s.id);
  const groups = await getPartyGroups(SLUG);
  groups.members = {}; groups.tracks = ['blue', 'red']; groups.splits = [];
  await savePartyGroups(SLUG, groups);
  await setTrackLocations(SLUG, null, dungeon.id);
});

describe('the GM pairing stairs', () => {
  it('pairs stairs across two scenes, both ways', async () => {
    await link(crypt, 'down', hall.id, 'up');
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: 'up', linkScene: hall.id });
    expect(pair(await saved(hall, 'up'))).toEqual({ linkTo: 'down', linkScene: crypt.id });
  });

  it('pairs stairs on one scene', async () => {
    await link(crypt, 'down', crypt.id, 'side');
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: 'side', linkScene: undefined });
    expect(pair(await saved(crypt, 'side'))).toEqual({ linkTo: 'down', linkScene: undefined });
  });

  it('unpairs what either side was paired with before', async () => {
    await link(crypt, 'down', hall.id, 'up');
    await link(hall, 'back', crypt.id, 'down');
    expect(pair(await saved(hall, 'up'))).toEqual({ linkTo: undefined, linkScene: undefined });
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: 'back', linkScene: hall.id });
  });

  it('unpairs both sides, and a removed stairs leaves its partner unpaired', async () => {
    await link(crypt, 'down', hall.id, 'up');
    await editArena(SLUG, crypt.id, [{ op: 'unlinkStairs', id: 'down' }], noop);
    expect(pair(await saved(hall, 'up'))).toEqual({ linkTo: undefined, linkScene: undefined });
    await link(crypt, 'down', hall.id, 'up');
    await editArena(SLUG, hall.id, [{ op: 'remove', id: 'up' }], noop);
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: undefined, linkScene: undefined });
  });

  it('changes the far side on the table too, when that scene is live', async () => {
    await tableScene(SLUG, 'blue', hall.id);
    await link(crypt, 'down', hall.id, 'up');
    expect(dungeonById(SLUG, hall.id)!.entities.find(e => e.id === 'up')?.linkScene).toBe(crypt.id);
  });

  it('pairs only by linking: a plain update leaves the pair alone', async () => {
    await editArena(SLUG, crypt.id, [{ op: 'update', id: 'down', patch: { linkTo: 'side', linkScene: hall.id } }], noop);
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: undefined, linkScene: undefined });
  });

  it('refuses stairs or a scene that are not there', async () => {
    await expect(link(crypt, 'down', 'nowhere', 'up')).rejects.toThrow('No such scene');
    await expect(link(crypt, 'down', hall.id, 'nope')).rejects.toThrow('No such stairs');
    await expect(link(crypt, 'nope', hall.id, 'up')).rejects.toThrow('No such stairs');
    expect(pair(await saved(crypt, 'down'))).toEqual({ linkTo: undefined, linkScene: undefined });
  });
});

describe('a player taking stairs to another scene', () => {
  const onStairs = () => { dungeonById(SLUG, crypt.id)!.positions!.Aria = { gx: 1, gy: 2 }; };
  const where = async () => { const g = await getPartyGroups(SLUG); const t = g.members.Aria ?? g.tracks[0]!; return { track: t, at: g.locations?.[t] }; };

  it('goes alone, as a group of their own, when nobody is on the far scene', async () => {
    await link(crypt, 'down', hall.id, 'up');
    const seated = campaignPlayers.get(SLUG) ?? [];
    campaignPlayers.set(SLUG, [...seated, 'Bex']); // Bex is at the table, so the crypt stays live
    await tableScene(SLUG, 'blue', crypt.id); // Aria and Bex
    onStairs();
    expect(await useStairs(SLUG, 'down', 'Aria')).toBeNull();
    const { track, at } = await where();
    expect(track).not.toBe('blue');
    expect(at).toBe(hall.id);
    expect(dungeonById(SLUG, hall.id)!.positions!.Aria).toEqual({ gx: 2, gy: 2 });
    expect(dungeonById(SLUG, crypt.id)?.positions?.Aria).toBeUndefined();
    expect((await getPartyGroups(SLUG)).locations?.blue).toBe(crypt.id); // Bex stays
    // Saved without them, so a restart doesn't put them back on it too.
    expect(Object.keys((await loadDungeons(SLUG)).find(d => d.id === crypt.id)?.positions ?? {})).toEqual(['Bex']);
    campaignPlayers.set(SLUG, seated);
  });

  it('joins a group already on the far scene', async () => {
    await link(crypt, 'down', hall.id, 'up');
    const groups = await getPartyGroups(SLUG);
    groups.members = { Bex: 'red' };
    await savePartyGroups(SLUG, groups);
    await tableScene(SLUG, 'blue', crypt.id);
    await tableScene(SLUG, 'red', hall.id);
    onStairs();
    expect(await useStairs(SLUG, 'down', 'Aria')).toBeNull();
    expect(await where()).toEqual({ track: 'red', at: hall.id });
    // Nobody left on the crypt: it's unloaded, its library copy kept.
    expect(dungeonById(SLUG, crypt.id)).toBeUndefined();
  });

  it('takes the whole group when it is only them', async () => {
    await link(crypt, 'down', hall.id, 'up');
    const groups = await getPartyGroups(SLUG);
    groups.members = { Bex: 'red' };
    await savePartyGroups(SLUG, groups);
    await tableScene(SLUG, 'blue', crypt.id);
    onStairs();
    expect(await useStairs(SLUG, 'down', 'Aria')).toBeNull();
    expect(await where()).toEqual({ track: 'blue', at: hall.id });
    // Saved where they landed, so a restart puts them back on it.
    expect((await loadDungeons(SLUG)).find(d => d.id === hall.id)?.positions?.Aria).toEqual({ gx: 2, gy: 2 });
  });

  it('needs them next to the stairs', async () => {
    await link(crypt, 'down', hall.id, 'up');
    await tableScene(SLUG, 'blue', crypt.id);
    dungeonById(SLUG, crypt.id)!.positions!.Aria = { gx: 6, gy: 1 };
    expect(await useStairs(SLUG, 'down', 'Aria')).toMatch(/next to the stairs/);
    expect((await where()).at).toBe(crypt.id);
  });
});
