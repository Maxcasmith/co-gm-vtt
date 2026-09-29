// Standalone check for dropPastedBlock — `tsx src/session.dropPastedBlock.selfcheck.ts` from packages/api.
// Uses the real Wrenmarch [100] reply: the narrator's two sentences survive, the pasted room text
// after the line break goes, and a tag that sat in the pasted part is kept.
import { dropPastedBlock } from './session.ts';

const reply = `The lock resists at first, then gives with a sharp click that echoes too loudly in the cold room. You push the door open onto a passage where black water sheets the uneven floor, ankle-deep and still. [[CLOCK:30]]
Brick vaulting closes over standing black water that sheets the uneven floor without a ripple. Somewhere ahead the passage bends deeper into the dark.
Black water sheets the uneven floor.
A round stone cistern rises from the water, its curved walls slick. [[DOOR_UNLOCK:Jo]]`;

const out = dropPastedBlock(reply);
if (!out.startsWith('The lock resists') || !out.includes('ankle-deep and still. [[CLOCK:30]]')) throw new Error(`narration lost: ${out}`);
if (/cistern|Brick vaulting|Black water sheets/.test(out)) throw new Error(`pasted room text survived: ${out}`);
if (!out.endsWith('[[DOOR_UNLOCK:Jo]]')) throw new Error(`tag from the pasted block dropped: ${out}`);
if (dropPastedBlock('One line only.') !== 'One line only.') throw new Error('single-line reply altered');
console.log('dropPastedBlock selfcheck OK');
process.exit(0);
