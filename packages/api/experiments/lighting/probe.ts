// PROBE — the lighting system (clearProse.ts LIGHTING): does every reply players read follow it? Two passes, local only.
//   Pass 1: each scenario through its real prompt builder, written as it would be in a game.
//   Pass 2: a checklist judge reads each reply against the system: a clear spotlight, nothing named without fill, edge
//           shown through concrete detail, only the lights it needs (a plain question gets a plain answer), short.
// Fixtures are neutral and made up for this probe — none from a campaign or a play log.
//   npx tsx experiments/lighting/probe.ts   (from packages/api)   RUNS=2 for more tries a scenario
process.env.LLM_STUB = '1';
import { writeFileSync } from 'node:fs';
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, buildDungeonNarrationPrompt, withGameResults, NO_FACTS } from '@/session-processor/prompts.ts';
import { buildRecapPrompt, buildDungeonRecapPrompt } from '@/session-processor/promptsDungeon.ts';
import { landingPrompt } from '@/combat/battlefield.ts';
import { generateCombatAftermath } from '@/session-processor/imagePrompts.ts';
import { stripDmTags } from 'shared';
import { narrate } from '@/session-processor/index.ts';
import { lightLeak } from '@/clearProse.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 1);
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });

const party = '## Party\n- Corin (Human Fighter 3): Athletics, Survival.\n- Ysolde (Elf Wizard 3): Arcana, Investigation.\n';
const town = '## [CURRENT] Lantern Ford\nA river town of timber houses on stilts. A covered market by the bridge, a forge, a chapel with a cracked bell tower. The bridge toll was doubled last week and the townsfolk blame the new reeve.\n';
const forge = `${town}## [CURRENT] Hobb's Forge\nAn open-sided smithy by the market: a coal forge, an anvil, racks of half-finished hinges and nails. A locked iron chest under the bench.\n## [NPC] Hobb\n**Found at:** Hobb's Forge — at the anvil right now.\nThe smith, a broad woman in a scorched apron. Owes the reeve money and won't say why.\n`;
const road = `## [CURRENT] The Low Road\nA cart track between fields and a birch wood, a day out from Lantern Ford.\n## Travel event\nA farm cart stands tipped in the ditch, one wheel off, a sack of grain split open. Its mule is gone. Boot prints and drag marks lead into the birch wood. Nobody is in sight.\n`;
const ferry = `${town}## [NPC] Old Teague\nThe ferryman at the ford. Gruff, honest, tired. Knows the north road runs to Greywater, two days on foot. Knows the old mill upriver burned in spring: the miller's son was seen running from it with a lamp, and has not been back since.\n`;
const hook = `${ferry}### Undiscovered quests\n- find-the-millers-son: Find the Miller's Son — Teague wants to know the boy is alive; he'll pay 10 silver for word of him. (npc: old-teague)\n`;
const crypt = '## Floor plan\n### Room: Ossuary [CURRENT]\nA low vault lined with niches of stacked skulls. A stone altar at the far end holds a bronze bowl of old ash. A draught comes from a crack behind the altar.\n';

type Scenario = { name: string; said: string; ask: () => Promise<string>; short?: boolean };
const chat = (system: string, said: string) => narrate(llm, system, [{ role: 'user', content: said }]);
const explore = (world: string) => buildDMSystemPrompt('Lantern Ford', 'campaign', world, party, ['fantasy'], [], 'explore', NO_FACTS);
const talk = (world: string, npc: string) => buildDMSystemPrompt('Lantern Ford', 'campaign', world, party, ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: npc });
const dungeon = (over: Partial<Parameters<typeof buildDungeonNarrationPrompt>[0]> = {}) => buildDungeonNarrationPrompt({
  dungeonName: 'The Ash Crypt', dungeonQuests: [], characterNames: ['Corin', 'Ysolde'], characterSummaries: party, groundTruth: crypt,
  combatActive: false, hasLockedDoor: false, hasPickTools: false, someoneDied: false, ...over,
});

const SCENARIOS: Scenario[] = [
  { name: 'town arrival', said: '[Corin]: We walk into town over the bridge.', ask() { return chat(explore(town), this.said); } },
  { name: 'place in town', said: '[Ysolde]: I look around the forge.', ask() { return chat(explore(forge), this.said); } },
  { name: 'road event', said: '[Corin]: We stop by the cart.', ask() { return chat(explore(road), this.said); } },
  { name: 'plain question', said: '[Corin]: Teague, is this the road north?', short: true, ask() { return chat(talk(ferry, 'Old Teague'), this.said); } },
  { name: 'explanation', said: '[Ysolde]: Teague, what happened to the old mill?', ask() { return chat(talk(ferry, 'Old Teague'), this.said); } },
  { name: 'hook from an NPC', said: '[Corin]: You look worried, Teague. What is it?', ask() { return chat(talk(hook, 'Old Teague'), this.said); } },
  { name: 'combat hit', said: '[Corin]: I swing my axe at the bandit.', ask() { return chat(withGameResults(buildDMSystemPrompt('Lantern Ford', 'campaign', road, party, ['fantasy'], [], 'combat', NO_FACTS), 'Corin', ['Corin hit the bandit with his axe for 9 damage; the bandit is bloodied but still standing']), this.said); } },
  { name: 'dungeon action', said: '[Ysolde]: I look at the bowl on the altar.', ask() { return chat(dungeon(), this.said); } },
  { name: 'dungeon plain question', said: '[Corin]: Is there a way out behind the altar?', short: true, ask() { return chat(dungeon(), this.said); } },
  { name: 'recap', said: '(start of a new session)', ask: () => llm.complete(buildRecapPrompt('The party reached Lantern Ford, argued with the toll keeper about the doubled toll, and took the ferryman\'s job to find the miller\'s son. They found boot prints by a tipped cart on the Low Road.', town, 'Lantern Ford', false)) },
  { name: 'dungeon recap', said: '(start of a new session)', ask: () => llm.complete(buildDungeonRecapPrompt({ dungeonName: 'The Ash Crypt', dungeonQuests: [], groundTruth: crypt, lastSessionText: 'The party broke into the crypt, fought two skeletons in the stair, and found a draught behind the ossuary altar.', isFirstSession: false })) },
  { name: 'set-piece landing', said: '(the boss move lands)', ask: () => llm.complete(landingPrompt({ name: 'The Ash Warden', appearance: 'a tall skeleton in a burnt cassock' } as never, { name: 'Ash Storm' } as never, 'The Warden raises the bronze bowl high and the ash in it starts to spin.', 'Ossuary: niches of skulls, a stone altar')) },
  { name: 'fight aftermath', said: '(the fight ends)', ask: async () => (await generateCombatAftermath(['Skeleton', 'Skeleton'], llm, { name: 'Ossuary', brief: 'A low vault lined with niches of stacked skulls.', told: [], details: ['a bronze bowl of old ash on the altar', 'a crack behind the altar with a draught'], spotlight: ['a crack behind the altar with a draught'], creatures: [], things: ['stone altar'], firstEntry: true })) ?? '' },
];

const JUDGE = `You check one reply from a tabletop RPG game master against a response format called the lighting system. Lights:
- Spotlight: the focal point, where the players' attention must go. Can be one word.
- Fill: context at a glance. Anything the reply names — a person, object, place, threat, stake — the players can place from the reply itself or from what they were already told.
- Edge: depth, tension, mood — through a concrete detail or how something is said, never an abstract quality.
- Practical: a small thing the players could pick at or ask about. Never the focus.
A reply uses only the lights it needs; a plain question can get a plain answer. Shorter is better.
Judge strictly and literally. Quote the reply's exact words.`;
const SCHEMA = { type: 'object', additionalProperties: false, required: ['lights', 'spotlight', 'spotlightClear', 'unplaced', 'abstractEdge', 'padded', 'why'], properties: {
  lights: { type: 'array', items: { type: 'string', enum: ['spotlight', 'fill', 'edge', 'practical'] } },
  spotlight: { type: 'string', description: 'the exact words that are the focal point, or "" if none' },
  spotlightClear: { type: 'boolean', description: 'a player can tell at once what the main thing is' },
  unplaced: { type: 'array', items: { type: 'string' }, description: 'exact words naming or hinting at something the players cannot place — no fill' },
  abstractEdge: { type: 'array', items: { type: 'string' }, description: 'exact words of mood given as an abstract quality, metaphor or riddle instead of a concrete detail' },
  padded: { type: 'boolean', description: 'longer than it needs to be — lights on that this reply did not need' },
  why: { type: 'string' },
} };
type Verdict = { lights: string[]; spotlight: string; spotlightClear: boolean; unplaced: string[]; abstractEdge: string[]; padded: boolean; why: string };

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const rows: string[] = [];
let passed = 0, total = 0;
for (const s of SCENARIOS) for (let run = 1; run <= RUNS; run++) {
  let reply: string;
  try { reply = stripDmTags(await s.ask()).trim(); } catch (err) { console.log(`\n## ${s.name} #${run} — ERROR ${String(err).slice(0, 120)}`); continue; }
  const known = s.name.includes('recap') || s.said.startsWith('(') ? 'Only what the reply itself says.' : `The player just said: ${s.said}`;
  const raw = await llm.chat(JUDGE, [{ role: 'user', content: `What the players already know: ${known}${s.short ? '\nThis was a plain question: a short, direct answer is right.' : ''}\n\nThe reply:\n${reply}` }], { name: 'lighting_check', schema: SCHEMA });
  let v: Verdict | null = null;
  try { v = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as Verdict; } catch { /* judged below as unreadable */ }
  const leaked = lightLeak(reply);
  const ok = !leaked.length && !!v && v.spotlightClear && !v.unplaced.length && !v.abstractEdge.length && !v.padded;
  total++; if (ok) passed++;
  console.log(`\n## ${s.name} #${run} — ${ok ? 'PASS' : 'FAIL'} (${words(reply)} words)${leaked.length ? ` LEAK: ${leaked.join(', ')}` : ''}\n${reply}\n${v ? `lights: ${v.lights.join(', ')} | spotlight: "${v.spotlight}"${v.unplaced.length ? ` | unplaced: ${v.unplaced.join('; ')}` : ''}${v.abstractEdge.length ? ` | abstract: ${v.abstractEdge.join('; ')}` : ''}${v.padded ? ' | padded' : ''}\n${v.why}` : `judge unreadable: ${raw.slice(0, 200)}`}`);
  rows.push(`## ${s.name} #${run} — ${ok ? 'PASS' : 'FAIL'} (${words(reply)} words)\n> ${s.said}\n\n${reply}\n\n${v ? `- lights: ${v.lights.join(', ') || '(none)'}\n- spotlight: "${v.spotlight}" (${v.spotlightClear ? 'clear' : 'NOT clear'})\n- unplaced: ${v.unplaced.join('; ') || '—'}\n- abstract edge: ${v.abstractEdge.join('; ') || '—'}\n- padded: ${v.padded ? 'yes' : 'no'}\n- why: ${v.why}` : `- judge unreadable: ${raw.slice(0, 300)}`}\n`);
}
const out = new URL(`./report.${MODEL.replace(/\W+/g, '_')}.md`, import.meta.url);
writeFileSync(out, `# Lighting probe — ${MODEL}\n\nPassed ${passed}/${total}.\n\n${rows.join('\n')}`);
console.log(`\npassed ${passed}/${total} → ${out.pathname}`);
