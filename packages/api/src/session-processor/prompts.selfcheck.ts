// Standalone check that each DM state gets only its own rules — `tsx src/session-processor/prompts.selfcheck.ts`
// from packages/api. Asserts which tag docs each open-world mode and dungeon state carries, that the
// fact-gated sections appear only when their fact is on, then prints each state's rules size.
import assert from 'node:assert';
import { buildDMSystemPrompt, buildDungeonNarrationPrompt, withGameResults, withTurnNote, NO_FACTS, type DmFacts, type DmMode } from './prompts.ts';
import { buildRecapPrompt, buildDungeonRecapPrompt, buildDungeonEpiloguePrompt, buildSplitBranchSummaryPrompt, buildArrivalOpeningPrompt, sealWhy, withoutNames } from './promptsDungeon.ts';

// The arrival names no one: a known person becomes what they are, any other titled name its title.
{
  const people = [{ name: 'Captain Edrin Pell', as: 'the captain of the watch' }, { name: 'Bera Noll', as: 'the export clerk' }];
  assert.strictEqual(withoutNames('Edrin Pell has forbidden anyone to leave.', people), 'The captain of the watch has forbidden anyone to leave.');
  assert.strictEqual(withoutNames('A guard says, "Pell shut it, and Lord Varn agrees."', people), 'A guard says, "The captain of the watch shut it, and the lord agrees."');
  assert.strictEqual(withoutNames('Captain Miro stands by the gate; Bera Noll waits.', people), 'The captain stands by the gate; the export clerk waits.');
  assert.strictEqual(withoutNames('The Pellucid Lake glitters. Fathers wait.', people), 'The Pellucid Lake glitters. Fathers wait.', 'only whole names');
}
// The arrival's seal: why, never when it lifts — in its own step and in the summaries' seal note alike.
{
  const reason = 'The reeve shut the gates until the bells are tuned.';
  const p = buildArrivalOpeningPrompt('W', `### Town\n## The town is sealed\n${reason}`, { town: 'T', heroes: [{ name: 'A' }], seal: reason });
  assert.ok(!p.includes('until the bells') && p.includes('The reeve shut the gates.'), 'the seal\'s end reaches the arrival nowhere');
}
assert.strictEqual(sealWhy('A demon was seen near the square, and no one is allowed out until the bell rings.'), 'A demon was seen near the square, and no one is allowed out.');
assert.strictEqual(sealWhy('The reeve shut the gates. The watch finishes at 08:00 tomorrow.'), 'The reeve shut the gates.');
assert.strictEqual(sealWhy('The gates are sealed by a ward, preventing departure until the echo passes.'), 'The gates are sealed by a ward.');
assert.strictEqual(sealWhy('The mayor locked the gates after a raid.'), 'The mayor locked the gates after a raid.');
assert.strictEqual(sealWhy('At 17:45, a guard saw a shape at the gate. The reeve shut it until the watch is done.'), 'A guard saw a shape at the gate. The reeve shut it.', 'a time it opens with: trimmed, the sentence kept');
import { LIGHTING, lightLeak } from '@/clearProse.ts';
import { notesLeak, withoutNotes } from './index.ts';
import { landingPrompt } from '@/combat/battlefield.ts';

const world = (mode: DmMode, facts: Partial<DmFacts> = {}) =>
  buildDMSystemPrompt('Castle Black', 'campaign', '', '', ['fantasy'], [], mode, { ...NO_FACTS, ...facts });
const dungeon = (over: Partial<Parameters<typeof buildDungeonNarrationPrompt>[0]> = {}) => buildDungeonNarrationPrompt({
  dungeonName: 'The Undercroft', dungeonQuests: [], characterNames: ['Vance'], characterSummaries: '', groundTruth: '',
  combatActive: false, hasLockedDoor: false, hasPickTools: false, someoneDied: false, ...over,
});
const has = (prompt: string, ...needles: string[]) => { for (const n of needles) assert(prompt.includes(n), `expected "${n}"`); };
const lacks = (prompt: string, ...needles: string[]) => { for (const n of needles) assert(!prompt.includes(n), `did not expect "${n}"`); };

// Exploration: builds scenes and moves the party; starts conversations, never the talk-only rules.
const explore = world('explore');
has(explore, '[[ITEM_REMOVE:', '[[CONVERSATION:ENTER|', '[[SCENE_BUILD:', '[[DUNGEON_GEN:', '[[LEAVE:', '[[TRAVEL:', '[[DUNGEON_EXIT]]', '[[RUMOR:', '[[PICKED_UP_', '[[QUEST_ADD:', '[[COMBAT_INIT:', '[[CLOCK:');
lacks(explore, '[[CONVERSATION:LEAVE]]', '[[NPC_REL:', '[[NPC_MET:', '[[PARTY_JOIN:', '[[MISSIVE_TAKE:', '[[REVIVIFY:', '[[ALLY_XP:', '[[NEMESIS_RETIRE:', 'NPCs have their own agenda');
has(world('explore', { townBoard: true }), '## Missive board', 'The game shows a player who reads the board', '[[MISSIVE_TAKE:');
lacks(world('explore', { townBoard: true }), '[[MISSIVE:');
has(explore, '## World events', '[[EVENT_ADD:', '[[EVENT_CANCEL:', '[[EVENT_LEARNED:');

// Conversation: memory, allies, rumours and missives; leaving the scene is one line each.
const talk = world('conversation', { conversationWith: 'Obed Marsh' });
has(talk, '**Only the poster deals.**', '[[ITEM_REMOVE:', 'The party is talking with Obed Marsh.', '[[CONVERSATION:LEAVE]]', '[[NPC_REL:', '## Joining the party', '[[RUMOR:', '[[MISSIVE_TAKE:', '[[QUEST_REWARD:', 'NPCs have their own agenda', '[[LEAVE:Town Name]]', '[[TRAVEL:Place Name]]', '[[DUNGEON_GEN:Location Name:genre]]', '[[PICKED_UP_', '[[CLOCK:');
lacks(talk, '[[PARTY_JOIN:', '[[CONVERSATION:ENTER|NPC Name]] in that response', '[[SCENE_BUILD:', '## Missive board', '[[MISSIVE:', '[[DUNGEON_EXIT]]', '## Dungeon generation tag', '[[NPC_MET:');

// Open-world combat: narrate the fight, roll and keep time — nothing else.
const fight = world('combat');
has(fight, 'never emit [[COMBAT_INIT]] now', '[[REQUEST_CHECK:', '[[CLOCK:', '[COMBAT END]');
lacks(fight, '[[ITEM_REMOVE:', '[[PICKED_UP_', '[[CURRENCY_ADD:', '[[QUEST_ADD:', '[[RUMOR:', '[[SCENE_BUILD:', '[[CONVERSATION:', '**4.5. STORY BEAT**', 'you MUST include [[COMBAT_INIT:');

// Fact-gated sections, in any mode.
for (const mode of ['explore', 'conversation', 'combat'] as const) {
  has(world(mode, { someoneDied: true }), '[[REVIVIFY:');
  has(world(mode, { hasAllies: true }), '[[ALLY_XP:');
  has(world(mode, { activeNemesis: true }), '[[NEMESIS_RETIRE:');
}

// The puzzle block is live state: it ends the prompt, and nothing before it changes when it comes or goes.
const plain = dungeon({ groundTruth: 'GT' }), puzzled = dungeon({ groundTruth: 'GT', puzzle: '\nPUZZLE BLOCK' });
assert(puzzled.endsWith('PUZZLE BLOCK') && puzzled.startsWith(plain), 'the puzzle block is appended last');

// Dungeon: a fight drops the exploring-only rules; doors and tools only when they exist.
has(dungeon(), '[[ITEM_REMOVE:', 'PICKED_UP_WEAPON', '[[QUEST_UPDATE:', '[[DUNGEON_EXIT]]', '## Unknown-lore questions');
lacks(dungeon(), '[[DOOR_UNLOCK:', '[[ITEM_USED:', '[[REVIVIFY:');
lacks(dungeon({ combatActive: true }), '[[ITEM_REMOVE:', 'PICKED_UP_WEAPON', '[[CURRENCY_ADD:', '[[QUEST_UPDATE:', '[[DUNGEON_EXIT]]', '## Unknown-lore questions');
has(dungeon({ hasLockedDoor: true, hasPickTools: true, someoneDied: true }), '[[DOOR_UNLOCK:', '[[ITEM_USED:', '[[REVIVIFY:');
// Conversations inside a dungeon: the tag to start one while exploring; while talking, the section that ends it — and
// never a join tag — joining is the recruiting rules' (recruit.ts).
has(dungeon(), '[[CONVERSATION:ENTER|');
has(dungeon({ conversationWith: "Miller's Daughter" }), '## Conversation', '[[CONVERSATION:LEAVE]]');
lacks(dungeon({ conversationWith: "Miller's Daughter" }), '[[CONVERSATION:ENTER|', '[[PARTY_JOIN:');
lacks(dungeon({ combatActive: true }), '[[CONVERSATION:');

// Two-pass results mode: the ability-check step and the dungeon's "Ability checks" point at the results, which
// close the prompt; every tag rule stays for what NPCs and the world do.
const results = ['moved what was in the Tack Locker into Vance\'s inventory'];
const openResults = withGameResults(explore, 'Vance', results);
has(openResults, '**4. GAME RESULTS**', '## Game results', "- moved what was in the Tack Locker into Vance's inventory.", '[[PICKED_UP_', '[[ITEM_REMOVE:', '[[COMBAT_INIT:');
lacks(openResults, '**4. ABILITY CHECK**');
const dungeonResults = withGameResults(dungeon(), 'Vance', results);
has(dungeonResults, '## Ability checks\nThe game has already carried out', '## Game results', 'PICKED_UP_WEAPON');
lacks(dungeonResults, 'MUST end in one of exactly three outcomes');

has(withTurnNote(explore, 'Ardin is reading the missive board.'), '## This turn\nArdin is reading the missive board.', '**4. ABILITY CHECK**');
has(explore, 'never ask for a roll in reply to a question');
for (const p of [explore, talk, fight, dungeon(), dungeon({ combatActive: true })]) has(p, 'Every reply has a body');

const all = [explore, talk, fight, dungeon(), dungeon({ combatActive: true }), openResults, dungeonResults];
for (const p of all) lacks(p, 'undefined', '${');

const tok = (s: string) => Math.round(s.length / 4);
console.log(`rules only, ~tokens: explore ${tok(explore)}, conversation ${tok(talk)}, combat ${tok(fight)}, dungeon ${tok(dungeon())}, dungeon combat ${tok(dungeon({ combatActive: true }))}`);
// The lore a dungeon was built from: exploring only, and absent without a lore file.
assert(dungeon({ worldLore: '- **Saint Alibaster**' }).includes("This place's lore") && !dungeon().includes("This place's lore") && !dungeon({ worldLore: 'x', combatActive: true }).includes("This place's lore"), 'lore section only with lore, never mid-fight');
// Prompt cache (providers reuse the longest shared prefix): two turns of one talk — the NPC's mood, a quest, the story's
// truths (adaptation rewrites them), the inventory and the floor plan all moved — share the rules and the lore file; only
// the per-turn tail differs. Walking into a talk keeps the lore file cached too: only the talk's rules on change.
const turn = (n: number, talk = true) => dungeon({
  ...(talk ? { conversationWith: 'Nell', conversationHostility: n, conversationFeelings: { Vance: 40 + n } } : {}),
  dungeonQuests: [{ id: 'q', name: 'Find Nell', description: 'Find her.', status: n ? 'open' : 'undiscovered', log: [], addedAt: '2026-10-18', questlineId: 'ql-q', goals: [] }],
  characterSummaries: `Vance: ${n} gold`, groundTruth: `Vance at ${n},${n}`, storyLore: `- the ledger is in ${n ? 'the crypt' : 'the chapel'}`,
  worldLore: 'Castle Black was raised by the first count.',
});
const sharedPrefix = (x: string, y: string) => { let i = 0; while (x[i] === y[i]) i++; return x.slice(0, i); };
const [a, b] = [turn(3), turn(0)];
const shared = sharedPrefix(a, b);
assert.ok(shared.includes('raised by the first count') && shared.includes('## Conversation\n'), 'the rules and the lore file are in the shared prefix');
assert.ok(a.indexOf('### What is true here') > a.indexOf('## Conversation\n') && a.indexOf('### What is true here') > a.indexOf('raised by the first count'), 'the story\'s truths are per-turn, after the rules and the lore file');
assert.ok(a.indexOf('of 20 —') > shared.length, 'so is the talk\'s mood');
assert.ok(sharedPrefix(turn(3, false), turn(3)).includes('raised by the first count'), 'entering a talk leaves the lore file cached');
assert.ok(dungeon().startsWith(dungeon({ dungeonName: 'Somewhere Else' }).slice(0, dungeon().indexOf('## This dungeon:'))), 'the rules are the same in every dungeon');

// Open world, same rule: the world knowledge (character sheets, entity notes — what changes turn to turn) closes the
// prompt, after every rule, so two turns with different notes share all the rules.
const openTurn = (notes: string, chars: string) => buildDMSystemPrompt('Castle Black', 'campaign', notes, chars, ['fantasy'], [], 'explore', NO_FACTS);
const openShared = sharedPrefix(openTurn('## The Rusty Flagon\nBusy.', 'Vance: 3 gold'), openTurn('## The Rusty Flagon\nEmpty.', 'Vance: 9 gold'));
assert.ok(openShared.includes('## Strict rules') && openShared.includes('## Quest tags') && openShared.includes('## What you know about this world'), 'every open-world rule is in the shared prefix');
const talkOpen = buildDMSystemPrompt('Castle Black', 'campaign', '', '', ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: 'Tam' });
assert.ok(sharedPrefix(world('explore'), talkOpen).includes('## Strict rules'), 'walking into a talk keeps the rules every mode shares cached');

console.log('prompts selfcheck OK');

// The lighting rule (clearProse.ts LIGHTING) shapes every reply players read: both narrators in every mode carry it
// in their fixed rules, ahead of any live state, and so do the recaps, the epilogue and the set-piece landing.
{
  for (const mode of ['explore', 'conversation', 'combat'] as const) {
    const p = world(mode, mode === 'conversation' ? { conversationWith: 'Obed Marsh' } : {});
    assert(p.includes(LIGHTING) && p.indexOf(LIGHTING) < p.indexOf('## What you know about this world'), `${mode}: lighting in the fixed rules`);
  }
  for (const d of [dungeon(), dungeon({ combatActive: true }), dungeon({ conversationWith: "Miller's Daughter" })]) {
    assert(d.includes(LIGHTING) && d.indexOf(LIGHTING) < d.indexOf('## Active party'), 'dungeon: lighting in the fixed rules');
  }
  for (const first of [true, false]) {
    has(buildRecapPrompt(null, '', 'World', first), LIGHTING);
    has(buildDungeonRecapPrompt({ dungeonName: 'D', dungeonQuests: [], groundTruth: '', lastSessionText: null, isFirstSession: first }), LIGHTING);
  }
  has(buildDungeonEpiloguePrompt({ dungeonName: 'D', synopsis: '', threads: [], facts: [] }), LIGHTING);
  lacks(buildSplitBranchSummaryPrompt('red', [], ''), LIGHTING); // a DM-only note — players never read it
  has(landingPrompt({ name: 'Boss' } as never, { name: 'Slam' } as never, undefined), LIGHTING);
  // A reply that names the lights is caught (narrate, room entry, aftermath ask again); plain English is not.
  for (const t of ['The spotlight falls on a crack.', 'Prose.\nPractical: a coal fire', 'Prose.\n• **Spotlight** – the bowl', 'x\n- **Edge** – a draught']) assert(lightLeak(t).length, `leak not caught: ${t}`);
  for (const t of ['A practical man fills a cup at the edge of the well.', 'Fill the bowl, she says.']) assert(!lightLeak(t).length, `false leak: ${t}`);
  // The narrator's working notes in its prose (session-processor/index.ts notesLeak).
  for (const t of ['Need one sentence of narration then the NPC speech. Use SPEAKING_AS tag. Ensure no other tags.', 'Include clock tag. The bell rings.', 'We should give the check: You examine the latch.', 'We need to output narrative plus check tag and clock. Ensure correct syntax.', 'Need to add a Perception check for scanning sacks. Provide narrative. You lean in.']) assert(notesLeak(t).length, `notes leak not caught: ${t}`);
  assert.strictEqual(withoutNotes('We need to output narrative plus check tag and clock. Ensure correct syntax.You stare Mara hard. [[REQUEST_CHECK:Bull|Charisma|medium]] [[CLOCK:20]]'), 'You stare Mara hard. [[REQUEST_CHECK:Bull|Charisma|medium]] [[CLOCK:20]]', 'notes cut, prose and tags kept');
  for (const t of ['The tag on the crate reads "salt".', 'She ties a red tag to the door and leaves.', 'The guard nods.', '"We should go," she says.']) assert(!notesLeak(t).length, `false notes leak: ${t}`);
  console.log('lighting: every player-facing prompt carries it');
}
