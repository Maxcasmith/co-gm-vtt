// PROBE — the staged dungeon (dungeon/manifestStages.ts) end to end on the local model: the crawl's text chain (premise,
// synopsis, lore, goal), then generateDungeon with no config (manifest, layout, placement, story pass — no images, no
// paid calls), timed per stage and scored on the checklist (checklist.ts) beside the saved Castle Black.
//   npx tsx experiments/manifest-split/compare.ts   (from packages/api; ONLY=castle|shrine|keep to run one)
// Writes new templates into storage/creature-catalogue.json — back it up first and restore after.
// Castle Black is built from its saved synopsis, lore and goal (its chain is timed, not used), so it is judged on the
// same story; the other two are built from their own chain, as a new crawl would be.
process.env.LLM_STUB = '1';
import { readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import type { Dungeon } from 'shared';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { generateDungeon } = await import('@/dungeon/index.ts');
const { buildDungeonCrawlPremisePrompt, buildDungeonScenarioSynopsisPrompt, buildDungeonLorePrompt, buildDungeonScenarioGoalPrompt } = await import('@/prompts.ts');
const { parseLlmJson } = await import('@/utils/llmJson.ts');
const { stripFence } = await import('@/dungeon/lore.ts');
const local = await import('./local.ts');
const { localAdapter, localJudge, resetCalls } = local;
const { score, report } = await import('./checklist.ts');

const OUT = process.env.OUT ?? `${tmpdir()}/manifest-split`;
const CB = 'storage/saved-adventures/castle-black';
const cbGen = JSON.parse(readFileSync(`${CB}/crawlgen.json`, 'utf8')) as { synopsis: string; chain?: { id: string; name: string; description: string }[]; dungeonId: string };
const cbTags = (JSON.parse(readFileSync(`${CB}/meta.json`, 'utf8')) as { tags: string[] }).tags;
const SCENARIOS = [
  { key: 'castle', name: 'Castle Black', tags: cbTags, saved: { synopsis: cbGen.synopsis, lore: readFileSync(`${CB}/lore.md`, 'utf8'), opening: (cbGen.chain ?? []).slice(0, 1) } },
  { key: 'shrine', name: 'The Sunken Shrine', tags: ['Flooded Temple', 'Fish-folk Cult', 'Aquatic Horror'] },
  { key: 'keep', name: 'Gallowmere Keep', tags: ['Bandit Hillfort', 'Frontier Raiders', 'Low Fantasy'] },
].filter(s => !process.env.ONLY || s.key === process.env.ONLY);

/** A chain call's JSON, or {} — crawlGen guards these the same way. */
const json = <T>(raw: string): Partial<T> => { try { return parseLlmJson<T>(raw); } catch { return {}; } };
const secs = (t0: number) => Math.round((Date.now() - t0) / 1000);
const timed = async <T>(log: string[], label: string, fn: () => Promise<T>): Promise<T> => { const t0 = Date.now(); const out = await fn(); log.push(`${label}: ${secs(t0)}s`); return out; };

// The saved one in today's shape (strands as questlines): the test fixture.
const saved = JSON.parse(readFileSync('src/dungeon/fixtures/castle-black.json', 'utf8')) as Dungeon;
if (!process.env.ONLY || process.env.ONLY === 'castle') console.log(report('Castle Black (saved)', await score(saved, localJudge)));

for (const s of SCENARIOS) {
  resetCalls();
  const times: string[] = [];
  const t0 = Date.now();
  // The crawl's chain, as crawlGen runs it.
  const premise = await timed(times, 'premise', async () => json<{ premise?: string }>(await localAdapter.stream(buildDungeonCrawlPremisePrompt(s.tags, s.name), () => {})).premise ?? s.tags.join(', '));
  const synopsis = await timed(times, 'synopsis', async () => json<{ synopsis?: string }>(await localAdapter.stream(buildDungeonScenarioSynopsisPrompt(s.tags, s.name, premise), () => {})).synopsis ?? premise);
  const lore = await timed(times, 'lore', async () => stripFence(await localAdapter.stream(buildDungeonLorePrompt(s.tags, s.name, premise, synopsis), () => {})));
  const goal = await timed(times, 'goal', async () => { const g = json<{ id?: string; name?: string; description?: string }>(await localAdapter.complete(buildDungeonScenarioGoalPrompt(synopsis, 'dungeon-crawl', []))); return g.name && g.description ? [{ id: g.id || 'goal', name: g.name, description: g.description }] : []; });
  const use = s.saved ?? { synopsis, lore, opening: goal };
  // The dungeon: every stage generateDungeon reports, timed from one to the next.
  let stage = 'start', mark = Date.now();
  const d = await generateDungeon(s.name, 'dungeon-crawl', localAdapter, use.synopsis, {
    roomRange: [14, 20], opening: use.opening, lore: use.lore,
    onProgress: m => { const base = m.replace(/\s*\(\d+\/\d+\)…?$/, '').replace(/…$/, ''); if (base !== stage) { if (stage !== 'start') times.push(`${stage}: ${secs(mark)}s`); stage = base; mark = Date.now(); } },
  });
  times.push(`${stage}: ${secs(mark)}s`);
  const total = secs(t0);
  console.log(`== ${s.name}: ${local.calls} calls, ${total}s (${(total / 60).toFixed(1)} min)\n  ${times.join(' · ')}`);
  const answers = await score(d, localJudge);
  console.log(report(`${s.name} (staged)`, answers));
  writeFileSync(`${OUT}-${s.key}.json`, JSON.stringify(d, null, 2));
  writeFileSync(`${OUT}-${s.key}.md`, [`# ${s.name} — ${answers.filter(a => a.pass).length}/50, ${total}s`, '', ...times.map(x => `- ${x}`), '', '## Checklist', ...answers.map(a => `- ${a.pass ? '✓' : '✗'} ${a.n}. ${a.question}${a.why ? ` — ${a.why}` : ''}`), '', '## Rooms',
    ...d.rooms.map(r => `### ${r.name}\n${r.description ?? '_no description_'}\n- details: ${(r.dressing ?? []).join(' · ')}\n- hidden: ${(r.hiddenDressing ?? []).map(h => h.text).join(' · ')}`),
    '', '## Threads', ...(d.questlines ?? []).map(t => `- **${t.name}**${t.revealed ? ' (revealed)' : ''}: ${t.premise} — stakes: ${t.stakes}\n  - leads: ${(t.leads ?? []).map(l => l.note).join(' | ')}`),
    '', '## Story', d.story ? `${d.story.core}\n- truths: ${d.story.truths.map(t => t.statement).join(' | ')}\n- triggers: ${d.story.triggers.map(t => `${t.note}${t.setback ? ' (setback)' : ''}`).join(' | ')}` : '_none_'].join('\n'));
  console.log(`  written: ${OUT}-${s.key}.md`);
}
process.exit(0);
