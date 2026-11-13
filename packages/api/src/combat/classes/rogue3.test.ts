// Rogue level 3 — Steady Aim (Bonus Action: Advantage on the next attack this turn, only before moving, then Speed 0) and
// the Thief's Fast Hands (an item's action as a Bonus Action) and Second-Story Work (climb/jump, narrated), on the fixture.
//   LLM_STUB=1 npx vitest run src/combat/classes/rogue3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, RollBreakdown } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { canMove, checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { resolvePlayerItemUse } from '@/socketHandlers/inventory.ts';
import { summarizeParty } from '@/session-processor/entitySummaries.ts';
import { SLUG, aria, bootFixture, check, fight, granted, idOf, plainSwing, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const THIEF = 'Thief';
const blocked: string[] = [];
const oil = { id: 'oil', type: 'consumable', name: 'Flask of Oil', quantity: 3, actionCost: 'action', effect: '' };
const asRogue = (level: number, subclass: string = THIEF, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Rogue', level, classes: [{ class: 'Rogue', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 2,
  stats: { ...c.stats, dex: 16 }, resourceUses: {}, conditions: [], currentHp: 40, equipment: { mainHand: 'longsword' },
  inventory: [sword, oil] as never, ...extra,
}));
const labels = (b: RollBreakdown | undefined) => (b?.modeSources ?? []).map(s => s.label);
function onMyTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(700); };

describe('Rogue 3', () => {
  beforeAll(async () => {
    await bootFixture('rogue3');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Steady Aim ──
  check('Steady Aim: a Bonus Action; the next attack has Advantage, the one after doesn\'t; Speed is 0 and the movement left goes', async () => {
    await asRogue(3);
    const f = onMyTurn();
    granted.length = 0;
    await use('steadyAim');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.ok(granted.some(ft => ft < 0), 'movement taken away');
    assert.strictEqual(await canMove(SLUG, 'Aria'), false, 'Speed 0');
    const first = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(first.breakdown.mode, 'advantage');
    assert.ok(labels(first.breakdown).includes('Steady Aim'));
    f.aria.actionsRemaining = 1;
    const second = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!labels(second.breakdown).includes('Steady Aim'), 'spent by the first attack');
    f.teardown();
  });

  check('Steady Aim: refused after she has moved this turn, off her turn, and at Rogue 2; the Speed 0 ends with the turn', async () => {
    await asRogue(3);
    let f = onMyTurn();
    await checkMovementTriggers(SLUG, ARIA, 2, 5, 1, 5);
    blocked.length = 0;
    await use('steadyAim');
    assert.match(blocked.at(-1) ?? '', /before you move/);
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'nothing spent');
    f.aria.refillResources();
    assert.strictEqual(f.aria.movedThisTurn, false, 'a new turn');
    f.teardown();
    f = fight({ z1: { gx: 3, gy: 5 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.z['z1']!); f.aria.refillResources();
    blocked.length = 0;
    await use('steadyAim');
    assert.match(blocked.at(-1) ?? '', /only on your turn/);
    f.teardown();
    await asRogue(2, '');
    f = onMyTurn();
    await use('steadyAim');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'Rogue 2 has no Steady Aim');
    f.teardown();
  });

  // ── Fast Hands ──
  check('Fast Hands: a Thief uses an action-cost item with the Bonus Action, keeping the action; with that gone, the action', async () => {
    await asRogue(3);
    const f = onMyTurn();
    await resolvePlayerItemUse(SLUG, { characterId: ARIA, characterName: 'Aria', itemId: 'oil' });
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [1, 0], 'Bonus Action spent');
    await resolvePlayerItemUse(SLUG, { characterId: ARIA, characterName: 'Aria', itemId: 'oil' });
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [0, 0], 'then the action');
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.inventory?.find(i => i.id === 'oil')?.quantity, 1, 'both used one');
    f.teardown();
  });

  check('Fast Hands: not for a Rogue 3 of no subclass — the item takes the action', async () => {
    await asRogue(3, '');
    const f = onMyTurn();
    await resolvePlayerItemUse(SLUG, { characterId: ARIA, characterName: 'Aria', itemId: 'oil' });
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [0, 1]);
    f.teardown();
  });

  // ── Second-Story Work ──
  check('Second-Story Work: the narrator\'s party summary says she climbs at full Speed and jumps with Dexterity; not for a plain Rogue', async () => {
    await asRogue(3);
    assert.match(summarizeParty([(await getCharacter(SLUG, ARIA))!]), /climbs at their full Speed.*jumps using Dexterity/);
    await asRogue(3, '');
    assert.doesNotMatch(summarizeParty([(await getCharacter(SLUG, ARIA))!]), /climbs at their full Speed/);
  });
});
