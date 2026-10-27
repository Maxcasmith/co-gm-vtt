// EXPERIMENTS ONLY. The staged manifest (rooms only — no layout, images or boss) on the local model from a campaign's
// saved story, then the repeat scan over every room's prose and loot: the same notice in room after room.
//   npx tsx experiments/room-words/repeats.ts [campaign]   (from packages/api; default get-famous-or-die-trying)
process.env.LLM_STUB = '1';
import { readFileSync } from 'node:fs';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { fetchManifest } = await import('@/dungeon/manifest.ts');
const { repeatedPhrases } = await import('@/dungeon/manifestStages.ts');
const { localAdapter } = await import('../manifest-split/local.ts');

const slug = process.argv[2] ?? 'get-famous-or-die-trying';
const gen = JSON.parse(readFileSync(`storage/campaigns/${slug}/crawlgen.json`, 'utf8')) as { synopsis: string; opening?: unknown[] };
const lore = readFileSync(`storage/campaigns/${slug}/lore.md`, 'utf8');
const started = Date.now();
const m = await fetchManifest(slug, 'dungeon-crawl', localAdapter, gen.synopsis, [5, 7], 4, 1, () => {}, (gen.opening ?? []) as never, undefined, undefined, lore, undefined, s => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${s}`));

const texts = m.rooms.map(r => [r.description ?? '', ...(r.dressing ?? []), ...(r.hiddenDressing ?? []).map(h => h.text), ...(r.loot ?? []).flatMap(l => [l.name, ...(l.contents ?? [])])]);
m.rooms.forEach(r => console.log(`\n## ${r.name}\n${r.description}\n${(r.dressing ?? []).map(t => `- ${(r.spotlight ?? []).includes(t) ? '[spot] ' : ''}${t}`).join('\n')}\n${(r.hiddenDressing ?? []).map(h => `- [hidden] ${h.text}`).join('\n')}\n${(r.loot ?? []).map(l => `- [loot] ${l.name}: ${(l.contents ?? []).join('; ')}`).join('\n')}`));
const repeats = repeatedPhrases(texts);
console.log(`\nrepeats (4-word runs in 3+ rooms): ${repeats.size}`);
for (const [k, ix] of repeats) console.log(`  "${k}" — ${ix.map(i => m.rooms[i]!.name).join(' | ')}`);
