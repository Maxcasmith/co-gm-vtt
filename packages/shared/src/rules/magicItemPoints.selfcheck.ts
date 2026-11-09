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
import { itemBonusLines, itemIdle, itemResistances, itemSpeedFt, itemWards, needsAttunement, workingDesigns } from './magicItemEffects.ts';
import { characterDamageResistances } from '../types/characterTraits.ts';
import { WEAPON_LEGEND } from './weaponLegend.ts';
import { ARMOR_LEGEND } from './armorLegend.ts';
import { itemWorthGp } from '../types/shopValue.ts';
import { RUNECARVERS_TOOLS, runecarversTools } from '../types/toolCatalog.ts';
import { runeItem } from '../types/runes.ts';
import type { Weapon } from '../types/items.ts';
import { Longsword } from '../types/itemCatalog.ts';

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

// The made item: a rune is a loose item carrying its design; Bag of Holding a container.
const flame = itemFromDesign({ name: 'Flame', base: { kind: 'rune', tag: 'offensive' }, parts: [{ kind: 'onHit', dice: '2d6', damageType: 'Fire' }, { kind: 'light', ft: 40 }, { kind: 'attunement' }] }, 'fl');
assert.equal(flame.type, 'item'); assert.equal(flame.weight, 0); assert.equal(flame.cost, 4000, 'Rare: twice its 2,000 gp');
// Set by hand into a +1 Longsword (Legend milestone 1, one slot): worth the sword, its +1 and the rune.
const ft = { ...new Longsword(), id: 'x', attackBonus: 1, legend: WEAPON_LEGEND.milestones[1], runes: [flame] } as Weapon;
assert.equal(itemWorthGp(ft), 15 + 400 + 4000);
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
// A rune works only set in something equipped; one that asks for attunement waits on the weapon's, which counts once.
assert.equal(workingDesigns({ inventory: [ft], equipment: {} }).length, 0, 'not held');
assert.equal(needsAttunement(ft), true, 'its rune asks, so the sword does');
assert.equal(workingDesigns({ inventory: [ft], equipment: { mainHand: 'x' } }).length, 0, 'held but not attuned');
assert.equal(workingDesigns({ inventory: [ft], equipment: { mainHand: 'x' }, attuned: ['x'] })[0]?.slot, 0, 'attuned: its rune works');
assert.equal(itemIdle({ inventory: [runeItem('fire', 'r')], equipment: {} }, runeItem('fire', 'r')), 'Not set in a weapon or armour');
// A ward rune in worn mail cuts its damage; saved as a key it reads the same.
const mail = { id: 'm', type: 'armor', name: 'Chain Mail', description: '', quantity: 1, armorType: 'heavy', acBonus: 16, isShield: false, legend: ARMOR_LEGEND.milestones[1], runes: ['fireWard'] } as Item;
assert.equal(JSON.stringify(itemWards({ inventory: [mail], equipment: { body: 'm' } })), JSON.stringify([{ name: 'Fire Ward', dice: '1d4', damageType: 'Fire' }]));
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
assert.equal(designCraft(tpl('Fire Rune'))!.worth, 400, 'a built-in rune at the Uncommon price');
assert.equal(designCraft(tpl('Fire Ward'))!.gp, 200);
// Runes: Runecarver's Tools, and Arcana is the training for them.
const carver = (skills: string[]) => crafter({ background: 'Soldier', skillProficiencies: skills, inventory: [runecarversTools()] });
assert.equal(designBlocker(carver(['Arcana']), tpl('Fire Rune')), null);
assert.equal(designBlocker(carver([]), tpl('Fire Rune')), 'Arcana proficiency');
assert.equal(designBlocker(crafter({}), tpl('Fire Rune')), `${RUNECARVERS_TOOLS} in your pack`);
// A rune takes only its kind's parts: no +N, no holding space, no story; a ward never goes on a weapon.
const r = readDesign({ name: 'R', base: { kind: 'rune', tag: 'offensive' }, parts: [{ kind: 'bonus', to: 'attack', amount: 1 }, { kind: 'container', lb: 250 }, { kind: 'narrative', tier: 1, text: 'x' }, { kind: 'ward', dice: '1d4', damageType: 'Fire' }, { kind: 'onHit', dice: '1d4', damageType: 'Fire' }, { kind: 'trigger', when: 'onDown', effect: { target: 'self', heal: '1d4' } }] });
assert.equal(JSON.stringify(r), JSON.stringify({ name: 'R', base: { kind: 'rune', tag: 'offensive' }, parts: [{ kind: 'onHit', dice: '1d4', damageType: 'Fire' }] }));
console.log('magicItemPoints selfcheck ok');
