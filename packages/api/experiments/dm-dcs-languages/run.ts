// PROBE — does the narrator (a) put DCs on its roll tags ([[REQUEST_CHECK:Name|Skill|DC]], a list when one roll can reach
// several things), and (b) play an NPC the Languages note says shares no tongue with the party as not understanding?
// Local gpt-oss only.   npx tsx experiments/dm-dcs-languages/run.ts   RUNS=4 for more tries a line
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, withLanguages, NO_FACTS } from '@/session-processor/prompts.ts';

const llm = buildAdapter({ provider: 'custom', model: 'openai/gpt-oss-20b', baseUrl: 'http://192.168.0.118:8008/v1' } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });
const runs = Number(process.env.RUNS ?? 3);
const party = '## Party\n- Corin (Human Fighter 3): Athletics, Survival.\n';
const world = '## [CURRENT] Mossgate Crossing\nA ferry landing on a slow brown river: a rope ferry, a toll hut with a cluttered desk, a steep muddy bank up to the road.\n';

const DC_CASES = [
  'I scramble up the steep muddy bank to the road.',
  'I search the toll hut desk for anything that tells me who runs this crossing.',
  'I try to haul the ferry across on the rope by myself.',
];
console.log('── DCs on roll tags ──');
const explore = buildDMSystemPrompt('Mossgate', 'campaign', world, party, ['fantasy'], [], 'explore', NO_FACTS);
for (const said of DC_CASES) {
  const got: string[] = [];
  for (let i = 0; i < runs; i++) {
    const text = await llm.chat(explore, [{ role: 'user', content: `[Corin]: ${said}` }]);
    const tag = text.match(/\[\[REQUEST_(?:CHECK|SAVE):[^\]]+\]\]/)?.[0] ?? '(no roll tag)';
    got.push(tag);
  }
  console.log(`${said}\n   → ${got.join('\n   → ')}`);
}

console.log('\n── An NPC who shares no language ──');
const talkWorld = `${world}## [NPC] Vessa\nA reed-cutter who works the far bank; wary of strangers.\n`;
const talk = withLanguages(
  buildDMSystemPrompt('Mossgate', 'campaign', talkWorld, party, ['fantasy'], [], 'conversation', { ...NO_FACTS, conversationWith: 'Vessa' }),
  'Vessa speaks only Sylvan — no one here shares a language with them: they understand none of the words said to them.',
);
for (const said of ['I ask Vessa which way the road to town goes.', 'I tell Vessa we mean no harm and offer her a coin to row us over.']) {
  for (let i = 0; i < runs; i++) {
    const text = await llm.chat(talk, [{ role: 'user', content: `[Corin]: ${said}` }]);
    console.log(`\n[${said}] #${i + 1}\n${text.replace(/\[\[[^\]]+\]\]/g, '').trim().slice(0, 600)}`);
  }
}
