// Standalone check for the Test Battle's enemy builder and saved arena — `tsx src/testBattle/testBattle.selfcheck.ts` from packages/api.
// Writes storage/test-arena.json on first run (that file IS the saved arena).
import assert from 'node:assert';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ENEMY_ROLES } from 'shared';
import { STORAGE_DIR } from '../storage.ts';
import { buildTeams } from './enemies.ts';
import { readTestArena } from './arena.ts';
import { COUNT_ID, listBosses, readBoss } from './bosses.ts';

const built = buildTeams([{ id: 't1', counts: { Infantry: 2, Ranged: 1 } }, { id: 't2', counts: { Healer: 1, Brute: 0 } }]);
assert.strictEqual(built.length, 4);
assert.strictEqual(new Set(built.map(b => b.statBlock.name)).size, 4, 'names are unique');
assert.strictEqual(new Set(built.map(b => b.statBlock.id)).size, 4, 'ids are unique');
assert.deepStrictEqual(built.map(b => b.teamId), ['t1', 't1', 't1', 't2']);
for (const { statBlock } of built) {
  assert.ok(statBlock.role && ENEMY_ROLES.includes(statBlock.role));
  assert.ok(statBlock.tactics!.length > 0, 'role template tactics copied');
  assert.ok(statBlock.hp > 0 && statBlock.attacks.length === 1);
}
assert.strictEqual(buildTeams([{ id: 'x', counts: { Infantry: 999 } }]).length, 20, 'a count is capped');

void (async () => {
  const arena = await readTestArena();
  assert.ok(arena.arena && arena.tilesetSlug && arena.entities.length > 0);
  assert.ok(existsSync(path.join(STORAGE_DIR, 'tilesets', arena.tilesetSlug)), 'tileset exists on disk');
  for (const e of arena.entities) {
    const room = arena.rooms[0]!;
    assert.ok(e.x >= room.x && e.x < room.x + room.width && e.y >= room.y && e.y < room.y + room.height, `${e.name} inside the room`);
    assert.ok(existsSync(path.join(STORAGE_DIR, e.spriteSrc!.replace('/api/', ''))), `${e.name} sprite exists on disk`);
  }
  // The Count is always on the boss list and comes out as a boss ready to fight (no parley fields).
  assert.ok((await listBosses()).some(b => b.id === COUNT_ID && !b.generated), 'the Count is listed');
  const count = await readBoss(COUNT_ID);
  assert.ok(count.isBoss && !('meets' in count), 'the Count fights, not talks');
  console.log('testBattle selfcheck ok');
})();
