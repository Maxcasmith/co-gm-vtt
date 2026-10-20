// Finish Him end to end on the spell fixture's real server: a boss at 0 HP freezes the fight into a cinematic of at least
// five beats, killer first, only the asked PC may answer, then "How would you like to do this?" — or, with enemies still
// up, the fight picks up where it was.
//   LLM_STUB=1 npx vitest run src/combat/finishHim.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { EnemyStatBlock } from 'shared';
import { Creature } from '@/domain/creature.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { advanceTurn } from '@/combat/runtime/lifecycle.ts';
import { trySpendAction } from '@/socketHandlers/combat.ts';
import { answerFinishHim, beatOrder, lootBonus, lootWeapon, promptedId, withQuestion, type Cinematic } from '@/combat/finishHim.ts';
import { getCharacter } from '@/storage.ts';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import type { BossLoot } from 'shared';
import { SLUG, aria, bootFixture, check, fight, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

function bossFight(extra: Partial<EnemyStatBlock>, minion = false) {
  const f = fight({ z1: { gx: 3, gy: 5 }, ...(minion ? { z2: { gx: 6, gy: 5 } } : {}) }, true);
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), name: 'The Pale Count', isBoss: true, role: 'Boss', ...extra });
  return f;
}
const said: string[] = [];
/** Waits for the beat being written to post, then returns the cinematic's state. */
const settle = async (f: ReturnType<typeof fight>) => { for (let i = 0; i < 40 && f.enc.cinematic?.busy; i++) await sleep(50); await sleep(100); return f.enc.cinematic; };

describe('Finish Him', () => {
  beforeAll(async () => {
    await bootFixture('finish-him');
    aria.on('chat:message', (m: { text: string; senderName: string }) => { if (m.senderName === 'Virtual DM') said.push(m.text); });
  });
  afterAll(shutdownFixture);

  check('beat order: killer first, round the party, at least five', async () => {
    assert.deepStrictEqual(beatOrder(['a', 'b'], 'b'), ['b', 'a', 'b', 'a', 'b']);
    assert.deepStrictEqual(beatOrder(['a'], 'a'), ['a', 'a', 'a', 'a', 'a']);
    assert.deepStrictEqual(beatOrder(['a', 'b', 'c', 'd', 'e', 'f'], 'c'), ['c', 'd', 'e', 'f', 'a', 'b'], 'six PCs, six beats');
  });

  check("the game asks the question: the model's own (and an echoed DM: label) goes", async () => {
    const c = { bossName: 'X' } as Cinematic;
    const to = { name: 'Bram' } as never;
    assert.strictEqual(withQuestion('DM: It howls. What will you do?', c, { kind: 'beat', from: to, said: '', to }), 'It howls. Bram, what do you do?');
    assert.strictEqual(withQuestion('It falls. "Is this the end?"', c, { kind: 'finale', from: to, said: '', to }), 'It falls. Bram, how would you like to do this?');
    assert.strictEqual(withQuestion('', c, { kind: 'kill', from: to, said: '' }), 'X is no more.');
  });

  check('the last boss down: frozen, five beats asked in order, then "How would you like to do this?" and victory on the answer', async () => {
    const f = bossFight({});
    said.length = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Bex') });
    let c = await settle(f);
    assert.ok(c, 'the cinematic holds the fight');
    assert.ok(!f.enc.ended, 'victory waits for it');
    assert.strictEqual(trySpendAction(SLUG, idOf('Aria'), 'action'), false, 'no actions while frozen');
    advanceTurn(SLUG, f.enc);
    assert.ok(c!.advancePending, 'a turn ending now is held');
    assert.deepStrictEqual(c!.order, [idOf('Bex'), idOf('Aria'), idOf('Bex'), idOf('Aria'), idOf('Bex')], 'Bex landed the blow, so Bex goes first');
    assert.match(said.at(-1)!, /Bex, what do you do\?$/);
    assert.strictEqual(await answerFinishHim(SLUG, f.enc, idOf('Aria'), 'I cut in!'), false, "not Aria's beat");
    for (let i = 0; i < 5; i++) {
      const who = promptedId(c!)!;
      assert.ok(await answerFinishHim(SLUG, f.enc, who, `beat ${i + 1}`));
      c = await settle(f);
    }
    assert.match(said.at(-1)!, /Bex, how would you like to do this\?$/, 'the killer gets the last word');
    assert.strictEqual(promptedId(c!), idOf('Bex'));
    assert.strictEqual(said.filter(t => /what do you do\?$/.test(t)).length, 5);
    await answerFinishHim(SLUG, f.enc, idOf('Bex'), 'I drive the stake home.');
    assert.strictEqual(f.enc.cinematic, undefined);
    assert.ok(f.enc.ended, 'won on the answer');
    f.teardown();
  });

  check('with a minion still up: five beats, no "How would you like to do this?", and the fight carries on', async () => {
    const f = bossFight({}, true);
    // The minion is fearless, so it doesn't run when its boss falls.
    f.z.z2!.creature = Creature.from({ ...f.z.z2!.creature!.toStatBlock(), temperament: { bargaining: 0, bravery: 1, faith: 1, greed: 0, pride: 1, suspicion: 1 } });
    said.length = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    let c = await settle(f);
    for (let i = 0; i < 5; i++) { await answerFinishHim(SLUG, f.enc, promptedId(c!)!, `beat ${i + 1}`); c = await settle(f); }
    assert.strictEqual(f.enc.cinematic, undefined, 'over');
    assert.ok(!f.enc.ended, 'the minion still fights');
    assert.ok(!said.some(t => /how would you like to do this/i.test(t)));
    assert.ok(trySpendAction(SLUG, idOf('Aria'), 'action'), 'actions are back');
    f.teardown();
  });

  check('a downed PC sits it out; with nobody standing there is no finale', async () => {
    const f = bossFight({});
    f.bex!.currentHp = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Bex') });
    const c = await settle(f);
    assert.ok(c!.order.every(id => id === idOf('Aria')), 'only Aria is standing — and she is nearest, so she leads');
    f.teardown();
    const g = bossFight({});
    g.aria.currentHp = 0; g.bex!.currentHp = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000);
    assert.strictEqual(g.enc.cinematic, undefined);
    g.teardown();
  });

  const rapier: BossLoot = { name: 'Tithe-Drinker', base: 'Rapier', damage: '1d8', damageType: 'piercing', range: 5, properties: ['finesse', 'martial'], description: 'A long black blade.', extras: ['Once per day, cast Misty Step.'], found: 'In the ashes you find his rapier.' };

  check('boss loot: +N by CR, a real weapon, and its extras in the description', async () => {
    assert.deepStrictEqual([lootBonus(3), lootBonus(8), lootBonus(9), lootBonus(16)], [1, 1, 2, 3]);
    const w = lootWeapon(rapier, 3, 'abc');
    assert.deepStrictEqual([w.type, w.attackBonus, w.damage, w.isFinesse, w.range], ['weapon', 1, '1d8', true, 5]);
    assert.match(w.description, /^\+1 rapier\. A long black blade\. Once per day, cast Misty Step\.$/);
  });

  check('the killer takes the boss weapon when the fight is won, and its +1 adds to damage as well as the attack', async () => {
    const f = bossFight({ cr: 3, loot: rapier });
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    let c = await settle(f);
    for (let i = 0; i < 5; i++) { await answerFinishHim(SLUG, f.enc, promptedId(c!)!, `beat ${i + 1}`); c = await settle(f); }
    await answerFinishHim(SLUG, f.enc, idOf('Aria'), 'I end it.');
    await sleep(500);
    const won = (await getCharacter(SLUG, idOf('Aria')))!.inventory?.find(i => i.name === 'Tithe-Drinker') as { attackBonus?: number } | undefined;
    assert.strictEqual(won?.attackBonus, 1, 'Aria killed it, Aria has it');
    assert.ok(said.includes('In the ashes you find his rapier.'));
    f.teardown();
    // A +1 weapon: the flat damage bonus carries the +1 on top of the ability modifier.
    const g = fight({ z1: { gx: 3, gy: 5 } });
    const swings: { damageStatBonus?: number }[] = [];
    aria.on('combat:attack:result', (r: { damageStatBonus?: number }) => swings.push(r));
    await withDice(0.6, () => resolvePlayerAttack(SLUG, { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: lootWeapon(rapier, 3, 'x') }));
    await sleep(300);
    assert.strictEqual(swings.at(-1)?.damageStatBonus, 1, 'Aria has DEX/STR +0 in the fixture, so the flat bonus is the +1');
    g.teardown();
  });

  check('an ordinary creature just dies', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await applyDamageToCreature(SLUG, 'z1', 1000);
    assert.strictEqual(f.enc.cinematic, undefined);
    f.teardown();
  });
});
