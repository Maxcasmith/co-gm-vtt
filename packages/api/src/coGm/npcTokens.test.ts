// NPC tokens (docs/CO-GM.md, "NPC tokens"): the GM stands people on scenes and in settlements. One spot at a time,
// undo included; players never get the slug, nor the name before it's known, nor a hidden one at all.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, compileArena, type ArenaOp, type Dungeon, type DungeonEntity, type GmNpcForm, type GmPlaceForm, type WorldMeta } from 'shared';
import { aria, bootFixture, dungeon, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, readTownMap, readWorldMap, writeCampaignFile, writeWorldMeta } from '@/storage.ts';
import { readLibraryArena, saveLibraryArena } from '@/storageArenas.ts';
import { dungeonById, fightDungeon, fightOf, unregisterDungeon, unregisterFight } from '@/state.ts';
import { setTrackLocations } from '@/partyGroups.ts';
import { toClientDungeon } from '@/dungeon/index.ts';
import { townFigures } from '@/eventFigures.ts';
import { playerTownMap } from '@/townMap.ts';
import { editArena, newArena, saveArenaCopy, undoArena } from '@/coGm/arenaEdit.ts';
import { tableScene } from '@/coGm/scenes.ts';
import { endGmFight, startGmFight } from '@/coGm/fight.ts';
import { revealCodex } from '@/coGm/codex.ts';
import { deleteWorld, readWorld, saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { editTown, undoTown } from '@/coGm/townEdit.ts';
import { townResident } from '@/coGm/townResidents.ts';
import { syncNpc } from '@/coGm/npcTokens.ts';
import { setHome } from '@/coGm/npcHomes.ts';
import { linkScene } from '@/coGm/sceneOffer.ts';

const NPC = 'odile-varn', TOWN = 'ferrytown';
const form: GmNpcForm = { name: 'Odile Varn', role: '', race: 'Human', gender: 'Female', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' };
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const put = (x: number, y: number, extra: Partial<DungeonEntity> = {}): ArenaOp => ({ op: 'place', entity: { id: 'tok', type: 'npc', npc: NPC, name: 'x', x, y, discovered: true, ...extra } });
const onScene = async (id: string) => (dungeonById(SLUG, id) ?? (await readLibraryArena(SLUG, id)))!.entities.filter(e => e.type === 'npc');
const inTown = async () => (await readTownMap(SLUG, TOWN))?.npcs ?? [];
const edit = (map: Dungeon, ...ops: ArenaOp[]) => editArena(SLUG, map.id, ops, () => {});

let original: WorldMeta;
let crypt: Dungeon, hall: Dungeon;
const seen: Dungeon[] = [];

beforeAll(async () => {
  await bootFixture('npc-tokens');
  original = (await getWorldMeta(SLUG))!;
  aria.on('dungeon:loaded', (d: Dungeon) => seen.push(d));
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveWorld(SLUG, 'location', { form: place('Ferrytown') });
  await editWorldMap(SLUG, [{ op: 'paint', hexes: [{ q: 0, r: 0 }], terrain: 'plains' }, { op: 'pin', slug: TOWN, hex: { q: 0, r: 0 }, kind: 'settlement' }]);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeCampaignFile(SLUG, 'codex.json', '{}');
  await saveWorld(SLUG, 'npc', (await readWorld(SLUG, 'npc', NPC)) ? { slug: NPC, form } : { form });
  await editTown(SLUG, TOWN, [{ op: 'clear' }, { op: 'building', box: { x: 0, y: 0, w: 10, h: 8, a: 0 } }, { op: 'unnpc', npc: NPC }]);
  const tiles = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`${i % 8},${Math.floor(i / 8)}`, { theme: 'crypt', material: 'stone' }]));
  [crypt, hall] = [await newArena(SLUG, 'Crypt'), await newArena(SLUG, 'Hall')];
  for (const s of [crypt, hall]) { Object.assign(s, { width: 8, height: 8 }); s.rooms = []; s.layers![0]!.tiles = tiles; await saveLibraryArena(SLUG, compileArena(s)); }
  seen.length = 0;
});
afterEach(async () => {
  const f = fightOf(SLUG, 'Aria');
  if (f) { f.ended = true; unregisterFight(SLUG, f); }
  for (const s of [crypt, hall]) unregisterDungeon(SLUG, s.id);
  await setTrackLocations(SLUG, null, dungeon.id);
});

describe('on a scene', () => {
  it("stands them there under their own name and face, whatever was sent, and saves it", async () => {
    await edit(crypt, put(2, 3, { spriteSrc: 'http://elsewhere/x.png' }));
    const [t] = await onScene(crypt.id);
    expect(t).toMatchObject({ npc: NPC, name: 'Odile Varn', x: 2, y: 3, discovered: true });
    expect(t!.spriteSrc ?? '').not.toContain('elsewhere');
  });

  it('refuses a wall, a solid prop, someone already there, and nobody at all', async () => {
    await edit(crypt, { op: 'place', entity: { id: 'pillar', type: 'object', name: 'pillar', x: 4, y: 4, discovered: true, cover: 'total' } });
    await expect(edit(crypt, put(20, 3))).rejects.toThrow("can't stand there");
    await expect(edit(crypt, put(4, 4))).rejects.toThrow("can't stand there");
    await expect(edit(crypt, put(1, 1, { npc: 'nobody' }))).rejects.toThrow('No such person');
    await tableScene(SLUG, 'blue', crypt.id);
    const at = dungeonById(SLUG, crypt.id)!.positions!.Aria!;
    await expect(edit(crypt, put(at.gx, at.gy))).rejects.toThrow('Someone is standing there');
    expect(await onScene(crypt.id)).toEqual([]);
  });

  it("moves and hides, but is never renamed from the map; the floor under them can't go", async () => {
    await edit(crypt, put(2, 3));
    await edit(crypt, { op: 'update', id: 'tok', patch: { x: 5, y: 5, discovered: false, name: 'Bob', npc: 'bob' } });
    expect((await onScene(crypt.id))[0]).toMatchObject({ x: 5, y: 5, discovered: false, name: 'Odile Varn', npc: NPC });
    await expect(edit(crypt, { op: 'erase', layerId: 'base', cells: [{ gx: 5, gy: 5 }] })).rejects.toThrow("can't stand there");
  });

  it('players get "Someone" and no slug until they know them; hidden, nothing', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    await edit(crypt, put(1, 1));
    await sleep(200);
    const sent = () => seen.filter(d => d.id === crypt.id).at(-1)!;
    expect(sent().entities.find(e => e.type === 'npc')!.name).toBe('Someone');
    expect(JSON.stringify(sent())).not.toMatch(/odile/i);
    await revealCodex(SLUG, `npc/${NPC}`, ['Aria']);
    await syncNpc(SLUG, NPC);
    await sleep(200);
    expect(sent().entities.find(e => e.type === 'npc')!.name).toBe('Odile Varn');
    expect(JSON.stringify(sent())).not.toContain(NPC);
    await edit(crypt, { op: 'update', id: 'tok', patch: { discovered: false } });
    await sleep(200);
    expect(sent().entities.some(e => e.type === 'npc')).toBe(false);
    expect(toClientDungeon(dungeonById(SLUG, crypt.id)!, true).entities.some(e => e.npc === NPC)).toBe(true);
  });

  it('is still there after a fight on the scene, and never in the fight', async () => {
    await edit(crypt, put(1, 1));
    await tableScene(SLUG, 'blue', crypt.id);
    await startGmFight(SLUG, [{ role: 'Infantry', count: 1 }], crypt.id);
    const fight = fightOf(SLUG, 'Aria')!;
    expect(fightDungeon(SLUG, fight)!.id).toBe(crypt.id);
    expect(fight.findParticipant('tok')).toBeFalsy();
    await endGmFight(SLUG, 'off');
    expect(await onScene(crypt.id)).toHaveLength(1);
    expect((await readLibraryArena(SLUG, crypt.id))!.entities.some(e => e.type === 'npc')).toBe(true);
  });
});

describe('in a settlement', () => {
  it('stands them in the street for players, unnamed until known, and never sends the list', async () => {
    const town = await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    const map = (await readWorldMap(SLUG))!;
    expect(await townFigures(SLUG, map, town, TOWN)).toEqual([expect.objectContaining({ name: 'Someone' })]);
    expect(JSON.stringify(playerTownMap(town, map))).not.toContain(NPC);
    await revealCodex(SLUG, `npc/${NPC}`, ['Aria']);
    expect((await townFigures(SLUG, map, town, TOWN))[0]!.name).toBe('Odile Varn');
    const hidden = await editTown(SLUG, TOWN, [{ op: 'npc:hide', npc: NPC, hidden: true }]);
    expect(await townFigures(SLUG, map, hidden, TOWN)).toEqual([]);
  });

  it('refuses a roof and a stranger; a building drawn over them moves them off it', async () => {
    await expect(editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 0, y: 0 }])).rejects.toThrow('No one can stand there');
    await expect(editTown(SLUG, TOWN, [{ op: 'npc', npc: 'nobody', x: 14, y: 0 }])).rejects.toThrow('No such person');
    await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    await editTown(SLUG, TOWN, [{ op: 'building', box: { x: 16, y: 0, w: 12, h: 12, a: 0 } }]);
    const [n] = await inTown();
    expect(Math.abs(n!.x - 16) > 5 || Math.abs(n!.y) > 5).toBe(true);
  });

  it('put in a building (People here), their street token goes', async () => {
    await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    expect((await townResident(SLUG, TOWN, 0, NPC, true)).npcs).toEqual([]);
    expect(await inTown()).toEqual([]);
  });
});

describe('one spot at a time', () => {
  it('put down again on the same scene, they move, hidden still if they were', async () => {
    await edit(crypt, put(2, 3, { discovered: false }));
    await edit(crypt, put(6, 6));
    expect(await onScene(crypt.id)).toEqual([expect.objectContaining({ x: 6, y: 6, discovered: false })]);
  });

  it('scene to scene to town and back, and no undo brings a second one', async () => {
    await edit(crypt, put(2, 3));
    await edit(crypt, { op: 'illumination', value: 0.5 }); // an edit whose undo remembers them
    await edit(hall, put(2, 3));
    expect([await onScene(crypt.id), await onScene(hall.id)].map(l => l.length)).toEqual([0, 1]);
    await undoArena(SLUG, crypt.id, () => {});
    expect(await onScene(crypt.id)).toEqual([]);
    await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    expect(await onScene(hall.id)).toEqual([]);
    await editTown(SLUG, TOWN, [{ op: 'building', box: { x: 40, y: 40, w: 5, h: 5, a: 0 } }]);
    await edit(crypt, put(1, 1));
    expect(await inTown()).toEqual([]);
    await undoTown(SLUG, TOWN);
    expect(await inTown()).toEqual([]);
    expect(await onScene(crypt.id)).toHaveLength(1);
  });

  it('a rename reaches their token; deleted, they leave every map', async () => {
    await edit(crypt, put(2, 3));
    await saveWorld(SLUG, 'npc', { slug: NPC, form: { ...form, name: 'Odile Reed' } });
    await syncNpc(SLUG, NPC);
    expect((await onScene(crypt.id))[0]!.name).toBe('Odile Reed');
    await deleteWorld(SLUG, 'npc', NPC);
    await syncNpc(SLUG, NPC);
    expect(await onScene(crypt.id)).toEqual([]);
  });
});

describe('their file follows them', () => {
  const foundAt = async () => (await readWorld(SLUG, 'npc', NPC))!.form.foundAt;
  const peopleAt = async (slug: string) => (await readWorld(SLUG, 'location', slug))!.form.people;
  const undo = (map: Dungeon) => undoArena(SLUG, map.id, () => {});
  const saved = async (map: Dungeon) => (await readLibraryArena(SLUG, map.id))!;
  const newPlace = (name: string) => saveWorld(SLUG, 'location', { form: place(name) });
  beforeEach(async () => { await setHome(SLUG, NPC, ''); });

  it('a street is the settlement, from a building too; Hide and Remove change nothing; undo puts it back', async () => {
    const house = (await townResident(SLUG, TOWN, 0, NPC, true)).buildings[0]!.place!;
    await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    expect(await foundAt()).toBe(TOWN);
    expect([await peopleAt(house), await peopleAt(TOWN)]).toEqual([[], [NPC]]);
    await undoTown(SLUG, TOWN);
    expect(await foundAt()).toBe(house);
    expect([await peopleAt(house), await peopleAt(TOWN)]).toEqual([[NPC], []]);
    await editTown(SLUG, TOWN, [{ op: 'npc', npc: NPC, x: 14, y: 0 }]);
    await editTown(SLUG, TOWN, [{ op: 'npc:hide', npc: NPC, hidden: true }]);
    await editTown(SLUG, TOWN, [{ op: 'unnpc', npc: NPC }]);
    expect(await foundAt()).toBe(TOWN);
  });

  it("a scene with no place gets one by its name, once, and players aren't told; undo keeps it, a rename renames it", async () => {
    await edit(crypt, put(2, 3));
    const made = await foundAt();
    expect((await readWorld(SLUG, 'location', made))!.form).toMatchObject({ name: 'Crypt', people: [NPC] });
    expect((await saved(crypt)).rooms[0]!.place).toBe(made);
    expect((await readWorldMap(SLUG))!.locations[made]).toBeUndefined();
    expect(JSON.stringify(toClientDungeon(await saved(crypt)))).not.toContain(made);
    await undo(crypt);
    expect(await foundAt()).toBe('');
    await edit(crypt, put(4, 4));
    expect(await foundAt()).toBe(made);
    await edit(crypt, { op: 'rename', name: 'Old Crypt' });
    expect((await readWorld(SLUG, 'location', made))!.form.name).toBe('Old Crypt');
    await undo(crypt);
    expect((await readWorld(SLUG, 'location', made))!.form.name).toBe('Crypt');
  });

  it("the room they're in says where; a room with no place, or no room, is the first one's", async () => {
    const [bar, loft] = [await newPlace('Bar'), await newPlace('Loft')];
    const s = await saved(crypt);
    s.rooms = [{ id: 'bar', name: 'Bar', x: 0, y: 0, width: 3, height: 8, place: bar }, { id: 'loft', name: 'Loft', x: 3, y: 0, width: 2, height: 8, place: loft }, { id: 'den', name: 'Den', x: 5, y: 0, width: 1, height: 8 }];
    await saveLibraryArena(SLUG, s);
    await edit(crypt, put(1, 1));
    expect(await foundAt()).toBe(bar);
    await edit(crypt, { op: 'update', id: 'tok', patch: { x: 4 } });
    expect(await foundAt()).toBe(loft);
    for (const x of [5, 7]) {
      await setHome(SLUG, NPC, '');
      await edit(crypt, { op: 'update', id: 'tok', patch: { x } });
      expect(await foundAt()).toBe(bar);
    }
    await edit(crypt, { op: 'update', id: 'tok', patch: { discovered: false } }, { op: 'remove', id: 'tok' });
    expect(await foundAt()).toBe(bar);
  });

  it("linked on the world map, a scene is that place, ahead of the one made for it; a copy has a place of its own", async () => {
    await edit(crypt, put(2, 3));
    const barrow = await newPlace('Barrow');
    await editWorldMap(SLUG, [{ op: 'pin', slug: barrow, hex: { q: 0, r: 0 }, kind: 'site' }]);
    await linkScene(SLUG, barrow, crypt.id);
    await edit(crypt, { op: 'update', id: 'tok', patch: { x: 3 } });
    expect(await foundAt()).toBe(barrow);
    expect((await saveArenaCopy(SLUG, crypt.id, 'Copy')).rooms[0]!.place).toBeUndefined();
  });

  it('undo leaves them where they were put since, and a throwaway fight map changes nothing', async () => {
    await edit(crypt, put(2, 3));
    await edit(hall, put(2, 3));
    const there = await foundAt();
    await undo(crypt);
    expect(await foundAt()).toBe(there);
    await tableScene(SLUG, 'blue', crypt.id);
    dungeonById(SLUG, crypt.id)!.arena = true;
    await edit(crypt, put(1, 1));
    expect(await foundAt()).toBe(there);
  });

  it('two people dropped at once on a new scene share its place', async () => {
    const other = await saveWorld(SLUG, 'npc', { form: { ...form, name: 'Bry Tallow' } });
    await Promise.all([edit(crypt, put(2, 3)), edit(crypt, put(4, 4, { id: 'tok2', npc: other }))]);
    expect(await onScene(crypt.id)).toHaveLength(2);
    expect(await peopleAt(await foundAt())).toEqual([NPC, other]);
  });
});
