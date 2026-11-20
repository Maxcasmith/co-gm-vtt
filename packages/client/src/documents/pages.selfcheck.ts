// npx tsx ../client/src/documents/pages.selfcheck.ts (from packages/api, which has tsx)
import assert from 'node:assert';
import { pagesOf } from './pages.ts';

assert.deepStrictEqual(pagesOf('A short note.'), ['A short note.'], 'a short text is one page');
assert.deepStrictEqual(pagesOf(''), [''], 'an empty text is still a page');
assert.deepStrictEqual(pagesOf('One.\n---\nTwo.\n\n---\n\nThree.'), ['One.', 'Two.', 'Three.'], '--- breaks the page');
assert.deepStrictEqual(pagesOf('aaaa\n\nbbbb\n\ncccc', 10), ['aaaa\n\nbbbb', 'cccc'], 'runs on between paragraphs');
assert.deepStrictEqual(pagesOf('First one. Second one. Third.', 14), ['First one.', 'Second one.', 'Third.'], 'a long paragraph is cut at sentence ends');
const long = pagesOf('word '.repeat(1000));
assert.ok(long.length > 1 && long.every(p => p.length <= 1400), 'no page longer than a page');
assert.strictEqual(long.join(' ').split(' ').length, 1000, 'nothing lost');
console.log('pages selfcheck ok');
