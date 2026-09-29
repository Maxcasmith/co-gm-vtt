// `npx tsx src/storage.locationArena.selfcheck.ts` from packages/api. A location's saved arena keeps
// its props and floor art but never the last fight's creatures or positions, and a reopened arena
// keeps those props when the new enemies are placed.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import { deleteCampaign, writeWorldMeta, saveLocationArena, readLocationArena } from './storage.ts';
import { generateEncounterDungeon, placeArenaEnemies } from './dungeon/index.ts';

const SLUG = '__selfcheck-location-arena__';

async function main() {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Fixture Campaign', campaignDir: SLUG, type: 'campaign' });
  const arena: Dungeon = { ...generateEncounterDungeon(), arena: true, arenaLocation: 'old-mill', tilesetSlug: 'mill-floor' };
  arena.entities.push({ id: 'table', type: 'object', name: 'table', x: 20, y: 20, discovered: true });
  placeArenaEnemies(arena, [{ id: 'gob', name: 'Goblin' } as never]);
  assert.strictEqual(arena.entities.length, 2, 'placing enemies keeps props');

  await saveLocationArena(SLUG, 'old-mill', arena);
  const saved = await readLocationArena(SLUG, 'old-mill');
  assert.ok(saved);
  assert.deepStrictEqual(saved.entities.map(e => e.id), ['table'], 'creatures are not saved');
  assert.deepStrictEqual(saved.positions, {});
  assert.strictEqual(saved.tilesetSlug, 'mill-floor');
  assert.strictEqual(await readLocationArena(SLUG, 'elsewhere'), null);

  placeArenaEnemies(saved, [{ id: 'orc', name: 'Orc' } as never]);
  assert.deepStrictEqual(saved.entities.map(e => e.id).sort(), ['orc', 'table']);
}

main()
  .then(() => console.log('location arena selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await deleteCampaign(SLUG); });
