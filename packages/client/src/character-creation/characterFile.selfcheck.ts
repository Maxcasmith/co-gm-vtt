// Runnable check for character files — `npx tsx src/character-creation/characterFile.selfcheck.ts` from packages/client.
// A file round-trips (unicode and a big portrait included), isn't readable as JSON, and junk is refused.
import assert from 'node:assert';
import { decodeCharacterFile, encodeCharacterFile, fileStem, keepsStats, type CharacterFile } from './characterFile.ts';

const file = { v: 1, uncapped: true, draft: { name: 'Pénny Thistle ✨', portraitBase64: 'A'.repeat(200_000), stats: [15, 14, 13, 12, 10, 8] } } as unknown as CharacterFile;
const text = encodeCharacterFile(file);
assert.ok(!text.includes('Thistle') && !text.includes('stats'), 'not readable as plain JSON');
assert.deepStrictEqual(decodeCharacterFile(text), file, 'round-trips');

assert.strictEqual(decodeCharacterFile('{"v":1}'), null, 'plain JSON refused');
assert.strictEqual(decodeCharacterFile('COGM1:!!!'), null, 'broken base64 refused');
assert.strictEqual(decodeCharacterFile(text.slice(0, -10)), null, 'truncated file refused');
const v2 = encodeCharacterFile({ ...file, v: 2 } as unknown as CharacterFile);
assert.strictEqual(decodeCharacterFile(v2), null, 'newer version refused');

assert.strictEqual(fileStem(' Penny Thistle '), 'Penny_Thistle');
assert.strictEqual(fileStem('   '), 'character');
const all = { diceRoll: true, pointBuy: true, standardArray: true };
const pointBuy = (uncapped: boolean) => ({ v: 1, uncapped, draft: { name: 'X', attributeMethod: 'pointBuy' } }) as unknown as CharacterFile;
assert.ok(keepsStats(pointBuy(false), all, false), 'allowed method keeps stats');
assert.ok(!keepsStats(pointBuy(false), { ...all, pointBuy: false }, false), 'disallowed method clears stats');
assert.ok(!keepsStats(pointBuy(true), all, false), 'uncapped Test Battle stats never enter a real game');
assert.ok(keepsStats(pointBuy(true), all, true), 'uncapped stats stay in the Test Battle');
console.log('characterFile selfcheck ok');
