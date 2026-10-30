// Integration check for the two runtime door-unlock paths — `tsx src/dungeon/doorUnlock.selfcheck.ts` from
// packages/api. Keys are items (Max, 2026-10-11): only the character carrying a door's key unlocks it by click, and a key
// turned (click or a narrated DOOR_UNLOCK) is used up; a key found but left lying there, or carried by someone else, opens
// nothing. Registers a fixture dungeon in the live registry and writes real storage under a throwaway campaign slug,
// deleted whether the checks pass or throw.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import { deleteCampaign, getCharacter, writeCharacter } from '../storage.ts';
import { registerDungeon, unregisterDungeon, dungeonsIn } from '../state.ts';
import { setTrackLocations } from '../partyGroups.ts';
import { openWithCarriedKey, stampDocuments, stampKeys, toggleDoor, unlockDoorNear } from './runtime.ts';
import { obstacleBase } from './obstacle.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';

const SLUG = '__selfcheck-doorunlock__';
const KEY = { id: 'brass-key', name: 'Vault Key', description: '', quantity: 1, keyFor: 'key-1' };

function freshDungeon(): Dungeon {
  return {
    id: 'fixture-dungeon', name: 'Fixture Vault', width: 10, height: 10,
    cells: Array.from({ length: 10 }, () => new Array(10).fill(1)),
    rooms: [],
    entities: [
      { id: 'key-1', type: 'loot', x: 5, y: 5, name: 'Vault Key', discovered: true, hideDC: -99, contents: ['a small brass key'] },
      { id: 'door-1', type: 'door', x: 0, y: 0, width: 1, height: 1, name: 'Door', discovered: true, doorState: 'locked', requiresKeyId: 'key-1', lockpickDC: 15 },
      { id: 'door-2', type: 'door', x: 8, y: 0, width: 1, height: 1, name: 'Door', discovered: true, doorState: 'open' },
      { id: 'chest-key', type: 'loot', x: 6, y: 6, name: 'Signet', discovered: true, hideDC: -99, contents: ['a heavy signet'] },
      { id: 'chest', type: 'loot', x: 2, y: 1, name: 'Iron Case', discovered: true, locked: true, requiresKeyId: 'chest-key', lockpickDC: 17, contents: ['a vial'] },
      { id: 'portcullis', type: 'trap', x: 8, y: 2, name: 'A portcullis on a frayed chain', discovered: false, hideDC: 14, trap: { kind: 'seal', effects: [], escapeSkill: 'Athletics', escapeDC: 13, locksDoorId: 'door-2' } },
    ],
  };
}
const fixture = () => dungeonsIn(SLUG)[0]!;
const door = () => fixture().entities.find(e => e.id === 'door-1')!;

async function place(): Promise<void> {
  for (const d of dungeonsIn(SLUG)) unregisterDungeon(SLUG, d.id);
  registerDungeon(SLUG, freshDungeon());
  await setTrackLocations(SLUG, null, fixture().id);
  fixture().positions = { Hades: { gx: 0, gy: 1 }, Iris: { gx: 1, gy: 1 } };
  for (const [id, name] of [['hades', 'Hades'], ['iris', 'Iris']] as const) await writeCharacter(SLUG, id, { id, name, campaignId: SLUG, inventory: [] } as never);
}

async function main() {
  // Picking it up marks it: by its loot's name or a line of its contents.
  const items = stampKeys<{ name: string; keyFor?: string }>(freshDungeon(), [{ name: 'a small brass key' }, { name: 'Vault Key' }, { name: 'a candle' }]);
  assert.deepStrictEqual(items.map(i => i.keyFor), ['key-1', 'key-1', undefined]);

  // A readable item gets its text on pickup — exact name before a loose one.
  const docs = { ...freshDungeon(), documents: { 'A note': { title: 'A', text: 'first' }, 'A torn note': { title: 'B', text: 'second' } } };
  const read = stampDocuments<{ name: string; document?: { title: string; text: string } }>(docs, [{ name: 'a torn note' }, { name: 'A note' }, { name: 'a candle' }]);
  assert.deepStrictEqual(read.map(i => i.document?.text), ['second', 'first', undefined]);

  // Found but not carried: stays locked.
  await place();
  assert.match((await toggleDoor(SLUG, 'door-1', 'Hades')) ?? '', /key/);
  assert.strictEqual(door().doorState, 'locked');

  // Iris carries it, Hades clicks: still locked — only the carrier.
  await writeCharacter(SLUG, 'iris', { id: 'iris', name: 'Iris', campaignId: SLUG, inventory: [KEY] } as never);
  assert.match((await toggleDoor(SLUG, 'door-1', 'Hades')) ?? '', /lockpick/);
  assert.strictEqual(door().doorState, 'locked');

  // Iris clicks: unlocked and open, the key used up.
  assert.strictEqual(await toggleDoor(SLUG, 'door-1', 'Iris'), null);
  assert.strictEqual(door().doorState, 'open');
  assert.deepStrictEqual((await getCharacter(SLUG, 'iris'))?.inventory, [], 'the key stays in the lock');

  // Out of range: stays locked even with the key.
  await place();
  await writeCharacter(SLUG, 'iris', { id: 'iris', name: 'Iris', campaignId: SLUG, inventory: [KEY] } as never);
  fixture().positions!.Iris = { gx: 5, gy: 5 };
  assert.match((await toggleDoor(SLUG, 'door-1', 'Iris')) ?? '', /next to/);
  assert.strictEqual(door().doorState, 'locked');

  // Narrated (DOOR_UNLOCK): the key carried is used up; without one it's an improvised bypass the narrator judged.
  await place();
  await writeCharacter(SLUG, 'hades', { id: 'hades', name: 'Hades', campaignId: SLUG, inventory: [KEY] } as never);
  await unlockDoorNear(SLUG, 'Hades');
  assert.strictEqual(door().doorState, 'open');
  assert.deepStrictEqual((await getCharacter(SLUG, 'hades'))?.inventory, []);

  // A seal trap over a door: springing it locks that door, keyless, its escape DC the lock's.
  await place();
  fixture().positions!.Hades = { gx: 8, gy: 2 };
  await checkTrapAt(SLUG, 8, 2, 'hades', 'Hades', true);
  const portcullised = fixture().entities.find(e => e.id === 'door-2')!;
  assert.deepStrictEqual([portcullised.doorState, portcullised.lockpickDC, portcullised.requiresKeyId], ['locked', 13, undefined]);

  // Nothing locked in range: no-op.
  // A locked container: a key that names it is marked for it; forcing it starts from its lockpick DC; the carrier
  // opens it; anyone else doesn't; a narrated unlock beside it opens it.
  await place();
  const chest = () => fixture().entities.find(e => e.id === 'chest')!;
  assert.deepStrictEqual(stampKeys<{ name: string; keyFor?: string }>(freshDungeon(), [{ name: 'a heavy signet' }]).map(i => i.keyFor), ['chest-key']);
  assert.strictEqual(obstacleBase(chest()), 17);
  assert.strictEqual(await openWithCarriedKey(SLUG, fixture(), chest(), 'Hades'), false);
  assert.strictEqual(chest().locked, true);
  await writeCharacter(SLUG, 'iris', { id: 'iris', name: 'Iris', campaignId: SLUG, inventory: [{ id: 'sig', name: 'a heavy signet', description: '', quantity: 1, keyFor: 'chest-key' }] } as never);
  assert.strictEqual(await openWithCarriedKey(SLUG, fixture(), chest(), 'Iris'), true);
  assert.strictEqual(chest().locked, false);
  assert.strictEqual(obstacleBase(chest()), undefined, 'an open container is no obstacle');
  await place();
  fixture().positions!.Hades = { gx: 2, gy: 2 };
  await unlockDoorNear(SLUG, 'Hades');
  assert.strictEqual(chest().locked, false);

  await place();
  fixture().positions!.Hades = { gx: 9, gy: 9 };
  await unlockDoorNear(SLUG, 'Hades');
  assert.strictEqual(door().doorState, 'locked');

  // Named (DOOR_UNLOCK:Hades|Portcullis): a sealed door opens from across the map — a setback's way through.
  await place();
  fixture().positions!.Hades = { gx: 9, gy: 9 };
  Object.assign(fixture().entities.find(e => e.id === 'door-2')!, { name: 'Portcullis', doorState: 'sealed' });
  await unlockDoorNear(SLUG, 'Hades', 'portcullis');
  assert.strictEqual(fixture().entities.find(e => e.id === 'door-2')!.doorState, 'open');
  assert.strictEqual(door().doorState, 'locked', 'only the named door');
}

main()
  .then(() => console.log('doorUnlock selfcheck: OK — keys and documents marked on pickup; locked containers open by key, narration or force; only the carrier unlocks by click, a key turned is used up (click or narration); out of range or keyless stays locked; a seal trap locks the door it drops over; a named DOOR_UNLOCK opens a sealed door from anywhere.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    for (const d of dungeonsIn(SLUG)) unregisterDungeon(SLUG, d.id);
    await deleteCampaign(SLUG);
  });
