// `tsx src/storage.isListed.selfcheck.ts` — listCharacters' death filter: living by default,
// dead/permadead only on opt-in, buried never.
import assert from 'node:assert/strict';
import type { Character } from 'shared';
import { isListed } from './storage.ts';

const c = (deathState?: Character['deathState']) => ({ deathState }) as Character;

assert.equal(isListed(c(), false), true);
assert.equal(isListed(c('dead'), false), false);
assert.equal(isListed(c('permadead'), false), false);
assert.equal(isListed(c('dead'), true), true);
assert.equal(isListed(c('permadead'), true), true);
assert.equal(isListed(c('buried'), true), false);
console.log('storage.isListed selfcheck OK');
