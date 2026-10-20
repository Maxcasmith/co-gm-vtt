// PROBE — does the full dungeon manifest call (dungeon/manifest.ts fetchManifest) give every creature a sensible role and
// the one boss the Boss role with Multiattack + a Recharge action? Local model only.
//   npx tsx experiments/boss-skeleton/manifest.ts   (from packages/api)
// Writes new templates into storage/creature-catalogue.json — back it up first and restore after.
process.env.LLM_STUB = '1';
import type { StoryProviderAdapter } from '@/providers/index.ts';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { fetchManifest } = await import('@/dungeon/manifest.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 30000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const provider = { complete: post, stream: async (p: string, on: (t: string) => void) => { const x = await post(p); on(x); return x; } } as unknown as StoryProviderAdapter;

const SCENARIOS: [string, string, string][] = [
  ['Castle Black', 'gothic horror castle', 'A vampire count rules the valley from his castle, taking a blood tithe; the party comes to end him and rescue a captive.'],
  ['The Sunken Shrine', 'flooded temple ruin', 'Fish-folk cultists serve a drowned priestess who calls on something below the water.'],
  ['Gallowmere Keep', 'bandit hillfort', 'The bandit warlord Red Vasska and her archers raid the trade road; the party is hired to break the gang.'],
];
for (let rep = 0; rep < Number(process.env.REPS ?? 1); rep++) for (const [name, type, story] of SCENARIOS) {
  const m = await fetchManifest(name, type, provider, story, [6, 9], 3, 3);
  console.log(`== ${name}: ${m.rooms.length} rooms`);
  for (const r of m.rooms) for (const c of (r.creatures ?? []) as { name: string; role?: string; isBoss?: boolean; multiattack?: number; actions?: { kind: string; recharge?: number }[]; attacks?: { name: string; range?: number }[] }[])
    console.log(`  ${r.name} / ${c.name}: role=${c.role ?? '(none)'}${c.isBoss ? ' BOSS' : ''} multi=${c.multiattack ?? '-'} attacks=${(c.attacks ?? []).map(a => `${a.name}${a.range ? '@' + a.range : ''}`).join(',')} actions=${(c.actions ?? []).map(a => `${a.kind}${a.recharge ? '/R' + a.recharge : ''}`).join(',')}`);
}
process.exit(0);
