// Check for forcing an obstacle — `LLM_STUB=1 tsx src/dungeon/obstacle.integration.selfcheck.ts` from packages/api, on
// real storage under a throwaway campaign (deleted either way). Castle Black test 3's chapel replayed: a bare kick
// holds, the fire bolt's charring stays on the doors, a snapped beam is worth more (capped), and a 12 then gets
// through and opens the door on the map. A natural 20 always gets through; a held roll
// settles only its own skill, and a newer check clears it.
import assert from 'node:assert';
import type { ChatPayload, Dungeon } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { deleteCampaign, writeCharacter } from '../storage.ts';
import { dropObstacleCheck, holdObstacleCheck, resolveObstacleRoll } from './obstacle.ts';

const SLUG = '__selfcheck-obstacle__';
const floor = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => 1));
const reads = (...answers: object[]) => ({ chat: async () => JSON.stringify(answers.shift() ?? {}) }) as unknown as StoryProviderAdapter;
const line = (text: string): ChatPayload => ({ text, senderName: 'Shifter', timestamp: Date.now() });

async function main() {
  await writeCharacter(SLUG, 'shifter', { id: 'shifter', name: 'Shifter', species: 'Human', campaignId: SLUG, inventory: [], stats: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } as never);
  const dungeon = {
    id: 'cb', name: 'Castle Black', cells: floor, illumination: 1, facts: [], positions: { Shifter: { gx: 1, gy: 1 } },
    rooms: [{ id: 'chapel', name: 'Chapel', x: 0, y: 0, width: 6, height: 6 }],
    entities: [{ id: 'doors', type: 'door', x: 0, y: 1, width: 1, height: 2, name: 'Chapel doors', discovered: true, doorState: 'locked', lockpickDC: 12 }],
  } as unknown as Dungeon;
  const doors = dungeon.entities[0]!;

  // A bare kick: DC 12, a 10 holds.
  holdObstacleCheck(SLUG, dungeon, doors, 'Shifter', 'Athletics', [line('I kick the door')], reads({ tool: 'none', lasting: [] }));
  assert.strictEqual(await resolveObstacleRoll(SLUG, 'Shifter', 'Athletics', 10, 8, dungeon), "Shifter can't get past the chapel doors.");
  assert.strictEqual(doors.doorState, 'locked');

  // The fire bolt charred the beam: it stays on the doors — DC 10 now, a 9 still holds.
  holdObstacleCheck(SLUG, dungeon, doors, 'Shifter', 'Athletics', [line('Cress fire bolts the beam; I kick it')], reads({ tool: 'none', lasting: [{ label: 'beam charred', factor: 'weakened' }] }));
  assert.match(await resolveObstacleRoll(SLUG, 'Shifter', 'Athletics', 9, 7, dungeon) ?? '', /can't get past/);
  assert.deepStrictEqual(doors.obstacleEffects?.map(e => e.label), ['beam charred']);

  // The beam snaps: -2 and -5 capped at -5, DC 7 — the 12 that night gets through, and the map opens.
  holdObstacleCheck(SLUG, dungeon, doors, 'Shifter', 'Athletics', [line('I kick it again')], reads({ tool: 'none', lasting: [{ label: 'beam snapped', factor: 'badlyWeakened' }] }));
  assert.strictEqual(await resolveObstacleRoll(SLUG, 'Shifter', 'Athletics', 12, 10, dungeon), 'Shifter forces the chapel doors open.');
  assert.strictEqual(doors.doorState, 'open');

  // A natural 20 always gets through, however hard it is.
  Object.assign(doors, { doorState: 'locked', lockpickDC: 30, obstacleEffects: [] });
  holdObstacleCheck(SLUG, dungeon, doors, 'Shifter', 'Athletics', [line('I heave')], reads({ tool: 'none', lasting: [] }));
  assert.match(await resolveObstacleRoll(SLUG, 'Shifter', 'Athletics', 22, 20, dungeon) ?? '', /forces/);

  // Only the held skill settles; a newer check clears the hold.
  Object.assign(doors, { doorState: 'locked' });
  holdObstacleCheck(SLUG, dungeon, doors, 'Shifter', 'Athletics', [line('I lever it with the pew')], reads({ tool: 'improvised', lasting: [] }));
  assert.strictEqual(await resolveObstacleRoll(SLUG, 'Shifter', 'Perception', 30, 15, dungeon), null, 'another skill settles nothing');
  dropObstacleCheck(SLUG, 'Shifter');
  assert.strictEqual(await resolveObstacleRoll(SLUG, 'Shifter', 'Athletics', 30, 15, dungeon), null, 'cleared');
  assert.strictEqual(doors.doorState, 'locked');
  console.log('obstacle integration selfcheck: ok');
}

main().finally(() => deleteCampaign(SLUG)).then(() => process.exit(0), err => { console.error(err); process.exit(1); });
