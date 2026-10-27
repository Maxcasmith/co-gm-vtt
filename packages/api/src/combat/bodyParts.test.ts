// Body parts end to end on the spell fixture's real server: a targeted strike rolls against AC + the part's modifier,
// runs the part and the body down together, and a broken part's effects land on the whole creature.
//   LLM_STUB=1 npx vitest run src/combat/bodyParts.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { Creature } from '@/domain/creature.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { runEnemyAI } from '@/combat/runtime/ai.ts';
import { partsFor } from '@/combat/bodyParts.ts';
import { resolvePlayerAttack, resolvePlayerSpellAttack } from '@/socketHandlers/combat.ts';
import { resolveStrike } from '@/socketHandlers/chat.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { SLUG, bootFixture, check, fight, idOf, shutdownFixture, sleep, spellOf, sword, swings, swingsSpell, withDice } from '@/spells/fixture.ts';

const part = (f: ReturnType<typeof fight>, id: string, name: string) => f.z[id]!.creature!.parts.find(p => p.name === name)!;
/** Aria's action back — every swing here spends one, as in play. */
const fresh = () => fightOf(SLUG, idOf('Aria'))?.findParticipant(idOf('Aria'))?.refillResources();
const swingAt = (targetId: string, targetPart?: string) => {
  fresh();
  return resolvePlayerAttack(SLUG, { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon: sword as never, ...(targetPart ? { targetPart } : {}) });
};
const lastAc = async () => { await sleep(300); return swings[swings.length - 1]!.ac; };

describe('Body parts', () => {
  beforeAll(async () => { await bootFixture('body-parts'); });
  afterAll(shutdownFixture);

  check('anatomy: a biped by default, a boss part laid over it by name or added', async () => {
    assert.deepStrictEqual(partsFor({ hp: 100, creatureType: 'Humanoid' }).map(p => p.name), ['head', 'left arm', 'right arm', 'left leg', 'right leg']);
    assert.deepStrictEqual(partsFor({ hp: 100, creatureType: 'Ooze' }), []);
    const boss = partsFor({ hp: 100, creatureType: 'Aberration', parts: [{ name: 'petrifying eye stalk', kind: 'appendage', holds: ['Petrifying Ray'] }] });
    assert.deepStrictEqual(boss.map(p => [p.name, p.maxHp, p.acMod, p.holds]), [['petrifying eye stalk', 15, 3, ['Petrifying Ray']]]);
    const count = partsFor({ hp: 60, creatureType: 'Undead', parts: [{ name: 'Right Arm', kind: 'arm', holds: ['Withering Grasp'] }] });
    assert.strictEqual(count.length, 5, 'override, not added');
    assert.deepStrictEqual(count.find(p => p.kind === 'arm' && p.holds.length)!.holds, ['Withering Grasp']);
  });

  check('weaknesses: a fragile part breaks at half its HP; a boss weak to a condition saves against it at Disadvantage', async () => {
    const plain = partsFor({ hp: 100, creatureType: 'Humanoid' }).find(p => p.name === 'right arm')!;
    const weak = partsFor({ hp: 100, creatureType: 'Humanoid', weakness: { kind: 'part', part: 'right arm', lore: '' } }).find(p => p.name === 'right arm')!;
    assert.deepStrictEqual([plain.maxHp, weak.maxHp], [25, 13]);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.z.z1!.creature = Creature.from({ ...f.z.z1!.creature!.toStatBlock(), weakness: { kind: 'condition', condition: 'Frightened', lore: '' } });
    const scared = await rollSavingThrow(SLUG, 'z1', 'wis', 10, ['Frightened']);
    const other = await rollSavingThrow(SLUG, 'z1', 'wis', 10, ['Charmed']);
    assert.strictEqual(scared.breakdown!.mode, 'disadvantage', 'weak to Frightened');
    assert.strictEqual(other.breakdown!.mode, 'normal', 'a different condition rolls normally');
    f.teardown();
  });

  check('a strike at the right arm: AC + 2, and the hit runs down the arm and the body alike', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.6, () => swingAt('z1', 'right arm'));
    assert.strictEqual(await lastAc(), 10, 'zombie AC 8 + arm 2');
    const arm = part(f, 'z1', 'right arm');
    const lost = 100 - f.z.z1!.creature!.currentHp;
    assert.ok(lost > 0, 'a d20 of 13 + bonus hits AC 10');
    assert.strictEqual(arm.maxHp - arm.hp, lost, 'the arm loses exactly what the body lost');
    // An untargeted swing is the body: no modifier. On a hit it lands on a random part all the same, and says which.
    const hpBefore = f.z.z1!.creature!.currentHp;
    await withDice(0.6, () => swingAt('z1'));
    assert.strictEqual(await lastAc(), 8);
    const struck = swings[swings.length - 1]!.targetPart;
    assert.strictEqual(struck, 'left leg', 'Math.random 0.6 over the five biped parts');
    const leg = part(f, 'z1', 'left leg');
    assert.strictEqual(leg.maxHp - leg.hp, hpBefore - f.z.z1!.creature!.currentHp, 'the random part loses what the body lost');
    f.teardown();
  });

  check("a biped's head: a hit there adds 1d4, and breaking it rolls nothing / Blinded / Deafened / Stunned", async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    part(f, 'z1', 'head').hp = 1;
    await withDice(0.6, () => applyDamageToCreature(SLUG, 'z1', 1, { part: 'head' }));
    assert.strictEqual(100 - f.z.z1!.creature!.currentHp, 4, '1 + a 1d4 of 3');
    assert.ok(part(f, 'z1', 'head').broken);
    assert.ok(f.z.z1!.creature!.conditions?.some(c => c.name === 'Deafened'), 'Math.random 0.6 over the four effects');
    f.teardown();
  });

  check('breaking the arm: whole-creature AC -1 and Disadvantage on its weapon attacks; breaking a leg halves its speed', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    part(f, 'z1', 'right arm').hp = 1;
    await withDice(0.6, () => swingAt('z1', 'right arm'));
    assert.ok(part(f, 'z1', 'right arm').broken);
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'grantDisadvantageSelfWeapon'));
    await withDice(0.6, () => swingAt('z1'));
    assert.strictEqual(await lastAc(), 7, 'AC 8 - 1 for the crippled arm, aimed at the body');

    f.teardown();
    const g = fight({ z2: { gx: 3, gy: 5 } });
    part(g, 'z2', 'left leg').hp = 1;
    await applyDamageToCreature(SLUG, 'z2', 5, { part: 'left leg' });
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 15, 'a broken leg halves its speed');
    // Breaking it again does nothing more.
    await applyDamageToCreature(SLUG, 'z2', 5, { part: 'left leg' });
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 15);
    g.teardown();
  });

  check('a broken part takes away what it holds: the creature no longer uses that attack', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const c = f.z.z1!.creature!;
    f.z.z1!.creature = Creature.from({ ...c.toStatBlock(), parts: [{ name: 'right arm', kind: 'arm', holds: ['Slam'] }] });
    const armed = f.z.z1!.creature!;
    part(f, 'z1', 'right arm').hp = 1;
    await applyDamageToCreature(SLUG, 'z1', 5, { part: 'right arm' });
    assert.ok(armed.hasLost('slam'));
    const hp = (await getCharacter(SLUG, idOf('Aria')))!.currentHp;
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.currentHp, hp, 'Slam is gone — nothing to hit Aria with');
    f.teardown();
  });

  check('a spell strike at the head: AC + 5 and the head runs down', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    fresh();
    await withDice(0.999, () => resolvePlayerSpellAttack(SLUG, { casterId: idOf('Aria'), casterName: 'Aria', targetIds: ['z1'], spell: spellOf('Fire Bolt'), slotLevel: 0, targetPart: 'head' }));
    await sleep(300);
    assert.strictEqual((swingsSpell[swingsSpell.length - 1] as { ac: number }).ac, 13, 'AC 8 + head 5');
    assert.ok(part(f, 'z1', 'head').hp < part(f, 'z1', 'head').maxHp);
    f.teardown();
  });

  check('a chat strike out of weapon reach is refused, in reach it swings', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    const char = (await getCharacter(SLUG, idOf('Aria')))! as Character;
    const refused: string[] = [];
    const before = swings.length;
    await resolveStrike(SLUG, char, 'Aria', { type: 'strike', answer: '', targetId: 'z1', part: 'left arm', with: 'weapon' }, r => refused.push(r));
    assert.strictEqual(refused.length, 1, 'a longsword does not reach 30 ft');
    assert.strictEqual(swings.length, before);
    f.teardown();
    const g = fight({ z1: { gx: 3, gy: 5 } });
    fresh();
    await withDice(0.6, () => resolveStrike(SLUG, char, 'Aria', { type: 'strike', answer: '', targetId: 'z1', part: 'left arm', with: 'weapon' }, r => refused.push(r)));
    assert.strictEqual(await lastAc(), 10);
    fresh();
    await resolveStrike(SLUG, char, 'Aria', { type: 'strike', answer: '', targetId: 'z1', with: 'spell', spellName: 'Sleep' }, r => refused.push(r));
    assert.match(refused[refused.length - 1]!, /isn't an attack roll/);
    g.teardown();
  });
});
