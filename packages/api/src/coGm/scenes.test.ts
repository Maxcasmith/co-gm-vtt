// Scenes (docs/CO-GM.md, chunk 4c): the GM's saved maps. The table plays on the scene itself, not a copy, so what
// happens there — a door opened, a chest emptied — is still so the next time the party comes back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, type DungeonEntity } from 'shared';
import { deleteCampaign, saveDungeon, writeWorldMeta } from '@/storage.ts';
import { readLibraryArena, saveLibraryArena } from '@/storageArenas.ts';
import { dungeonById, unregisterDungeon } from '@/state.ts';
import { newArena } from '@/coGm/arenaEdit.ts';
import { liveScene } from '@/coGm/scenes.ts';

const SLUG = '__test-gm-scenes__';
const door: DungeonEntity = { id: 'door-1', type: 'door', x: 2, y: 2, name: 'Door', discovered: true, doorState: 'closed' };
const goblin: DungeonEntity = { id: 'gob', type: 'creature', x: 3, y: 3, name: 'Goblin', discovered: true };
const meta = (mode?: 'co-gm') => writeWorldMeta(SLUG, {
  id: SLUG, name: 'Scenes', campaignDir: SLUG, type: 'campaign', ...(mode ? { mode, gm: { ai: AI_GROUPS_OFF, vdmTagged: false } } : {}),
});
let sceneId = '';

beforeEach(async () => {
  await meta('co-gm');
  const arena = await newArena(SLUG, 'Crypt', 10, 10);
  arena.entities.push(door);
  await saveLibraryArena(SLUG, arena);
  sceneId = arena.id;
});
afterEach(async () => { unregisterDungeon(SLUG, sceneId); await deleteCampaign(SLUG); });

describe('a scene on the table', () => {
  it('is the saved scene itself, live under its own id', async () => {
    const live = await liveScene(SLUG, sceneId);
    expect(live.id).toBe(sceneId);
    expect(dungeonById(SLUG, sceneId)).toBe(live);
    expect(await liveScene(SLUG, sceneId)).toBe(live);
  });

  it('keeps what happened on it in the saved scene — but not who stood there or the creatures', async () => {
    const live = await liveScene(SLUG, sceneId);
    live.entities.find(e => e.id === 'door-1')!.doorState = 'open';
    live.entities.push(goblin);
    live.positions = { Aria: { gx: 1, gy: 1 } };
    await saveDungeon(SLUG, live);
    const saved = (await readLibraryArena(SLUG, sceneId))!;
    expect(saved.entities.find(e => e.id === 'door-1')?.doorState).toBe('open');
    expect(saved.entities.some(e => e.type === 'creature')).toBe(false);
    expect(saved.positions).toEqual({});
  });

  it('refuses a scene that does not exist', async () => {
    await expect(liveScene(SLUG, 'nowhere')).rejects.toThrow('No such scene');
  });

  it('leaves a full-AI game\'s dungeons alone', async () => {
    await meta();
    const live = { ...(await readLibraryArena(SLUG, sceneId))!, name: 'Changed' };
    await saveDungeon(SLUG, live);
    expect((await readLibraryArena(SLUG, sceneId))!.name).toBe('Crypt');
  });
});
