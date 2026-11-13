// Ranger level 3 — Hunter: Hunter's Lore (a Hunter's Mark target's immunities/resistances/vulnerabilities) and Hunter's
// Prey (Colossus Slayer's 1d8 on a hurt target, once a turn; or Horde Breaker's extra attack beside the first target).
//   LLM_STUB=1 npx vitest run src/combat/classes/ranger3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, levelUpSections } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { SLUG, aria, bootFixture, cast, chats, check, fight, hpOf, idOf, plainSwing, shutdownFixture, sleep, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const HUNTER = 'Hunter';
const asRanger = (prey: string | undefined, level = 3, subclass: string = HUNTER, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Ranger', level, classes: [{ class: 'Ranger', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 2,
  stats: { ...c.stats, str: 16, wis: 14 }, resourceUses: {}, conditions: [], spellSlotsUsed: [], equipment: { mainHand: 'longsword' },
  inventory: [sword] as never, spells: ["Hunter's Mark"], featureChoices: prey ? { "Hunter's Prey": [prey] } : {}, ...extra,
}));
const char = async () => (await getCharacter(SLUG, ARIA))!;
/** On Aria's turn with her start-of-turn passives armed; z1 beside her, z2 beside z1 (and in her reach), z3 far, z4 in her
 * reach but 10 ft from z1. */
async function onMyTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 10, gy: 2 }, z4: { gx: 1, gy: 4 } });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await char());
  return f;
}
const colossus = (r: { bonusSpellName?: string | undefined }) => (r.bonusSpellName ?? '').includes('Colossus Slayer');
/** Answers each reaction offer with `key` (or declines), recording them. */
function answer(key: string | null) {
  const offers: { options: { key?: string; targetName?: string }[] }[] = [];
  const fn = (o: { requestId: string; options: { key?: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: key }); };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
}

describe('Ranger 3', () => {
  beforeAll(async () => { await bootFixture('ranger3'); });
  afterAll(shutdownFixture);

  check('Hunter\'s Prey: picking Hunter at 3 asks for Colossus Slayer or Horde Breaker', async () => {
    const r2 = { id: 'r', name: 'Wren', class: 'Ranger', level: 2, classes: [{ class: 'Ranger', level: 2 }], background: 'Guide', stats: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 8 },
      skillProficiencies: [], proficiencyBonus: 2, spells: ["Hunter's Mark"], spellSources: { "Hunter's Mark": 'Ranger' } } as unknown as Character;
    const ctx = { character: r2, classes: r2.classes!, className: 'Ranger', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const prey = levelUpSections(ctx, { subclass: [HUNTER] }).find(s => s.title === "Hunter's Prey")!;
    assert.ok(prey);
    assert.deepStrictEqual(prey.options.map(o => o.name).sort(), ['Colossus Slayer', 'Horde Breaker']);
    assert.strictEqual(prey.count, 1);
  });

  // ── Hunter's Lore ──
  check('Hunter\'s Lore: Hunter\'s Mark on z1 tells her its resistances, immunities and vulnerabilities; a plain Ranger 3 hears nothing', async () => {
    await asRanger('Colossus Slayer');
    let f = await onMyTurn();
    const z = f.z['z1']!.creature!;
    z.damageResistances = ['Fire']; z.damageImmunities = ['Poison']; z.damageVulnerabilities = ['Radiant'];
    chats.length = 0;
    await cast("Hunter's Mark", ['z1']);
    const lore = chats.find(t => t.startsWith("Hunter's Lore")) ?? JSON.stringify(chats);
    assert.match(lore, /Immune: Poison/);
    assert.match(lore, /Resistant: Fire/);
    assert.match(lore, /Vulnerable: Radiant/);
    f.teardown();
    await asRanger(undefined, 3, '');
    f = await onMyTurn();
    chats.length = 0;
    await cast("Hunter's Mark", ['z2']);
    assert.ok(!chats.some(t => t.startsWith("Hunter's Lore")), 'no subclass, no lore');
    f.teardown();
  });

  check('Hunter\'s Lore: a creature with none is said to have none', async () => {
    await asRanger('Colossus Slayer');
    const f = await onMyTurn();
    chats.length = 0;
    await cast("Hunter's Mark", ['z1']);
    assert.ok(chats.some(t => /Hunter's Lore — z1: no Immunities, Resistances or Vulnerabilities/.test(t)), JSON.stringify(chats));
    f.teardown();
  });

  // ── Colossus Slayer ──
  check('Colossus Slayer: no bonus on a full-HP target; once it\'s hurt, +1d8 on the hit — once a turn, back next turn', async () => {
    await asRanger('Colossus Slayer');
    const f = await onMyTurn();
    const first = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(first.hit && !colossus(first), 'z1 was at full HP');
    f.aria.actionsRemaining = 1;
    const second = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(colossus(second), `hurt now: ${second.bonusSpellName}`);
    f.aria.actionsRemaining = 1;
    const third = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!colossus(third), 'once per turn');
    f.aria.refillResources();
    registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await char());
    assert.ok(colossus(await withDice(0.5, () => plainSwing('z1'))), 'next turn');
    f.teardown();
  });

  check('Colossus Slayer: not with Horde Breaker picked; not without the subclass', async () => {
    for (const [prey, sub] of [['Horde Breaker', HUNTER], ['Colossus Slayer', '']] as const) {
      await asRanger(prey, 3, sub);
      const f = await onMyTurn();
      f.z['z1']!.creature!.currentHp = 50;
      const ans = answer(null);
      const r = await withDice(0.5, () => plainSwing('z1'));
      ans.stop();
      assert.ok(!colossus(r), `${prey} / ${sub || 'no subclass'}`);
      f.teardown();
    }
  });

  // ── Horde Breaker ──
  check('Horde Breaker: after the swing at z1, an extra attack at z2 (beside z1) — offered with z2 only, no action spent', async () => {
    await asRanger('Horde Breaker');
    const f = await onMyTurn();
    const ans = answer('z2');
    const before = swings.length;
    await withDice(0.5, async () => { await plainSwing('z1'); await sleep(1500); });
    ans.stop();
    assert.deepStrictEqual(ans.offers[0]?.options.map(o => o.key), ['z2'], 'z3 and z4 are not beside z1 (z4 is in her reach, 10 ft from z1)');
    const mine = swings.slice(before);
    assert.deepStrictEqual(mine.map(s => s.targetId), ['z1', 'z2']);
    assert.ok(hpOf(f, 'z2') < 100, 'z2 hit');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'only the first swing\'s action');
    f.teardown();
  });

  check('Horde Breaker: once a turn; after a miss too; not with Colossus Slayer picked; nothing beside the target, nothing offered', async () => {
    await asRanger('Horde Breaker');
    let f = await onMyTurn();
    let ans = answer('z2');
    await withDice(0, async () => { await plainSwing('z1'); await sleep(1500); }); // a natural 1
    ans.stop();
    assert.strictEqual(ans.offers.length, 1, 'a miss still lets it');
    f.aria.actionsRemaining = 1;
    ans = answer('z2');
    await withDice(0.5, async () => { await plainSwing('z1'); await sleep(800); });
    ans.stop();
    assert.strictEqual(ans.offers.length, 0, 'once per turn');
    f.teardown();
    await asRanger('Colossus Slayer');
    f = await onMyTurn();
    ans = answer('z2');
    await withDice(0.5, async () => { await plainSwing('z1'); await sleep(800); });
    ans.stop();
    assert.strictEqual(ans.offers.length, 0, 'Colossus Slayer picked');
    f.teardown();
    await asRanger('Horde Breaker');
    f = await onMyTurn();
    ans = answer('z1');
    await withDice(0.5, async () => { await plainSwing('z2'); await sleep(800); });
    ans.stop();
    assert.deepStrictEqual(ans.offers[0]?.options.map(o => o.key), ['z1'], 'from z2, z1 is the one beside');
    f.teardown();
  });
});
