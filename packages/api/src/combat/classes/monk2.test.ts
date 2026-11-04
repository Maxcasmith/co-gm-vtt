// Monk level 2 — Monk's Focus (Flurry of Blows, Patient Defense, Step of the Wind), Unarmored Movement (combat +
// exploration Speed) and Uncanny Metabolism (on Initiative), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/monk2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { applyResourceRestRegain, speedFt, unarmedStrikeFor } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { registerFight, unregisterFight } from '@/state.ts';
import { Encounter, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { addPlayersToFight } from '@/combat/runtime/lifecycle.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { SLUG, aria, bootFixture, check, creatureHit, dungeon, fight, granted, idOf, shutdownFixture, sleep, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const blocked: string[] = [];
const robe = { id: 'robe', name: 'Robes', quantity: 1 };
const leather = { id: 'leather', name: 'Leather Armor', type: 'armor', armorType: 'light', baseAC: 11, quantity: 1 };
const shield = { id: 'shield', name: 'Shield', type: 'armor', armorType: 'shield', isShield: true, baseAC: 2, quantity: 1 };
const asMonk = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Monk', level, classes: [{ class: 'Monk', level }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 8 }, speed: 30, exhaustion: 0,
  resourceUses: {}, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, deathState: undefined, deathSaves: undefined,
  inventory: [robe, leather, shield] as never, equipment: {}, tactics: [], ...extra,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const focusLeft = async () => (await char()).resourceUses?.['focusPoints'] ?? 2;
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
}
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(700); };
const punch = async (flurry: boolean) => {
  const fist = unarmedStrikeFor(await char());
  aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: fist, actionType: 'bonusAction', ...(flurry ? { flurry: true } : {}) });
  await sleep(1200);
};

describe('Monk 2', () => {
  beforeAll(async () => {
    await bootFixture('monk2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Unarmored Movement ──
  check('Unarmored Movement: +10 ft at Monk 2 (+15 at 6), none in armor or with a Shield, none at Monk 1', async () => {
    await asMonk(2);
    assert.strictEqual(speedFt(await char()), 40);
    await asMonk(6);
    assert.strictEqual(speedFt(await char()), 45);
    await asMonk(2, { equipment: { body: 'leather' } });
    assert.strictEqual(speedFt(await char()), 30, 'armor');
    await asMonk(2, { equipment: { offHand: 'shield' } });
    assert.strictEqual(speedFt(await char()), 30, 'shield');
    await asMonk(1);
    assert.strictEqual(speedFt(await char()), 30, 'Monk 1');
    await asMonk(2, { exhaustion: 1 });
    assert.strictEqual(speedFt(await char()), 35, 'Exhaustion still takes its 5 ft');
  });

  check('Focus Points: Monk level of them, all back on a Short Rest', async () => {
    await asMonk(2, { resourceUses: { focusPoints: 0 } });
    assert.strictEqual(applyResourceRestRegain(await char(), 'short').focusPoints, 2);
  });

  // ── Flurry of Blows ──
  check('Flurry of Blows: a Focus Point and the Bonus Action buy two Unarmed Strikes; a third is refused; none carry to the next turn', async () => {
    await asMonk(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('flurryOfBlows');
    assert.strictEqual(await focusLeft(), 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual(f.aria.flurryLeft, 2);
    const before = swings.length;
    await withDice(0.5, async () => { await punch(true); await punch(true); });
    assert.strictEqual(swings.length - before, 2, 'two strikes');
    blocked.length = 0;
    await punch(true);
    assert.strictEqual(swings.length - before, 2, 'no third');
    assert.match(blocked.at(-1) ?? '', /No Flurry/);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the Action is untouched');
    f.aria.flurryLeft = 1; f.aria.refillResources();
    assert.strictEqual(f.aria.flurryLeft, 0, 'gone at the next turn');
    f.teardown();
  });

  check('Flurry of Blows: not with a weapon; without Flurry the bonus strike needs the Bonus Action; no Focus left, no Flurry', async () => {
    await asMonk(2, { inventory: [robe, { id: 'qs', type: 'weapon', name: 'Quarterstaff', damage: '1d6', damageType: 'Bludgeoning', attackBonus: 0, range: 5, properties: ['simple'], isFinesse: false, quantity: 1 }] as never, equipment: { mainHand: 'qs' } });
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('flurryOfBlows');
    blocked.length = 0;
    const staff = (await char()).inventory!.find(i => i.id === 'qs')!;
    aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: staff, actionType: 'bonusAction', flurry: true });
    await sleep(800);
    assert.match(blocked.at(-1) ?? '', /Unarmed Strikes/);
    assert.strictEqual(f.aria.flurryLeft, 2, 'nothing used');
    blocked.length = 0;
    await punch(false);
    assert.match(blocked.at(-1) ?? '', /bonus action/i, 'a plain bonus strike: the Bonus Action is spent already');
    await asMonk(2, { resourceUses: { focusPoints: 0 } });
    f.aria.refillResources();
    blocked.length = 0;
    await use('flurryOfBlows');
    assert.match(blocked.at(-1) ?? '', /No uses of Flurry of Blows/);
    assert.strictEqual(f.aria.flurryLeft, 0);
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'Bonus Action kept');
    f.teardown();
  });

  // ── Patient Defense / Step of the Wind ──
  check('Patient Defense: free, it Disengages; for a Focus Point it Disengages and Dodges (attacks at Disadvantage)', async () => {
    await asMonk(2);
    let f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('patientDefense');
    assert.ok(f.aria.disengaging && f.aria.activeEffects.includes('Disengaging'));
    assert.ok(!f.aria.activeEffects.includes('Dodging'));
    assert.strictEqual(await focusLeft(), 2, 'free');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    f.teardown();
    f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('patientDefenseFocus');
    assert.ok(f.aria.disengaging && f.aria.activeEffects.includes('Dodging'));
    assert.strictEqual(await focusLeft(), 1);
    await creatureHit(f, 'z1', 'disadvantage');
    f.teardown();
  });

  check('Step of the Wind: free, a Dash (her 40 ft); for a Focus Point Disengage and Dash', async () => {
    await asMonk(2);
    let f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    granted.length = 0;
    await use('stepOfTheWind');
    assert.deepStrictEqual(granted, [40], 'a Dash of her Unarmored-Movement Speed');
    assert.ok(!f.aria.disengaging);
    assert.strictEqual(await focusLeft(), 2);
    f.teardown();
    f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    granted.length = 0;
    await use('stepOfTheWindFocus');
    assert.deepStrictEqual(granted, [40]);
    assert.ok(f.aria.disengaging);
    assert.strictEqual(await focusLeft(), 1);
    f.teardown();
  });

  check('Monk\'s Focus: nothing at Monk 1; with no Focus left only the free halves work', async () => {
    await asMonk(1);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('patientDefense');
    assert.ok(!f.aria.disengaging, 'Monk 1');
    await asMonk(2, { resourceUses: { focusPoints: 0 } });
    await use('patientDefenseFocus');
    assert.ok(!f.aria.activeEffects.includes('Dodging'));
    await use('patientDefense');
    assert.ok(f.aria.disengaging, 'the free one still works');
    f.teardown();
  });

  // ── Uncanny Metabolism ──
  check('Uncanny Metabolism: rolling Initiative with Focus spent refills it and heals Martial Arts die + Monk level, once per Long Rest', async () => {
    await asMonk(2, { resourceUses: { focusPoints: 0 }, currentHp: 20 });
    const join = async () => {
      const enc = new Encounter(SLUG); enc.arenaId = dungeon.id; enc.team(PLAYERS_TEAM_ID, 'Players');
      registerFight(SLUG, enc);
      await withDice(0, async () => { addPlayersToFight(SLUG, enc, [await char()], ['Aria']); await sleep(600); });
      const p = enc.findParticipant(ARIA)!;
      enc.ended = true; unregisterFight(SLUG, enc);
      return p;
    };
    const p = await join();
    assert.strictEqual(await focusLeft(), 2, 'Focus back');
    assert.strictEqual(p.currentHp, 20 + 1 + 2, 'd6 of 1 + Monk 2');
    assert.strictEqual((await char()).resourceUses?.['uncannyMetabolism'], 0);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, resourceUses: { ...c.resourceUses, focusPoints: 0 } }));
    await join();
    assert.strictEqual(await focusLeft(), 0, 'once per Long Rest');
    await asMonk(2, { currentHp: 20 });
    await join();
    assert.strictEqual((await char()).resourceUses?.['uncannyMetabolism'], undefined, 'kept when the Focus pool is full');
  });

  // ── AI ──
  check('AI: an AI-controlled Monk spends Flurry of Blows and makes both strikes', async () => {
    await asMonk(2, {
      tactics: [{ id: 'm', name: 'Fists', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
        { id: 'f', type: 'directive', kind: 'useFeature', featureKey: 'flurryOfBlows' },
      ] } }] as never,
    });
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    const before = swings.length;
    await withDice(0.5, async () => runManoeuvres(SLUG, f.aria, await char(), { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(800);
    assert.strictEqual(swings.length - before, 3, 'the Attack action, then two Flurry strikes');
    assert.strictEqual(await focusLeft(), 1);
    f.teardown();
  });
});
