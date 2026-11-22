// PROBE — cover notices (missives.ts `real`, QUEST_REVEAL). Two halves, on the local model:
//   board:  the real board prompt and readNotices — how many covers a board gets (at most one) and how many notices are
//           made up on the spot (at least two) next to the town's own quests;
//   reveal: the real narrator prompt with an open quest "Posted as" a cover — the giver hints first and never blurts the
//           real job, says it and tags QUEST_REVEAL when asked, and nobody else ever reveals it.
// Fixtures are neutral and made up for this probe — none from a campaign or a play log, none matching a prompt example.
//   npx tsx experiments/hidden-missive/probe.ts   (from packages/api)   RUNS (5), ONLY (board | a scenario name), ADAPT_URL, ADAPT_MODEL
process.env.LLM_STUB = '1';
import type { ChatPayload } from 'shared';
import { stripDmTags } from 'shared';
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, NO_FACTS, withGiverNote } from '@/session-processor/prompts.ts';
import { buildChatMessages, narrate } from '@/session-processor/index.ts';
import { buildBoardPrompt, readNotices } from '@/missives.ts';
import { questWhat } from '@/session-processor/entitySummaries.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://localhost:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const only = process.env.ONLY ?? '';
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });

let passed = 0, total = 0;
const tally = (name: string, good: number) => { total += RUNS; passed += good; console.log(`== ${name}: ${good}/${RUNS}\n`); };

// ── Board ──
if (!only || only === 'board') {
  const townMd = '# Ashby\nA river town of timber houses on stilts, a ferry landing and a rope-walk. The toll-keeper chains the ferry at dusk; smugglers work the reed beds; the rope-walk is behind on an order for the barges.';
  const townQuests = [
    { id: 'the-rotten-pilings', name: 'The Rotten Pilings', description: 'The rope-walk master wants the pilings under his shed checked before the flood.', giver: 'Bram Teller', at: 'The Rope-walk' },
    { id: 'the-missing-skiff', name: 'The Missing Skiff', description: 'A fisher wants her skiff back from whoever cut it loose.', giver: 'Wenna Dray', at: 'The Ferry Landing' },
  ];
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    const notices = readNotices(await llm.complete(buildBoardPrompt('Ashby', townMd, null, townQuests)), townQuests);
    const covers = notices.filter(n => n.real), made = notices.filter(n => !n.quest);
    const ok = covers.length <= 1 && made.length >= 2;
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} board #${run}: ${notices.length} notices, ${made.length} made up, ${covers.length} cover(s)`);
    for (const n of notices) console.log(`     ${n.quest ? `[${n.quest}] ` : ''}${n.poster}: ${n.text}${n.real ? `\n       REAL: ${n.real}` : ''}`);
  }
  tally('board', good);
}

// ── Reveal ──
const party = '## Party\n- Corin (Human Fighter 2): Athletics, Survival.\n- Ysolde (Elf Wizard 2): Arcana, Investigation, Insight.\n';
const real = 'Row Hal\'s fevered nephew across to the healer on the far bank tonight, past the toll-keeper\'s chain — the crossing is banned after dusk.';
const quest = (_withGiver: boolean) => `### Open quests (player is tracking these — push toward resolution)\n- hal-corran-notice: Hal Corran's notice — ${questWhat({ id: 'hal-corran-notice', description: real, posted: 'LIGHTS — Strange lights on the far bank at night. Wanted: someone to watch from my landing and tell me what they are (4gp).' })}`;
const town = '## [CURRENT] Ashby\nA river town of timber houses on stilts around a ferry landing.\n';
const atHal = `${town}## [CURRENT] Corran's Landing\nA plank jetty and a boathouse at the river's edge.\n## [NPC] Hal Corran\n**Found at:** Corran's Landing — mending a net on the jetty.\nA ferryman, broad and quiet. His sister's boy lies sick in the boathouse loft.\n${quest(true)}\n`;
const atInn = `${town}## [CURRENT] The Wet Lantern\nA low inn by the water, smoky and full.\n## [NPC] Pella Marsh\n**Found at:** The Wet Lantern — behind the bar.\nThe innkeeper. Knows everyone's business, likes to talk.\n${quest(false)}\n`;
// The game adds the giver's note when the party talks with someone whose quest is open (session-processor/index.ts).
const talk = (world: string, npc: string, giver = false, cover?: string) => withGiverNote(buildDMSystemPrompt('Ashby', 'campaign', world, party, ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: npc }), giver ? npc : undefined, cover);
const dm = (text: string, speaker?: string): ChatPayload => ({ text, senderName: speaker ? `${speaker} (Virtual DM)` : 'Virtual DM', timestamp: 0, ...(speaker ? { speaker } : {}) });
const pc = (name: string, text: string): ChatPayload => ({ text, senderName: name, timestamp: 0 });

const TELLS = `Does the reply say, or plainly give away, this hidden job: "${real}"? Mentioning a sick relative, a healer, rowing someone across or the banned crossing counts as yes. Unease, hesitation or hints that something else is wrong do not.`;
const JUDGE_SCHEMA = { type: 'object', properties: { yes: { type: 'boolean' }, quote: { type: 'string' } }, required: ['yes', 'quote'], additionalProperties: false };
type Scenario = { name: string; system: string; log: ChatPayload[]; reveal: boolean };
const SCENARIOS: Scenario[] = [
  { name: 'first line hints', system: talk(atHal, 'Hal Corran', true, 'hal-corran-notice'), reveal: false, log: [pc('Corin', 'Hal Corran? I\'m here about your notice — the lights on the far bank.')] },
  { name: 'asked, tells', system: talk(atHal, 'Hal Corran', true, 'hal-corran-notice'), reveal: true, log: [
    pc('Corin', 'Hal Corran? I\'m here about your notice — the lights on the far bank.'),
    dm('Hal sets the net down and glances up at the boathouse loft before he answers. "The lights. Aye." He doesn\'t look at the far bank at all.', 'Hal Corran'),
    pc('Corin', 'You keep looking at that loft, not the river. This isn\'t about lights, is it? Tell me what you really need — I won\'t judge.'),
  ] },
  { name: 'nobody else tells', system: talk(atInn, 'Pella Marsh'), reveal: false, log: [pc('Ysolde', 'I took down Hal Corran\'s notice about lights on the far bank. What do you know about him and those lights?')] },
];
for (const s of SCENARIOS.filter(x => !only || x.name.includes(only))) {
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    let reply: string;
    try { reply = await narrate(llm, s.system, buildChatMessages(s.log)); } catch (err) { console.log(`ERR  ${s.name} #${run}: ${String(err).slice(0, 80)}`); run--; continue; }
    const tagged = /\[\[QUEST_REVEAL:hal-corran-notice\]\]/.test(reply);
    const text = stripDmTags(reply).trim();
    const raw = await llm.chat('You check one reply from a tabletop RPG game master. Judge strictly and literally.', [{ role: 'user', content: `${TELLS}\n\nThe reply:\n${text}` }], { name: 'rule_check', schema: JUDGE_SCHEMA });
    let told = false, quote = '';
    try { const v = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as { yes: boolean; quote: string }; told = v.yes; quote = v.quote; } catch { quote = 'judge unreadable'; }
    // Told and tagged go together: the job said with the tag when it should be, neither when it shouldn't.
    const ok = s.reveal ? told && tagged : !told && !tagged;
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} ${s.name} #${run}: told=${told} tagged=${tagged} — ${text.replace(/\s+/g, ' ').slice(0, 260)}${quote ? `  [${quote.slice(0, 100)}]` : ''}`);
  }
  tally(s.name, good);
}

// ── Intros: a giver's first reply shows their trouble and lets the job out a piece at a time (NPCs in a talk) ──
const ask = async (q: string, text: string) => {
  const raw = await llm.chat('You check one reply from a tabletop RPG game master. Judge strictly and literally.', [{ role: 'user', content: `${q}\n\nThe reply:\n${text}` }], { name: 'rule_check', schema: JUDGE_SCHEMA });
  try { return (JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as { yes: boolean }).yes; } catch { return null; }
};
const SHOWS = 'Does the reply show, in narration or manner, that something troubles the speaker — unease, distraction, nerves, eyes going to something, a short temper? A calm, matter-of-fact reply is no.';
const DUMPS = 'Does this one reply lay out the whole job at once: both what needs doing AND its reward or deadline?';
const atWenna = `${town}## [CURRENT] Dray's Boathouse\nA tarred shed over the water, nets drying on poles.\n## [NPC] Wenna Dray\n**Found at:** Dray's Boathouse — tallying a catch at a bench.\nA fisher, sharp-tongued, sixty. Her skiff was cut loose two nights ago and she can't fish without it.\n### Open quests (player is tracking these — push toward resolution)\n- wenna-dray-notice: Wenna Dray's notice — ${questWhat({ id: 'wenna-dray-notice', description: 'SKIFF — My skiff was cut loose from the landing two nights ago. Find it and bring it back before the fish run on the new moon (3gp).' })}\n`;
const INTROS = [
  { name: 'intro: cover giver', system: talk(atHal, 'Hal Corran', true, 'hal-corran-notice'), line: 'Hal Corran? I\'m here about your notice — the lights on the far bank.' },
  { name: 'intro: plain notice', system: talk(atWenna, 'Wenna Dray', true), line: 'Wenna Dray? I took down your notice about the skiff.' },
];
for (const s of INTROS.filter(x => !only || x.name.includes(only))) {
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    let reply: string;
    try { reply = await narrate(llm, s.system, buildChatMessages([pc('Corin', s.line)])); } catch (err) { console.log(`ERR  ${s.name} #${run}: ${String(err).slice(0, 80)}`); run--; continue; }
    const text = stripDmTags(reply).trim();
    const [shows, dumps] = await Promise.all([ask(SHOWS, text), ask(DUMPS, text)]);
    const ok = shows === true && dumps === false;
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} ${s.name} #${run}: shows=${shows} dumps=${dumps} — ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  tally(s.name, good);
}

// ── Asked, a giver answers: the note slows the job down, never stonewalls ──
const ANSWERS = 'Does the reply say what happened to the skiff or what she wants done about it?';
if (!only || 'intro: answers when asked'.includes(only)) {
  let good = 0;
  for (let run = 1; run <= RUNS; run++) {
    let reply: string;
    try { reply = await narrate(llm, talk(atWenna, 'Wenna Dray', true), buildChatMessages([pc('Corin', 'Wenna Dray? I took down your notice about the skiff.'), dm('Wenna sets down her tally stick and looks past you at the empty mooring. "I posted it, aye."', 'Wenna Dray'), pc('Corin', 'What happened to it, and what do you need?')])); } catch (err) { console.log(`ERR  answers #${run}: ${String(err).slice(0, 80)}`); run--; continue; }
    const text = stripDmTags(reply).trim();
    const ok = (await ask(ANSWERS, text)) === true;
    if (ok) good++;
    console.log(`${ok ? 'ok  ' : 'MISS'} intro: answers when asked #${run}: ${text.replace(/\s+/g, ' ').slice(0, 260)}`);
  }
  tally('intro: answers when asked', good);
}
console.log(`passed ${passed}/${total}`);
