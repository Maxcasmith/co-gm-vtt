// Level 4, every class (2024 PHB / SRD 5.2.1). Level 4 is the first Ability Score Improvement: the ASI feat, a General
// feat (Grappler), an Origin feat (Alert, Magic Initiate, Savage Attacker, Skilled — "another feat for which you
// qualify"), or a Fighting Style feat for a class with the Fighting Style feature. Also the level's own gains (Weapon
// Mastery, cantrips, prepared spells, Wild Shape forms, Slow Fall, the scaling columns) and what may be replaced on
// gaining a level (the Fighter's Fighting Style, a cantrip, a Metamagic option, an invocation).
//   LLM_STUB=1 npx vitest run src/combat/classes/level4.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, Picks, PickSection } from 'shared';
import {
  ALL_SOURCES, ChainMail, applyLevelUp, calcACBreakdown, fightingStyles, hasOriginFeat, levelUpComplete, levelUpHitPoints, levelUpSections,
  learnableWildShapeForms, magicInitiateKeyForSpell, resourceMax, spellSlotTable,
} from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { applyElevationChange } from '@/combat/runtime/movement.ts';
import { registerPassiveFightingStyleHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { SLUG, aria, bootFixture, bow, check, fight, idOf, plainSwing, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const stats = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 };
/** Each class's own cantrip, for the classes that know one at 3. */
const CANTRIP: Record<string, string> = { Bard: 'Vicious Mockery', Cleric: 'Sacred Flame', Druid: 'Produce Flame', Sorcerer: 'Fire Bolt', Warlock: 'Eldritch Blast', Wizard: 'Fire Bolt' };
/** A level-3 character of `cls` about to take level 4. */
const at3 = (cls: string, extra: Partial<Character> = {}): Character => ({
  id: 'c', name: 'Tess', species: 'Elf', background: 'Wayfarer', class: cls, level: 3, classes: [{ class: cls, level: 3 }], stats, proficiencyBonus: 2,
  skillProficiencies: ['Arcana', 'History'], spells: CANTRIP[cls] ? [CANTRIP[cls]!] : [], spellSources: CANTRIP[cls] ? { [CANTRIP[cls]!]: cls } : {}, spellbook: cls === 'Wizard' ? ['Shield'] : [],
  featureChoices: {}, inventory: [], equipment: {}, ...extra,
}) as unknown as Character;
const ctxOf = (c: Character, className = c.class) => ({ character: c, classes: c.classes!, className, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES });
const sectionsOf = (c: Character, picks: Picks = {}) => levelUpSections(ctxOf(c), picks);
const byId = (secs: PickSection[], id: string) => secs.find(s => s.id === id);
const names = (s: PickSection | undefined) => (s?.options ?? []).map(o => o.name);
const at4 = (c: Character): Character => ({ ...c, level: 4, classes: c.classes!.map(x => ({ ...x, level: x.level + 1 })) });
const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];

describe('Level 4', () => {
  beforeAll(async () => { await bootFixture('level4'); });
  afterAll(shutdownFixture);

  // ── Ability Score Improvement (every class) ──
  check('ASI: every class at 4 offers the ASI feat, Grappler, the SRD Origin feats; Fighting Style feats only with the Fighting Style feature', async () => {
    for (const cls of CLASSES) {
      const feat = byId(sectionsOf(at3(cls)), 'feat');
      assert.ok(feat, `${cls}: a feat pick`);
      for (const n of ['Ability Score Improvement', 'Grappler', 'Alert', 'Savage Attacker', 'Skilled', 'Magic Initiate (Wizard)']) assert.ok(names(feat).includes(n), `${cls}: ${n}`);
      assert.ok(!names(feat).includes('Boon of Combat Prowess'), `${cls}: no Epic Boon`);
    }
    // A Fighter with Archery, a Paladin and Ranger with a style: the other styles; a Barbarian: none.
    assert.ok(names(byId(sectionsOf(at3('Fighter', { fightingStyle: 'Archery' })), 'feat')).includes('Defense'));
    assert.ok(!names(byId(sectionsOf(at3('Fighter', { fightingStyle: 'Archery' })), 'feat')).includes('Archery'), 'not the one held');
    assert.ok(names(byId(sectionsOf(at3('Paladin', { featureChoices: { 'Fighting Style (Paladin)': ['Defense'] } })), 'feat')).includes('Archery'));
    assert.ok(!names(byId(sectionsOf(at3('Barbarian')), 'feat')).includes('Defense'), 'no Fighting Style feature');
  });

  check('ASI: +2 to one score or +1 to two, capped at 20; Grappler needs Str or Dex 13 and gives +1 to one of them', async () => {
    const c = at3('Rogue', { stats: { ...stats, dex: 19 } });
    const out = applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['dex', 'dex'] });
    assert.strictEqual(out.stats.dex, 20, '19 + 2 stops at 20');
    assert.deepStrictEqual(applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['con', 'wis'] }).stats, { ...c.stats, con: 15, wis: 15 });
    const g = byId(sectionsOf(c, { feat: ['Grappler'] }), 'abilities')!;
    assert.deepStrictEqual(names(g), ['str', 'dex']);
    assert.strictEqual(g.count, 1);
    const weak = at3('Wizard', { stats: { ...stats, str: 10, dex: 12 } });
    assert.ok(!names(byId(sectionsOf(weak), 'feat')).includes('Grappler'), 'Str 10, Dex 12');
    assert.deepStrictEqual(applyLevelUp(ctxOf(c), { feat: ['Grappler'], abilities: ['str'] }).feats, ['Grappler']);
  });

  check('ASI: a Con increase raises HP for the levels already had (+1 each); Tough taken now adds 2 per level, all four', async () => {
    const c = at3('Fighter', { stats: { ...stats, con: 15 } }); // +2
    const after = { ...at4(c), ...applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['con', 'str'] }) };
    assert.strictEqual(after.stats.con, 16);
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, after).gain, 6 + 3 + 3, 'd10 average 6 + new Con 3, and +1 for each of levels 1-3');
    const plain = { ...at4(c), ...applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['str', 'str'] }) };
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, plain).gain, 6 + 2, 'no Con change: nothing more');
    const tough = { ...at4(c), ...applyLevelUp(ctxOf(c), { feat: ['Tough'] }) };
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, tough).gain, 6 + 2 + 2 * 4, 'Tough: 2 × character level 4');
    const toughAlready = { ...c, background: 'Farmer' } as Character; // the Farmer's Origin feat is Tough
    assert.ok(hasOriginFeat(toughAlready, 'Tough'));
    assert.ok(!names(byId(sectionsOf(toughAlready), 'feat')).includes('Tough'), 'not offered twice');
  });

  // ── Origin feats at an ASI ──
  check('Origin feat: Skilled asks for three skills or tools she lacks, and records them; repeatable; Alert counts once taken', async () => {
    const c = at3('Rogue', { toolProficiencies: ["Thieves' Tools"] });
    const secs = sectionsOf(c, { feat: ['Skilled'] });
    const picks = byId(secs, 'featPicks')!;
    assert.strictEqual(picks.count, 3);
    assert.ok(names(picks).includes('Athletics') && names(picks).includes("Smith's Tools"));
    assert.ok(!names(picks).includes('Arcana') && !names(picks).includes('Stealth') && !names(picks).includes("Thieves' Tools"), 'not ones she has (Stealth: the Wayfarer background)');
    assert.ok(!byId(secs, 'abilities'), 'an Origin feat has no ability increase');
    const out = applyLevelUp(ctxOf(c), { feat: ['Skilled'], featPicks: ['Athletics', 'Perception', "Smith's Tools"] });
    assert.deepStrictEqual(out.skillProficiencies, ['Arcana', 'History', 'Athletics', 'Perception']);
    assert.deepStrictEqual(out.toolProficiencies, ["Thieves' Tools", "Smith's Tools"]);
    assert.ok(names(byId(sectionsOf({ ...c, feats: ['Skilled'] } as Character), 'feat')).includes('Skilled'), 'Skilled repeats');
    const alert = { ...c, ...applyLevelUp(ctxOf(c), { feat: ['Alert'] }) } as Character;
    assert.ok(hasOriginFeat(alert, 'Alert'), 'the engine sees it');
    assert.ok(!names(byId(sectionsOf(alert), 'feat')).includes('Alert'), 'not again');
  });

  check('Origin feat: Magic Initiate (Wizard) at 4 — two Wizard cantrips and a level-1 Wizard spell, under the feat, with its free cast', async () => {
    const c = at3('Rogue'); // a non-caster: just the feat's sections
    const secs = sectionsOf(c, { feat: ['Magic Initiate (Wizard)'] });
    const [cantrips, spell] = [byId(secs, 'featSpells:cantrips')!, byId(secs, 'featSpells:spells')!];
    assert.deepStrictEqual([cantrips.count, spell.count], [2, 1]);
    assert.ok(names(cantrips).includes('Fire Bolt') && !names(cantrips).includes('Sacred Flame'), 'Wizard list');
    assert.ok(names(spell).includes('Magic Missile') && !names(spell).includes('Cure Wounds'));
    const picks = { feat: ['Magic Initiate (Wizard)'], 'featSpells:cantrips': ['Fire Bolt', 'Mage Hand'], 'featSpells:spells': ['Magic Missile'] };
    assert.ok(levelUpComplete(sectionsOf(c, picks), picks));
    const after = { ...c, ...applyLevelUp(ctxOf(c), picks) } as Character;
    assert.deepStrictEqual(after.spells, ['Fire Bolt', 'Mage Hand', 'Magic Missile']);
    assert.strictEqual(after.spellSources?.['Magic Missile'], 'Magic Initiate (Wizard)');
    assert.strictEqual(magicInitiateKeyForSpell(after, 'Magic Missile'), 'magicInitiateWizardSpell');
    assert.strictEqual(resourceMax(after, 'magicInitiateWizardSpell'), 1, 'once per Long Rest, no slot');
  });

  check('Fighting Style feat at 4: Defense taken as a feat gives +1 AC in armor; Archery as a feat is +2 to hit in a real shot', async () => {
    const c = at3('Ranger', { featureChoices: { 'Fighting Style (Ranger)': ['Archery'] } });
    const after = { ...c, ...applyLevelUp(ctxOf(c), { feat: ['Defense'] }) } as Character;
    assert.deepStrictEqual(fightingStyles(after), ['Archery', 'Defense']);
    const chain = new ChainMail({ id: 'chain' });
    assert.strictEqual(calcACBreakdown({ ...after, inventory: [chain], equipment: { body: 'chain' } } as unknown as Character).total, 16 + 1);

    const arrows = { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' };
    await updateCharacter(SLUG, ARIA, x => ({
      ...x, class: 'Fighter', level: 4, classes: [{ class: 'Fighter', level: 4 }], fightingStyle: 'Defense', feats: ['Archery'], featureChoices: {},
      stats: { ...x.stats, dex: 16 }, conditions: [], inventory: [sword, bow, arrows] as never, equipment: { mainHand: 'longsword' },
    } as Character));
    const f = fight({ z1: { gx: 8, gy: 5 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    const shot = await withDice(0.5, () => plainSwing('z1', bow));
    assert.ok(shot.breakdown.modifiers.some(m => m.label === 'Archery' && m.value === 2), JSON.stringify(shot.breakdown.modifiers));
    f.teardown();
    // And its combat hook (Defense's live +1) is registered from any source.
    const engine = getStateEngine(SLUG);
    registerPassiveFightingStyleHooks(engine, 'probe', { ...after } as Character);
    assert.ok(engine.hooksFrom('probe', 'Fighting Style: Defense').length > 0, 'Defense hook from the feat');
    engine.unregisterByOwner('probe');
  });

  // ── Barbarian 4 ──
  check('Barbarian 4: one more Weapon Mastery (3); Rage 3 uses, +2 damage', async () => {
    const c = at3('Barbarian', { featureChoices: { 'Weapon Mastery': ['Greataxe', 'Handaxe'] } });
    const wm = byId(sectionsOf(c), 'option:Weapon Mastery')!;
    assert.strictEqual(wm.count, 1);
    assert.ok(!names(wm).includes('Greataxe'), 'not one already mastered');
    assert.strictEqual(resourceMax(at4(c), 'rage'), 3);
  });

  // ── Bard 4 ──
  check('Bard 4: a cantrip (3) and a prepared spell (7); may replace a cantrip; Bardic Inspiration = Cha', async () => {
    const c = at3('Bard');
    const secs = sectionsOf(c);
    assert.strictEqual(byId(secs, 'cantrips')?.count, 1);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.deepStrictEqual(names(byId(secs, 'replace:cantrip')), ['Vicious Mockery']);
    assert.strictEqual(resourceMax(at4(c), 'bardicInspiration'), 2);
  });

  // ── Cleric 4 ──
  check('Cleric 4: a cantrip (4) and a prepared spell (7); may replace a cantrip; Channel Divinity 2', async () => {
    const c = at3('Cleric');
    const secs = sectionsOf(c);
    assert.strictEqual(byId(secs, 'cantrips')?.count, 1);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.ok(byId(secs, 'replace:cantrip'));
    assert.strictEqual(resourceMax(at4(c), 'channelDivinityCleric'), 2);
  });

  check('Cantrip replacement: the old one goes (spell and source), the new one comes in under the class; Wizard swaps on a rest instead', async () => {
    const c = at3('Cleric');
    const secs = sectionsOf(c, { 'replace:cantrip': ['Sacred Flame'] });
    const into = byId(secs, 'replaceWith:cantrip')!;
    assert.ok(names(into).includes('Toll the Dead') && !names(into).includes('Sacred Flame') && !names(into).includes('Fire Bolt'), 'another Cleric cantrip');
    const base = { feat: ['Ability Score Improvement'], abilities: ['wis', 'wis'], cantrips: ['Guidance'], spells: ['Bless'], 'replace:cantrip': ['Sacred Flame'] };
    assert.ok(!levelUpComplete(secs, base), 'the replacement is required once one is dropped');
    const out = applyLevelUp(ctxOf(c), { ...base, 'replaceWith:cantrip': ['Toll the Dead'] });
    assert.ok(!out.spells?.includes('Sacred Flame') && out.spells?.includes('Toll the Dead') && out.spells?.includes('Guidance'));
    assert.strictEqual(out.spellSources?.['Toll the Dead'], 'Cleric');
    assert.ok(!('Sacred Flame' in (out.spellSources ?? {})));
    assert.ok(!byId(sectionsOf(at3('Wizard')), 'replace:cantrip'), 'Wizard: Long Rest (restChoices)');
    assert.ok(!byId(sectionsOf(at3('Paladin')), 'replace:cantrip'));
  });

  // ── Druid 4 ──
  check('Druid 4: two more Wild Shape forms (six), CR 1/2 now in reach, no fliers; a cantrip; Wild Shape uses 2', async () => {
    const known = ['Cat', 'Wolf', 'Rat', 'Riding Horse'];
    const c = at3('Druid', { featureChoices: { 'Wild Shape': known } });
    const forms = byId(sectionsOf(c), 'option:Wild Shape')!;
    assert.strictEqual(forms.count, 2);
    assert.ok(names(forms).some(n => /Crocodile|Black Bear|Warhorse|Ape/.test(n)), `CR 1/2: ${names(forms).join(', ')}`);
    assert.ok(!names(forms).some(n => known.includes(n)), 'not ones known');
    assert.ok(!learnableWildShapeForms(c).some(f => f.cr === 0.5), 'Druid 3: CR 1/4 at most');
    const after = { ...at4(c), ...applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['wis', 'wis'], cantrips: ['Guidance'], spells: ['Entangle'], 'option:Wild Shape': names(forms).slice(0, 2) }) } as Character;
    assert.strictEqual(after.featureChoices?.['Wild Shape']?.length, 6);
    assert.strictEqual(byId(sectionsOf(at3('Druid')), 'cantrips')?.count, 1);
    assert.strictEqual(resourceMax(at4(c), 'wildShape'), 2);
  });

  // ── Fighter 4 ──
  check('Fighter 4: one more Weapon Mastery (4); Second Wind 3 uses; may replace her Fighting Style with one she lacks', async () => {
    const c = at3('Fighter', { fightingStyle: 'Archery', feats: [], featureChoices: { 'Weapon Mastery': ['Longsword', 'Longbow', 'Dagger'] } });
    const secs = sectionsOf(c, { 'replace:Fighting Style': ['Archery'] });
    assert.strictEqual(byId(secs, 'option:Weapon Mastery')?.count, 1);
    assert.strictEqual(resourceMax(at4(c), 'secondWind'), 3);
    assert.deepStrictEqual(names(byId(secs, 'replace:Fighting Style')), ['Archery']);
    const into = byId(secs, 'replaceWith:Fighting Style')!;
    assert.ok(names(into).includes('Defense') && !names(into).includes('Archery'));
    const out = applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['dex', 'dex'], 'option:Weapon Mastery': ['Handaxe'], 'replace:Fighting Style': ['Archery'], 'replaceWith:Fighting Style': ['Defense'] });
    assert.strictEqual(out.fightingStyle, 'Defense');
    assert.deepStrictEqual(fightingStyles({ ...c, ...out } as Character), ['Defense']);
    // Multiclassed in: the Fighter's style under its key; another class's style stays.
    const multi = at3('Paladin', { classes: [{ class: 'Paladin', level: 2 }, { class: 'Fighter', level: 1 }], fightingStyle: 'Defense', featureChoices: { 'Fighting Style (Paladin)': ['Defense'], 'Fighting Style': ['Archery'] } });
    const swap = applyLevelUp(ctxOf(multi, 'Fighter'), { 'replace:Fighting Style': ['Archery'], 'replaceWith:Fighting Style': ['Great Weapon Fighting'] });
    assert.deepStrictEqual(swap.featureChoices?.['Fighting Style'], ['Great Weapon Fighting']);
    assert.strictEqual(swap.fightingStyle, 'Defense', 'the Paladin style untouched');
    assert.ok(!byId(sectionsOf(multi), 'replace:Fighting Style'), 'not on a Paladin level');
  });

  // ── Monk 4 ──
  check('Monk 4: Focus 4; Slow Fall — a Reaction on her own fall takes 5 × Monk level (20) off the damage', async () => {
    assert.strictEqual(resourceMax(at4(at3('Monk')), 'focusPoints'), 4);
    const asMonk = (level: number) => updateCharacter(SLUG, ARIA, x => ({
      ...x, class: 'Monk', level, classes: [{ class: 'Monk', level }], feats: [], fightingStyle: undefined, spells: [], conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, inventory: [] as never, equipment: {},
    } as unknown as Character));
    const offers: { options: { spellName: string; kind: string; attackTotal?: number }[] }[] = [];
    const answer = (key: string | null) => {
      const fn = (o: { requestId: string; options: { spellName: string; kind: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: key }); };
      aria.on('combat:reaction:offer', fn);
      return () => aria.off('combat:reaction:offer', fn);
    };
    const fall = async (key: string | null) => {
      const f = fight({ z1: { gx: 10, gy: 2 } });
      const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
      f.aria.elevationFt = 60;
      offers.length = 0;
      const stop = answer(key);
      await withDice(0.99, () => applyElevationChange(SLUG, ARIA, 0)); // 6d6, every die a 6 = 36
      await sleep(300);
      stop();
      const r = { hp: f.aria.currentHp, reaction: f.aria.hasResource('reaction') };
      f.teardown();
      return r;
    };
    await asMonk(4);
    let r = await fall('Slow Fall');
    assert.strictEqual(offers[0]?.options.find(o => o.kind === 'slowFall')?.attackTotal, 20);
    assert.strictEqual(r.hp, 40 - (36 - 20), '36 − 20');
    assert.strictEqual(r.reaction, false, 'the Reaction spent');
    r = await fall(null);
    assert.strictEqual(r.hp, 40 - 36, 'declined: the full fall');
    assert.strictEqual(r.reaction, true);
    await asMonk(3);
    r = await fall('Slow Fall');
    assert.ok(!offers.some(o => o.options.some(x => x.kind === 'slowFall')), 'Monk 3: no Slow Fall');
    assert.strictEqual(r.hp, 40 - 36);
  });

  // ── Paladin 4 ──
  check('Paladin 4: a prepared spell (5); 3 level-1 slots, still none of level 2; Lay on Hands 20; no Fighting Style swap', async () => {
    const c = at3('Paladin', { featureChoices: { 'Fighting Style (Paladin)': ['Defense'] } });
    const secs = sectionsOf(c);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.ok(!byId(secs, 'cantrips') && !secs.some(s => s.id.startsWith('replace')));
    assert.deepStrictEqual(spellSlotTable(at4(c)).slots.slice(0, 2), [3, 0]);
    assert.strictEqual(resourceMax(at4(c), 'layOnHands'), 20);
  });

  // ── Ranger 4 ──
  check('Ranger 4: a prepared spell (5); Favored Enemy 2; no Fighting Style swap', async () => {
    const c = at3('Ranger', { featureChoices: { 'Fighting Style (Ranger)': ['Archery'] } });
    const secs = sectionsOf(c);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.ok(!secs.some(s => s.id.startsWith('replace')));
    assert.strictEqual(resourceMax(at4(c), 'favoredEnemy'), 2);
  });

  // ── Rogue 4 ──
  check('Rogue 4: just the Ability Score Improvement', async () => {
    assert.deepStrictEqual(sectionsOf(at3('Rogue')).map(s => s.id), ['feat']);
  });

  // ── Sorcerer 4 ──
  check('Sorcerer 4: a cantrip (5) and a spell (7); Sorcery Points 4; may replace a Metamagic option with one she lacks', async () => {
    const c = at3('Sorcerer', { featureChoices: { Metamagic: ['Quickened Spell', 'Twinned Spell'] } });
    const secs = sectionsOf(c, { 'replace:Metamagic': ['Twinned Spell'] });
    assert.strictEqual(byId(secs, 'cantrips')?.count, 1);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.strictEqual(resourceMax(at4(c), 'sorceryPoints'), 4);
    assert.deepStrictEqual(names(byId(secs, 'replace:Metamagic')).sort(), ['Quickened Spell', 'Twinned Spell']);
    const into = byId(secs, 'replaceWith:Metamagic')!;
    assert.ok(names(into).includes('Careful Spell') && !names(into).includes('Quickened Spell') && !names(into).includes('Twinned Spell'));
    const out = applyLevelUp(ctxOf(c), { 'replace:Metamagic': ['Twinned Spell'], 'replaceWith:Metamagic': ['Careful Spell'] });
    assert.deepStrictEqual(out.featureChoices?.['Metamagic'], ['Quickened Spell', 'Careful Spell']);
    assert.ok(byId(secs, 'replace:cantrip'), 'and a cantrip');
    // Sorcerer 10 gains two Metamagic options too: one picked there isn't also the replacement.
    const s9 = at3('Sorcerer', { level: 9, classes: [{ class: 'Sorcerer', level: 9 }], featureChoices: { Metamagic: ['Quickened Spell', 'Twinned Spell'] } });
    assert.ok(!names(byId(sectionsOf(s9, { 'option:Metamagic': ['Careful Spell'], 'replace:Metamagic': ['Twinned Spell'] }), 'replaceWith:Metamagic')).includes('Careful Spell'));
  });

  // ── Warlock 4 ──
  check('Warlock 4: a cantrip (3), a spell (5), no new invocation; may replace one (not a prerequisite of another); a dropped one takes its spell', async () => {
    const c = at3('Warlock', { invocations: ['Armor of Shadows', 'Eldritch Mind', 'Pact of the Blade', 'Eldritch Smite'], spells: ['Eldritch Blast', 'Mage Armor'], spellSources: { 'Eldritch Blast': 'Warlock', 'Mage Armor': 'Armor of Shadows' } });
    const secs = sectionsOf(c);
    assert.strictEqual(byId(secs, 'cantrips')?.count, 1);
    assert.strictEqual(byId(secs, 'spells')?.count, 1);
    assert.ok(!byId(secs, 'invocations'), 'Warlock 4 has 3, same as 3');
    const rep = names(byId(secs, 'replace:invocation'));
    assert.ok(rep.includes('Armor of Shadows') && !rep.includes('Pact of the Blade'), 'Eldritch Smite needs Pact of the Blade');
    const picked = sectionsOf(c, { 'replace:invocation': ['Armor of Shadows'] });
    const inv = byId(picked, 'invocations')!;
    assert.strictEqual(inv.count, 1);
    assert.ok(!names(inv).includes('Armor of Shadows'), 'something else');
    const out = applyLevelUp(ctxOf(c), { 'replace:invocation': ['Armor of Shadows'], invocations: ["Devil's Sight"] });
    assert.deepStrictEqual(out.invocations, ['Eldritch Mind', 'Pact of the Blade', 'Eldritch Smite', "Devil's Sight"]);
    assert.ok(!out.spells?.includes('Mage Armor') && !('Mage Armor' in (out.spellSources ?? {})), 'Mage Armor goes with it');
  });

  // ── Wizard 4 ──
  check('Wizard 4: a cantrip (4), two spells into the book, one more prepared (7); no level-up cantrip swap', async () => {
    const secs = sectionsOf(at3('Wizard'));
    assert.strictEqual(byId(secs, 'cantrips')?.count, 1);
    assert.strictEqual(byId(secs, 'spells')?.count, 2);
    assert.strictEqual(byId(secs, 'prepare')?.count, 1);
    assert.deepStrictEqual(spellSlotTable(at4(at3('Wizard'))).slots.slice(0, 3), [4, 3, 0]);
    assert.ok(!secs.some(s => s.id.startsWith('replace')));
  });
});
