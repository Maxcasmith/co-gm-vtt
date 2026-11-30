import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { rollSavingThrow, rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { SLUG, blocked, concentrationOf, creatureAttack, creatureHit, fight, startRound, swings, withDice, bootFixture, castAt, chats, check, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 2 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level2-necromancy');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Gentle Repose: the DM is told the remains are kept from decay and from rising as Undead for 10 days, and those days do not count toward raising them', async () => {
    await resetSlots(); chats.length = 0;
    await updateCharacter(SLUG, ARIA, c => ({ ...c, gold: 0, silver: 0, bronze: 5 }));
    await castAt('Gentle Repose', [ARIA], 2);
    const line = chats.find(c => c.includes('Gentle Repose')) ?? '';
    assert.match(line, /10 days/, line);
    assert.match(line, /Undead/);
    assert.match(line, /DM:/);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.bronze, 3, 'its 2 Copper Pieces come out of her purse');
  });

  check('Gentle Repose: with fewer than 2 CP in her purse (and no coins to hand) it is refused — a focus can’t pay a consumed material', async () => {
    await resetSlots(); blocked.length = 0;
    await updateCharacter(SLUG, ARIA, c => ({ ...c, gold: 0, silver: 0, bronze: 1 }));
    await castAt('Gentle Repose', [ARIA], 2);
    assert.match(blocked.at(-1) ?? '', /Copper Pieces/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.bronze, 1);
  });

  const ray = (id: string, dice: number) => withDice(dice, () => castAt('Ray of Enfeeblement', [id], 2));
  const modeOf = async (p: Promise<{ breakdown?: { mode: string } | undefined }>) => (await p).breakdown?.mode;
  const endOf = (id: string) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer: false, round: 1 });

  check('Ray of Enfeeblement: a failed Con save — Disadvantage on Strength checks, saves and its weapon attacks, and 1d8 off every damage roll it makes', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await ray('z1', 0);
    assert.strictEqual(await withDice(0.5, () => modeOf(rollSkillCheck(SLUG, 'z1', 'Athletics', 10))), 'disadvantage', 'a Strength check');
    assert.strictEqual(await withDice(0.5, () => modeOf(rollSavingThrow(SLUG, 'z1', 'str', 10))), 'disadvantage', 'a Strength save');
    assert.strictEqual(await withDice(0.5, () => modeOf(rollSavingThrow(SLUG, 'z1', 'dex', 10))), 'normal', 'not a Dexterity save');
    await creatureHit(f, 'z1', 'disadvantage');
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Maul', bonus: 30, damage: '4d10' })); // 4 x 6 = 24, less a d8 of 5
    assert.strictEqual(f.aria.currentHp, 40 - 19);
    assert.strictEqual((await concentrationOf())?.spellName, 'Ray of Enfeeblement');
    f.teardown();
  });

  check('Ray of Enfeeblement: it repeats the save at the end of each of its turns — a success ends the whole spell', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await ray('z1', 0);
    await withDice(0, () => endOf('z1'));
    assert.ok(getStateEngine(SLUG).hasHookFromSource('z1', 'Ray of Enfeeblement'), 'failed: still weakened');
    await withDice(0.999, () => endOf('z1'));
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Ray of Enfeeblement'), 'saved: all of it ends');
    assert.strictEqual(await concentrationOf(), undefined);
    f.teardown();
  });

  check('Ray of Enfeeblement: a made save still gives Disadvantage on its next attack roll only', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await ray('z1', 0.999);
    swings.length = 0;
    await creatureHit(f, 'z1', 'disadvantage');
    await creatureHit(f, 'z1', 'normal');
    f.teardown();
  });
});
