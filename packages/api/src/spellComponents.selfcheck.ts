// Level 1-2 V/S/M casting gate, checked spell by spell — `tsx src/spellComponents.selfcheck.ts [School]`
// from packages/api (no school = every school). Mirrors the 2024 PHB rule spellComponentBlocker encodes.
import assert from 'node:assert';
import { componentsChecked, SPELL_COMPONENT_MAX_LEVEL, parseComponents, spellComponentBlocker, consumeSpellMaterial, materialIsHardRequired, grantComponentPouch, moveInventoryItem, isContainer, SPELL_MATERIALS, Wand, Longsword, ComponentPouch, Container, Diamond } from 'shared';
import type { Character } from 'shared';
import { ALL_SPELLS } from './routes/spells.ts';

const school = process.argv[2];
const spells = ALL_SPELLS.filter(s => componentsChecked(s) && (!school || s.school === school));
assert.ok(spells.length > 0, `no level 1-${SPELL_COMPONENT_MAX_LEVEL} spells for school "${school}"`);

type Caster = Pick<Character, 'inventory' | 'equipment' | 'conditions'>;
const bare: Caster = { inventory: [], equipment: {}, conditions: [] };
const sword = new Longsword();

for (const spell of spells) {
  const { v, s, m } = parseComponents(spell.components);
  const material = SPELL_MATERIALS[spell.name];
  const at = `${spell.school} / ${spell.name} (${spell.components})`;

  assert.equal(!!material, !!m, `${at}: SPELL_MATERIALS entry must exist iff the spell has an M component`);
  if (material && m) {
    assert.equal(material.consumed, m.consumed, `${at}: consumed flag disagrees with the component text`);
    assert.equal(material.cost, m.cost, `${at}: cost disagrees with the component text`);
  }

  // Bare-handed, empty inventory: blocked only by a Material component.
  assert.equal(spellComponentBlocker(bare, spell) !== null, !!m, `${at}: bare caster`);
  // Silenced: blocked iff Verbal.
  const silenced = { ...bare, conditions: [{ name: 'Silenced' as const }], inventory: material ? [material] : [] };
  assert.equal(spellComponentBlocker(silenced, spell) !== null, v, `${at}: Silenced`);
  // Both hands full of a non-focus: blocked iff Somatic.
  const busy = { inventory: [sword, ...(material ? [material] : [])], equipment: { mainHand: sword.id, offHand: sword.id }, conditions: [] };
  assert.equal(spellComponentBlocker(busy, spell) !== null, s, `${at}: hands full`);
  // A focus held in hand clears S; it clears M unless the material is costed/consumed.
  const wand = new Wand();
  const focused = { inventory: [sword, wand], equipment: { mainHand: sword.id, offHand: wand.id }, conditions: [] };
  assert.equal(spellComponentBlocker(focused, spell) !== null, !!material && materialIsHardRequired(material), `${at}: focus`);

  if (material) {
    // The material packed in a pouch counts, and a consumed one is burned from inside it.
    const pouch = new ComponentPouch({ contents: [material] });
    assert.equal(spellComponentBlocker({ ...bare, inventory: [pouch] }, spell), null, `${at}: material in pouch`);
    const after = consumeSpellMaterial([pouch], spell.name);
    const left = (after[0] as ComponentPouch).contents.length;
    assert.equal(left, material.consumed ? 0 : 1, `${at}: consumption`);
  }
  console.log(`ok  ${at}`);
}
if (!school) {
  // Character-creation grant: one use of every picked spell's material, reuses a bought pouch, one-time only.
  const learned = ['Bless', 'Find Familiar', 'Magic Missile', 'Mage Armor'];
  const granted = grantComponentPouch({ inventory: [], spells: learned }, learned);
  const pouch = granted.inventory?.find(isContainer);
  assert.deepEqual(pouch?.contents.map(i => i.name), ['Holy Symbol', 'Incense', 'Cured Leather'], 'grant: every picked material');
  assert.equal(grantComponentPouch(granted, ['Snare']), granted, 'grant: one-time');
  const reused = grantComponentPouch({ inventory: [new ComponentPouch()], spells: ['Snare'] }, ['Snare']);
  assert.equal(reused.inventory?.length, 1, 'grant: reuses a bought pouch');
  assert.equal(grantComponentPouch({ inventory: [], spells: [] }, []).inventory?.length, 0, 'grant: no spells, no pouch');
  // Existing-character repair: empty pouch.
  assert.equal(grantComponentPouch({ inventory: [], spells: ['Bless'] }, []).inventory?.find(isContainer)?.contents.length, 0, 'repair: empty pouch');

  // Moves between containers.
  const bag = new Container({ id: 'bag', name: 'Bag', description: '', quantity: 1, maxWeight: 30 }), dagger = new Longsword({ id: 'dagger-x', weight: 1 });
  const moved = moveInventoryItem([bag, dagger], dagger.id, bag.id);
  assert.ok(Array.isArray(moved) && (moved[0] as Container).contents[0]?.id === dagger.id, 'move: into container');
  const out = moveInventoryItem(moved as Container[], dagger.id, null);
  assert.ok(Array.isArray(out) && out.length === 2 && (out[0] as Container).contents.length === 0, 'move: back out');
  assert.equal(typeof moveInventoryItem([bag, new Longsword({ weight: 31 })], 'longsword', bag.id), 'string', 'move: over max weight refused');
  assert.equal(typeof moveInventoryItem([bag, dagger], dagger.id, bag.id, [dagger.id]), 'string', 'move: equipped refused');
  const nested = moveInventoryItem([bag, new ComponentPouch()], 'component-pouch', bag.id);
  assert.equal(typeof moveInventoryItem(nested as Container[], bag.id, 'component-pouch'), 'string', 'move: container into its own child refused');

  // A 300 GP Diamond satisfies Chromatic Orb's 50 GP one.
  assert.equal(spellComponentBlocker({ inventory: [new Diamond()], equipment: {}, conditions: [] }, ALL_SPELLS.find(sp => sp.name === 'Chromatic Orb')!), null, 'Revivify Diamond covers Chromatic Orb');
  console.log('ok  grant / move / diamond');
}
console.log(`\n${spells.length} level 1-${SPELL_COMPONENT_MAX_LEVEL} ${school ? `${school} ` : ""}spells pass.`);
