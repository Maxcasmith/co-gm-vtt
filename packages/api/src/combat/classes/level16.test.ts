// Level 16, every class (2024 PHB / SRD 5.2.1): the Ability Score Improvement — and the columns that step at 16 (Rage Damage
// +4, Fighter Weapon Mastery 6, 16 Sorcery and Focus Points).
//   LLM_STUB=1 npx vitest run src/combat/classes/level16.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, PickSection } from 'shared';
import { ALL_SOURCES, applyLevelUp, levelGains, levelUpHitPoints, levelUpSections, resourceMax } from 'shared';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { SLUG, aria, bootFixture, character, check, fight, hpOf, idOf, plainSwing, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const stats = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 };
const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
const at = (cls: string, level: number, extra: Partial<Character> = {}): Character => ({
  id: 'c', name: 'Tess', species: 'Elf', background: 'Wayfarer', class: cls, level, classes: [{ class: cls, level }], stats, proficiencyBonus: 5,
  skillProficiencies: ['Arcana', 'History'], spells: [], spellSources: {}, spellbook: [], featureChoices: {}, invocations: [], inventory: [], equipment: {}, ...extra,
}) as unknown as Character;
const sectionsOf = (c: Character) => levelUpSections({ character: c, classes: c.classes!, className: c.class, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, {});
const byId = (secs: PickSection[], id: string) => secs.find(s => s.id === id);

const ARIA = idOf('Aria');
const asBarbarian = (classes: { class: string; level: number }[]) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: classes[0]!.class, level: classes.reduce((n, k) => n + k.level, 0), classes, proficiencyBonus: 5,
  stats: { str: 16, dex: 16, con: 10, int: 10, wis: 10, cha: 10 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0,
  resourceUses: {}, spells: character('Aria').spells, feats: [], featureChoices: {}, inventory: [sword] as never, equipment: { mainHand: 'longsword' },
}) as Character);

describe('Level 16', () => {
  beforeAll(async () => { await bootFixture('level16'); });
  afterAll(shutdownFixture);

  check('ASI: every class at 16 offers the ASI feat; +2 Con raises HP for all fifteen levels had', async () => {
    for (const cls of CLASSES) {
      assert.ok(byId(sectionsOf(at(cls, 15)), 'feat')?.options.some(o => o.name === 'Ability Score Improvement'), cls);
      assert.deepStrictEqual(levelGains(cls, 16).features.map(f => f.name), ['Ability Score Improvement'], cls);
    }
    const c = at('Fighter', 15);
    const out = applyLevelUp({ character: c, classes: c.classes!, className: 'Fighter', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, { feat: ['Ability Score Improvement'], abilities: ['con', 'con'] });
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, { ...at('Fighter', 16), stats: out.stats! }).gain, 6 + 3 + 15);
  });

  check('Columns at 16: a sixth Weapon Mastery for the Fighter (none for the Barbarian), 16 Sorcery and Focus Points', async () => {
    assert.ok(levelGains('Fighter', 16).choices.some(c => c.kind === 'option' && c.key === 'Weapon Mastery'));
    assert.ok(!levelGains('Barbarian', 16).choices.some(c => c.kind === 'option' && c.key === 'Weapon Mastery'));
    assert.strictEqual(resourceMax(at('Sorcerer', 16), 'sorceryPoints'), 16);
    assert.strictEqual(resourceMax(at('Monk', 16), 'focusPoints'), 16);
  });

  check('Rage Damage: +4 at Barbarian 16, +3 at 15 — and a Barbarian 15 / Fighter 1 (character level 16) is still +3', async () => {
    for (const [classes, rage] of [
      [[{ class: 'Barbarian', level: 16 }], 4],
      [[{ class: 'Barbarian', level: 15 }], 3],
      [[{ class: 'Barbarian', level: 15 }, { class: 'Fighter', level: 1 }], 3],
    ] as const) {
      await asBarbarian([...classes]);
      const f = fight({ z1: { gx: 3, gy: 5 } });
      const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
      aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'rage', targetId: ARIA });
      await sleep(700);
      await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(100 - hpOf(f, 'z1'), 5 + 3 + rage, classes.map(k => `${k.class} ${k.level}`).join(' / '));
      f.teardown();
    }
  });
});
