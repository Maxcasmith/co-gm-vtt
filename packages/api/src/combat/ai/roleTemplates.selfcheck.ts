// Standalone check for roleTemplates.json — `tsx src/combat/ai/roleTemplates.selfcheck.ts` from packages/api.
// Asserts every role has a template with a prompt and at least one manoeuvre, every group/directive
// id is unique within its tree, every directive kind is real, and a copied tree is independent of the template.
import assert from 'node:assert';
import { ENEMY_ROLES, type Directive, type Group } from 'shared';
import { ROLE_TEMPLATES, tacticsForRole } from './roleTemplates.ts';

const KINDS = ['move', 'attackWithWeapon', 'attackWithOffhand', 'castSpell', 'useFeature', 'target', 'dash', 'disengage', 'dodge', 'useConsumable'];

for (const role of ENEMY_ROLES) {
  const t = ROLE_TEMPLATES[role];
  assert.ok(t.description && t.generationPrompt, `${role}: missing description/generationPrompt`);
  assert.ok(t.tactics.length > 0, `${role}: no manoeuvres`);
  const ids = new Set<string>();
  const walk = (n: Group | Directive): void => {
    assert.ok(!ids.has(n.id), `${role}: duplicate id ${n.id}`);
    ids.add(n.id);
    if (n.type === 'group') n.children.forEach(walk);
    else assert.ok(KINDS.includes(n.kind), `${role}: bad kind ${n.kind}`);
  };
  t.tactics.forEach(m => { assert.strictEqual(m.root.type, 'group'); walk(m.root); });
}

const copy = tacticsForRole('Artillery');
copy[0]!.name = 'edited';
assert.notStrictEqual(ROLE_TEMPLATES.Artillery.tactics[0]!.name, 'edited');
assert.deepStrictEqual(tacticsForRole(undefined), ROLE_TEMPLATES.Infantry.tactics);
console.log('roleTemplates selfcheck OK');
