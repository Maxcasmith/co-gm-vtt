// Standalone check for alreadyAnswered — `tsx src/session.alreadyAnswered.selfcheck.ts` from packages/api.
// Castle Black cellar: Babearian's line landed while Cress's turn ran; Cress's reply read and covered it, so
// Babearian's own queued turn is skipped. A line the reply never read, or anything after it, still gets a turn.
import assert from 'node:assert';
import { alreadyAnswered } from './session.ts';

const at = (senderName: string, timestamp: number) => ({ senderName, text: '', timestamp });
const prev = { postedAt: 30, readUpTo: 20, effectsAt: 28 };
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('Babearian', 20), at('Virtual DM', 30)], prev), true, 'read and answered');
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('Babearian', 25), at('Virtual DM', 30)], prev), false, 'posted after the reply read the chat');
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('Virtual DM', 30), at('System', 40)], prev), false, 'a roll after the reply');
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('Virtual DM', 30), at('Virtual DM', 40)], prev), false, 'a travel note after the reply');
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('Virtual DM', 30)], undefined), false, 'no reply yet');
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('System', 29), at('Virtual DM', 30)], prev), true, "the reply's own gold line");
assert.strictEqual(alreadyAnswered([at('Cress', 10), at('System', 25), at('Virtual DM', 30)], prev), false, 'a roll while the reply was written');
console.log('alreadyAnswered selfcheck OK');
