// offhandAttackFor — which bonus-action off-hand attack the AI's "Attack with off-hand" directive
// (and CombatDock) offers. `tsx src/offhandAttack.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import { offhandAttackFor, Dagger, Handaxe, Greataxe } from 'shared';
import type { Character } from 'shared';

const dagger = new Dagger(); const sword = new Handaxe(); const great = new Greataxe();
const who = (cls: string, main?: { id: string }, off?: { id: string }): Character => ({
  class: cls, level: 1, stats: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
  inventory: [dagger, sword, great], equipment: { mainHand: main?.id, offHand: off?.id },
} as unknown as Character);

assert.deepEqual(offhandAttackFor(who('Fighter', sword, dagger)), { weapon: dagger, isOffhand: true }, 'dual-wield');
assert.equal(offhandAttackFor(who('Fighter', sword)), undefined, 'empty off hand, non-Monk');
assert.equal(offhandAttackFor(who('Fighter', great, great)), undefined, 'two-handed');
assert.equal(offhandAttackFor(who('Monk', undefined))?.weapon.id, 'unarmed-strike', 'Monk bonus strike');
assert.equal(offhandAttackFor(who('Monk', great))?.weapon.id, undefined, 'Monk holding non-Monk weapon');
console.log('offhandAttackFor ok');
