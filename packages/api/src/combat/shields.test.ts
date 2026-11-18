// Shield actions end to end on the spell fixture's real server (shared/rules/shields.ts, combat/runtime/shields.ts):
// Block adds the shield's AC (a Heater's +1 on top) until the start of the next turn; Bash hits for the shield's AC +
// Strength and pushes; a planted Tower Shield is Three-Quarters Cover to anyone whose line it blocks, Speed 0 until it's
// picked up.
//   LLM_STUB=1 npx vitest run src/combat/shields.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Weapon } from 'shared';
import { Armor, SRD_ARMOR, coverOnMap, plantedShieldId, shieldBashFor } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { useShield } from '@/combat/runtime/shields.ts';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import type { AcModifierHook } from '@/combat/stateEngine/hooks/AcModifierHook.ts';
import { SLUG, bootFixture, check, dungeon, fight, hpOf, idOf, shutdownFixture, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const fresh = () => fightOf(SLUG, ARIA)!.findParticipant(ARIA)!.refillResources();
const carry = (name: string) => updateCharacter(SLUG, ARIA, c => ({
  ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== name), new Armor({ ...SRD_ARMOR[name]!, id: name })], equipment: { offHand: name },
}));
const blockValue = () => (getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'acModifier') as AcModifierHook[]).find(h => h.source === 'Block')?.value;
const HIT = 0.6; // every d20 13: hits a zombie's AC 8

describe('Shields', () => {
  beforeAll(async () => {
    await bootFixture('shields');
    // A Fighter (Shield training), Str 16 (+3) — so Tower Shield's 15 is met.
    await updateCharacter(SLUG, ARIA, c => ({ ...c, class: 'Fighter', stats: { ...c.stats, str: 16 } }));
  });
  afterAll(shutdownFixture);

  check("Block: the shield's AC again; a Heater Shield's +1 on top", async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await carry('Tower Shield');
    fresh();
    assert.strictEqual(await useShield(SLUG, ARIA, 'block'), undefined);
    assert.strictEqual(blockValue(), 3);
    await carry('Heater Shield');
    fresh();
    await useShield(SLUG, ARIA, 'block');
    assert.strictEqual(blockValue(), 3, 'Heater: 2 + 1');
    f.teardown();
  });

  check("Bash: the shield's AC + Strength, and Push", async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await carry('Tower Shield');
    fresh();
    const bash = shieldBashFor((await getCharacter(SLUG, ARIA))!) as Weapon;
    await withDice(HIT, () => resolvePlayerAttack(SLUG, { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: bash, actionType: 'action' }));
    assert.strictEqual(hpOf(f, 'z1'), 94, '3 + 3');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'pushed 10 ft');
    f.teardown();
  });

  check('Cover: Three-Quarters through the planted shield, Speed 0, gone when picked up', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await carry('Tower Shield');
    fresh();
    assert.ok(await useShield(SLUG, ARIA, 'plant', { gx: 4, gy: 5 }), 'not next to Aria');
    assert.strictEqual(await useShield(SLUG, ARIA, 'plant', { gx: 3, gy: 5 }), undefined);
    assert.ok(dungeon.entities.some(e => e.id === plantedShieldId(ARIA)));
    assert.strictEqual(await effectiveSpeedFor(SLUG, ARIA, 30), 0);
    assert.strictEqual(coverOnMap(dungeon, dungeon.positions!.z1!, dungeon.positions!.Aria!, []), 'threeQuarters');
    assert.strictEqual(coverOnMap(dungeon, { gx: 2, gy: 9 }, dungeon.positions!.Aria!, []), 'none', 'from the side: no cover');
    fresh();
    assert.strictEqual(await useShield(SLUG, ARIA, 'pickUp'), undefined);
    assert.ok(!dungeon.entities.some(e => e.id === plantedShieldId(ARIA)));
    assert.strictEqual(await effectiveSpeedFor(SLUG, ARIA, 30), 30);
    f.teardown();
  });

  check("A shield without Cover can't be planted", async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await carry('Kite Shield');
    fresh();
    assert.ok(await useShield(SLUG, ARIA, 'plant', { gx: 3, gy: 5 }));
    f.teardown();
  });
});
