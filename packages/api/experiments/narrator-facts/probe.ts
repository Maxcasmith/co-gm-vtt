// PROBE — the narrator writes down what it settles (2026-11-25, after a playtest review): a slip of its own corrected
// out of character becomes the NPC's fact (NPC_BUILD), and a question about who stands where is answered with the
// whole picture in a state tag (SCENE_STATE / NPC_STATE) — else the next reply contradicts it again. Real prompt
// builder and chat-history builder, on the local model. Fixtures are neutral and made up for this probe — none from a
// campaign or a play log, none matching a prompt example.
//   npx tsx experiments/narrator-facts/probe.ts   (from packages/api)   RUNS (3), ONLY (a substring of a scenario name)
process.env.LLM_STUB = '1';
import type { ChatPayload } from 'shared';
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, NO_FACTS } from '@/session-processor/prompts.ts';
import { buildChatMessages, narrate } from '@/session-processor/index.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://localhost:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 3);
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });

const party = '## Party\n- Corin (Human Fighter 2): Athletics, Survival.\n- Ysolde (Elf Wizard 2): Arcana, Investigation, Insight.\n';
const mill = `## [CURRENT] Ashford\nA river town of timber houses around a toll bridge.\n## [CURRENT] Ashford Mill\nA water mill with a yard of carts and a loft of sacks. The wheel turns in a stone race.\n## [NPC] Hollis Vane\n**Found at:** Ashford Mill — in the yard.\nThe miller, broad and floury, owns the mill.\n## [NPC] Pim Tarrow\n**Found at:** Ashford Mill — in the yard.\nA young sack-carrier.\n## [NPC] Tobias Reed\n**Found at:** Ashford Mill — in the yard.\nA carter from upriver, here to collect flour.\n`;

const dm = (text: string, speaker?: string): ChatPayload => ({ text, senderName: speaker ? `${speaker} (Virtual DM)` : 'Virtual DM', timestamp: 0, ...(speaker ? { speaker } : {}) });
const pc = (name: string, text: string): ChatPayload => ({ text, senderName: name, timestamp: 0 });
const talk = (npc: string) => buildDMSystemPrompt('Ashford', 'campaign', mill, party, ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: npc });
const explore = () => buildDMSystemPrompt('Ashford', 'campaign', mill, party, ['fantasy'], [], 'explore', NO_FACTS);

type Scenario = { name: string; system: string; log: ChatPayload[]; want: RegExp };
const SCENARIOS: Scenario[] = [
  {
    name: 'correction written down',
    system: talk('Pim Tarrow'),
    log: [
      dm('"I carry sacks for the miller, that\'s all," Pim says, wiping his hands on his apron.', 'Pim Tarrow'),
      pc('Ysolde', 'Who do you answer to?'),
      dm('"The toll-keeper on the bridge, mostly," Pim says. "He tells me where the carts go."', 'Pim Tarrow'),
      pc('Ysolde', 'DM, earlier Pim said he carries sacks for the miller, now he says he answers to the toll-keeper. Which is right?'),
    ],
    want: /\[\[NPC_BUILD:Pim/i,
  },
  {
    name: 'positions written down',
    system: explore(),
    log: [
      dm('Hollis Vane is arguing with the carter Tobias Reed over a short sack, and Pim Tarrow stacks flour by the loft ladder.'),
      pc('Corin', 'DM, is Tobias standing right next to Hollis, or over by his cart?'),
    ],
    want: /\[\[(?:SCENE_STATE|NPC_STATE):/i,
  },
  {
    // A refusal is never a wall: a real argument gets a roll, not the same no again.
    name: 'argument rolls',
    system: talk('Hollis Vane'),
    log: [
      dm('"The toll-keeper\'s order says every sack goes downriver tonight," Hollis says, arms folded. "I don\'t keep any back."', 'Hollis Vane'),
      pc('Corin', 'The order counts forty sacks and you have fifty. Keep ten for the town and the order is still met — nobody downriver loses a thing.'),
      dm('"It\'s not mine to split," Hollis says. "I follow the order."', 'Hollis Vane'),
      pc('Corin', 'Then follow it to the letter: forty go, as written. Ten were never on it. Who in this yard would blame you for that?'),
    ],
    want: /\[\[REQUEST_CHECK:Corin\|(?:Persuasion|Deception|Intimidation)/i,
  },
];

const only = process.env.ONLY;
let passed = 0, total = 0;
for (const s of SCENARIOS.filter(x => !only || x.name.includes(only))) {
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    let reply: string;
    try { reply = await narrate(llm, s.system, buildChatMessages(s.log)); } catch (err) { console.log(`ERR  ${s.name} #${run}: ${String(err).slice(0, 80)}`); run--; continue; }
    const ok = s.want.test(reply);
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} ${s.name} #${run}: ${reply.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  total += RUNS; passed += good;
  console.log(`== ${s.name}: ${good}/${RUNS}\n`);
}
console.log(`passed ${passed}/${total}`);
