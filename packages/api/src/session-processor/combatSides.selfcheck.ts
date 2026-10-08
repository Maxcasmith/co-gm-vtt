// Standalone check for combat sides — `tsx src/session-processor/combatSides.selfcheck.ts` from packages/api.
// A side name maps to the team it means (an existing one in any case, "party" to the players, else new), and
// the classifier's answer only moves creatures that are joining.
import assert from 'node:assert';
import { DEFAULT_ENEMY_SIDE, sideNamed, sideText, sidesFromAnswer } from './imagePrompts.ts';
import { PLAYERS_TEAM_ID } from '../domain/encounter.ts';

const cult = { id: 'the-ashcult', name: 'The Ashcult' };

assert.deepStrictEqual(sideNamed('the ashcult', [cult]), cult, 'an existing side, any case');
assert.deepStrictEqual(sideNamed('Party', [cult]), { id: PLAYERS_TEAM_ID, name: 'Players' }, '"party" is the players\' team');
assert.deepStrictEqual(sideNamed("The Thieves' Guild", [cult]), { id: 'the-thieves-guild', name: "The Thieves' Guild" }, 'a new side');
assert.strictEqual(sideText('  '), undefined);
assert.strictEqual(sideText(7), undefined);

const joining = [{ id: 'wolf' }, { id: 'rat' }, { id: 'guard' }];
const sides = sidesFromAnswer(joining, [cult], { assignments: [
  { id: 'wolf', side: 'The Pack' },
  { id: 'rat', side: '' },            // blank: keeps the fallback
  { id: 'guard', side: 'party' },
  { id: 'stranger', side: 'Nobody' }, // not joining: dropped
] });
assert.deepStrictEqual(sides, { wolf: { id: 'the-pack', name: 'The Pack' }, rat: cult, guard: { id: PLAYERS_TEAM_ID, name: 'Players' } });
assert.deepStrictEqual(sidesFromAnswer([{ id: 'a' }], [], null), { a: DEFAULT_ENEMY_SIDE }, 'no answer, no sides yet: the generic enemies');
const twice = sidesFromAnswer([{ id: 'a' }, { id: 'b' }], [], { assignments: [{ id: 'a', side: 'Goblins' }, { id: 'b', side: 'goblins' }] });
assert.strictEqual(twice.a, twice.b, 'two answers naming one new side share it');

console.log('combatSides selfcheck OK');
