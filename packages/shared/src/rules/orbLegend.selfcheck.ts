const assert = {
  equal(actual: unknown, expected: unknown) { if (actual !== expected) throw new Error(`${actual} !== ${expected}`); },
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import { Orb } from '../types/itemCatalog.ts';
import { orbAttackLines, orbSpellAvailable, orbDay, orbForSpell, orbSpellNames } from './orbLegend.ts';
const orb = new Orb({ id: 'renamed-orb', name: 'Watcher' });
const char = { inventory: [orb], equipment: { mainHand: orb.id } };
for (const [legend, names] of [[0, ['Message']], [249, ['Message']], [250, ['Message', 'Clairvoyance']], [600, ['Message', 'Clairvoyance', 'Sending']], [1000, ['Message', 'Clairvoyance', 'Sending', 'Scrying']]] as const) {
  orb.orbLegend = legend;
  assert.deepEqual(orbSpellNames(char), names);
}
assert.equal(orbForSpell(char, 'Fireball'), undefined);
assert.deepEqual(orbSpellNames({ ...char, equipment: {} }), []);
assert.equal(orbDay(6 * 3600 - 1), -1);
assert.equal(orbDay(6 * 3600), 0);
assert.equal(orbDay(86400 + 6 * 3600), 1);


orb.orbSpellDays = { Sending: 0 };
assert.equal(orbSpellAvailable(orb, 'Sending', 0), false);
assert.equal(orbSpellAvailable(orb, 'Sending', 1), true);
assert.equal(orbSpellAvailable(orb, 'Clairvoyance', 0), true);
assert.equal(orbSpellAvailable(orb, 'Message', 0), true);

// Both hand slots impose the same non-stacking spell-attack tradeoff; a packed orb does nothing.
assert.deepEqual(orbAttackLines(char), [{ label: 'Orb', value: -1 }]);
assert.deepEqual(orbAttackLines({ ...char, equipment: { offHand: orb.id } }), [{ label: 'Orb', value: -1 }]);
assert.deepEqual(orbAttackLines({ ...char, equipment: {} }), []);
const second = new Orb({ id: 'second-orb' });
assert.deepEqual(orbAttackLines({ inventory: [orb, second], equipment: { mainHand: orb.id, offHand: second.id } }), [{ label: 'Orb', value: -1 }]);

console.log('orbLegend selfcheck ok');
