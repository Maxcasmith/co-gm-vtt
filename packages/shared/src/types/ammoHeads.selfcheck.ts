// Runnable check: `api/node_modules/.bin/tsx shared/src/types/ammoHeads.selfcheck.ts` (from packages/).
const assert = {
  equal(actual: unknown, expected: unknown, msg = '') { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)} ${msg}`); },
  ok(v: unknown, msg = '') { if (!v) throw new Error(`not ok ${msg}`); },
};
import type { Character } from './character.ts';
import { toolItem } from './toolCatalog.ts';
import { AMMO_HEAD_KEYS, ammoSplashFt, isSpecialAmmo, specialAmmo } from './ammoHeads.ts';
import { tradeGoods } from './shopGoods.ts';
import { Arrow } from './itemCatalog.ts';
import { baseRecipes, craftBlocker, recipeEnabled } from '../rules/crafting.ts';
import { enabledSourceSet } from '../rules/contentSources.ts';

// Every head on arrows, bolts, sling bullets and needles: one piece, 10 gp.
const all = specialAmmo();
assert.equal(all.length, AMMO_HEAD_KEYS.length * 4);
assert.ok(all.every(a => a.quantity === 1 && a.cost === 10 && isSpecialAmmo(a)));
const fire = all.find(a => a.id === 'arrow-of-fire')!;
assert.equal(fire.name, 'Arrow of Fire'); assert.equal(fire.usableBySlug, 'arrow');
assert.ok(!isSpecialAmmo(new Arrow()));
assert.equal(ammoSplashFt('fire'), 5); assert.equal(ammoSplashFt('lightning'), 10); assert.equal(ammoSplashFt('radiant'), 0); assert.equal(ammoSplashFt(undefined), 0);

// A bowyer's catalog carries them (the shop filters them by Homebrew).
assert.ok(tradeGoods(['bowyer'], []).some(i => i.id === 'bolt-of-frost'));
assert.ok(!tradeGoods(['smithy'], []).some(isSpecialAmmo));

// Recipes: the ammunition's own tool plus Alchemist's Supplies, half price, Homebrew only.
const r = (id: string) => baseRecipes().find(x => x.id === id)!;
assert.equal(r('arrow-of-fire').tool, "Woodcarver's Tools"); assert.equal(r('sling-bullet-of-fire').tool, "Smith's Tools");
assert.equal(r('arrow-of-fire').extraTool, "Alchemist's Supplies"); assert.equal(r('arrow-of-fire').costGp, 5);
assert.ok(!recipeEnabled(r('arrow-of-fire'), enabledSourceSet([])));
assert.ok(recipeEnabled(r('arrow-of-fire'), enabledSourceSet(['homebrew'])));
assert.ok(recipeEnabled(r('arrows'), enabledSourceSet([])));
const fletcher = (tools: string[]) => ({ class: 'Ranger', background: 'Soldier', toolProficiencies: tools, inventory: tools.map(toolItem), skillProficiencies: [], spells: [] }) as unknown as Character;
assert.equal(craftBlocker(fletcher(["Woodcarver's Tools"]), r('arrow-of-fire')), "No Alchemist's Supplies");
assert.equal(craftBlocker(fletcher(["Woodcarver's Tools", "Alchemist's Supplies"]), r('arrow-of-fire')), null);
console.log('ammoHeads selfcheck ok');
