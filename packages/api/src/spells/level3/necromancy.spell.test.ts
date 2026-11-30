import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, loadPartyAllies, savePartyAllies, updateCharacter } from '@/storage.ts';
import { markPlayerDead } from '@/combat/runtime/deathSaves.ts';
import { advanceClock } from '@/effects.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { SLUG, attackAt, chats, beginTurn, concentrationOf, creatureHit, dungeon, hpOf, plainSwing, sleep, swings, withDice, blocked, bootFixture, castAt, check, fight, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');
const undead = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Animate Dead');

describe('Level 3 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level3-necromancy');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Animate Dead: a corpse becomes a Zombie under her control for 24 hours — out of a fight only (a minute to cast)', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    await castAt('Animate Dead', [], 3, { chosenMode: 'Zombie (a corpse)' });
    const made = await undead();
    assert.strictEqual(made.length, 1);
    assert.deepStrictEqual([made[0]!.name, made[0]!.creatureType, made[0]!.ac, made[0]!.hp, made[0]!.speed, made[0]!.ownerId], ['Zombie', 'Undead', 8, 15, 20, ARIA]);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await advanceClock(SLUG, 24 * 3600 - 60);
    assert.strictEqual((await undead()).length, 1, 'still hers');
    await advanceClock(SLUG, 120);
    assert.strictEqual((await undead()).length, 0, 'control lapses after 24 hours');
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f); blocked.length = 0;
    await castAt('Animate Dead', [], 3, { chosenMode: 'Zombie (a corpse)' });
    assert.ok(blocked.length > 0 && (await undead()).length === 0, 'not in a fight');
    f.teardown();
  });

  check('Animate Dead: bones make a Skeleton; each slot level above 3rd animates two more', async () => {
    await savePartyAllies(SLUG, []); await resetSlots(); await setLevel(9);
    await castAt('Animate Dead', [], 5, { chosenMode: 'Skeleton (a pile of bones)' });
    const made = await undead();
    assert.strictEqual(made.length, 5, '1 + 2 × 2');
    assert.ok(made.every(m => m.name.startsWith('Skeleton') && m.ac === 14 && m.hp === 13));
    assert.strictEqual(new Set(made.map(m => m.name)).size, 5, 'each its own (Skeleton, Skeleton 2, ...)');
    await setLevel(5); await savePartyAllies(SLUG, []);
  });
  const curse = (mode: string) => withDice(0, () => castAt('Bestow Curse', ['z1'], 3, { chosenMode: mode }));
  const strSave = async (id: string) => (await rollSavingThrow(SLUG, id, 'str', 10)).breakdown?.mode;

  check('Bestow Curse (an ability): a failed Wis save — Disadvantage on its checks and saves with the ability picked, while she concentrates; Remove Curse lifts it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await curse('Strength');
    assert.strictEqual(await strSave('z1'), 'disadvantage');
    assert.strictEqual((await rollSavingThrow(SLUG, 'z1', 'dex', 10)).breakdown?.mode, 'normal', 'another ability untouched');
    assert.strictEqual((await concentrationOf())?.spellName, 'Bestow Curse');
    f.aria.refillResources();
    await castAt('Remove Curse', ['z1'], 3);
    assert.strictEqual(await strSave('z1'), 'normal', 'lifted');
    f.teardown();
  });

  check('Bestow Curse (against you): its attacks on her have Disadvantage, not on anyone else', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    await curse('Disadvantage against you');
    await withDice(0.5, () => creatureHit(f, 'z1', 'disadvantage'));
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.bex!, dungeon.positions!, dungeon.positions!.Bex));
    await sleep(300);
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'normal', 'against Bex: normal');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Bestow Curse (Necrotic): her hits on it deal 1d8 Necrotic more', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await curse('Extra Necrotic damage');
    f.aria.refillResources();
    await withDice(0.9, () => plainSwing('z1')); // longsword d8 8 + 1d8 8
    assert.strictEqual(hpOf(f, 'z1'), 100 - 16);
    await breakConcentration(SLUG, ARIA);
    f.aria.refillResources();
    await withDice(0.9, () => plainSwing('z1'));
    assert.strictEqual(hpOf(f, 'z1'), 84 - 8, 'over with her concentration');
    f.teardown();
  });

  check('Bestow Curse (Dodge): at the start of each of its turns it makes a Wis save or spends the turn Dodging; a save made, its turn is its own; a save at the casting spares it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await curse('Forced to Dodge');
    const z = f.z.z1!;
    z.refillResources();
    await withDice(0, () => beginTurn('z1', 2));
    assert.ok(z.activeEffects.includes('Dodging') && z.actionsRemaining === 0, 'it Dodges');
    z.refillResources();
    await withDice(0.999, () => beginTurn('z1', 3));
    assert.ok(!z.activeEffects.includes('Dodging') && (z.actionsRemaining as number) === 1, 'saved');
    await breakConcentration(SLUG, ARIA);
    f.aria.refillResources(); await resetSlots();
    await withDice(0.999, () => castAt('Bestow Curse', ['z1'], 3, { chosenMode: 'Strength' }));
    assert.strictEqual(await strSave('z1'), 'normal', 'it saved: no curse');
    f.teardown();
  });
  const diamond300 = { id: 'diamond-300', name: 'Diamond', quantity: 2, cost: 300, weight: 0 };
  const giveDiamonds = (n: number) => updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'diamond-300'), ...(n ? [{ ...diamond300, quantity: n }] : [])] as never }));
  const bexSheet = async () => (await getCharacter(SLUG, BEX))!;

  check('Revivify: a creature dead less than a minute comes back with 1 HP; the 300 GP diamond is consumed', async () => {
    await resetSlots(); await giveDiamonds(2);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await markPlayerDead(SLUG, f.bex!, BEX);
    assert.strictEqual((await bexSheet()).deathState, 'dead');
    await advanceClock(SLUG, 30);
    f.aria.refillResources();
    await castAt('Revivify', [BEX], 3);
    assert.strictEqual((await bexSheet()).deathState, undefined, 'alive');
    assert.strictEqual((await bexSheet()).currentHp, 1);
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.inventory!.find(i => i.id === 'diamond-300')?.quantity, 1, 'one diamond used');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 40 }));
    f.teardown();
  });

  check('Revivify: refused for one dead more than a minute, for one not dead, and without the diamond — nothing spent', async () => {
    await resetSlots(); await giveDiamonds(1);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    blocked.length = 0;
    await castAt('Revivify', [BEX], 3);
    assert.match(blocked.at(-1) ?? '', /not dead/);
    await markPlayerDead(SLUG, f.bex!, BEX);
    await advanceClock(SLUG, 61);
    f.aria.refillResources();
    await castAt('Revivify', [BEX], 3);
    assert.match(blocked.at(-1) ?? '', /minute/);
    await giveDiamonds(0);
    await updateCharacter(SLUG, BEX, c => ({ ...c, death: { ...c.death, diedAtSecs: undefined } }));
    await castAt('Revivify', [BEX], 3);
    assert.match(blocked.at(-1) ?? '', /Diamond/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    await updateCharacter(SLUG, BEX, ({ deathState: _d, ...c }) => ({ ...c, currentHp: 40 }));
    f.teardown();
  });
  check('Vampiric Touch: a melee spell attack — 3d6 Necrotic, and she regains half of it; while she concentrates, an Action (no slot) touches again', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    f.aria.currentHp = 20;
    await withDice(0.9, () => attackAt('Vampiric Touch', ['z1'], 3)); // d20 19; d6 6s: 18
    assert.strictEqual(hpOf(f, 'z1'), 82);
    assert.strictEqual(f.aria.currentHp, 29, 'half of 18 back');
    assert.strictEqual((await concentrationOf())?.spellName, 'Vampiric Touch');
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Vampiric Touch', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 64);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1], 'no second slot');
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [0, 1], 'a Magic action, not a Bonus Action');
    f.aria.refillResources(); const hp = f.aria.currentHp;
    f.z.z1!.creature!.ac = 40;
    await withDice(0.5, () => attackAt('Vampiric Touch', ['z1'], 3)); // 11 + 6 against AC 40
    assert.strictEqual(hpOf(f, 'z1'), 64, 'missed');
    assert.strictEqual(f.aria.currentHp, hp, 'a miss heals nothing');
    await breakConcentration(SLUG, ARIA);
    f.aria.currentHp = 40;
    f.teardown();
  });

  check('Speak with Dead: she names the corpse and her questions; the DM answers up to five as the dead would', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Speak with Dead', [], 3, { question: 'the dead guard: who paid you to open the gate?' });
    const line = chats.find(c => c.includes('Speak with Dead')) ?? '';
    assert.match(line, /who paid you to open the gate/, line);
    assert.match(line, /five/);
    assert.match(line, /DM:/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
  });
});
