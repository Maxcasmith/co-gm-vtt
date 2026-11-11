import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { runEnemyAI } from '@/combat/runtime/ai.ts';
import { tickBurningObjects } from '@/combat/runtime/objects.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { autoStandUp } from '@/combat/runtime/prone.ts';
import { SLUG, aria, bladeSwing, bootFixture, glaive, hold, sword, cast, castAttack, check, clearWall, dungeon, fight, idOf, prop, setLevel, shutdownFixture, sleep, spent, swings, swingsSpell, withDice, withWall } from '@/spells/fixture.ts';

describe('Cantrips: general', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-general');
  });
  afterAll(shutdownFixture);
  check('Cover: a creature in the way gives Half Cover (+2 AC) to a weapon attack', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await hold(glaive); // 10 ft reach: z2 is two squares off, z1 between
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z2', glaive)); // d20 = 11 + 0 attack bonus: AC 8 + 2 = 10 still hit
    assert.strictEqual(swings.at(-1)!.ac, 10, 'AC 8 + Half Cover');
    assert.strictEqual(swings.at(-1)!.cover, 'half', 'the result card says why, for the combat log');
    await hold(sword);
    f.teardown();
  });


  check('Cover: props shelter the target by height (a crate, a statue, a rug) — and a destroyed one stops', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); // two squares off, the prop between: a glaive's reach
    await hold(glaive);
    dungeon.entities = [{ id: 'crate9', type: 'object', name: 'Pine Crate', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1', glaive));
    assert.strictEqual(swings.at(-1)!.ac, 8 + 2, 'a crate is waist-high: Half Cover');
    assert.strictEqual(swings.at(-1)!.cover, 'half');
    // The same footprint as a statue stands over a person; as a rug it hides nothing. An authored cover beats the name.
    dungeon.entities = [{ id: 'statue9', type: 'object', name: 'Marble Statue', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1', glaive));
    assert.strictEqual(swings.at(-1)!.cover, 'threeQuarters', 'a statue is tall');
    dungeon.entities = [{ id: 'rug9', type: 'object', name: 'Wool Rug', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1', glaive));
    assert.strictEqual(swings.at(-1)!.cover, undefined, 'a rug is flat');
    dungeon.entities = [{ id: 'rug8', type: 'object', name: 'Wool Rug', cover: 'threeQuarters', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1', glaive));
    assert.strictEqual(swings.at(-1)!.cover, 'threeQuarters', 'authored cover wins over the name');
    dungeon.entities = [];
    await hold(sword);
    f.teardown();
  });


  check('Cover: a target behind a wall has Total Cover — the attack is refused and nothing is spent', async () => {
    const wall: [number, number][] = [[3, 4], [3, 5], [3, 6]];
    withWall(wall);
    const f = fight({ z1: { gx: 5, gy: 5 } });
    const before = swings.length;
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.length, before, 'no attack result');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the action is not spent');
    clearWall(wall);
    f.teardown();
  });


  check('Cover: Acid Splash — Half Cover from the splash point adds +2 to the Dex save; Sacred Flame ignores it', async () => {
    // z1 at (5,5). A creature at (6,5) sits between z1 and the splash point (7,5); another at (3,5) sits between Aria (2,5) and z1.
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 }, z3: { gx: 3, gy: 5 } });
    let bonus = 0;
    getStateEngine(SLUG).register({ id: 'probe', ownerId: 'z1', source: 'probe', priority: 0, kind: 'probe', stage: 'beforeSave', matches: (c: { targetId: string }) => c.targetId === 'z1', apply: (c: { saveBonus: number }) => { bonus = c.saveBonus; } } as never);
    await withDice(0, () => cast('Acid Splash', ['z1'], { originGx: 7.5, originGy: 5.5 }));
    const splash = bonus;
    f.aria.refillResources();
    await withDice(0, () => cast('Sacred Flame', ['z1']));
    assert.strictEqual(splash, -5 + 2, 'Acid Splash: Dex -5 plus Half Cover');
    assert.strictEqual(bonus, -5, 'Sacred Flame: Half Cover ignored');
    f.teardown();
  });

  // Objects and Burning (2024 DMG "Objects", Rules Glossary "Burning").

  check('A burning object takes 1d4 Fire at the start of each round and burns away', async () => {
    const f = fight({});
    dungeon.entities = [{ ...prop('crate1', 'Pine Crate', 5, 5), hp: 4, burning: true }]; // a crate Fire Bolt has already hit and lit
    await withDice(0.5, () => tickBurningObjects(SLUG, dungeon, idOf('Aria'))); // 1d4 at 0.5 = 3: 4 -> 1
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crate1')!.hp, 1);
    await withDice(0.5, () => tickBurningObjects(SLUG, dungeon, idOf('Aria')));
    assert.ok(!dungeon.entities.some(e => e.id === 'crate1'), 'burned to nothing');
    f.teardown();
  });


  check('A stone statue is hit but does not catch fire', async () => {
    await setLevel(1); // the attack bonus below is a level 1 caster's
    const f = fight({});
    dungeon.entities = [prop('statue1', 'Marble Statue', 5, 5)];
    await withDice(0.75, () => castAttack('Fire Bolt', ['statue1'])); // d20 16 + 5 vs AC 17
    const statue = dungeon.entities.find(e => e.id === 'statue1')!;
    assert.ok(statue.hp !== undefined && statue.hp < 10, 'damaged');
    assert.ok(!statue.burning);
    dungeon.entities = [];
    await setLevel(5);
    f.teardown();
  });


  check('Burning creature: 1d4 Fire at the start of its turn; an action to drop and roll puts it out', async () => {
    const f = fight({});
    await applyCondition(SLUG, idOf('Aria'), 'Burning', undefined);
    const engine = getStateEngine(SLUG);
    assert.ok(engine.getHooksOwnedBy(idOf('Aria'), 'recurringDamage').length > 0, 'the standard tick is registered');
    const hp = f.aria.currentHp;
    await withDice(0.5, () => engine.trigger('beforeTurn', { participantId: idOf('Aria'), participantName: 'Aria', isPlayer: true, round: 1 }));
    assert.strictEqual(f.aria.currentHp, hp - 3, '1d4 Fire');
    f.aria.refillResources();
    aria.emit('combat:condition:escape', { targetId: idOf('Aria'), name: 'Burning' });
    await sleep(800);
    const char = (await import('@/storage.ts')).getCharacter;
    const conditions = (await char(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(!conditions.includes('Burning'), 'fire out');
    assert.ok(conditions.includes('Prone'), 'rolled on the ground');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it costs the action');
    assert.strictEqual(engine.getHooksOwnedBy(idOf('Aria'), 'recurringDamage').length, 0, 'no more ticks');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); // the roll left her Prone
    f.teardown();
  });

  // The rest of the evocation list, end to end.

  check('Prone: Advantage against it within 5 ft, Disadvantage beyond; its own attacks are Disadvantaged', async () => {
    const near = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone', undefined);
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'advantage', `adjacent attacker: ${JSON.stringify(swings.at(-1)!.breakdown.modeSources)}`);
    near.teardown();
    const far = fight({ z1: { gx: 8, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone', undefined);
    const before = swingsSpell.length;
    await withDice(0.5, () => castAttack('Poison Spray', ['z1']));
    assert.strictEqual(swingsSpell.length - before, 1);
    assert.strictEqual((swingsSpell.at(-1) as { breakdown: { mode: string } }).breakdown.mode, 'disadvantage', 'attacker 30 ft away');
    far.teardown();
  });


  check('Prone: a creature stands up on its turn for half its Speed, then moves with the rest', async () => {
    const f = fight({ z1: { gx: 11, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone', undefined);
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'), 'no longer Prone');
    assert.strictEqual(f.z.z1!.standUpCostFt, 15);
    await runEnemyAI(SLUG, f.z.z1!);
    const moved = 11 - dungeon.positions!.z1!.gx;
    assert.ok(moved > 0 && moved <= 3, `moved ${moved} cells with 15 ft left`);
    await sleep(1500); // let the turn chain it kicked off finish while this fight is still the live one
    f.teardown();
  });


  check('Prone at Speed 0 (held by Paralyzed) cannot stand', async () => {
    const f = fight({ z1: { gx: 11, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone', undefined);
    await applyCondition(SLUG, 'z1', 'Paralyzed', undefined);
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    f.teardown();
  });


  check('Narrative cantrips (Mage Hand) cast mid-fight without picking a target', async () => {
    const lines: string[] = [];
    aria.on('chat:message', (m: { text?: string }) => { if (m.text) lines.push(m.text); });
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Mage Hand', [idOf('Aria')]);
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it costs the action');
    assert.ok(lines.some(l => l.includes('Mage Hand')), 'and announces itself');
    f.teardown();
  });


  check('Charmed: a charmed creature will not attack whoever charmed it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Charm Person', ['z1'], { }));
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    await sleep(1200);
    assert.strictEqual(f.aria.currentHp, 40, 'the only target is the charmer, so it does nothing');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


});
