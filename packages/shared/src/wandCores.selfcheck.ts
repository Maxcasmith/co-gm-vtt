// Runnable check for wand cores (types/wandCores.ts): `tsx src/wandCores.selfcheck.ts` from packages/shared.
import { CORED_WANDS, Wand } from './types/itemCatalog.ts';
import { damageTypeChoice, wandDamageTypes, withWandDamageType, WAND_CORES, clampRespect, deadWandBlocker, wandCoreDrain, wandCorePerk, wandCoreAttackLines, wandCoreInitiativeLines, wandCoreSkillLines, wandCoreSpellBonus, wandName, wandTierStep } from './types/wandCores.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }

const wand = (key: string) => CORED_WANDS.find(w => w.wandCore === key)!;
const holding = (item: Wand, slot: 'mainHand' | 'offHand' = 'mainHand') => ({ inventory: [item], equipment: { [slot]: item.id } });

check(CORED_WANDS.length === 8 && new Set(CORED_WANDS.map(w => w.id)).size === 8, 'one wand per core, unique ids');

const dragon = holding(wand('dragon'));
check(wandCoreSpellBonus(dragon, 'Evocation') === 1, 'dragon: +1 evocation');
check(wandCoreSpellBonus(dragon, 'Necromancy') === -1 && wandCoreSpellBonus(dragon, 'Abjuration') === -1, 'dragon: -1 every other school');

const unicorn = holding(wand('unicorn'), 'offHand');
check(wandCoreSpellBonus(unicorn, 'Abjuration') === 1, 'unicorn in the off hand: +1 abjuration');
check(wandCoreSpellBonus(unicorn, 'Necromancy') === -1 && wandCoreSpellBonus(unicorn, 'Evocation') === -1, 'unicorn: -1 every other school');
check(wandCoreSpellBonus(unicorn, undefined) === 0, 'not a catalogue spell (Breath Weapon): untouched');

check(wandCoreSpellBonus({ inventory: [wand('dragon')], equipment: {} }, 'Evocation') === 0, 'a stowed wand does nothing');
check(wandCoreSpellBonus(holding(new Wand()), 'Evocation') === 0, 'a plain wand has no core');

check(wandCoreAttackLines(dragon, 'Evocation')[0]?.label === 'Dragon Horn wand', 'attack breakdown names the core');
check(wandCoreAttackLines(unicorn, undefined).length === 0, 'no breakdown line at 0');
check(wandCoreInitiativeLines(holding(wand('sphinx')))[0]?.value === 1 && !wandCoreInitiativeLines(dragon).length, 'only the sphinx adds initiative');

check(wandCorePerk(unicorn, 'Abjuration', 'acBonus') === 1 && wandCorePerk(unicorn, 'Evocation', 'acBonus') === 0, 'unicorn: +1 AC from abjurations only');
check(wandCorePerk(dragon, 'Evocation', 'acBonus') === 0, 'only the unicorn adds AC');

check(wandCorePerk(dragon, 'Evocation', 'damageBonus') === 1 && wandCorePerk(dragon, 'Necromancy', 'damageBonus') === 0, 'dragon: +1 damage on evocations only');
const wraith = holding(wand('wraith'));
check(wandCoreDrain(wraith, 'Necrotic') === 1 && wandCoreDrain(wraith, 'fire') === 0 && wandCoreDrain(dragon, 'Necrotic') === 0, 'wraith: drain on necrotic damage only');
check(wandCorePerk(wraith, 'Necromancy', 'castTempHp') === 1 && wandCorePerk(wraith, 'Evocation', 'castTempHp') === 0 && wandCorePerk(dragon, 'Evocation', 'castTempHp') === 0, 'wraith: temp HP on necromancy casts only');

// Respect tiers: -50..0 dead, 1-49 -1, 50-99 normal, 100 +1, 150 +2, 200-250 +3.
const steps: [number, number | null][] = [[-50, null], [0, null], [1, -1], [49, -1], [50, 0], [99, 0], [100, 1], [149, 1], [150, 2], [199, 2], [200, 3], [250, 3]];
for (const [r, step] of steps) check(wandTierStep(r) === step, `respect ${r}: step ${step}`);
check(clampRespect(400) === 250 && clampRespect(-90) === -50, 'respect clamps to -50..250');
const at = (key: string, respect: number) => holding(Object.assign(new Wand(), wand(key), { respect }));
check(wandCoreSpellBonus(at('dragon', 20), 'Evocation') === 0 && wandCoreSpellBonus(at('dragon', 20), 'Illusion') === -2, '-1 wand: 0 on its school, -2 on the rest');
check(wandCoreSpellBonus(at('dragon', 220), 'Evocation') === 4 && wandCoreSpellBonus(at('dragon', 220), 'Illusion') === 2, '+3 wand: +4 / +2');
check(wandCorePerk(at('dragon', 220), 'Evocation', 'damageBonus') === 4 && wandCorePerk(at('dragon', 20), 'Evocation', 'damageBonus') === 0, 'the perk scales with the tier, and a -1 wand has none');
check(wandCoreDrain(at('wraith', 160), 'necrotic') === 3, '+2 wraith drains 3');
check(wandCoreInitiativeLines(at('sphinx', 100))[0]?.value === 2, '+1 sphinx: +2 initiative');
check(wandCoreSkillLines(holding(wand('pixie')), 'Sleight of Hand')[0]?.value === 1 && !wandCoreSkillLines(holding(wand('pixie')), 'Persuasion').length && !wandCoreSkillLines(dragon, 'Stealth').length, 'pixie: +1 to its five skills only');
check(wandCoreSkillLines(at('pixie', 200), 'Intimidation')[0]?.value === 4 && !wandCoreSkillLines(at('pixie', 0), 'Stealth').length, 'pixie skills scale with respect; dead gives nothing');
check(deadWandBlocker(at('dragon', 0)) !== null && deadWandBlocker(at('dragon', 1)) === null && deadWandBlocker(dragon) === null, 'only a dead wand refuses');
check(wandCoreSpellBonus(at('dragon', -10), 'Evocation') === 0 && wandCorePerk(at('dragon', -10), 'Evocation', 'damageBonus') === 0, 'a dead wand gives nothing');
check(wandName('dragon', 50) === 'Dragon Horn Wand' && wandName('dragon', 120) === '+1 Dragon Horn Wand' && wandName('dragon', 30) === '-1 Dragon Horn Wand' && wandName('dragon', 0) === 'Dead Dragon Horn Wand', 'names follow the tier');
check(Object.values(WAND_CORES).every(c => c.respects.length === 5 && c.rejects.length === 5), 'five respects and five rejects each');

// Mimic: damage-type shifting by tier.
const mimic = (r: number) => at('mimic', r);
check(wandDamageTypes(mimic(20)).length === 0 && wandDamageTypes(mimic(0)).length === 0, '-1 / dead mimic: nothing to shift to');
check(wandDamageTypes(mimic(60)).join() === 'Fire,Cold,Lightning', 'normal: fire, cold, lightning');
check(wandDamageTypes(mimic(230)).length === 10 && wandDamageTypes(mimic(230)).includes('Force'), '+3: all ten');
check(wandDamageTypes(dragon).length === 0, 'only the mimic shifts');
const bolt = { range: '120 feet', combat: { resolution: 'attack', onHit: [{ type: 'damage', damageType: 'Fire', scaling: { mode: 'cantrip', base: '1d10', tiers: [] } }] } } as never;
const knife = { range: '60 feet', combat: { resolution: 'attack', onHit: [{ type: 'damage', damageType: 'Piercing' }], onSave: [{ type: 'damage', damageType: 'Cold' }], hooks: [{ type: 'damageResistance', damageType: 'Fire', resistanceMode: 'resistance', duration: { until: 'endOfTurn' } }] } } as never;
const orb = { range: '90 feet', combat: { resolution: 'attack', onHit: [{ type: 'damage', damageType: 'Acid', damageTypeOptions: ['Acid', 'Cold', 'Fire', 'Lightning', 'Poison', 'Thunder'] }] } } as never;
const strike = { range: 'Self', combat: { weaponDamageTypeOptions: ['weapon', 'Radiant'], onHit: [{ type: 'damage', damageType: 'Radiant' }] } } as never;
const boltChoice = damageTypeChoice(mimic(110), bolt)!;
check(boltChoice.defaultType === 'Fire' && boltChoice.grid.length === 9 && !boltChoice.grid.includes('Fire'), 'Fire Bolt: fire on top, the other nine in the grid');
check(boltChoice.unlocked.join() === 'Fire,Cold,Lightning,Poison,Acid', '+1: fire (its own) plus five unlocked');
check(damageTypeChoice(dragon, bolt) === undefined, 'no mimic, no own options: no picker');
check(damageTypeChoice(dragon, orb)!.grid.length === 5 && damageTypeChoice(dragon, orb)!.unlocked.length === 6, 'Chromatic Orb alone: its own six, all pickable');
check(damageTypeChoice(mimic(60), strike)!.grid.join() === 'Radiant', "True Strike: its own pick only — weapon damage isn't shifted");
const cold = withWandDamageType(mimic(60), bolt, 'Cold') as { combat: { onHit: { damageType: string }[] } };
check(cold.combat.onHit[0]!.damageType === 'Cold', 'Fire Bolt cast as Cold');
check(withWandDamageType(mimic(60), bolt, 'Force') === bolt && withWandDamageType(mimic(20), bolt, 'Cold') === bolt, 'a locked type changes nothing');
const iced = withWandDamageType(mimic(60), knife, 'Lightning') as { combat: { onHit: { damageType: string }[]; onSave: { damageType: string }[]; hooks: { damageType: string }[] } };
check(iced.combat.onHit[0]!.damageType === 'Lightning' && iced.combat.onSave[0]!.damageType === 'Lightning' && iced.combat.hooks[0]!.damageType === 'Fire', 'Ice Knife: all its damage shifts, a resistance hook does not');
check(withWandDamageType(mimic(60), orb, 'Fire') === orb, "one of the spell's own options goes through its own path");

console.log('wandCores selfcheck ok');
