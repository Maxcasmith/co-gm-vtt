// Setbacks ("phase 2") end to end on the spell fixture's real server: thresholds by CR, each fires once in order, and
// each command (combat/setbackCommands.ts) does what it says — now or on its trigger, sized by CR, ended by its rounds.
//   LLM_STUB=1 npx vitest run src/combat/setback.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { EnemyStatBlock, Setback } from 'shared';
import { getStateEngine } from '@/state.ts';
import { Creature } from '@/domain/creature.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { setbackCount, setbackThresholds } from '@/combat/setback.ts';
import { explainSetback, readCommands } from '@/combat/setbackCommands.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, attackAt, beginTurn, blocked, bootFixture, check, dungeon, fight, idOf, prop, shutdownFixture, withDice } from '@/spells/fixture.ts';

const turn = (name: string, commands: Setback['commands']): Setback => ({ name, line: `${name}!`, idea: name, commands });
const mist = turn('Choking Air', [{ when: 'party_turn', effect: { save: { ability: 'con', damageType: 'Poison' } } }]);
const host = turn('The Call', [{ when: 'now', effect: { spawn: 'Infantry' } }]);
const rage = turn('Fury', [{ when: 'now', effect: { multiattack: true } }]);

function bossFight(extra: Partial<EnemyStatBlock>) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), isBoss: true, role: 'Boss', ...extra });
  return { ...f, boss: p.creature! };
}

describe('Setbacks', () => {
  beforeAll(async () => { await bootFixture('setback'); });
  afterAll(shutdownFixture);

  check('CR picks how many, HP splits evenly', async () => {
    assert.deepStrictEqual([setbackCount(1), setbackCount(4), setbackCount(5), setbackCount(10), setbackCount(11)], [1, 1, 2, 2, 3]);
    assert.deepStrictEqual(setbackThresholds(1), [0.5]);
    assert.deepStrictEqual(setbackThresholds(3), [0.75, 0.5, 0.25]);
  });

  check('a CR 3 boss turns once, at half HP: the mist then hurts a PC at the start of their turn', async () => {
    const f = bossFight({ cr: 3, setbacks: [mist, rage] });
    await applyDamageToCreature(SLUG, 'z1', 49);
    assert.strictEqual(f.boss.setbacksFired, 0, 'not yet at half');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'setbackTrigger'));
    await applyDamageToCreature(SLUG, 'z1', 1);
    assert.strictEqual(f.boss.setbacksFired, 1);
    await withDice(0.01, () => beginTurn(idOf('Aria'), 2, true));
    assert.ok(f.aria.currentHp < 40, 'failed the CON save in the mist');
    await applyDamageToCreature(SLUG, 'z1', 40);
    assert.strictEqual(f.boss.setbacksFired, 1, 'a CR 3 boss gets only one — the second never fires');
    assert.strictEqual(f.boss.multiattack, 1);
    f.teardown();
  });

  check('a CR 12 boss: one big hit through two thresholds fires both, in order', async () => {
    const f = bossFight({ cr: 12, setbacks: [rage, host, mist] });
    await applyDamageToCreature(SLUG, 'z1', 55); // 100 → 45: past 75% and 50%
    assert.strictEqual(f.boss.setbacksFired, 2);
    assert.strictEqual(f.boss.multiattack, 2, 'enraged');
    assert.strictEqual(f.enc.enemies.length, 4, 'CR 12 calls three');
    f.teardown();
  });

  check('a bought boss turns as many times as it paid for — three at CR 3, where its CR alone gives one', async () => {
    const build = { pool: 3000, refund: 0, bought: { setback: 3 }, party: { size: 4, hp: 100, heroHp: 25, ac: 15, hit: 5, save: 2, dpr: 30, damageTypes: {} } };
    const f = bossFight({ cr: 3, setbacks: [rage, host, mist], build });
    await applyDamageToCreature(SLUG, 'z1', 80); // 100 -> 20: past 75%, 50% and 25%
    assert.strictEqual(f.boss.setbacksFired, 3);
    f.teardown();
  });

  check('every setback moves it to its next moveset: blended tactics, new actions, and it hits harder', async () => {
    const blood = { id: 'p1', kind: 'aoe' as const, name: 'Blood Bolt', range: 60, radius: 5, damage: '3d8' };
    const f = bossFight({ cr: 3, setbacks: [rage], movesets: [{ roles: ['Artillery', 'Brute'], actions: [blood] }] });
    const boss = f.boss;
    const before = boss.attacks[0]!;
    await applyDamageToCreature(SLUG, 'z1', 60);
    assert.strictEqual(boss.phase, 1);
    assert.ok(boss.tactics.some(m => m.id.startsWith('art-')) && boss.tactics.some(m => m.id.startsWith('bru-')), 'Artillery and Brute tactics, blended');
    assert.deepStrictEqual(boss.actions.map(a => a.name), ['Blood Bolt']);
    assert.deepStrictEqual([boss.attacks[0]!.bonus, boss.attacks[0]!.damage], [before.bonus + 1, '1d4+2'], '+1 to hit, +2 damage');
    f.teardown();
  });

  check('the fight turning breaks its focus: a readied battlefield action is stopped', async () => {
    const piece = { name: 'Quake', telegraph: 'It lifts a foot high.', shape: 'emanation' as const, sizeFt: 10, damage: '2d6', damageType: 'Bludgeoning', save: 'str' as const, dc: 12, halfOnSave: true };
    const f = bossFight({ cr: 3, setbacks: [rage], battlefieldActions: [piece] });
    f.boss.battlefield.pending = { name: 'Quake', cells: [], aim: { originGx: 3, originGy: 5, aimGx: 3, aimGy: 5 } };
    await applyDamageToCreature(SLUG, 'z1', 50);
    assert.strictEqual(f.boss.setbacksFired, 1);
    assert.strictEqual(f.boss.battlefield.pending, undefined, 'its readied Quake is lost to the turn');
    f.teardown();
  });

  check('its hits steel it: temp HP on every hit it lands, used up before HP', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Bloodrage', [{ when: 'on_hit', effect: { tmpHp: true } }])] });
    await applyDamageToCreature(SLUG, 'z1', 50);
    assert.strictEqual(f.boss.tempHp, 0, 'nothing until it hits');
    await dealDamage(SLUG, 'z1', 'Bite', f.aria, 3, 'Piercing');
    assert.ok(f.boss.tempHp > 0, 'its hit gave it temp HP');
    const [hp, temp] = [f.boss.currentHp, f.boss.tempHp];
    await applyDamageToCreature(SLUG, 'z1', temp);
    assert.deepStrictEqual([f.boss.currentHp, f.boss.tempHp], [hp, 0], 'the next hit eats the temp HP first');
    f.teardown();
  });

  check('hit it and pay: damage back on every hit taken — a setback\'s own damage never sets off another', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Thorns', [{ when: 'now', effect: { retaliate: 'Piercing', bonusDamage: 'Fire' } }])] });
    await applyDamageToCreature(SLUG, 'z1', 50);
    const hp = f.aria.currentHp;
    await dealDamage(SLUG, f.aria.id, 'Sword', f.z.z1!, 2, 'Slashing');
    assert.ok(f.aria.currentHp < hp, 'Aria hit it and was hit back');
    const after = f.aria.currentHp;
    await dealDamage(SLUG, 'z1', 'Bite', f.aria, 1, 'Piercing');
    assert.ok(after - f.aria.currentHp > 1, 'its bite carried extra fire, once');
    f.teardown();
  });

  check('lasting changes: armour and resistance, ended after their rounds', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Stone Skin', [{ when: 'now', effect: { armor: true, resist: ['Slashing'] }, rounds: 2 }])] });
    await applyDamageToCreature(SLUG, 'z1', 50);
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'acModifier') && engine.hasHookOwnedBy('z1', 'damageResistance'), 'armour and resistance on');
    const round = f.enc.currentRound?.number ?? 1;
    await engine.trigger('beforeRound', { round: round + 2 });
    assert.ok(!engine.hasHookOwnedBy('z1', 'acModifier') && !engine.hasHookOwnedBy('z1', 'damageResistance'), 'gone after two rounds');
    f.teardown();
  });

  check('its room turns: the lights go out (its brazier too), the light reddens, smoke fills it — and all of it comes back after its rounds', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Snuffed', [{ when: 'now', effect: { light: 'dark', tint: '#550000', air: { kind: 'fog' } }, rounds: 2 }])] });
    const brazier = { ...prop('brazier', 'brazier', 4, 4), emission: 20 };
    dungeon.rooms = [{ id: 'hall', name: 'Hall', x: 0, y: 0, width: 12, height: 12 }];
    dungeon.entities = [brazier];
    await applyDamageToCreature(SLUG, 'z1', 50);
    const hall = dungeon.rooms[0]!;
    assert.deepStrictEqual([hall.light, hall.tint, hall.environmentVfx?.map(v => v.kind), brazier.emission], [0.1, '#550000', ['fog'], 0]);
    const round = f.enc.currentRound?.number ?? 1;
    await getStateEngine(SLUG).trigger('beforeRound', { round: round + 2 });
    assert.deepStrictEqual([hall.light, hall.tint, hall.environmentVfx, brazier.emission], [undefined, undefined, undefined, 20], 'all back after two rounds');
    dungeon.rooms = [];
    dungeon.entities = [];
    f.teardown();
  });

  check('its room comes back when it dies: the fog and the dark both go', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Last Breath', [{ when: 'now', effect: { air: { kind: 'fog' }, light: 'dark' } }])] });
    dungeon.rooms = [{ id: 'hall', name: 'Hall', x: 0, y: 0, width: 12, height: 12 }];
    await applyDamageToCreature(SLUG, 'z1', 50);
    const hall = dungeon.rooms[0]!;
    assert.deepStrictEqual([hall.environmentVfx?.length, hall.light], [1, 0.1]);
    await getStateEngine(SLUG).trigger('onKill', { participantId: 'z1', participantName: 'z1', isPlayer: false });
    assert.deepStrictEqual([hall.environmentVfx, hall.light], [undefined, undefined], 'both died with it');
    dungeon.rooms = [];
    f.teardown();
  });

  check('magic fails around it: no spell is cast at it from beside it while the field lasts; it goes after its rounds', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Null Ward', [{ when: 'now', effect: { antimagic: true }, rounds: 2 }])] });
    await applyDamageToCreature(SLUG, 'z1', 50);
    const hp = f.boss.currentHp;
    f.aria.refillResources(); blocked.length = 0;
    await withDice(0.9, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.strictEqual(f.boss.currentHp, hp, 'the bolt fizzles');
    assert.match(blocked.at(-1) ?? '', /Null Ward/);
    assert.deepStrictEqual(readCommands([{ when: 'now', effect: { anti_magic: true } }]), [{ when: 'now', effect: { antimagic: true } }], 'the model\'s word read');
    await getStateEngine(SLUG).trigger('beforeRound', { round: (f.enc.currentRound?.number ?? 1) + 2 });
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.ok(f.boss.currentHp < hp, 'gone: it lands');
    f.teardown();
  });

  check('a model\'s room words are read: darkness, a hex tint, smoke as fog; a colour that isn\'t hex is dropped', async () => {
    assert.deepStrictEqual(readCommands([{ when: 'now', effect: { light: 'darkness', tint: '#AA2200', air: 'smoke' } }, { when: 'now', effect: { tint: 'crimson' } }]),
      [{ when: 'now', effect: { light: 'dark', tint: '#aa2200', air: { kind: 'fog' } } }]);
  });

  check('a setback can make it act between turns: one more legendary point, spent after the next hero\'s turn', async () => {
    const f = bossFight({ cr: 5, setbacks: [turn('Unbound', [{ when: 'now', effect: { legendary: true } }])] });
    await applyDamageToCreature(SLUG, 'z1', 50);
    assert.deepStrictEqual([f.boss.legendaryActions, f.boss.legendary.left], [1, 1]);
    const hp = f.aria.currentHp;
    await withDice(0.999, () => getStateEngine(SLUG).trigger('afterTurn', { participantId: f.aria.id, participantName: 'Aria', isPlayer: true, round: 1 }));
    assert.ok(f.aria.currentHp < hp, 'it struck Aria between turns');
    f.teardown();
  });

  check('what the table is told: only a save at the start of their own turns, with the CR\'s numbers', async () => {
    const f = bossFight({ cr: 3 });
    const said = explainSetback(f.boss, turn('Grasping Roots', [{ when: 'party_turn', effect: { save: { ability: 'str', condition: 'restrained' } }, rounds: 2 }, { when: 'now', effect: { armor: true } }]));
    assert.deepStrictEqual(said, ['From now on, for 2 rounds, at the start of each of your turns: STR save DC 13 or be restrained.']);
    f.teardown();
  });

  check('no setbacks, nothing happens; a dead boss never turns', async () => {
    const plain = bossFight({ cr: 3 });
    await applyDamageToCreature(SLUG, 'z1', 60);
    assert.strictEqual(plain.boss.setbacksFired, 0);
    plain.teardown();
    const f = bossFight({ cr: 3, setbacks: [rage] });
    await applyDamageToCreature(SLUG, 'z1', 200);
    assert.strictEqual(f.boss.setbacksFired, 0);
    f.teardown();
  });
});
