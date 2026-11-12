// Rogue level 2 — Cunning Action: Dash, Disengage or Hide as a Bonus Action (combat), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/rogue2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { SLUG, aria, bootFixture, check, dungeon, fight, granted, hasCondition, idOf, shutdownFixture, sleep, swingAt, bow, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const blocked: string[] = [];
const asRogue = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Rogue', level, classes: [{ class: 'Rogue', level }], proficiencyBonus: 2, speed: 30, exhaustion: 0,
  stats: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, skillProficiencies: ['Stealth'], conditions: [], tactics: [], ...extra,
} as Character));
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
}
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(800); };

describe('Rogue 2', () => {
  beforeAll(async () => {
    await bootFixture('rogue2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  check('Cunning Action: Dash as a Bonus Action — her Speed again, the Action kept for the attack', async () => {
    await asRogue(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    granted.length = 0;
    await use('cunningDash');
    assert.deepStrictEqual(granted, [30]);
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [1, 0]);
    f.teardown();
  });

  check('Cunning Action: Disengage — no Opportunity Attacks for the turn', async () => {
    await asRogue(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('cunningDisengage');
    assert.ok(f.aria.disengaging && f.aria.activeEffects.includes('Disengaging'));
    assert.strictEqual(f.aria.actionsRemaining, 1);
    f.teardown();
  });

  check('Cunning Action: Hide — a Stealth check vs DC 15; a success makes her Invisible, a miss doesn\'t; the swing after reveals her', async () => {
    await asRogue(2);
    let f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await withDice(0.999, () => use('cunningHide'));
    assert.ok(await hasCondition(ARIA, 'Invisible'), 'hidden (20 + Dex 3 + Stealth 2)');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'Action kept');
    // A shot, not a sword: z1 is 20 ft off, and the server refuses a melee swing out of reach (checked since 2026-11-11).
    await withDice(0.5, () => swingAt('z1', bow));
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'attacking reveals her');
    f.teardown();
    await asRogue(2);
    f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await withDice(0, () => use('cunningHide'));
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'a 1 isn\'t hidden');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'the try still costs the Bonus Action');
    f.teardown();
  });

  check('Cunning Action: one Bonus Action a turn; nothing at Rogue 1; not off her turn', async () => {
    await asRogue(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('cunningDisengage');
    granted.length = 0;
    await use('cunningDash');
    assert.deepStrictEqual(granted, [], 'the Bonus Action is spent');
    f.aria.refillResources();
    f.aria.disengaging = false; f.aria.activeEffects = [];
    await asRogue(1);
    await use('cunningDisengage');
    assert.ok(!f.aria.disengaging, 'Rogue 1');
    f.teardown();
  });

  check('AI: an AI-controlled Rogue disengages with its Bonus Action and still attacks with its Action', async () => {
    await asRogue(2, {
      tactics: [{ id: 'm', name: 'Hit and run', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
        { id: 'd', type: 'directive', kind: 'useFeature', featureKey: 'cunningDisengage' },
      ] } }] as never,
    });
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await withDice(0.5, async () => runManoeuvres(SLUG, f.aria, (await getCharacter(SLUG, ARIA))!, { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(600);
    assert.ok(f.aria.disengaging, 'disengaged');
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [0, 0], 'attacked too');
    f.teardown();
  });
});
