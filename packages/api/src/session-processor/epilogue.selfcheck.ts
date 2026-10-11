// Check for the epilogue's sections — `tsx src/session-processor/epilogue.selfcheck.ts` from packages/api. Anything a model
// writes before the first marker (its plan, 2026-10-09) is dropped; sections split by title, even mid-stream.
import assert from 'node:assert';
import { parseEpilogue } from 'shared';
const text = `Write four strand paragraphs plus ending. Plan...\n=== THE ENDING ===\nYou went in.\n\nIt cost you.\n=== The Miller's Daughter ===\nShe lives.\n=== The Tithe ===\nSomething burned on, somewhere you never `;
const s = parseEpilogue(text);
assert.deepStrictEqual([...s.keys()], ['THE ENDING', "The Miller's Daughter", 'The Tithe']);
assert.strictEqual(s.get('THE ENDING'), 'You went in.\n\nIt cost you.');
assert(!s.get('THE ENDING')!.includes('Plan'));
assert.strictEqual(s.get('The Tithe'), 'Something burned on, somewhere you never');
assert.strictEqual(parseEpilogue('still thinking...').size, 0);
console.log('epilogue selfcheck: OK — preamble dropped, sections by title, partial text safe.');
