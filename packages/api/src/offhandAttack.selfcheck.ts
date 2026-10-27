// offhandAttackFor — which bonus-action off-hand attack the AI's "Attack with off-hand" directive
// (and CombatDock) offers. `tsx src/offhandAttack.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import { offhandAttackFor, Dagger, Handaxe, Greataxe, Longsword } from 'shared';
import type { Character } from 'shared';

const dagger = new Dagger(); const sword = new Handaxe(); const great = new Greataxe();
const who = (cls: string, main?: { id: string }, off?: { id: string }): Character => ({
  class: cls, level: 1, stats: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
  inventory: [dagger, sword, great], equipment: { mainHand: main?.id, offHand: off?.id },
} as unknown as Character);

assert.deepEqual(offhandAttackFor(who('Fighter', sword, dagger)), { weapon: dagger, isOffhand: true }, 'dual-wield');
const pair = Object.assign(new Dagger(), { quantity: 2 });
assert.deepEqual(offhandAttackFor({ ...who('Fighter'), inventory: [pair], equipment: { mainHand: pair.id, offHand: pair.id } } as Character), { weapon: pair, isOffhand: true }, 'stacked pair in both hands');
assert.equal(offhandAttackFor({ ...who('Fighter'), inventory: [dagger], equipment: { mainHand: dagger.id, offHand: dagger.id } } as Character), undefined, 'single dagger in both slots');
assert.equal(offhandAttackFor(who('Fighter', sword)), undefined, 'empty off hand, non-Monk');
const longsword = new Longsword();
const holding = (main: { id: string }, off: { id: string }, feats: string[] = []) => ({ ...who('Fighter', main, off), inventory: [dagger, longsword], feats } as Character);
assert.equal(offhandAttackFor(holding(longsword, dagger)), undefined, 'non-Light main hand');
assert.equal(offhandAttackFor(holding(dagger, longsword)), undefined, 'non-Light off hand, no feat');
assert.equal(offhandAttackFor(holding(dagger, longsword, ['Dual Wielder']))?.weapon.id, longsword.id, 'Dual Wielder: any one-handed Melee off hand');
assert.equal(offhandAttackFor(holding(longsword, dagger, ['Dual Wielder'])), undefined, 'Dual Wielder still needs a Light main hand');
assert.equal(offhandAttackFor(who('Fighter', great, great)), undefined, 'two-handed');
assert.equal(offhandAttackFor(who('Monk', undefined))?.weapon.id, 'unarmed-strike', 'Monk bonus strike');
assert.equal(offhandAttackFor(who('Monk', great))?.weapon.id, undefined, 'Monk holding non-Monk weapon');
console.log('offhandAttackFor ok');
