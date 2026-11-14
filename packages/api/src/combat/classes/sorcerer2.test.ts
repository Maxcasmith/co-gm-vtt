// Sorcerer level 2 — Font of Magic (slots ↔ Sorcery Points) and Metamagic (every 2024 option), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/sorcerer2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { applyMetamagic, spellSlotsLeft } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { applyLongRest } from '@/rest.ts';
import { Round } from '@/domain/encounter.ts';
import { SLUG, aria, bootFixture, check, fight, hpOf, idOf, saveResults, shutdownFixture, sleep, spellOf, swingsSpell, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const ALL = ['Careful Spell', 'Distant Spell', 'Empowered Spell', 'Extended Spell', 'Heightened Spell', 'Quickened Spell', 'Seeking Spell', 'Subtle Spell', 'Transmuted Spell', 'Twinned Spell'];
const blocked: string[] = [];
const asSorcerer = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Sorcerer', level, classes: [{ class: 'Sorcerer', level }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 16 }, resourceUses: {}, spellSlotsUsed: [], conditions: [], exhaustion: 0,
  spellSources: {}, featureChoices: { Metamagic: ALL }, ...extra,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const sp = async () => (await char()).resourceUses?.['sorceryPoints'];
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
}
const font = async (abilityKey: string, chosenItem: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, chosenItem }); await sleep(700); };
const attackWith = async (spell: string, targetIds: string[], metamagic?: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:attack', { casterId: ARIA, casterName: 'Aria', spell: spellOf(spell), slotLevel: spellOf(spell).level, targetIds, ...(metamagic ? { metamagic: [metamagic] } : {}), ...extra });
  await sleep(1500);
};
const castWith = async (spell: string, targetIds: string[], metamagic?: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell: spellOf(spell), slotLevel: spellOf(spell).level, targetIds, ...(metamagic ? { metamagic: [metamagic] } : {}), ...extra });
  await sleep(1500 + 400 * targetIds.length);
};
const lastSpellAttack = () => swingsSpell.at(-1) as { hit: boolean; damage?: number; damageType?: string; breakdown: { dice: number[] } };

describe('Sorcerer 2', () => {
  beforeAll(async () => {
    await bootFixture('sorcerer2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Font of Magic ──
  check('Font of Magic: a slot into Sorcery Points needs no action; not offered with the pool full', async () => {
    await asSorcerer(2, { resourceUses: { sorceryPoints: 0 } });
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await font('fontSlotToPoints', 'Level 1');
    assert.strictEqual(await sp(), 1);
    assert.strictEqual((await char()).spellSlotsUsed?.[0], 1);
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [1, 1], 'no action');
    await asSorcerer(2);
    blocked.length = 0;
    await font('fontSlotToPoints', 'Level 1');
    assert.match(blocked.at(-1) ?? '', /spell slot you have left/);
    assert.deepStrictEqual((await char()).spellSlotsUsed ?? [], [], 'no slot burned for nothing');
    f.teardown();
  });

  check('Font of Magic: Points into a slot is a Bonus Action at 2 SP for level 1; past the table, gone at the Long Rest; refused without the points', async () => {
    await asSorcerer(2);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await font('fontPointsToSlot', 'Level 1');
    let c = await char();
    assert.strictEqual(c.resourceUses?.['sorceryPoints'], 0);
    assert.strictEqual(spellSlotsLeft(c).slots[0], 3 + 1, 'four level 1 slots now');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.deepStrictEqual(applyLongRest(c, true).spellSlotsUsed, [], 'the made slot goes at the Long Rest');
    f.aria.refillResources();
    await asSorcerer(2);
    blocked.length = 0;
    await font('fontPointsToSlot', 'Level 2');
    assert.match(blocked.at(-1) ?? '', /Sorcery Points for/);
    c = await char();
    assert.deepStrictEqual([c.resourceUses?.['sorceryPoints'], f.aria.bonusActionsRemaining], [undefined, 1], 'nothing spent');
    f.teardown();
  });

  // ── Metamagic ──
  check('Quickened Spell: Fire Bolt as a Bonus Action for 2 SP, the Action kept', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await withDice(0.9, () => attackWith('Fire Bolt', ['z1'], 'Quickened Spell'));
    assert.deepStrictEqual([f.aria.actionsRemaining, f.aria.bonusActionsRemaining], [1, 0], blocked.at(-1));
    assert.strictEqual(await sp(), 3);
    f.teardown();
  });

  check('Distant Spell: Shocking Grasp (Touch) reaches 30 ft; without it, it doesn\'t', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 7, gy: 5 } }); onMyTurn(f); // 25 ft
    blocked.length = 0;
    await withDice(0.9, () => attackWith('Shocking Grasp', ['z1']));
    assert.strictEqual(hpOf(f, 'z1'), 100, `out of reach: ${blocked.at(-1)}`);
    f.aria.refillResources();
    await withDice(0.9, () => attackWith('Shocking Grasp', ['z1'], 'Distant Spell'));
    assert.ok(hpOf(f, 'z1') < 100, `30 ft Touch: ${blocked.at(-1)}`);
    assert.strictEqual(await sp(), 4);
    f.teardown();
  });

  check('Seeking Spell: a missed Fire Bolt rerolls its d20 and the new roll stands', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    const seq = [0, 0.9]; let i = 0; const real = Math.random; Math.random = () => seq[i++] ?? 0.5;
    try { await attackWith('Fire Bolt', ['z1'], 'Seeking Spell'); } finally { Math.random = real; }
    assert.ok(lastSpellAttack().hit, 'a 1, then a 19');
    assert.ok(hpOf(f, 'z1') < 100);
    f.teardown();
  });

  check('Empowered Spell: low damage dice are rerolled (up to the Charisma modifier)', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    const seq = [0.9, 0, 0, 0.999, 0.999]; let i = 0; const real = Math.random; Math.random = () => seq[i++] ?? 0;
    try { await attackWith('Fire Bolt', ['z1'], 'Empowered Spell'); } finally { Math.random = real; }
    assert.strictEqual((lastSpellAttack() as never as { damageRoll: number }).damageRoll, 20, 'Fire Bolt 2d10 at level 5: two 1s rerolled into two 10s');
    f.teardown();
  });

  check('Transmuted Spell: Fire Bolt\'s Fire becomes Cold', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await withDice(0.9, () => attackWith('Fire Bolt', ['z1'], 'Transmuted Spell', { chosenDamageType: 'Cold' }));
    assert.strictEqual(lastSpellAttack().damageType, 'Cold');
    f.teardown();
  });

  check('Subtle Spell: a Silenced sorcerer still casts Fire Bolt with it, not without', async () => {
    await asSorcerer(5, { conditions: [{ name: 'Silenced' }] });
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    await withDice(0.9, () => attackWith('Fire Bolt', ['z1'], 'Subtle Spell'));
    assert.ok(hpOf(f, 'z1') < 100, `cast: ${blocked.at(-1)}`);
    f.teardown();
  });

  check('Heightened Spell: the target saves at Disadvantage', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    saveResults.length = 0;
    await withDice(0.5, () => castWith('Sacred Flame', ['z1'], 'Heightened Spell'));
    assert.strictEqual(saveResults.at(-1)?.outcomes[0]?.breakdown.mode, 'disadvantage', blocked.at(-1));
    assert.strictEqual(await sp(), 3, '2 SP');
    f.teardown();
  });

  check('Careful Spell: an ally caught in Thunderclap saves outright and takes nothing; the foe still takes it', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); onMyTurn(f); // Bex at (2,6), z1 at (3,5), both within 5 ft
    const bexHp = f.bex!.currentHp;
    await withDice(0.5, () => castWith('Thunderclap', ['z1', 'Bex'], 'Careful Spell'));
    assert.strictEqual(f.bex!.currentHp, bexHp, `Bex unhurt: ${blocked.at(-1)}`);
    assert.ok(hpOf(f, 'z1') < 100, 'the foe hit');
    f.teardown();
  });

  check('Twinned Spell: Command at level 1 takes two targets', async () => {
    await asSorcerer(5);
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 } }); onMyTurn(f);
    await withDice(0, () => castWith('Command', ['z1', 'z2'], 'Twinned Spell', { chosenCommand: 'Grovel' }));
    for (const id of ['z1', 'z2']) assert.ok(getStateEngine(SLUG).hasHookFromSource(id, 'Command'), `${id} commanded: ${blocked.at(-1)}`);
    f.teardown();
  });

  check('Extended Spell: durations double (rounds and the duration text), capped at 24 hours', async () => {
    const fear = applyMetamagic(spellOf('Cause Fear'), 'Extended Spell');
    assert.strictEqual(fear.combat?.hooks?.[0]?.duration.rounds, 20);
    assert.match(fear.duration, /2 minutes/);
    const long = applyMetamagic({ ...spellOf('Cause Fear'), duration: '24 hours', combat: { resolution: 'none' } }, 'Extended Spell');
    assert.match(long.duration, /^24 hours/);
  });

  check('Metamagic refusals: not known, not enough SP, not fitting the spell, not out of a fight — and no SP is spent', async () => {
    await asSorcerer(5, { featureChoices: { Metamagic: ['Quickened Spell'] } });
    let f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f);
    for (const [opt, why] of [['Distant Spell', /don't know/], ['Quickened Spell', null]] as const) {
      blocked.length = 0;
      await attackWith('Fire Bolt', ['z1'], opt);
      if (why) assert.match(blocked.at(-1) ?? '', why);
    }
    await asSorcerer(5, { resourceUses: { sorceryPoints: 1 } });
    f.aria.refillResources();
    blocked.length = 0;
    await attackWith('Fire Bolt', ['z1'], 'Quickened Spell');
    assert.match(blocked.at(-1) ?? '', /needs 2 Sorcery Points/);
    await attackWith('Fire Bolt', ['z1'], 'Careful Spell');
    assert.match(blocked.at(-1) ?? '', /no saving throw/);
    assert.strictEqual(await sp(), 1, 'nothing spent');
    assert.strictEqual(f.aria.actionsRemaining, 1);
    f.teardown();
    await asSorcerer(5);
    blocked.length = 0;
    await castWith('Sacred Flame', ['z1'], 'Heightened Spell');
    assert.match(blocked.at(-1) ?? '', /in a fight/);
    assert.strictEqual(await sp(), undefined);
    f = fight({ z1: { gx: 6, gy: 5 } }); onMyTurn(f); f.teardown();
  });
});
