// Runnable check: `api/node_modules/.bin/tsx shared/src/rules/magicItemPoints.selfcheck.ts` (from packages/).
const assert = {
  equal(actual: unknown, expected: unknown, msg = '') { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)} ${msg}`); },
};
import type { Character } from '../types/character.ts';
import { toolItem } from '../types/toolCatalog.ts';
import { itemWeight, type Item } from '../types/items.ts';
import { attunementLimit, designCraft, designBlocker, designPoints, diceAverage, itemFromDesign, rarityOf } from './magicItemPoints.ts';
import { ITEM_TEMPLATES } from './magicItemTemplates.ts';
import { readDesign } from './magicItemDesign.ts';
import { itemBonusLines, itemIdle, itemResistances, itemSpeedFt } from './magicItemEffects.ts';
import { characterDamageResistances } from '../types/characterTraits.ts';
import { WEAPON_LEGEND } from './weaponLegend.ts';

assert.equal(diceAverage('2d6'), 7); assert.equal(diceAverage('1d6+1'), 4.5); assert.equal(diceAverage('3'), 3);
// Calibration: every template lands at its official rarity.
for (const t of ITEM_TEMPLATES) assert.equal(rarityOf(designPoints(t)), t.rarity, `${t.name} (${designPoints(t)} points)`);
assert.equal(rarityOf(31), undefined, 'past the cap');

// Requirements, each named: Pipes of Haunting needs a Woodcarver at level 3 with Arcana.
const pipes = ITEM_TEMPLATES.find(t => t.name === 'Pipes of Haunting')!;
const crafter = (extra: Partial<Character>) => ({ class: 'Bard', background: 'Sage', level: 3, toolProficiencies: ["Woodcarver's Tools"], inventory: [toolItem("Woodcarver's Tools")], skillProficiencies: [], ...extra }) as Character;
assert.equal(designBlocker(crafter({}), pipes), null);
assert.equal(designBlocker(crafter({ level: 2 }), pipes), 'Level 3 for Uncommon');
assert.equal(designBlocker(crafter({ inventory: [] }), pipes), "Woodcarver's Tools in your pack");
assert.equal(designBlocker(crafter({ background: 'Soldier' }), pipes), 'Arcana proficiency');
assert.equal(designBlocker(crafter({}), { ...pipes, charges: undefined }), 'Charges for its powers');

// The made item: a Flame Tongue is a Longsword carrying its design; Bag of Holding a container.
const ft = itemFromDesign(ITEM_TEMPLATES.find(t => t.name === 'Flame Tongue')!, 'x');
assert.equal(ft.type, 'weapon'); assert.equal(ft.name, 'Flame Tongue'); assert.equal(ft.design?.parts.length, 3);
assert.equal(itemFromDesign(ITEM_TEMPLATES.find(t => t.name === 'Bag of Holding')!, 'b').type, 'container');
assert.equal(itemFromDesign(pipes, 'p').charges, 3);

assert.equal(attunementLimit({ proficiencyBonus: 4 }, 'raw'), 3);
assert.equal(attunementLimit({ proficiencyBonus: 4 }, 'proficiency'), 4);

// Passives work only in use: a cloak carried loose and attuned gives +1 AC and saves; unattuned, nothing.
const tpl = (n: string) => ITEM_TEMPLATES.find(t => t.name === n)!;
const cloak = itemFromDesign(tpl('Cloak of Protection'), 'cloak');
const ring = itemFromDesign(tpl('Ring of Resistance'), 'ring');
const wearer = { inventory: [cloak, ring], equipment: {}, attuned: ['cloak'] };
assert.equal(JSON.stringify(itemBonusLines(wearer, 'ac')), JSON.stringify([{ label: 'Cloak of Protection', value: 1 }]));
assert.equal(itemBonusLines(wearer, 'saves').length, 1);
assert.equal(itemIdle(wearer, ring), 'Not attuned'); assert.equal(itemResistances(wearer).length, 0);
assert.equal(characterDamageResistances({ species: 'Human', ...wearer, attuned: ['cloak', 'ring'] }).includes('Fire'), true);
// A weapon only works held; its +N is its Rank from the start.
const sword = itemFromDesign({ name: 'Keen Edge', base: { kind: 'weapon', weapon: 'Longsword' }, parts: [{ kind: 'bonus', to: 'attack', amount: 2 }] }, 'k');
assert.equal((sword as unknown as { legend: number }).legend, WEAPON_LEGEND.milestones[2]);
assert.equal(itemIdle({ inventory: [sword], equipment: {} }, sword), 'Not equipped');
assert.equal(itemSpeedFt({ inventory: [itemFromDesign({ name: 'Swift', base: { kind: 'wondrous', form: 'boots' }, parts: [{ kind: 'speed', ft: 10 }] }, 's')], equipment: {} }), 10);
// A Bag of Holding weighs 15 lb however full.
const bag = itemFromDesign(tpl('Bag of Holding'), 'bag') as Item & { contents: Item[] };
bag.contents = [{ id: 'rock', name: 'Rock', description: '', quantity: 1, weight: 100 }];
assert.equal(itemWeight(bag), 15);
// A design from a client is rebuilt: every template survives it unchanged; junk is dropped, numbers clamped.
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)])) : v);
for (const t of ITEM_TEMPLATES) { const { rarity: _r, ...d } = t; assert.equal(JSON.stringify(canon(readDesign(d))), JSON.stringify(canon(d)), t.name); }
const junk = readDesign({ name: 'X', base: { kind: 'wondrous', form: 'ring' }, parts: [{ kind: 'onHit', dice: '99d100', damageType: 'Fire' }, { kind: 'resistance', damageType: 'Love' }, { kind: 'speed', ft: 500 }, { kind: 'attunement' }, { kind: 'attunement' }] });
assert.equal(JSON.stringify(junk?.parts), JSON.stringify([{ kind: 'speed', ft: 30 }, { kind: 'attunement' }]));
assert.equal(readDesign({ name: '', base: { kind: 'wondrous', form: 'ring' }, parts: [] }), null);
// The base item's price counts: +1 Plate costs its 1,500 gp more than +1 Leather to make, and is worth that more.
const plus1 = (armor: string) => designCraft({ name: 'A', base: { kind: 'armor', armor }, parts: [{ kind: 'bonus', to: 'ac', amount: 1 }] })!;
assert.equal(plus1('Plate Armour').gp - plus1('Leather Armour').gp, 1490);
assert.equal(plus1('Plate Armour').worth, 4000 + 1500);
assert.equal(designCraft(tpl('Flame Tongue'))!.gp, 2000 + 15, 'Rare magic plus a 15 gp longsword');
console.log('magicItemPoints selfcheck ok');
