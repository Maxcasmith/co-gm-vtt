// Standalone check for rollCritDamage and attackDamageType — `tsx src/combat/dice.rollCritDamage.selfcheck.ts`
// from packages/api. Asserts: a crit rolls the dice twice and the flat bonus once, Perkins maxes the
// second pass, and a creature attack with no damageType gets one read off its name.
import { attackDamageType } from 'shared';
import { rollCritDamage } from './dice.ts';

const passes: string[] = [];
const fixed = rollCritDamage('1d6+2', false, dice => { passes.push(dice); return 3; });
if (passes.join() !== '1d6,1d6') throw new Error(`crit should roll the dice-only part twice, rolled ${passes.join()}`);
if (fixed.total !== 8 || fixed.critRolls.join() !== '3,3') throw new Error(`1d6+2 crit of 3+3 should be 8, got ${fixed.total}`);

const perkins = rollCritDamage('2d8', true, () => 5);
if (perkins.total !== 21 || perkins.critRolls.join() !== '5,16') throw new Error(`Perkins 2d8 crit should be 5 + 16, got ${perkins.critRolls.join()}`);

if (attackDamageType({ name: 'Slam' }) !== 'Bludgeoning') throw new Error('Slam should be Bludgeoning');
if (attackDamageType({ name: 'Infected Bite' }) !== 'Piercing') throw new Error('Bite should be Piercing');
if (attackDamageType({ name: 'Claws' }) !== 'Slashing') throw new Error('Claws should be Slashing');
if (attackDamageType({ name: 'Slam', damageType: 'Necrotic' }) !== 'Necrotic') throw new Error('an explicit damageType wins');

console.log('rollCritDamage/attackDamageType selfcheck OK');
