// A dungeon boss's build stage (dungeon/bossBuild.ts): nothing happens while the party is far off; two rooms from its
// lair it starts building for their group; a fight with it waits for the build; it comes out priced for them.
//   LLM_STUB=1 npx vitest run src/combat/bossBuild.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { DungeonEntity, DungeonRoom } from 'shared';
import { listCharacters } from '@/storage.ts';
import { bossesReady, buildBossesNear, roomsApart } from '@/dungeon/bossBuild.ts';
import { budgetFor } from '@/dungeon/bossBudget.ts';
import { SLUG, bootFixture, check, dungeon, shutdownFixture } from '@/spells/fixture.ts';

const room = (name: string, x: number, connectsTo: string[]): DungeonRoom => ({ id: name, name, x, y: 0, width: 3, height: 10, connectsTo });
const rooms = [room('Gate', 0, ['Hall']), room('Hall', 3, ['Gate', 'Crypt']), room('Crypt', 6, ['Hall', 'Lair']), room('Lair', 9, ['Crypt'])];

describe('Boss build', () => {
  beforeAll(async () => { await bootFixture('bossbuild'); });
  afterAll(shutdownFixture);

  check('rooms apart are counted through their doorways', async () => {
    const d = { ...dungeon, rooms };
    assert.deepStrictEqual([roomsApart(d, rooms[0]!, rooms[3]!), roomsApart(d, rooms[1]!, rooms[3]!), roomsApart(d, rooms[3]!, rooms[3]!)], [3, 2, 0]);
    assert.strictEqual(roomsApart({ ...dungeon, rooms: rooms.map(({ connectsTo: _, ...r }) => r) }, rooms[0]!, rooms[3]!), undefined, 'no doorways recorded: not counted');
  });

  check('far off, nothing; two rooms out, it builds for their group; a fight waits for it', async () => {
    dungeon.rooms = rooms;
    const boss = {
      id: 'boss', type: 'creature', name: 'The Warden', x: 10, y: 5, discovered: true,
      statBlock: { id: 'boss', name: 'The Warden', cr: 3, hp: 60, ac: 14, speed: 30, isBoss: true, role: 'Boss', kitStage: 'concept', lore: 'It guards the crypt.',
        stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }] },
    } as unknown as DungeonEntity;
    dungeon.entities = [boss];

    await buildBossesNear(SLUG, dungeon, 'Aria', 1, 5); // the Gate: three rooms out
    await new Promise(r => setTimeout(r, 200));
    assert.strictEqual(boss.statBlock!.kitStage, 'concept', 'three rooms out: not yet');

    await buildBossesNear(SLUG, dungeon, 'Aria', 4, 5); // the Hall: two rooms out
    assert.ok(await bossesReady(SLUG, dungeon, [boss], 'Aria'), 'the fight waited on the build already running');
    const party = await listCharacters(SLUG);
    assert.strictEqual(boss.statBlock!.kitStage, 'built');
    assert.deepStrictEqual([boss.statBlock!.hp, boss.statBlock!.build?.party.size], [budgetFor(party).numbers.hp, party.length], 'priced for the group that walked up');
    assert.strictEqual(await bossesReady(SLUG, dungeon, [boss], 'Aria'), false, 'built: nothing to wait on');
    dungeon.rooms = [];
    dungeon.entities = [];
  });
});
