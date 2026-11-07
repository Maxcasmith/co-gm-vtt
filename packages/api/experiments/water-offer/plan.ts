// PROBE — the long-job planner (spellMention.ts longJobNote): a note only when the hero means to use their spell on a job
// that needs more than one casting; nothing for a question about it, or a job one casting covers. Local model only.
//   npx tsx experiments/water-offer/plan.ts   (from packages/api)   Env: JEV_URL, JEV_MODEL (openai/gpt-oss-20b), RUNS (3)
process.env.LLM_STUB = '1';
import type { Character, ChatPayload } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { longJobNote } = await import('@/session-processor/spellMention.ts');

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008', MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const post = async (messages: { role: string; content: string }[], json?: { name: string; schema: object }) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    model: MODEL, temperature: 0.4, max_tokens: 3000, reasoning_effort: 'low', messages,
    ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const local: StoryProviderAdapter = { complete: p => post([{ role: 'user', content: p }]), stream: async (p, on) => { const x = await post([{ role: 'user', content: p }]); on(x); return x; },
  chat: (system, messages, json) => post([{ role: 'system', content: system }, ...messages], json), validateKey: async () => true };

const druid = { name: 'Rook', class: 'Druid', level: 1, spells: ['Create or Destroy Water', 'Fog Cloud', 'Detect Magic'] } as unknown as Character;
const at = (senderName: string, text: string): ChatPayload => ({ senderName, text, timestamp: Date.now() });
const SCENE = at('Virtual DM', 'The village well has run dry. A farmer points at the stone cistern by the square: "That held enough for the whole village once."');
const CASES: [string, boolean][] = [
  ['I can create water for you — I\'ll fill the whole cistern.', true],
  ['What does create or destroy water actually do?', false],
  ['I create water into my waterskin before we set off.', false],
  ['Could my detect magic sweep every house in the village for the curse?', true],
];
for (const [said, want] of CASES) {
  const got: string[] = [];
  for (let n = 0; n < Number(process.env.RUNS ?? 3); n++) got.push((await longJobNote([SCENE, at('Rook', said)], [druid], local)) ? 'note' : '-');
  const good = got.filter(g => (g === 'note') === want).length;
  console.log(`${good === got.length ? 'ok  ' : 'MISS'} ${good}/${got.length} [${want ? 'note' : 'none'}] "${said}" → ${got.join(' | ')}`);
}
