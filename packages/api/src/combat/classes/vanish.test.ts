// Vanishing (combat/runtime/vanish.ts): Banishment's demiplane, Blink's Ethereal Plane (Hurl Through Hell's Lower Planes is
// in level14.test.ts) — off the map, untargetable, no turns, back to its space (or the nearest free one) when it ends.
//   LLM_STUB=1 npx vitest run src/combat/classes/vanish.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { SLUG, aria, blocked, bootFixture, castAt, character, check, conditionsOf, creatureAttack, dungeon, fight, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const asWizard = (level: number) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Wizard', level, classes: [{ class: 'Wizard', level }], proficiencyBonus: 3, stats: { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 10 },
  conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined, resourceUses: {}, spellSlotsUsed: [],
  spells: [...(character('Aria').spells ?? []), 'Banishment', 'Blink'], inventory: [...(c.inventory ?? []).filter(i => i.id !== 'longsword'), sword] as never, equipment: { mainHand: 'longsword' },
}) as unknown as Character);
function myTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 } }, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id === ARIA, round });

describe('Vanishing', () => {
  beforeAll(async () => { await bootFixture('vanish'); });
  afterAll(shutdownFixture);

  check('Banishment: z1 fails its Cha save — off the map, Incapacitated, can\'t be attacked or targeted; concentration breaks, it\'s back where it was', async () => {
    await asWizard(7);
    const f = myTurn();
    await withDice(0.05, () => castAt('Banishment', ['z1'], 4));
    assert.ok(f.z['z1']!.vanished, 'vanished');
    assert.strictEqual(dungeon.positions!.z1, undefined, 'off the map');
    assert.ok(conditionsOf(f, 'z1').includes('Incapacitated'));
    f.aria.refillResources();
    blocked.length = 0;
    await withDice(0.5, () => plainSwing('z1'));
    assert.ok(blocked.some(b => b.includes('vanished')), JSON.stringify(blocked));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no hit');
    await breakConcentration(SLUG, ARIA);
    await sleep(100);
    assert.ok(!f.z['z1']!.vanished, 'back');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 3, gy: 5 }, 'in its own space');
    assert.ok(!conditionsOf(f, 'z1').includes('Incapacitated'));
    f.teardown();
  });

  check('Coming back to a taken space: the nearest free one', async () => {
    await asWizard(7);
    const f = myTurn();
    await withDice(0.05, () => castAt('Banishment', ['z1'], 4));
    dungeon.positions!.Bex = { gx: 3, gy: 5 }; // Bex steps into the space it left
    await breakConcentration(SLUG, ARIA);
    await sleep(100);
    const back = dungeon.positions!.z1!;
    assert.ok(back && !(back.gx === 3 && back.gy === 5) && Math.max(Math.abs(back.gx - 3), Math.abs(back.gy - 5)) === 1, JSON.stringify(back));
    f.teardown();
  });

  check('Blink: a 4-6 at the end of her turn takes her to the Ethereal Plane — nothing hits her, no reactions — back at the start of her next; a 1-3, she stays', async () => {
    await asWizard(5);
    const f = myTurn();
    await castAt('Blink', [ARIA], 3);
    const engine = getStateEngine(SLUG);
    await withDice(0.99, () => engine.trigger('afterTurn', turn(ARIA, 1)));
    assert.ok(f.aria.vanished && !dungeon.positions!.Aria, 'ethereal');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '10' }));
    assert.strictEqual(f.aria.currentHp, 40, 'nothing hits her');
    const r = replyToOffers('Shield'); // she'd take it — if it were offered
    assert.strictEqual(await offerReaction(SLUG, ARIA, [{ spellName: 'Shield', kind: 'defend', attackerName: 'z1', sourceName: 'Slam' }]), null, 'no reactions');
    r.stop();
    await engine.trigger('beforeTurn', turn(ARIA, 2));
    await sleep(100);
    assert.ok(!f.aria.vanished && dungeon.positions!.Aria, 'back');
    await withDice(0.05, () => engine.trigger('afterTurn', turn(ARIA, 2)));
    assert.ok(!f.aria.vanished, 'a 1: stays');
    f.teardown();
    void aria;
  });
});
