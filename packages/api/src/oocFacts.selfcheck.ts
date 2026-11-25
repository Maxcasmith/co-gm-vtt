// Check for the out-of-character backup — `tsx src/oocFacts.selfcheck.ts` from packages/api. An out-of-character answer
// that settles something about a person the player asked about is written onto that person, or the next reply says the
// other thing again (veyr-c3 2026-11-24: Coll "serves under Pell", corrected, then nothing kept). Neutral names.
import assert from 'node:assert';
import { oocFacts, whereFacts } from './oocFacts.ts';

const people = ['Pim Tarrow', 'Hollis Vane', 'Tobias Reed'];
const said = 'DM, earlier Pim said he carries sacks for the miller, now he says he answers to the toll-keeper. Which is right?';
const reply = '(Out of character: that was a slip — Pim carries sacks for Hollis and answers to him, not the toll-keeper.)';

assert.deepStrictEqual(oocFacts(said, reply, people, []), [
  { type: 'npc_build', npcName: 'Pim Tarrow', detail: 'Settled out of character: that was a slip — Pim carries sacks for Hollis and answers to him, not the toll-keeper.' },
], 'the one asked about gets the answer; one only named in the answer does not');
assert.deepStrictEqual(oocFacts(said, reply, people, [{ type: 'npc_build', npcName: 'Pim Tarrow', detail: 'x' }]), [], 'the DM wrote it down itself');
assert.deepStrictEqual(oocFacts(said, '"The toll-keeper, mostly," Pim says.', people, []), [], 'in character: the DM\'s own tags, not this');
assert.deepStrictEqual(oocFacts('DM how much does a torch cost?', '(Out of character: a torch is 1 cp.)', people, []), [], 'nobody asked about');
assert.deepStrictEqual(oocFacts('Is Tobias next to Hollis?', '(Out of character: yes, Tobias is beside Hollis at the cart.)', people, []).map(e => e.type === 'npc_build' && e.npcName), ['Hollis Vane', 'Tobias Reed'], 'each one asked about and answered about');
// Where someone stands, asked and answered with no state tag: the answer is their state (veyr-c3 2026-11-24: Edrin was
// "a few paces away by the wagon", then "at the weighing table with Mara", one reply apart).
const where = 'DM, is Tobias standing right next to Hollis, or over by his cart?';
const there = 'Tobias stands just beside Hollis near the cart. Pim keeps stacking sacks by the loft ladder.';
assert.deepStrictEqual(whereFacts(where, there, people, []), [
  { type: 'npc_state', npcName: 'Hollis Vane', state: 'Tobias stands just beside Hollis near the cart.' },
  { type: 'npc_state', npcName: 'Tobias Reed', state: 'Tobias stands just beside Hollis near the cart.' },
], 'each one asked about gets the sentences naming them');
assert.deepStrictEqual(whereFacts(where, `${there} [[SCENE_STATE:Ashford Mill:Tobias beside Hollis at the cart.]]`, people, [{ type: 'scene_state', locationName: 'Ashford Mill', state: 'x' }]), [], 'the DM wrote the state itself');
assert.deepStrictEqual(whereFacts("DM isn't tobias right next to us?", '(Out of character: no — Tobias is by his cart.)', people, []), [{ type: 'npc_state', npcName: 'Tobias Reed', state: 'no — Tobias is by his cart.' }], 'typed lower-case, out of character');
assert.deepStrictEqual(whereFacts('What does Tobias want?', 'Tobias wants his flour.', people, []), [], 'not a where question');
console.log('oocFacts selfcheck ok');
