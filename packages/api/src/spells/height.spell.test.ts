import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { SRD_WEAPONS, Weapon } from 'shared';
import { applyElevationChange } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { spellRangeBlocker } from '@/combat/runtime/range.ts';
import { triggerHazards } from '@/combat/runtime/hazards.ts';
import { targetsInArea } from '@/socketHandlers/combatHelpers.ts';
import { runEnemyAI } from '@/combat/runtime/ai.ts';
import { aria, blocked, bootFixture, check, conditionsOf, dungeon, fight, hold, hpOf, idOf, shutdownFixture, sleep, SLUG, spellOf, startRound, sword, withDice } from '@/spells/fixture.ts';

// Height counts for reach and range (Max, 2026-11-11): a third grid axis (shared gap3dFt) — weapon reach, spell range,
// Opportunity Attacks on rising out of reach, areas, ground hazards a flyer is over, and the enemy AI.
const ARIA = idOf('Aria');
const swing = (weapon: { id: string }) => withDice(0.5, async () => {
  aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon, actionType: 'action' });
  await sleep(1500);
});

describe('Height in reach and range', () => {
  beforeAll(async () => { await bootFixture('height'); });
  afterAll(shutdownFixture);

  check('A sword reaches a creature 5 ft up but not 10 ft up; a glaive reaches 10', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await hold(sword);
    await applyElevationChange(SLUG, 'z1', 10);
    await swing(sword);
    assert.match(blocked.at(-1) ?? '', /out of reach — 10 ft up or down/);
    assert.strictEqual(hpOf(f, 'z1'), 100);
    const glaive = { ...new Weapon(SRD_WEAPONS.Glaive!), id: 'glaive' };
    await hold(glaive);
    await swing(glaive);
    assert.ok(hpOf(f, 'z1') < 100, 'the glaive lands');
    f.teardown();
  });

  check('Spell range counts height: Fire Bolt (120 ft) at a creature beside you, from 125 ft up, is out of range', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    assert.strictEqual(spellRangeBlocker(f.enc, SLUG, ARIA, spellOf('Fire Bolt'), 5, ['z1']), undefined);
    f.aria.elevationFt = 125;
    assert.match(spellRangeBlocker(f.enc, SLUG, ARIA, spellOf('Fire Bolt'), 5, ['z1']) ?? '', /125 ft away/);
    f.teardown();
  });

  check('Rising out of reach provokes; a flyer the zombie cannot reach is left alone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await applyCondition(SLUG, ARIA, 'Flying', ARIA);
    const before = f.aria.currentHp;
    await withDice(0.5, () => applyElevationChange(SLUG, ARIA, 10));
    assert.ok(f.aria.currentHp < before, 'the zombie swings as Aria rises out of its reach');
    const after = f.aria.currentHp;
    await runEnemyAI(SLUG, f.z.z1!);
    assert.strictEqual(f.aria.currentHp, after, 'nothing it can do reaches her');
    f.teardown();
  });

  check("A Fireball's point on the ground misses a flyer 30 ft up, catches one 15 ft up", async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    const fireball = spellOf('Fireball');
    f.z.z1!.elevationFt = 30;
    assert.deepStrictEqual(targetsInArea(SLUG, 'Aria', fireball, ['z1'], undefined, undefined, { gx: 8.5, gy: 5.5 }), []);
    f.z.z1!.elevationFt = 15;
    assert.deepStrictEqual(targetsInArea(SLUG, 'Aria', fireball, ['z1'], undefined, undefined, { gx: 8.5, gy: 5.5 }), ['z1']);
    f.teardown();
  });

  check('Ground hazards pass under a flyer; landing on one triggers it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    dungeon.hazardCells = [{ gx: 3, gy: 5, saveEffect: { id: 'grease', ability: 'dex', dc: 30, condition: 'Prone', oncePerTurn: false }, spell: { casterId: ARIA, name: 'Grease' } } as never];
    f.z.z1!.elevationFt = 10;
    await triggerHazards(SLUG, f.z.z1!, { gx: 3, gy: 5 }, 'enter');
    assert.ok(!conditionsOf(f, 'z1').includes('Prone'), 'aloft: nothing');
    await applyElevationChange(SLUG, 'z1', 0);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'down onto the grease');
    dungeon.hazardCells = [];
    f.teardown();
  });

  check('Flat reach and range on the server too: a sword two squares away is refused; a bow out to its long range lands, past it is refused', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f); // Aria at 2,5: 10 ft
    await hold(sword);
    await swing(sword);
    assert.match(blocked.at(-1) ?? '', /out of reach — 10 ft away, and Longsword reaches 5 ft/);
    assert.strictEqual(hpOf(f, 'z1'), 100);
    f.teardown();
    // Range measured up (the map is small): a shortbow's long range is 320 ft.
    const g = fight({ z1: { gx: 3, gy: 5 } }); startRound(g);
    const shortbow = { ...new Weapon(SRD_WEAPONS.Shortbow!), id: 'shortbow', ammoSlug: undefined };
    await hold(shortbow);
    g.z.z1!.elevationFt = 300;
    const before = blocked.length;
    await swing(shortbow);
    assert.ok(!blocked.slice(before).some(b => /out of reach/.test(b)), '300 ft: within long range');
    g.aria.refillResources();
    g.z.z1!.elevationFt = 330;
    await swing(shortbow);
    assert.match(blocked.at(-1) ?? '', /out of reach — 330 ft up or down, and Shortbow reaches 320 ft/);
    g.teardown();
  });
});
