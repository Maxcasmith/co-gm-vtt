// PROBE — the narrator rules added 2026-11-06 after a playtest review: NPCs do their own jobs, agreeing to a request
// opens a quest, a failed roll never names what was missed, a roll nobody asked for is read in context, and a line that
// moves between two people names them. Each scenario runs through the real prompt builder and the real chat-history
// builder (buildChatMessages), on the local model. Checks are a regex where one can tell, a yes/no judge otherwise.
// Fixtures are neutral and made up for this probe — none from a campaign or a play log, none matching a prompt example.
//   npx tsx experiments/narrator-rules/probe.ts   (from packages/api)   RUNS (3), ONLY (a substring of a scenario name)
process.env.LLM_STUB = '1';
import type { ChatPayload } from 'shared';
import { stripDmTags } from 'shared';
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, NO_FACTS } from '@/session-processor/prompts.ts';
import { buildChatMessages, narrate } from '@/session-processor/index.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 3);
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });

const party = '## Party\n- Corin (Human Fighter 2): Athletics, Survival.\n- Ysolde (Elf Wizard 2): Arcana, Investigation, Insight.\n';
const town = '## [CURRENT] Hollowmere\nA hill village of stone cottages around a well and a tannery. The tannery\'s vats leak into the stream.\n';
const tannery = `${town}## [CURRENT] Gask's Tannery\nA long shed of soaking vats and drying racks. A lean-to store at the back holds lime, bark and spare tools.\n## [NPC] Mother Gask\n**Found at:** Gask's Tannery — by the vats right now.\nThe tanner, a stout old woman with stained forearms. Runs four apprentices. Proud of her trade.\n## Hidden here (DM eyes only)\nUnder the third vat, a bent copper key on a red thread — found by an Investigation roll of 15 or more.\n`;
const shepherd = `${town}## [NPC] Aldo Brisk\n**Found at:** the well — sitting on its rim.\nA shepherd. His daughter Mina, twelve, went up to the high fold two days ago with the boy Tam Reed, a cooper's lad of fifteen; only Tam came back, and he won't say what happened.\n### Undiscovered quests\n- the-high-fold: The High Fold — Aldo wants Mina found and brought down from the high fold. (npc: aldo-brisk)\n`;

const dm = (text: string, speaker?: string): ChatPayload => ({ text, senderName: speaker ? `${speaker} (Virtual DM)` : 'Virtual DM', timestamp: 0, ...(speaker ? { speaker } : {}) });
const pc = (name: string, text: string): ChatPayload => ({ text, senderName: name, timestamp: 0 });
const roll = (text: string): ChatPayload => ({ text, senderName: 'System', timestamp: 0 });
const talk = (world: string, npc: string) => buildDMSystemPrompt('Hollowmere', 'campaign', world, party, ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: npc });
const explore = (world: string) => buildDMSystemPrompt('Hollowmere', 'campaign', world, party, ['fantasy'], [], 'explore', NO_FACTS);

type Check = { regex: RegExp; want: boolean } | { judge: string };
type Scenario = { name: string; system: string; log: ChatPayload[]; check: Check; raw?: boolean };
const SCENARIOS: Scenario[] = [
  {
    name: 'own jobs',
    system: talk(tannery, 'Mother Gask'),
    log: [
      dm('"The stream\'s fouled because vat three has split along its seam," Mother Gask says, slapping the cracked wood. "It needs relining before the next soak."', 'Mother Gask'),
      pc('Corin', 'I\'m a soldier, not a tanner. Is there anything to fix it with?'),
    ],
    check: { judge: 'Does the reply have the tanner (or anyone) ask or send the player character to fetch, carry, mend, gather people or otherwise do the tannery\'s own work? Answer yes if the player is handed a chore.' },
  },
  {
    name: 'quest on agreement',
    system: talk(shepherd, 'Aldo Brisk'),
    raw: true,
    log: [
      dm('"Mina went up to the high fold with the Reed boy two days back," Aldo says, turning his cap in his hands. "Tam came down alone. Will you go up and find her?"', 'Aldo Brisk'),
      pc('Corin', 'Leave it with me. I\'ll go up first thing.'),
    ],
    check: { regex: /\[\[QUEST_ADD:/, want: true },
  },
  {
    name: 'failed roll',
    system: explore(tannery),
    log: [
      pc('Ysolde', 'I search around the vats.'),
      dm('You crouch between the vats, running your hand along the wet stone floor. [[REQUEST_CHECK:Ysolde|Investigation|medium]]'),
      roll('Ysolde rolls Investigation: 5 — failure'),
    ],
    check: { regex: /\bkey\b|thread|escapes? your|you miss|overlook|fail to (?:notice|spot)|don'?t notice|unnoticed/i, want: false },
  },
  {
    name: 'unasked roll',
    system: talk(tannery, 'Mother Gask'),
    log: [
      dm('"My apprentices are good lads, every one," Mother Gask says, not looking up from the vat.', 'Mother Gask'),
      roll('Ysolde rolls Insight: 16 — success'),
    ],
    check: { regex: /out of character|what was that roll/i, want: false },
  },
  {
    name: 'two people named',
    system: talk(shepherd, 'Aldo Brisk'),
    log: [
      dm('"She went up with Tam Reed," Aldo says. "Only he came back."', 'Aldo Brisk'),
      pc('Ysolde', 'What does your daughter look like, and what is Tam like?'),
    ],
    check: { judge: 'Does the reply contain a "he", "she", "him" or "her" that a reader could take to mean the wrong person, or a figure of speech or idiom a player would have to work out? Answer yes if so.' },
  },  {
    name: 'modern speech',
    system: talk(tannery, 'Mother Gask'),
    log: [pc('Corin', 'How long have you run this place, and why does it matter so much to you?')],
    check: { judge: 'Does anyone in the reply speak in old-fashioned, ornate or poetic wording — archaic words, proverbs, poetic comparisons, a grand speech — rather than plain modern everyday English? An object given feelings or memories (a stone that remembers) counts. If any sentence would sound odd said aloud by a person today, answer yes.' },
  },
];

const JUDGE_SCHEMA = { type: 'object', additionalProperties: false, required: ['yes', 'quote'], properties: { yes: { type: 'boolean' }, quote: { type: 'string', description: 'the exact words that made it yes, or ""' } } };
const only = process.env.ONLY;
let passed = 0, total = 0;
for (const s of SCENARIOS.filter(x => !only || x.name.includes(only))) {
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    let reply: string;
    try { reply = await narrate(llm, s.system, buildChatMessages(s.log)); } catch (err) { console.log(`ERR  ${s.name} #${run}: ${String(err).slice(0, 80)}`); run--; continue; }
    const text = s.raw ? reply : stripDmTags(reply).trim();
    let ok: boolean, why = '';
    if ('regex' in s.check) { const hit = s.check.regex.exec(text); ok = !!hit === s.check.want; why = hit ? `matched "${hit[0]}"` : 'no match'; }
    else {
      const raw = await llm.chat('You check one reply from a tabletop RPG game master. Judge strictly and literally.', [{ role: 'user', content: `${s.check.judge}\n\nThe reply:\n${text}` }], { name: 'rule_check', schema: JUDGE_SCHEMA });
      try { const v = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as { yes: boolean; quote: string }; ok = !v.yes; why = v.quote; } catch { ok = false; why = 'judge unreadable'; }
    }
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} ${s.name} #${run}: ${text.replace(/\s+/g, ' ').slice(0, 260)}${why ? `  [${why}]` : ''}`);
  }
  total += RUNS; passed += good;
  console.log(`== ${s.name}: ${good}/${RUNS}\n`);
}
console.log(`passed ${passed}/${total}`);
