// Check for the turn clock — `LLM_STUB=1 tsx src/clock.selfcheck.ts` from packages/api, on real storage under a
// throwaway campaign (deleted either way). What the game measured and what the narrator told of the same turn cost
// the larger, not the sum; a new turn starts fresh; advanceClock (rests, rounds) always moves the full amount.
import assert from 'node:assert';
import { deleteCampaign, readManifest } from './storage.ts';
import { advanceClock, applyEffects, claimTurnTime, newClockTurn } from './effects.ts';

const SLUG = '__selfcheck-clock__';
const now = async () => (await readManifest(SLUG))?.worldTimeSecs ?? 43200;

async function main() {
  const start = await now();
  // "I search the cellar": Investigation measured at 10 minutes, the narrator tags 3 — still 10 minutes.
  await claimTurnTime(SLUG, 600, 'measured');
  await applyEffects(SLUG, [{ type: 'clock', secs: 180 }], 'all');
  assert.equal(await now(), start + 600, 'a told time inside the measured one adds nothing');
  // The narrator claims more than was measured: only the excess is added.
  await applyEffects(SLUG, [{ type: 'clock', secs: 900 }], 'all');
  assert.equal(await now(), start + 600 + 480, 'a told time past the measured one adds the difference');

  newClockTurn(SLUG);
  await applyEffects(SLUG, [{ type: 'clock', secs: 30 }], 'all');
  assert.equal(await now(), start + 1110, 'a new turn claims from nothing');

  // Three combat rounds and an hour's rest go straight on.
  for (let i = 0; i < 3; i++) await advanceClock(SLUG, 6);
  await advanceClock(SLUG, 3600);
  assert.equal(await now(), start + 1110 + 18 + 3600, 'rounds and rests are never shared with a turn');
  console.log('clock selfcheck: ok');
}

main().finally(() => deleteCampaign(SLUG)).catch(err => { console.error(err); process.exit(1); });
