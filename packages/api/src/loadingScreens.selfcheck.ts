// Run with `tsx src/loadingScreens.selfcheck.ts` from packages/api. What the admin's tip and image routes accept.
import assert from 'node:assert/strict';
import { IMAGE_FILE, cleanTips, readLoadingScreens } from './loadingScreens.ts';

assert.deepEqual(cleanTips(['  one ', '', '   ', 'two']), ['one', 'two']);
assert.deepEqual(cleanTips([]), []);
assert.equal(cleanTips('one'), null);
assert.equal(cleanTips(['one', 2]), null);
assert.equal(cleanTips(['x'.repeat(301)]), null);

assert.ok(IMAGE_FILE.test('3f2a-9c.webp'));
for (const bad of ['../config.json', '..\\a.png', 'a/b.png', 'a.svg', '.png']) assert.ok(!IMAGE_FILE.test(bad), bad);

// The tracked defaults parse and fill both lists.
const { tips } = await readLoadingScreens();
assert.ok(Array.isArray(tips.combat) && Array.isArray(tips.dungeon));

console.log('loadingScreens.selfcheck: ok');
