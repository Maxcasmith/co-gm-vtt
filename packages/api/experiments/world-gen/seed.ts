// PROBE — the continent-aware world seed and regions frame on the local model: does it return one
// name and hook per continent, write the start region to fit its cell, and keep every region on a
// listed, unshared cell?   (from packages/api)
//   npx tsx experiments/world-gen/seed.ts   SEED=abc   CONCEPT="name|description"   TAGS=a,b
process.env.LLM_STUB = '1';
import { landmassOf } from 'shared';
const { buildWorldSeedPrompt, buildRegionsFramePrompt, buildContinentFramePrompt, buildContinentsPrompt } = await import('@/prompts.ts');
const { continentCells, cellsText, assignCells, pickCells } = await import('@/worldMap.ts');
const { parseLlmJson } = await import('@/utils/llmJson.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

const seed = process.env.SEED ?? 'probe-world';
const [name, description] = (process.env.CONCEPT ?? 'Embers of the Old Crown|A fractured kingdom of feuding houses and old magic').split('|');
const tags = (process.env.TAGS ?? 'high fantasy,intrigue').split(',');
const land = landmassOf(seed);
const ids = land.seeds.filter(s => s.kind === 'continent').map(s => s.id);
const regionCount = 12; // ponytail: the probe's region count; real worlds pick 10–20
const cells = pickCells(continentCells(land, 'c0', regionCount), regionCount);
const start = cells.find(c => c.start)!;
console.log(`${ids.length} continents, ${cells.length} cells; start ${cellsText([start])}\n`);

type Seed = { world?: { name?: string; overview?: string }; region?: { name?: string; description?: string; tension?: string; grid?: unknown } };
// Retried once on a malformed reply, as worldGen's ask() does.
const json = async <T>(prompt: string): Promise<T> => { try { return parseLlmJson<T>(await post(prompt)); } catch { return parseLlmJson<T>(await post(prompt)); } };
const got = await json<Seed>(buildWorldSeedPrompt(tags, name!, description!, { continentCount: ids.length, cells: { start: cellsText([start]) } }));
const named = await json<{ continents?: Array<{ name?: string; hook?: string }> }>(buildContinentsPrompt(`# ${got.world?.name}\n${got.world?.overview}`, got.region?.name ?? 'the start', ids.length));
const continents = named.continents ?? [];
console.log(`WORLD ${got.world?.name}\nSTART REGION ${got.region?.name} — ${got.region?.description}\n`);
console.log(`CONTINENTS (${continents.length} / ${ids.length}):`);
for (const c of continents) console.log(`  ${c.name} — ${c.hook}`);

const summary = `# ${got.world?.name}\n${got.world?.overview}\n\nThis continent: ${continents[0]?.name} — ${continents[0]?.hook}`;
const frame = await json<{ regions?: Array<{ name?: string; description?: string; grid?: { col?: number; row?: number } }> }>(
  buildRegionsFramePrompt(summary, { name: got.region?.name ?? 'Start', description: got.region?.description ?? '', grid: { col: start.col, row: start.row }, tension: got.region?.tension ?? '' }, regionCount - 1, { text: cellsText(cells.filter(c => !c.start)), start: cellsText([start]) }),
);
const regions = frame.regions ?? [];
const asked = regions.map(r => `${r.grid?.col},${r.grid?.row}`);
const listed = new Set(cells.map(c => `${c.col},${c.row}`));
const offGrid = asked.filter(k => !listed.has(k) || k === `${start.col},${start.row}`).length;
const dupes = asked.length - new Set(asked).size;
const final = assignCells([start, ...regions.map(r => r.grid)], cells).slice(1);
console.log(`\nFRAME: ${regions.length} regions (asked ${regionCount - 1}); off-grid ${offGrid}, shared ${dupes}; ${final.filter(Boolean).length} placed after assignCells`);
for (const [i, r] of regions.entries()) {
  const cell = cells.find(c => c.col === final[i]?.col && c.row === final[i]?.row);
  console.log(`  [${asked[i]}${final[i] && `${final[i]!.col},${final[i]!.row}` !== asked[i] ? ` → ${final[i]!.col},${final[i]!.row}` : ''}] ${cell ? `(${cell.coast ? 'coast' : 'inland'}, ${cell.ground})` : '(dropped)'} ${r.name} — ${r.description}`);
}

// The first far continent, as continentGen.ts frames it when the party sets sail for it.
const far = continents[1];
if (far?.name) {
  const farCells = pickCells(continentCells(land, ids[1]!, 8, land.centreHex(ids[1]!)), 8);
  const farStart = farCells.find(c => c.start)!;
  const farSummary = `# ${got.world?.name}\n${got.world?.overview}\n\nThis continent: ${far.name} — ${far.hook}`;
  const cont = await json<{ regions?: Array<{ name?: string; description?: string; grid?: { col?: number; row?: number } }> }>(
    buildContinentFramePrompt(farSummary, { name: far.name, hook: far.hook ?? '' }, Math.min(8, farCells.length), { text: cellsText(farCells), start: cellsText([farStart]) }),
  );
  const placed = assignCells((cont.regions ?? []).map(r => r.grid), farCells);
  console.log(`\nFAR CONTINENT ${far.name} (${farCells.length} cells): ${cont.regions?.length ?? 0} regions, ${placed.filter(Boolean).length} placed`);
  for (const [i, r] of (cont.regions ?? []).entries()) {
    const cell = farCells.find(c => c.col === placed[i]?.col && c.row === placed[i]?.row);
    console.log(`  ${cell ? `(${cell.coast ? 'coast' : 'inland'}, ${cell.ground})` : '(dropped)'} ${r.name} — ${r.description}`);
  }
}
