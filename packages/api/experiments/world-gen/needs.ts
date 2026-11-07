// PROBE — "two sizes of need" (prompts.ts NEEDS_RULE): with the rule, does the settlement lore pass write a claimant's
// ask (an amount, a deadline) and the real fix as two separately named things, and say which one they ask the party
// for? Rebuilds one settlement's lore prompt from a real campaign's saved world-gen state, with and without the rule,
// on the local model only. Read by eye: the claimants' lines are printed.
//   CAMPAIGN=<slug> PASS=settlement|region|seed REGION=0 SETTLEMENT=0 RUNS=2 npx tsx experiments/world-gen/needs.ts   (from packages/api)
// 2026-11-06, gpt-oss-20b, test-campaign-06-11-26-16-11 Reedcross: the rule alone changed nothing (2/2 runs each way kept
// the creature's ask as one blurred "demands six barrels"); with the fixed **Who wants what** line shape, 4/4 runs split
// the ask (amount + deadline) from a named fix and its grantor. The fix is sometimes invented rather than the lore's own,
// and one grantor was nonsense (the hatchlings) — 20b noise, not fixed further.
// Same day, PASS=region: with the section 2/2 runs wrote split asks and fixes (none without), though the creature itself
// got no line in either. PASS=seed: currentState split ask (amount, deadline) from fix and grantor 2/2 (0/2 without); one
// seed reply came back as JSON this probe's plain parse couldn't read (the game's own parse repairs JSON).
//   Env: JEV_URL (http://192.168.0.118:8008), JEV_MODEL (openai/gpt-oss-20b), GREP (words to pick lines by, comma-separated)
process.env.LLM_STUB = '1';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { WorldGenState } from '@/worldGenCore.ts';
const { buildSettlementLorePrompt, buildRegionLorePrompt, buildWorldSeedPrompt } = await import('@/prompts.ts');
// Enter the import cycle at session.ts: entering at worldGenCore leaves session.ts reading worldGenEvents too early.
await import('@/session.ts');
const { briefText, neighbours, sizesOf, worldSummary } = await import('@/worldGenCore.ts');
const { STORAGE_ROOT } = await import('@/storage/index.ts');

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008', MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const dir = path.join(STORAGE_ROOT, 'campaigns', process.env.CAMPAIGN!);
const st = JSON.parse(readFileSync(path.join(dir, 'worldgen.json'), 'utf-8')) as WorldGenState;
const region = st.regions[Number(process.env.REGION ?? 0)]!, s = region.settlements[Number(process.env.SETTLEMENT ?? 0)]!;
const PASS = process.env.PASS ?? 'settlement';
const brief = (x: typeof s) => ({ name: x.name, tier: x.tier, ...(x.terrain ? { terrain: x.terrain } : {}), brief: briefText(x.brief) });
let lore = region.description;
try { lore = readFileSync(path.join(dir, 'entities', 'location', region.slug, 'background.md'), 'utf-8').slice(0, 4000); } catch { /* the region's description */ }
const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf-8')) as { tags: string[]; concept: { name: string; description: string } };
// worldGen.ts's own argument shapes for each pass (regionPrompt, settlementPrompt there aren't exported).
const withRule = PASS === 'seed' ? buildWorldSeedPrompt(meta.tags, meta.concept.name, meta.concept.description)
  : PASS === 'region' ? buildRegionLorePrompt(worldSummary(st), { name: region.name, description: region.description, faction: `${region.faction.name} — ${region.faction.description} Goals: ${region.faction.goals}`, tension: region.tension },
    neighbours(st, region), region.settlements.map(brief), region.sites.map(x => ({ name: x.name, brief: x.brief })))
  : buildSettlementLorePrompt(worldSummary(st), { name: region.name, faction: region.faction.name, lore }, brief(s), region.settlements.filter(x => x !== s).map(x => x.name), undefined, sizesOf(st));
// Baseline: the prompt as it was before 2026-11-06 — no rule, no Who wants what, no two sizes in currentState.
const without = withRule.replace(/Two sizes of need\.[^\n]*\n\n/, '').replace(/, \*\*Who wants what\*\* \([^)]*\)/, '').replace(/ For each one who wants something, [^"]*"/, '"');
if (without === withRule) throw new Error('nothing to strip from the prompt');
const GREP = (process.env.GREP ?? 'needs,asks,wants,demands,requests').split(',');

for (const [label, prompt] of [['without rule', without], ['with rule', withRule]] as const) {
  for (let n = 0; n < Number(process.env.RUNS ?? 2); n++) {
    const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: 12000, reasoning_effort: 'low', messages: [{ role: 'user', content: prompt }] }) });
    const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
    let text = raw;
    try { const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); text = PASS === 'seed' ? j.world?.currentState ?? '' : `${j.design ?? ''}\n${j.background ?? ''}`; } catch { /* raw */ }
    const lines = text.split(/(?<=[.!?])\s+|\n/).filter(l => GREP.some(g => l.toLowerCase().includes(g.toLowerCase())));
    console.log(`── ${label} ${n + 1}\n${lines.map(l => `  • ${l.trim()}`).join('\n')}\n`);
  }
}
