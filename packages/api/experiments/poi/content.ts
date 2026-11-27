// Points of interest, the two writing prompts (src/pointOfInterest.ts buildPoiSeedPrompt, src/poiContent.ts
// poiHookRules), on the local model with the game's own prompts and readers; only the transport is local.
// - seed: a region's landmarks — the count asked for, each near a listed place, not a dungeon or settlement, not an
//   ordinary countryside feature, some (not all) with a trouble and its quest.
// - hook: a point of interest's hook — built on what the chat already said about it, never naming a trouble the chat
//   and notes don't give; a clue reward names where it points.
// Fixtures are neutral and held out from every prompt's wording.
//
//   JEV_URL=http://localhost:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/poi/content.ts
//   Env: RUNS (3), TEMPERATURE (0.7), REASONING (low). Local servers only.
// 2026-11-27 (gpt-oss-20b, localhost:8008): 17/21 at RUNS=3 — the hook showed the chat's sick child 1/3, invented
// glyphs and curses. "Show the signs of exactly what the chat says is wrong" + "plain and physical": 31/35 at RUNS=5,
// the chat case 2/5. The chat moved to the top of the input (poiHookInput): 34/35, the chat case 4/5. A seed reply
// is now and then unusable (0 of 4 once in 15) — world gen just has fewer that region.
// 2026-11-27, world POIs became free-form landmarks (no marker kinds): 21/24 at RUNS=3. Strange but timid on 20b —
// humming runes and whispering stones repeat, one was a chamber inside a ruin, one a cracked bridge. World gen runs
// this on the campaign's seed model; judge boldness there before pushing the prompt further.
import { buildPoiSeedPrompt, readPoiSeeds } from '@/pointOfInterest.ts';
import { POI_HOOK_SCHEMA, poiHookInput, poiHookRules, readPoiHook, type PoiReward } from '@/poiContent.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 3);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.7);
const REASONING = process.env.REASONING ?? 'low';

async function complete(system: string, user: string, schema?: object): Promise<string> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 6000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'out', strict: true, schema } } } : {}),
    }),
  });
  if (!r.ok) return '';
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
}
const json = (raw: string) => { try { return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { return null; } };

console.log(`poi content — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, total = 0;
const score = (ok: boolean, what: string) => { total++; if (ok) pass++; else console.log(`  FAIL ${what}`); };

// Seed.
const ANCHORS = ['Tarrow Ford', 'Elm Reach', 'The Sunken Abbey'];
const WORLD = 'A cold northern kingdom of river valleys and moorland; its lords quarrel over tolls on the rivers.';
const LORE = 'The Ashen Dales: wet moorland cut by three rivers. Drovers move sheep between the fords; peat cutters work the high bogs. The old abbey drowned in a flood two generations ago.';
for (let n = 0; n < RUNS; n++) {
  const raw = await complete(buildPoiSeedPrompt(WORLD, 'The Ashen Dales', LORE, ANCHORS, 4), 'Write them now.');
  const seeds = readPoiSeeds(json(raw), ANCHORS, () => 'north');
  const troubled = seeds.filter(s => s.trouble).length;
  console.log(`seed ${n + 1}: ${seeds.map(s => `${s.name}${s.quest ? ' [quest]' : ''} — ${s.description}`).join('\n   ')}`);
  score(seeds.length === 4, `seed ${n + 1}: 4 asked, ${seeds.length} usable`);
  score(troubled >= 1 && troubled < seeds.length, `seed ${n + 1}: some but not all troubled (${troubled}/${seeds.length})`);
  score(seeds.every(s => !s.trouble || s.quest), `seed ${n + 1}: every trouble has its quest`);
  score(!seeds.some(s => /\b(cave|caves|dungeon|lair|village|town|hamlet|keep|castle)\b/i.test(s.name)), `seed ${n + 1}: no dungeons or settlements`);
  score(!seeds.some(s => /\b(well|milestone|waystone|signpost|bridge|cairn|trough|crossroads?)\b/i.test(s.name)), `seed ${n + 1}: no ordinary countryside features (${seeds.map(s => s.name).join(', ')})`);
}

// Hook.
type HookCase = { label: string; reward: PoiReward; input: string; check: (h: { hook: string; finds: string; reward: string }) => boolean; what: string };
const CASES: HookCase[] = [
  {
    label: 'builds on the chat', reward: { kind: 'coin', sp: 9 },
    input: poiHookInput('The Mill Sluice', 'Hollin Bridge', 'well', null, null, ["Odo: My lad hasn't been right since he swam by the old sluice. Fever every night.", 'Wren: Has anyone else gone near it?']),
    check: h => /\b(sick|ill|illness|fever|unwell|foul|rot|stagnant|poison|tainted|scum|slick|slime|algae|sheen|milky|film|froth|stench|reek|dead fish|carcass|sewage|bloat)\w*/i.test(`${h.hook} ${h.finds}`), what: 'a sign of sickness or foul water',
  },
  {
    label: 'invents no trouble', reward: { kind: 'item', name: '' },
    input: poiHookInput('Gallows Oak', 'the Ashen Dales', 'other', '# Gallows Oak\n\nA lone oak on a bare rise, rope scars on its lowest bough.', null, ['Wren: Pretty view from up here.']),
    check: h => !/\b(curse|cursed|plague|sick|poison)\w*/i.test(`${h.hook} ${h.finds}`), what: 'no curse, plague or sickness made up',
  },
  {
    label: 'a clue names its place', reward: { kind: 'rumor', target: 'x', name: 'The Weeping Stair' },
    input: poiHookInput("Drover's Stone", 'the Ashen Dales', 'shrine', "# Drover's Stone\n\nA standing stone where drovers leave a coin for luck.", null, []),
    check: h => h.reward.toLowerCase().includes('weeping stair'), what: 'the reward names The Weeping Stair',
  },
];
for (const c of CASES) for (let n = 0; n < RUNS; n++) {
  const got = readPoiHook(await complete(poiHookRules(c.reward), c.input, POI_HOOK_SCHEMA));
  if (n === 0 && got) console.log(`hook ${c.label}: ${got.hook} | ${got.finds} | ${got.reward}`);
  score(!!got && c.check(got), `hook ${c.label} ${n + 1}: ${c.what}${got ? ` — got "${got.hook} ${got.finds} / ${got.reward}"` : ' — no reply'}`);
}
console.log(`\n${pass}/${total}`);
