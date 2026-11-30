// Warlock level 3 — Fiend Patron: Dark One's Blessing (Temporary HP = Cha + Warlock level when you drop an enemy, or
// someone drops one within 10 ft of you) and Fiend Spells (always prepared; the level-2 ones cast on a Pact slot).
//   LLM_STUB=1 npx vitest run src/combat/classes/warlock3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { levelGains } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { SLUG, bootFixture, castAt, check, fight, idOf, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const FIEND = 'Fiend Patron';
const FIEND_SPELLS = ['Burning Hands', 'Command', 'Scorching Ray', 'Suggestion'];
const asWarlock = (level: number, subclass: string = FIEND, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Warlock', level, classes: [{ class: 'Warlock', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 2,
  stats: { ...c.stats, cha: 16 }, resourceUses: {}, conditions: [], tempHp: 0, pactSlotsUsed: 0, spellSlotsUsed: [], ...extra,
}));
/** z1 beside Aria (5 ft), z2 far off (50 ft); Bex with them. */
function setup() {
  const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 12, gy: 5 } }, true);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const kill = async (id: string, by: string) => { await applyDamageToCreature(SLUG, id, 999, { sourceId: by }); await sleep(300); };
const tempHp = async () => (await getCharacter(SLUG, ARIA))!.tempHp ?? 0;

describe('Warlock 3', () => {
  beforeAll(async () => { await bootFixture('warlock3'); });
  afterAll(shutdownFixture);

  check('Dark One\'s Blessing: her own kill gives Cha 3 + Warlock 3 = 6 Temporary HP, even one 50 ft away', async () => {
    await asWarlock(3);
    const f = setup();
    await kill('z2', ARIA);
    assert.strictEqual(f.aria.tempHp, 6);
    assert.strictEqual(await tempHp(), 6, 'on the sheet too');
    f.teardown();
  });

  check('Dark One\'s Blessing: Bex\'s kill within 10 ft of her counts; one 50 ft off does not', async () => {
    await asWarlock(3);
    let f = setup();
    await kill('z2', BEX);
    assert.strictEqual(f.aria.tempHp, 0, 'z2 fell 50 ft from her');
    await kill('z1', BEX);
    assert.strictEqual(f.aria.tempHp, 6, 'z1 fell beside her');
    f.teardown();
    f = setup();
    assert.strictEqual(f.bex!.tempHp, 0, 'Bex has no such feature');
    f.teardown();
  });

  check('Dark One\'s Blessing: doesn\'t lower higher Temporary HP; minimum 1; nothing for a Warlock 3 of no patron; scales with Warlock level', async () => {
    await asWarlock(3);
    let f = setup();
    f.aria.tempHp = 10;
    await kill('z1', ARIA);
    assert.strictEqual(f.aria.tempHp, 10, 'the higher stays');
    f.teardown();
    await asWarlock(3, FIEND, { stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 1 } });
    f = setup();
    await kill('z1', ARIA);
    assert.strictEqual(f.aria.tempHp, 1, 'Cha −5 + 3: minimum 1');
    f.teardown();
    await asWarlock(3, '');
    f = setup();
    await kill('z1', ARIA);
    assert.strictEqual(f.aria.tempHp, 0, 'no patron');
    f.teardown();
    await asWarlock(5);
    f = setup();
    await kill('z1', ARIA);
    assert.strictEqual(f.aria.tempHp, 3 + 5);
    f.teardown();
  });

  check('Dark One\'s Blessing: an ally\'s death gives nothing', async () => {
    await asWarlock(3);
    const f = fight({ z1: { gx: 3, gy: 5 } }, false, {}, { allies: ['z1'] });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria);
    await kill('z1', ARIA);
    assert.strictEqual(f.aria.tempHp, 0);
    f.teardown();
  });

  check('Fiend Spells: Burning Hands, Command, Scorching Ray, Suggestion at 3; Scorching Ray and Suggestion cast on a level-2 Pact slot', async () => {
    assert.deepStrictEqual(levelGains('Warlock', 3, FIEND).spells.map(s => s.name).sort(), FIEND_SPELLS);
    assert.ok(levelGains('Warlock', 3, FIEND).spells.every(s => s.source === FIEND));
    await asWarlock(3, FIEND, { spells: FIEND_SPELLS, spellSources: Object.fromEntries(FIEND_SPELLS.map(n => [n, FIEND])) });
    const f = setup();
    await castAt('Suggestion', ['z1'], 2, { question: 'Drop your weapon and leave.' }); // Suggestion asks for its words (runtime/augury.ts askedBlocker)
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.pactSlotsUsed, 1);
    f.aria.refillResources();
    await castAt('Scorching Ray', ['z1'], 2);
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.pactSlotsUsed, 2, 'both Pact slots');
    f.teardown();
  });
});
