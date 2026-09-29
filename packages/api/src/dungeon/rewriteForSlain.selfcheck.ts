// Standalone check for rewriteForSlain's fallback — `LLM_STUB=1 tsx src/dungeon/rewriteForSlain.selfcheck.ts`
// from packages/api (LLM_STUB's model answers "[stub]", which drops lines). Asserts a rewrite that
// loses facts is rejected for the stored text plus a body line, so entry never posts junk or nothing.
import { rewriteForSlain } from './runtime.ts';

const text = 'A round stone cistern with an old pump.\nA low hum seems to come from everywhere at once.';
const out = await rewriteForSlain(text, ['Humming Root']);
if (!out.startsWith(text) || !out.includes('Humming Root lies dead here.')) throw new Error(`fallback = ${out}`);
console.log('rewriteForSlain selfcheck OK');
process.exit(0);
