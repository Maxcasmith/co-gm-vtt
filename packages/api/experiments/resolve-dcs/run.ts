// PROBE — every roll has a DC (2026-11-05), on the local gpt-oss-20b only.
//  A. inferDc (src/inferDifficulty.ts): a roll that reached the dice with no DC — does the classifier pick a sensible
//     difficulty tier from the chat? Each line names the tier a fair DM would expect (± one tier is a pass).
//  B. The narrator (buildDMSystemPrompt): do its roll tags now carry a difficulty word (easy|medium|hard|extreme)
//     instead of a number or nothing?
// Cases are neutral and match no prompt example.
//   LOCAL_URL=http://192.168.0.118:8008/v1 REPS=3 npx tsx experiments/resolve-dcs/run.ts   (from packages/api)
import { getTextStore } from '@/storage/index.ts';
import { appendChatLog, deleteCampaign } from '@/storage.ts';
import { inferDc, DC_TIERS } from '@/inferDifficulty.ts';
import { buildAdapter } from '@/providers/index.ts';
import { buildDMSystemPrompt, NO_FACTS } from '@/session-processor/prompts.ts';

const BASE = process.env.LOCAL_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = 'openai/gpt-oss-20b';
const REPS = Number(process.env.REPS ?? 3);
const local = { provider: 'custom', model: MODEL, baseUrl: BASE, apiKey: 'local' }; // the chain wants a key; a local server ignores it

// inferDc reads its provider from config: point the classifier at the local model, in memory only.
const store = getTextStore(), get = store.get.bind(store);
store.get = async (key: string) => {
  const raw = await get(key);
  if (key !== 'config.json' || !raw) return raw;
  const config = JSON.parse(raw) as { workflows: { features: string[]; models: unknown[] }[] };
  for (const w of config.workflows) if (w.features.includes('actionClassifier') || w.features.includes('dmChatResponse')) w.models = [local];
  return JSON.stringify(config);
};

const tierOf = (dc: number) => (Object.entries(DC_TIERS).find(([, v]) => v === dc)?.[0] ?? `?${dc}`);
const ORDER = ['easy', 'medium', 'hard', 'extreme'];

// ── A ──
const SLUG = '__probe-resolve-dcs__';
const CASES: { said: string; what: string; want: string }[] = [
  { said: 'I hop over the shallow ditch beside the road.', what: 'Athletics check', want: 'easy' },
  { said: 'I try to calm the spooked mule before it bolts.', what: 'Animal Handling check', want: 'medium' },
  { said: 'I sneak past the guard dozing on a stool by the gate.', what: 'Stealth check', want: 'easy' },
  { said: 'I climb the sheer, rain-slick cliff with no rope or handholds.', what: 'Athletics check', want: 'hard' },
  { said: 'I try to leap across the forty-foot chasm.', what: 'Athletics check', want: 'extreme' },
  { said: 'I convince the duke to hand his signet ring to a stranger he has never met.', what: 'Persuasion check', want: 'extreme' },
  { said: 'I try to remember which noble house flies the black heron banner.', what: 'History check', want: 'medium' },
  { said: 'I balance along the narrow, swaying rope bridge in the wind.', what: 'Acrobatics check', want: 'medium' },
  { said: 'The rotten floor gives way under my feet as I cross the loft.', what: 'Dexterity save', want: 'medium' },
  { said: 'I lift the heavy portcullis off my trapped friend by myself.', what: 'Strength check', want: 'hard' },
];
let pass = 0, total = 0;
console.log(`── A. inferDc on ${MODEL} ──`);
try {
  for (const c of CASES) {
    await deleteCampaign(SLUG);
    await appendChatLog(SLUG, { text: 'You stand at the edge of a quiet hill village as evening falls.', senderName: 'Virtual DM', timestamp: Date.now() - 2000 });
    await appendChatLog(SLUG, { text: c.said, senderName: 'Corin', timestamp: Date.now() - 1000 });
    const got: string[] = [];
    for (let i = 0; i < REPS; i++) got.push(tierOf(await inferDc(SLUG, { name: 'Corin' }, c.what)));
    const ok = got.map(g => Math.abs(ORDER.indexOf(g) - ORDER.indexOf(c.want)) <= 1);
    pass += ok.filter(Boolean).length; total += ok.length;
    console.log(`${ok.every(Boolean) ? 'ok  ' : 'MISS'} want ${c.want.padEnd(7)} got ${got.join(', ').padEnd(24)} ${c.said}`);
  }
} finally { await deleteCampaign(SLUG); }
console.log(`A: ${pass}/${total} within one tier\n`);

// ── B ──
const llm = buildAdapter(local as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });
const party = '## Party\n- Corin (Human Fighter 3): Athletics, Survival.\n';
const world = '## [CURRENT] Harrow Hill market\nA sloped market square: a timber market hall with a low roof, a stone well, a shuttered stall heaped with broken crates, a bridge over a fast stream at the bottom.\n';
const explore = buildDMSystemPrompt('Harrow Hill', 'campaign', world, party, ['fantasy'], [], 'explore', NO_FACTS);
const TAG_CASES = [
  'I climb up onto the market hall roof to get a look over the town.',
  'I dig through the heap of broken crates in the shuttered stall for anything useful.',
  'I try to talk the stallholder into telling me who smashed the crates.',
  'I jump from the bridge into the fast stream below.',
];
let worded = 0, tagged = 0, asked = 0;
console.log(`── B. narrator roll tags on ${MODEL} ──`);
for (const said of TAG_CASES) {
  const got: string[] = [];
  for (let i = 0; i < REPS; i++) {
    const text = await llm.chat(explore, [{ role: 'user', content: `[Corin]: ${said}` }]);
    const tag = text.match(/\[\[REQUEST_(?:CHECK|SAVE):[^\]]+\]\]/)?.[0];
    asked++;
    if (tag) { tagged++; if (/\|(easy|medium|hard|extreme)(\s*,\s*(easy|medium|hard|extreme))*\]\]$/i.test(tag)) worded++; }
    got.push(tag ?? '(no roll tag)');
  }
  console.log(`${said}\n   → ${got.join('\n   → ')}`);
}
console.log(`B: ${tagged}/${asked} asked for a roll; ${worded}/${tagged} of those carry a difficulty word`);
process.exit(0);
