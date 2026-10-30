// EXPERIMENTS — PAID, one-off (Max named these models, 2026-10-29). The same abbey sample through writePuzzle once on each
// of deepseek-flash (medium), gpt-6-luna (medium) and gpt-6.1-sol (low), each solving its own clues. Random choices are
// seeded alike, so every model gets the same layer count, plan and rooms. Scored by the local judge (free), as sample.ts.
//   npx tsx experiments/puzzle-gen/compare.ts [hybrid]   (from packages/api; no LLM_STUB — this calls the real APIs)
// hybrid: one run — gpt-6.1-sol (low) designs (frame, mechanisms), gpt-6-luna (medium) writes the clues and solves.
await import('@/session-processor/imagePrompts.ts');
const { writePuzzle } = await import('@/dungeon/puzzleStage.ts');
const { buildAdapter, getTierApiKey } = await import('@/providers/index.ts');
const { getConfig } = await import('@/storage.ts');
const { post, localAdapter } = await import('../manifest-split/local.ts');
const { scorePuzzle } = await import('./rubric.ts');
type Stage = Parameters<typeof writePuzzle>;

const seeded = (seed: number) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const P = (name: string, purpose: string, connectsTo: string[], extra = {}) => ({ name, size: 'medium', purpose, connectsTo, phase: 'between', signature: '', ...extra });
const ctx = { name: "Saint Hesper's Abbey", dungeonType: 'dungeon-crawl', story: 'The abbey sank into the marsh a generation ago. Its last prior still keeps it, and a novice from the village is held in the cell beneath the chapel.', opening: [], partyLevel: 3, roomRange: [6, 8], crawl: true, timeBlock: '', genreBlock: '', themeFallback: 'use a fitting theme', puzzleDifficulty: 'medium' } as unknown as Stage[0];
const skeleton = { threads: [
  { id: 'held', name: 'The Held Novice', premise: 'Brother Aldo, a village novice, is held in the cell beneath the chapel; the prior means to give him to the marsh at the next tide.', stakes: 'The village loses its last healer.', revealed: true, milestones: [] },
  { id: 'thing', name: 'The Drowned Reliquary', premise: 'The founding relic, a tide-glass, keeps the marsh from the village; the prior hoards it.', stakes: 'The marsh takes the village.', revealed: false, milestones: [] }],
  creatures: [{ id: 'captive', name: 'Brother Aldo', thread: 'held' }, { id: 'boss', name: 'Prior Maelis', thread: 'thing', isBoss: true }, { id: 'beast', name: 'the cloister eel' }],
  things: [{ id: 'relic', item: 'the tide-glass', thread: 'thing' }], leads: [] } as unknown as Stage[1];
const plan = [P('Flooded Narthex', 'the way in', ['Cloister'], { role: 'entrance' }), P('Cloister', 'a sunken garden walk', ['Scriptorium', 'Refectory', 'Chapel']), P('Scriptorium', 'where the records were copied', []), P('Refectory', 'the long dining hall', []), P('Chapel', "the prior's chapel", ['Novice Cell'], { phase: 'climax' }), P('Novice Cell', 'a cell below the chapel', [])];
const doors = [{ between: ['Chapel', 'Novice Cell'], state: 'locked', key: { item: 'a barnacled iron key', room: 'Scriptorium' } }] as unknown as Stage[4];
const placement = { place: { captive: 'Novice Cell', boss: 'Chapel', beast: 'Cloister', relic: 'Chapel' }, rooms: {} } as unknown as Stage[5];
const rooms = plan.map(r => ({ name: r.name, size: r.size, connectsTo: r.connectsTo, ...(r.name === 'Scriptorium' ? { loot: [{ name: 'Barnacled iron key', hideDC: -99, contents: ['a barnacled iron key'] }] } : {}), ...(r.name === 'Chapel' ? { doors: [{ toRoom: 'Novice Cell', state: 'locked' as const, keyName: 'Barnacled iron key' }] } : {}) }));

const config = await getConfig();
const models = [
  { label: 'deepseek-flash (medium)', tier: { provider: 'deepseek', model: 'deepseek-flash', effort: 'medium' } },
  { label: 'gpt-6-luna (medium)', tier: { provider: 'openai', model: 'gpt-6-luna', effort: 'medium' } },
  { label: 'gpt-6.1-sol (low)', tier: { provider: 'openai', model: 'gpt-6.1-sol', effort: 'low' } },
] as const;
const realRandom = Math.random;
const hybrid = process.argv[2] === 'hybrid';
const adapterFor = (tier: object) => buildAdapter(tier as never, getTierApiKey(config.apiKeys, tier as never));
const runs = hybrid ? [{ label: 'HYBRID — sol (low) designs, luna (medium) clues + solver', tier: models[2].tier, clues: models[1].tier }] : models.map(m => ({ ...m, clues: undefined }));
const { placePuzzle } = await import('@/dungeon/puzzlePlace.ts');
for (const m of runs) {
  Math.random = seeded(20261029);
  const adapter = adapterFor(m.tier);
  const cheap = m.clues ? adapterFor(m.clues) : undefined;
  const started = Date.now();
  let got: Awaited<ReturnType<typeof writePuzzle>> = null;
  try { got = await writePuzzle(ctx, skeleton, [], plan as never, doors, placement, adapter, () => {}, () => {}, undefined, cheap ? { clues: cheap, solver: cheap } : {}); }
  catch (err) { console.log(`\n================ ${m.label} — ERROR: ${err instanceof Error ? err.message : String(err)}`); continue; }
  finally { Math.random = realRandom; }
  console.log(`\n================ ${m.label} (${Math.round((Date.now() - started) / 1000)}s) ================`);
  if (!got) { console.log('NO PUZZLE'); continue; }
  const { draft } = got;
  console.log(`"${draft.title}" — by ${draft.builder}\nWhy: ${draft.why}`);
  for (const [n, l] of draft.layers.entries()) {
    console.log(`\n-- Layer ${n + 1}: ${l.role}, ${l.shape}, in ${l.room} — ${l.object}\n   Sees: ${l.spotlight}`);
    if (l.options.length) console.log(`   Options: ${l.options.join(' | ')}`);
    console.log(`   Answer: ${l.answer.join(', ')}${l.key ? `  [key: ${l.key.item}, held by ${l.key.holder}]` : ''}`);
    if (l.yields) console.log(`   Inside for the next: ${l.yields.item}${l.yields.text ? ` — "${l.yields.text}"` : ''}`);
    console.log(`   Stakes: ${l.stakes} — ${l.penalty}${l.telegraph ? `\n   Telegraph: ${l.telegraph}` : ''}`);
    for (const c of l.clues) console.log(`   Clue (${c.withPuzzle ? 'with the puzzle' : `hidden: ${c.hidden}`}) "${c.title}": ${c.text}`);
  }
  // Where each clue really lies, beside where its text says it is.
  const placed = structuredClone(rooms);
  placePuzzle(got, skeleton, placed as never);
  for (const l of draft.layers) for (const c of l.clues.filter(x => !x.withPuzzle)) console.log(`   PLACED "${c.title}" in ${placed.find(r => (r.loot ?? []).some(x => (x.contents ?? []).some(t => t.toLowerCase() === c.title.trim().toLowerCase())))?.name ?? '?'} — its text says: ${c.hidden}`);
  const sc = await scorePuzzle(got, skeleton, rooms as never, p => post(p, 'low'), localAdapter);
  console.log(`\n   PUZZLE ${sc.puzzle.score}/10${sc.puzzle.failed.length ? ` — failed: ${sc.puzzle.failed.join('; ')}` : ''}`);
  for (const c of sc.clues) console.log(`   CLUE "${c.title}" (layer ${c.layer}) ${c.score.score}/10${c.score.failed.length ? ` — failed: ${c.score.failed.join('; ')}` : ''}`);
}
