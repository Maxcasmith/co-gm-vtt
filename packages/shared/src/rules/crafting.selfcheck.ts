// Runnable check: `api/node_modules/.bin/tsx shared/src/rules/crafting.selfcheck.ts` (from packages/).
const assert = {
  equal(actual: unknown, expected: unknown, msg = '') { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)} ${msg}`); },
};
import type { Character } from '../types/character.ts';
import { toolItem } from '../types/toolCatalog.ts';
import { baseRecipes, craftBlocker, craftHours, craftProject, scrollRecipe } from './crafting.ts';
import { study } from './spellScrolls.ts';

const all = baseRecipes();
const r = (id: string) => all.find(x => x.id === id)!;
// Recipe math: half the price in supplies, 8 hours per 10 gp, never under an hour.
assert.equal(r('longsword').costGp, 7.5); assert.equal(r('longsword').hours, 12); assert.equal(r('longsword').tool, "Smith's Tools");
assert.equal(r('shortbow').tool, "Woodcarver's Tools"); assert.equal(r('shortbow').trades[0], 'bowyer');
assert.equal(r('quarterstaff').tool, "Woodcarver's Tools");
assert.equal(r('leather-armour').tool, "Leatherworker's Tools"); assert.equal(r('plate-armour').hours, 1200);
assert.equal(r('arrows').hours, 1); assert.equal(craftHours(0), 1);
assert.equal(r('smiths-tools').trades[0], 'general-store');
const fb = scrollRecipe({ name: 'Fireball', level: 3, classes: ['Wizard'], castingTime: 'Action' });
assert.equal(fb.costGp, 150); assert.equal(fb.hours, 40); assert.equal(fb.make().scrollSpell, 'Fireball');

// Guards.
const smith = (extra: Partial<Character>) => ({ class: 'Fighter', background: 'Soldier', toolProficiencies: ["Smith's Tools"], inventory: [toolItem("Smith's Tools")], skillProficiencies: [], spells: [], ...extra }) as Character;
assert.equal(craftBlocker(smith({}), r('longsword')), null);
assert.equal(craftBlocker(smith({ inventory: [] }), r('longsword')), "No Smith's Tools");
assert.equal(craftBlocker(smith({ toolProficiencies: [] }), r('longsword')), "Not proficient with Smith's Tools");
const scribe = smith({ toolProficiencies: ["Calligrapher's Supplies"], inventory: [toolItem("Calligrapher's Supplies")] });
assert.equal(craftBlocker(scribe, fb), 'Needs Arcana proficiency');
assert.equal(craftBlocker({ ...scribe, skillProficiencies: ['Arcana'] }, fb), "Fireball isn't prepared");
assert.equal(craftBlocker({ ...scribe, skillProficiencies: ['Arcana'], spells: ['Fireball'] }, fb), null);

// A craft takes no hours before its supplies; then rests and downtime fill it, and it comes out finished.
let c: Pick<Character, 'projects' | 'spellbook'> = { projects: [craftProject('p', r('longsword'))] };
assert.equal(study(c, 'p', 2, 'long').projects[0]!.hoursDone, 0, 'unsupplied');
c = { projects: [{ ...c.projects![0]!, supplied: true }] };
c = study(c, 'p', 2, 'long'); assert.equal(c.projects![0]!.hoursDone, 2);
const done = study(c, 'p', 40, 'downtime');
assert.equal(done.projects.length, 0); assert.equal(done.finished?.item?.name, 'Longsword'); assert.equal(done.spellbook.length, 0);
console.log('crafting selfcheck ok');
