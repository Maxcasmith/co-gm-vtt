import assert from 'node:assert';
import { describe, beforeAll, afterAll } from 'vitest';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { SLUG, aria, bootFixture, silver, check, dungeon, fight, idOf, resetSlots, setLevel, shutdownFixture, sleep, slotsUsed, startRound, told } from '@/spells/fixture.ts';

const say = async (text: string) => { aria.emit('chat:message', { text }); await sleep(1500); };
const hasCondition = async (name: string) => ((await getCharacter(SLUG, idOf('Aria')))!.conditions ?? []).some(c => c.name === name);

describe('Rituals (/ritual in chat)', () => {
  beforeAll(async () => {
    await bootFixture('rituals');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('/ritual Detect Magic: out of a fight it spends no spell slot and takes the casting time plus 10 minutes, and the spell works', async () => {
    const t0 = await getWorldTimeSecs(SLUG);
    told.length = 0;
    await say('/ritual Detect Magic');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t0, 600, '10 minutes pass (an Action casting time adds none)');
    assert.ok(await hasCondition('Concentrating'), 'it is still a Concentration spell');
    assert.ok(told.some(t => t.startsWith('Detect Magic: you sense')), 'and it senses');
    assert.ok(told.some(t => t.includes('as a ritual')), 'the table is told it was a ritual');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
  });

  check('/ritual Illusory Script: a one-minute spell takes 11 minutes, still burns its ink, and costs no slot', async () => {
    const inkLeft = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory?.find(i => i.name === 'Ink')?.quantity;
    const before = await inkLeft();
    const t0 = await getWorldTimeSecs(SLUG);
    await say('/ritual illusory script');
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t0, 660, '1 minute + 10');
    assert.strictEqual(await inkLeft(), (before ?? 0) - 1, 'the ink is consumed');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });

  check('/ritual Alarm: the ward goes down where you stand, with no slot', async () => {
    dungeon.entities = [];
    dungeon.positions = { Aria: { gx: 2, gy: 5 } };
    await say('/ritual Alarm');
    assert.ok(dungeon.entities.some(e => e.type === 'trap'), 'the ward is placed');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    dungeon.entities = [];
  });

  check('A ritual is refused in a fight (nothing spent, no time passes); the same spell cast normally there spends a slot', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    const t0 = await getWorldTimeSecs(SLUG);
    await say('/ritual Detect Magic');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual(await getWorldTimeSecs(SLUG), t0, 'and no time');
    assert.ok(!(await hasCondition('Concentrating')), 'nothing was cast');
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: (await import('@/routes/spells.ts')).findSpell('Detect Magic'), slotLevel: 1, targetIds: [idOf('Aria')] });
    await sleep(1500);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'the normal cast spends a 1st-level slot');
    await resetSlots(); f.teardown();
  });

  check('Not everything can be a ritual: a non-ritual spell, an unlearned one, a spell that needs a target, an unknown name, and a class without Ritual Casting are all refused with nothing spent', async () => {
    const t0 = await getWorldTimeSecs(SLUG);
    // Detect Evil and Good is a Self spell that works out here, but it has no Ritual tag. Water Breathing is a ritual that has to be aimed at creatures, which chat cannot do.
    for (const text of ['/ritual Detect Evil and Good', '/ritual Water Breathing', '/ritual Not A Spell']) {
      await say(text);
      assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], text);
      assert.strictEqual(await getWorldTimeSecs(SLUG), t0, `${text}: no time passed`);
    }
    const was = (await getCharacter(SLUG, idOf('Aria')))!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spells: (c.spells ?? []).filter(n => n !== 'Speak with Animals') }));
    await say('/ritual Speak with Animals');
    assert.strictEqual(await getWorldTimeSecs(SLUG), t0, 'a ritual spell she has not learned');
    await updateCharacter(SLUG, idOf('Aria'), () => was);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, class: 'Sorcerer', classes: [{ class: 'Sorcerer', level: 5 }] } as never));
    await say('/ritual Detect Magic');
    assert.strictEqual(await getWorldTimeSecs(SLUG), t0, 'a Sorcerer has no Ritual Casting');
    assert.ok(!(await hasCondition('Concentrating')));
    await updateCharacter(SLUG, idOf('Aria'), () => was);
    await say('/ritual Speak with Animals');
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t0, 600, 'and the same spell works once she knows it and is a Wizard again');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
  });

  check('/ritual Ceremony: a rite the table narrates takes an hour and ten minutes, burns its silver, costs no slot', async () => {
    const silverLeft = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory?.find(i => i.id === 'silver')?.quantity ?? 0; // the 25 GP one (Magic Circle's 100 GP stack is another)
    const before = await silverLeft();
    const t0 = await getWorldTimeSecs(SLUG);
    told.length = 0;
    await say('/ritual Ceremony');
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t0, 4200, '1 hour + 10 minutes');
    assert.strictEqual(await silverLeft(), before - 1, 'the silver is consumed');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(told.some(t => t.includes('rite of Ceremony')), 'and the table is told');
  });


  check('Cast as a Ritual from the sheet (the cast carries ritual: true): no slot, +10 minutes; without the flag the same cast spends a slot', async () => {
    const { findSpell } = await import('@/routes/spells.ts');
    const fromSheet = async (spell: string, ritual: boolean) => {
      aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: findSpell(spell), slotLevel: 1, targetIds: [idOf('Aria')], ...(ritual ? { ritual: true } : {}) });
      await sleep(1500);
    };
    const t0 = await getWorldTimeSecs(SLUG);
    await fromSheet('Comprehend Languages', true);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t0, 600, '10 minutes');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.name !== 'Powdered Silver'), silver] as never }));
    const t1 = await getWorldTimeSecs(SLUG);
    await fromSheet('Ceremony', true);
    assert.strictEqual((await getWorldTimeSecs(SLUG)) - t1, 4200, 'Ceremony too, an hour and ten minutes');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    await fromSheet('Comprehend Languages', false);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'the same spell without the flag costs a slot');
    await resetSlots();
  });

  check('Cast from the sheet out of a fight, a ritual spell still spends a slot (only /ritual is free)', async () => {
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: (await import('@/routes/spells.ts')).findSpell('Comprehend Languages'), slotLevel: 1, targetIds: [idOf('Aria')] });
    await sleep(1500);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots();
  });
  check('A Concentration spell cast out of a fight is held as Concentration and a second one ends the first (as it does in a fight)', async () => {
    const { findSpell } = await import('@/routes/spells.ts');
    const held = async () => ((await getCharacter(SLUG, idOf('Aria')))!.conditions ?? []).find(c => c.name === 'Concentrating')?.concentration?.spellName;
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: findSpell('Detect Magic'), slotLevel: 1, targetIds: [idOf('Aria')] });
    await sleep(1200);
    assert.strictEqual(await held(), 'Detect Magic');
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: findSpell('Detect Evil and Good'), slotLevel: 1, targetIds: [idOf('Aria')] });
    await sleep(1200);
    assert.strictEqual(await held(), 'Detect Evil and Good', 'the new one replaced the old');
    await resetSlots();
  });
  check('A Concentration spell recast onto the same target out of a fight keeps its new hook (the old cast is torn down before the new one lands)', async () => {
    const { findSpell } = await import('@/routes/spells.ts');
    const { getStateEngine } = await import('@/state.ts');
    const cast = async () => { aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: findSpell('Beast Bond'), slotLevel: 1, targetIds: ['beast1'] }); await sleep(1200); };
    await cast();
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('beast1', 'grantAdvantageSelf'), 'the link is on the beast');
    await cast();
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('beast1', 'grantAdvantageSelf'), 'and is still there after a recast');
    await resetSlots();
  });
});
