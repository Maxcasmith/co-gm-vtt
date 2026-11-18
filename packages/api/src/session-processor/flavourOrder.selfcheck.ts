// Runnable check — `npx tsx src/session-processor/flavourOrder.selfcheck.ts` from packages/api.
// Flavour lines post in the order the blows landed, though the model answers out of order; a failed line doesn't block the next.
import assert from 'node:assert';
import { postFlavourInOrder } from './imagePrompts.ts';

const posted: string[] = [];
const post = async (t: string) => { posted.push(t); };
const after = (ms: number, t: string | null) => new Promise<string | null>(r => setTimeout(() => r(t), ms));
const slow = postFlavourInOrder('c', after(40, 'hero breaks the tail'), post);
const failed = postFlavourInOrder('c', Promise.reject(new Error('model down')), post);
const fast = postFlavourInOrder('c', after(5, 'boar gores the hero'), post);
await Promise.all([slow, failed, fast]);
assert.deepStrictEqual(posted, ['hero breaks the tail', 'boar gores the hero']);
console.log('flavourOrder selfcheck ok');
