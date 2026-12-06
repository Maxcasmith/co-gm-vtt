// The GM's arena library and upload folder, kept in the game's own data (docs/CO-GM.md, chunk 2b).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Dungeon } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { deleteLibraryArena, listLibraryArenas, listUploads, readLibraryArena, readUpload, saveLibraryArena, writeUpload } from '@/storageArenas.ts';

const SLUG = '__test-gm-arenas__';
const arena = (id: string, name: string): Dungeon => ({ id, name, width: 6, height: 4, cells: [], rooms: [], entities: [], layers: [] }) as Dungeon;

beforeAll(() => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' }));
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('arena library', () => {
  it('saves, reads back, lists and deletes an arena', async () => {
    await saveLibraryArena(SLUG, arena('pit', 'The Pit'));
    await saveLibraryArena(SLUG, arena('bridge', 'Rope Bridge'));
    expect((await readLibraryArena(SLUG, 'pit'))?.name).toBe('The Pit');
    expect(await listLibraryArenas(SLUG)).toEqual([
      { id: 'pit', name: 'The Pit', width: 6, height: 4 },
      { id: 'bridge', name: 'Rope Bridge', width: 6, height: 4 },
    ].sort((a, b) => a.name.localeCompare(b.name)));
    await deleteLibraryArena(SLUG, 'pit');
    expect(await readLibraryArena(SLUG, 'pit')).toBeNull();
  });

  it('keeps what a fight left on it out: no creatures, no positions, no occupants', async () => {
    const d = { ...arena('used', 'Used'), positions: { Aria: { gx: 1, gy: 1 } }, occupants: ['Aria'],
      entities: [{ id: 'z', type: 'creature', name: 'Zombie', x: 1, y: 1, discovered: true }, { id: 'c', type: 'object', name: 'crate', x: 2, y: 2, discovered: true }] } as Dungeon;
    await saveLibraryArena(SLUG, d);
    const back = (await readLibraryArena(SLUG, 'used'))!;
    expect(back.entities.map(e => e.id)).toEqual(['c']);
    expect(back.positions).toEqual({});
    expect(back.occupants).toBeUndefined();
  });

  it('refuses an id that could leave the folder', async () => {
    await expect(saveLibraryArena(SLUG, arena('../escape', 'x'))).rejects.toThrow();
    expect(await readLibraryArena(SLUG, '../escape')).toBeNull();
  });
});

describe('uploads', () => {
  it('writes, lists and reads back an image', async () => {
    await writeUpload(SLUG, 'map-one.webp', Buffer.from('fake'));
    expect(await listUploads(SLUG)).toContain('map-one.webp');
    expect((await readUpload(SLUG, 'map-one.webp'))?.toString()).toBe('fake');
  });

  it('refuses a file name that could leave the folder', async () => {
    await expect(writeUpload(SLUG, '../x.webp', Buffer.from('x'))).rejects.toThrow();
    expect(await readUpload(SLUG, '../world.json')).toBeNull();
  });
});
