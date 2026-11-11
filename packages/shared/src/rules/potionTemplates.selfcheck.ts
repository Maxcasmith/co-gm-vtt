// Runnable check: `api/node_modules/.bin/tsx shared/src/rules/potionTemplates.selfcheck.ts` (from packages/).
const assert = {
  equal(actual: unknown, expected: unknown, msg = '') { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)} ${msg}`); },
};
import type { Character } from '../types/character.ts';
import { toolItem } from '../types/toolCatalog.ts';
import { consumableHealDice, isConsumable } from '../types/items.ts';
import { designBlocker, designCraft, designPoints, designTool, itemFromDesign, rarityOf } from './magicItemPoints.ts';
import { readDesign } from './magicItemDesign.ts';
import { itemIdle, itemAcFloor, itemInitiativeLines, itemResistances, itemSpeedFt, workingDesigns } from './magicItemEffects.ts';
import { POTION_TEMPLATES } from './potionTemplates.ts';
import { ITEM_TEMPLATES } from './magicItemTemplates.ts';
import { calcACBreakdown } from '../types/characterTraits.ts';

/** JSON with keys sorted, so key order doesn't count. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);
const tpl = (name: string) => { const { rarity: _r, group: _g, ...d } = POTION_TEMPLATES.find(t => t.name === name)!; return d; };

// Calibration: every potion lands at its rarity.
for (const t of POTION_TEMPLATES) assert.equal(rarityOf(designPoints(t)), t.rarity, `${t.name} (${designPoints(t)} points)`);
// Each one comes back from the client as it went.
for (const t of POTION_TEMPLATES) { const d = tpl(t.name); assert.equal(canon(readDesign(d)), canon(d), t.name); }

// Consumables cost half (Max): a Common potion is 25 gp of supplies and worth 50, as the shop's Potion of Healing; days as any magic item.
assert.equal(designCraft(tpl('Potion of Healing'))!.gp, 25);
assert.equal(designCraft(tpl('Potion of Healing'))!.worth, 50);
assert.equal(designCraft(tpl('Potion of Healing'))!.days, 5);

// The item: a Bonus Action consumable that heals like any healing potion, idle while carried.
const healing = itemFromDesign(tpl('Potion of Healing'), 'p1');
assert.equal(isConsumable(healing), true);
assert.equal(consumableHealDice(healing), '2d4+4');
const resist = itemFromDesign(tpl('Potion of Resistance'), 'p2');
assert.equal(itemIdle({ inventory: [resist], equipment: {} }, resist), 'Drink it to use it');
assert.equal(itemResistances({ inventory: [resist], equipment: {} }).length, 0, 'carrying it does nothing');

// Drunk: its lasting parts count like a worn item's.
const under = (name: string) => ({ inventory: [], equipment: {}, activePotions: [{ id: 'a', name, design: tpl(name) }] });
assert.equal(itemResistances(under('Potion of Resistance'))[0], 'Fire');
assert.equal(itemResistances(under('Potion of Invulnerability')).length, 13, 'all damage');
assert.equal(itemSpeedFt(under('Potion of Speed')), 30);
assert.equal(itemAcFloor(under('Elixir of Barkskin'))?.value, 16);
assert.equal(itemInitiativeLines(under('Elixir of Vigilance'))[0]?.value, 5);
assert.equal(workingDesigns(under('Potion of Flying')).length, 1);
const hero = { stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, equipment: {}, inventory: [], class: 'Wizard' } as unknown as Character;
assert.equal(calcACBreakdown({ ...hero, activePotions: under('Elixir of Barkskin').activePotions }).total, 16, 'Barkskin lifts AC 10 to 16');

// A potion takes only potion parts; "All" resistance is a potion's alone.
const p = readDesign({ name: 'P', base: { kind: 'potion' }, duration: '1h', charges: { max: 3 }, parts: [{ kind: 'attunement' }, { kind: 'bonus', to: 'attack', amount: 1 }, { kind: 'invisible' }, { kind: 'resistance', damageType: 'All' }] });
assert.equal(canon(p), canon({ name: 'P', base: { kind: 'potion' }, parts: [{ kind: 'invisible' }, { kind: 'resistance', damageType: 'All' }], duration: '1h' }));
const ring = readDesign({ name: 'R', base: { kind: 'wondrous', form: 'ring' }, parts: [{ kind: 'resistance', damageType: 'All' }, { kind: 'invisible' }] });
assert.equal(ring?.parts.length, 0);
// Magic items didn't move.
assert.equal(ITEM_TEMPLATES.every(t => rarityOf(designPoints(t)) === t.rarity), true);

// Tools: Alchemist's Supplies, or a Herbalism Kit for one that only heals or cures.
assert.equal(designTool(tpl('Potion of Healing')), "Alchemist's Supplies or Herbalism Kit");
assert.equal(designTool(tpl('Potion of Poison')), "Alchemist's Supplies");
const herbalist = { class: 'Druid', background: 'Sage', level: 1, toolProficiencies: ['Herbalism Kit'], inventory: [toolItem('Herbalism Kit')], skillProficiencies: ['Arcana'] } as unknown as Character;
assert.equal(designBlocker(herbalist, tpl('Potion of Healing')), null);
assert.equal(designBlocker(herbalist, tpl('Antidote')), null);
assert.equal(designBlocker(herbalist, tpl('Potion of Climbing')), "Alchemist's Supplies in your pack");
console.log('potionTemplates selfcheck ok');
