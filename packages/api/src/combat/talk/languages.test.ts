// Languages (shared rules/languages.ts, speech.ts, npcLanguages.ts): who knows what, and NPC words reaching each player
// as they understand them — live, in history, and in the narrator's note. On the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/talk/languages.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, ChatPayload } from 'shared';
import { applyLevelUp, characterLanguages, creationLanguages, defaultLanguages, knowsCommon, levelUpSections, scramble, sharedLanguage, ALL_SOURCES } from 'shared';
import { getCharacter, readEntityMeta, updateCharacter, updateEntityMeta, writeEntityPart } from '@/storage.ts';
import { groupLanguageNote, historyAsHeard, sendSpeech, speechFor } from '@/speech.ts';
import { npcLanguages } from '@/npcLanguages.ts';
import { ensureNpc, markSpeaksCommon } from '@/session-processor/npcMemory.ts';
import { withLanguages } from '@/session-processor/prompts.ts';
import { io } from '@/state.ts';
import { SLUG, aria, bootFixture, check, idOf, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const LINE = 'The elf frowns. "The bridge is out, turn back," she says, pointing north.';
const char = async () => (await getCharacter(SLUG, ARIA))!;
const knowing = (languages: string[] | undefined) => updateCharacter(SLUG, ARIA, c => ({ ...c, class: 'Wizard', classes: [{ class: 'Wizard', level: 5 }], languages } as Character));
const npc = async (name: string, languages: string[]) => {
  const slug = name.toLowerCase().replace(/\s+/g, '-');
  await writeEntityPart(SLUG, 'npc', slug, 'profile', `# ${name}\n`);
  await updateEntityMeta(SLUG, 'npc', slug, m => { m.languages = languages; });
};

describe('Languages', () => {
  beforeAll(async () => { await bootFixture('languages'); });
  afterAll(shutdownFixture);

  check('rules: Common + picks + class grants; creation keeps Common and two Standard; the Common checklist; defaults by people and type', async () => {
    assert.deepStrictEqual(characterLanguages({ class: 'Rogue', level: 1, classes: [{ class: 'Rogue', level: 1 }], languages: ['Common', 'Elvish'] }), ['Common', 'Elvish', "Thieves' Cant"]);
    assert.deepStrictEqual(characterLanguages({ class: 'Fighter', level: 3, classes: [{ class: 'Fighter', level: 2 }, { class: 'Druid', level: 1 }] }), ['Common', 'Druidic'], 'a multiclass Druid has Druidic');
    assert.deepStrictEqual(creationLanguages(['Elvish', 'Elvish', 'Abyssal', 'Dwarvish', 'Orc', 7]), ['Common', 'Elvish', 'Dwarvish'], 'no rare, no repeats, two at most');
    assert.ok(knowsCommon({ speaks: true, dealsWithOthers: true }));
    assert.ok(knowsCommon({ speaks: true, raisedWithCommon: true }));
    assert.ok(!knowsCommon({ speaks: true, raisedWithCommon: true, cutOff: true }), 'raised with it, then cut off');
    assert.ok(!knowsCommon({ speaks: false, dealsWithOthers: true }));
    assert.deepStrictEqual(defaultLanguages({ species: 'Dwarf' }), ['Common', 'Dwarvish']);
    assert.deepStrictEqual(defaultLanguages({ creatureType: 'Fey', int: 12 }), ['Sylvan']);
    assert.deepStrictEqual(defaultLanguages({ creatureType: 'Fey', int: 10, templateKey: 'Fey/Small/goblin-archer' }), ['Common', 'Goblin'], 'a Fey goblin speaks Common and Goblin (2024 MM), not Sylvan');
    assert.deepStrictEqual(defaultLanguages({ creatureType: 'Humanoid', int: 3 }), [], 'too dull to talk');
    assert.strictEqual(sharedLanguage(['Elvish', 'Common'], ['Common', 'Elvish']), 'Common', 'Common first when both know it');
    assert.strictEqual(sharedLanguage(['Goblin'], ['Common']), undefined);
  });

  check('scramble: a letter cipher per language — same words, same letters; case, lengths and punctuation kept; plain ASCII', async () => {
    const a = scramble('"Turn back, now!"', 'Elvish');
    assert.strictEqual(a, scramble('"Turn back, now!"', 'Elvish'));
    assert.match(a, /^"[A-Z][a-z]{3} [a-z]{4}, [a-z]{3}!"$/, 'plain letters any font shows, case and punctuation kept');
    assert.ok(![...'"Turn back, now!"'.matchAll(/[a-z]/gi)].some(m => a[m.index!]!.toLowerCase() === m[0].toLowerCase()), 'no letter left as itself');
    assert.notStrictEqual(a, scramble('"Turn back, now!"', 'Dwarvish'));
    const vowel = (c: string) => 'aeiou'.includes(c.toLowerCase());
    assert.ok([...'Turn back now'].every((c, i) => vowel(c) === vowel(scramble('Turn back now', 'Draconic')[i]!)), 'vowels stay vowels: it reads as words');
    assert.strictEqual(scramble('back', 'Infernal').length, 4);
  });

  check('one listener: a shared tongue comes plain with its name (none for Common); none shared — only the quoted words are foreign', async () => {
    const elvish = { ...(await char()), languages: ['Common', 'Elvish'] };
    const plain = { ...(await char()), languages: ['Common'] };
    assert.deepStrictEqual(speechFor(LINE, ['Elvish'], elvish), { text: LINE, language: 'Elvish' });
    assert.deepStrictEqual(speechFor(LINE, ['Elvish', 'Common'], elvish), { text: LINE }, 'both know Common: no heading');
    const foreign = speechFor(LINE, ['Elvish'], plain);
    assert.strictEqual(foreign.language, undefined, 'no heading when you don\'t understand');
    assert.strictEqual(foreign.text.replace(/"[^"]*"/, 'Q'), LINE.replace(/"[^"]*"/, 'Q'), 'the narration around the quote is untouched');
    assert.ok(!foreign.text.includes('bridge'), 'the words are foreign');
  });

  check('live: a speaker\'s line is sent to each connected listener as they understand it', async () => {
    await npc('Ilsevel', ['Elvish']);
    await knowing(['Common']);
    const views: { text: string; language?: string }[] = [];
    await sendSpeech(SLUG, null, 'Ilsevel', LINE, io.to('nobody'), (_to, view) => views.push(view));
    assert.strictEqual(views.length, 1, 'Aria is the one connected');
    assert.ok(!views[0]!.text.includes('bridge') && !views[0]!.language);
    await knowing(['Common', 'Elvish']);
    views.length = 0;
    await sendSpeech(SLUG, null, 'Ilsevel', LINE, io.to('nobody'), (_to, view) => views.push(view));
    assert.deepStrictEqual(views, [{ text: LINE, language: 'Elvish' }]);
    views.length = 0;
    await sendSpeech(SLUG, null, undefined, LINE, io.to('nobody'), (_to, view) => views.push(view));
    assert.deepStrictEqual(views, [{ text: LINE }], 'no speaker: the narration, unchanged');
  });

  check('history: the stored line is plain; each player gets it as they hear it, and learning the tongue reveals it', async () => {
    await npc('Ilsevel', ['Elvish']);
    const log: ChatPayload[] = [{ text: LINE, senderName: 'Ilsevel (Virtual DM)', timestamp: 1, speaker: 'Ilsevel' }, { text: 'The wind picks up.', senderName: 'Virtual DM', timestamp: 2 }];
    await knowing(['Common']);
    let heard = await historyAsHeard(SLUG, await char(), log);
    assert.ok(!heard[0]!.text.includes('bridge') && heard[1]!.text === 'The wind picks up.');
    await knowing(['Common', 'Elvish']);
    heard = await historyAsHeard(SLUG, await char(), log);
    assert.deepStrictEqual([heard[0]!.text, heard[0]!.language], [LINE, 'Elvish']);
  });

  check('NPC languages are decided once and kept; a failed decision isn\'t saved, and falls back to Common', async () => {
    await npc('Brannoc', ['Dwarvish', 'Common']);
    assert.deepStrictEqual(await npcLanguages(SLUG, 'Brannoc'), ['Dwarvish', 'Common'], 'read back, no call');
    await writeEntityPart(SLUG, 'npc', 'nameless-stranger', 'profile', '# Nameless Stranger\n');
    assert.deepStrictEqual(await npcLanguages(SLUG, 'Nameless Stranger'), ['Common'], 'the stub model gives no answer: Common');
    assert.strictEqual((await readEntityMeta(SLUG, 'npc', 'nameless-stranger')).languages, undefined, 'not saved — the next need tries again');
  });

  check('a file made in play, mid-talk, keeps Common even when its languages are decided without it; one made before play keeps its own', async () => {
    await npc('Vharrow', ['Draconic']);
    assert.deepStrictEqual(await npcLanguages(SLUG, 'Vharrow'), ['Draconic'], 'generated before play: its own tongue');
    await markSpeaksCommon(SLUG, 'vharrow');
    assert.deepStrictEqual(await npcLanguages(SLUG, 'Vharrow'), ['Common', 'Draconic'], 'filed in play (firstMeeting / ensureNpc): Common too');
    await ensureNpc(SLUG, 'The Ferry Hand');
    assert.strictEqual((await readEntityMeta(SLUG, 'npc', 'the-ferry-hand')).speaksCommon, true, 'a stub made in play is flagged');
  });

  check('the narrator is told when nobody in the group shares a tongue with the one they\'re talking to — and only then; the note goes last', async () => {
    await npc('Grezz', ['Goblin']);
    await npc('Ilsevel', ['Elvish', 'Common']);
    await knowing(['Common']);
    assert.match((await groupLanguageNote(SLUG, 'Grezz', ['Aria'])) ?? '', /Grezz speaks only Goblin — no one here shares a language with them/);
    assert.strictEqual(await groupLanguageNote(SLUG, 'Ilsevel', ['Aria']), undefined);
    const prompt = withLanguages('RULES\n\n## This turn\nsomething', 'Grezz speaks only Goblin.');
    assert.ok(prompt.endsWith('## Languages\nGrezz speaks only Goblin.'));
    assert.strictEqual(withLanguages('RULES', undefined), 'RULES');
  });

  check('Deft Explorer (Ranger 2) picks two languages it doesn\'t know; level-up stores them', async () => {
    const r: Character = { ...(await char()), class: 'Ranger', level: 1, classes: [{ class: 'Ranger', level: 1 }], languages: ['Common', 'Elvish', 'Orc'], skillProficiencies: ['Survival'] };
    const ctx = { character: r, classes: r.classes!, className: 'Ranger', allSpells: [], enabledSources: ALL_SOURCES };
    const s = levelUpSections(ctx, {}).find(x => x.id.startsWith('language:'))!;
    assert.strictEqual(s.count, 2);
    assert.ok(!s.options.some(o => ['Common', 'Elvish', 'Orc'].includes(o.name)) && s.options.some(o => o.name === 'Sylvan'), 'rare ones too');
    const patch = applyLevelUp(ctx, { [s.id]: ['Sylvan', 'Giant'] });
    assert.deepStrictEqual(patch.languages, ['Common', 'Elvish', 'Orc', 'Sylvan', 'Giant']);
  });

  check('a character made before languages picks its two once, on the sheet; a second pick is refused', async () => {
    await knowing(undefined);
    const blocked: string[] = [];
    const fn = ({ reason }: { reason: string }) => blocked.push(reason);
    aria.on('combat:attack:blocked', fn);
    aria.emit('character:languages:set', { characterId: ARIA, languages: ['Elvish', 'Abyssal'] });
    await sleep(500);
    assert.strictEqual((await char()).languages, undefined, 'a rare one doesn\'t count — two Standard are needed');
    aria.emit('character:languages:set', { characterId: ARIA, languages: ['Elvish', 'Dwarvish'] });
    await sleep(500);
    assert.deepStrictEqual((await char()).languages, ['Common', 'Elvish', 'Dwarvish']);
    aria.emit('character:languages:set', { characterId: ARIA, languages: ['Orc', 'Giant'] });
    await sleep(500);
    aria.off('combat:attack:blocked', fn);
    assert.deepStrictEqual((await char()).languages, ['Common', 'Elvish', 'Dwarvish']);
    assert.match(blocked.at(-1) ?? '', /already chosen/);
  });
});
