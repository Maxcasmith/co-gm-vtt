// Standalone check for lockpickChecksToItemUse — `tsx src/session.lockpickChecks.selfcheck.ts`
// from packages/api. Asserts: a Sleight of Hand check on a lock, from a player who can pick it,
// becomes the Lockpick path; other checks, other players and non-lock narration are left alone.
import { lockpickChecksToItemUse } from './session.ts';

const canPick = (p: string) => p === 'Jo';
const checks = [
  { player: 'Jo', skill: 'Sleight of Hand', type: 'check' as const },
  { player: 'Jo', skill: 'Perception', type: 'check' as const },
  { player: 'Ann', skill: 'Sleight of Hand', type: 'check' as const },
];

const lock = lockpickChecksToItemUse(checks, 'You set your lockpick into the keyhole.', canPick);
if (lock.lockpickers.join() !== 'Jo') throw new Error(`lockpickers = ${lock.lockpickers.join()}`);
if (lock.checkRequests.map(c => `${c.player}:${c.skill}`).join() !== 'Jo:Perception,Ann:Sleight of Hand') throw new Error(`kept = ${JSON.stringify(lock.checkRequests)}`);

const pocket = lockpickChecksToItemUse(checks, 'You reach for the guard\'s purse.', canPick);
if (pocket.lockpickers.length || pocket.checkRequests.length !== 3) throw new Error('non-lock narration was rerouted');
console.log('lockpickChecksToItemUse selfcheck OK');
