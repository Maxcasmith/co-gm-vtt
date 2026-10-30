// EXPERIMENTS ONLY — local model. One fixed sample input through the puzzle stage alone (puzzleStage.ts writePuzzle),
// N times, printing every puzzle in full. Nothing is written to storage.
//   npx tsx experiments/puzzle-gen/sample.ts [runs per sample] [difficulty]   (from packages/api)
process.env.LLM_STUB = '1';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { writePuzzle } = await import('@/dungeon/puzzleStage.ts');
const { localAdapter, post } = await import('../manifest-split/local.ts');
const { scorePuzzle } = await import('./rubric.ts');
type Stage = Parameters<typeof writePuzzle>;

const runs = Number(process.argv[2] ?? 5);
const difficulty = (process.argv[3] ?? 'medium') as 'easy' | 'medium' | 'hard';

// Samples in different settings, so a fix that only suits one stands out (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
// Each: a captive behind a locked door whose key lies elsewhere, a boss, a story thing.
const P = (name: string, purpose: string, connectsTo: string[], extra = {}) => ({ name, size: 'medium', purpose, connectsTo, phase: 'between', signature: '', ...extra });
interface Sample { label: string; story: string; threads: unknown[]; creatures: unknown[]; things: unknown[]; plan: ReturnType<typeof P>[]; door: [string, string]; key: { item: string; room: string; loot: string }; place: Record<string, string> }
const samples: Sample[] = [
  {
    label: "Saint Hesper's Abbey", story: 'The abbey sank into the marsh a generation ago. Its last prior still keeps it, and a novice from the village is held in the cell beneath the chapel.',
    threads: [{ id: 'held', name: 'The Held Novice', premise: 'Brother Aldo, a village novice, is held in the cell beneath the chapel; the prior means to give him to the marsh at the next tide.', stakes: 'The village loses its last healer.', revealed: true, milestones: [] },
      { id: 'thing', name: 'The Drowned Reliquary', premise: 'The founding relic, a tide-glass, keeps the marsh from the village; the prior hoards it.', stakes: 'The marsh takes the village.', revealed: false, milestones: [] }],
    creatures: [{ id: 'captive', name: 'Brother Aldo', thread: 'held' }, { id: 'boss', name: 'Prior Maelis', thread: 'thing', isBoss: true }, { id: 'beast', name: 'the cloister eel' }],
    things: [{ id: 'relic', item: 'the tide-glass', thread: 'thing' }],
    plan: [P('Flooded Narthex', 'the way in', ['Cloister'], { role: 'entrance' }), P('Cloister', 'a sunken garden walk', ['Scriptorium', 'Refectory', 'Chapel']), P('Scriptorium', 'where the records were copied', []), P('Refectory', 'the long dining hall', []), P('Chapel', "the prior's chapel", ['Novice Cell'], { phase: 'climax' }), P('Novice Cell', 'a cell below the chapel', [])],
    door: ['Chapel', 'Novice Cell'], key: { item: 'a barnacled iron key', room: 'Scriptorium', loot: 'Barnacled iron key' },
    place: { captive: 'Novice Cell', boss: 'Chapel', beast: 'Cloister', relic: 'Chapel' },
  },
  {
    label: 'The Gearwright Foundry', story: 'A foundry that never stops running. Its overseer has locked a runaway apprentice in the casting vault for knowing too much.',
    threads: [{ id: 'held', name: 'The Locked Apprentice', premise: 'Pell, an apprentice who saw the overseer falsify the safety ledger, is locked in the casting vault.', stakes: 'The next pour kills the crew.', revealed: true, milestones: [] },
      { id: 'thing', name: 'The True Ledger', premise: 'The real safety ledger proves the furnaces will burst; the overseer keeps it.', stakes: 'The district burns.', revealed: false, milestones: [] }],
    creatures: [{ id: 'captive', name: 'Pell', thread: 'held' }, { id: 'boss', name: 'Overseer Grane', thread: 'thing', isBoss: true }, { id: 'beast', name: 'a clockwork hound' }],
    things: [{ id: 'relic', item: 'the true safety ledger', thread: 'thing' }],
    plan: [P('Loading Yard', 'the way in', ['Furnace Floor'], { role: 'entrance' }), P('Furnace Floor', 'the roaring heart of the works', ['Foreman Office', 'Pattern Shop', 'Overseer Gallery']), P('Foreman Office', 'a cramped office of rotas and keys', []), P('Pattern Shop', 'where wooden moulds are carved', []), P('Overseer Gallery', 'a walkway above the floor', ['Casting Vault'], { phase: 'climax' }), P('Casting Vault', 'a sealed vault where castings cool', [])],
    door: ['Overseer Gallery', 'Casting Vault'], key: { item: 'a soot-black vault key', room: 'Foreman Office', loot: 'Soot-black vault key' },
    place: { captive: 'Casting Vault', boss: 'Overseer Gallery', beast: 'Furnace Floor', relic: 'Overseer Gallery' },
  },
  {
    label: 'The Derelict Meridian', story: 'A drifting cargo ship whose warden drone has turned on the crew. One survivor sleeps in a locked stasis bay.',
    threads: [{ id: 'held', name: 'The Last Sleeper', premise: 'Engineer Osei is in stasis in the locked bay; the warden drone means to vent the bay.', stakes: 'The only one who can fly the ship dies.', revealed: true, milestones: [] },
      { id: 'thing', name: 'The Nav Core', premise: 'The nav core holds the way home; the drone has hidden it.', stakes: 'No one gets home.', revealed: false, milestones: [] }],
    creatures: [{ id: 'captive', name: 'Engineer Osei', thread: 'held' }, { id: 'boss', name: 'the warden drone', thread: 'thing', isBoss: true }, { id: 'beast', name: 'a maintenance crawler' }],
    things: [{ id: 'relic', item: 'the nav core', thread: 'thing' }],
    plan: [P('Airlock', 'the way in', ['Spine Corridor'], { role: 'entrance' }), P('Spine Corridor', 'the ship’s long central passage', ['Quartermaster Office', 'Mess', 'Bridge']), P('Quartermaster Office', 'stores and requisitions', []), P('Mess', 'the crew mess', []), P('Bridge', 'the command deck', ['Stasis Bay'], { phase: 'climax' }), P('Stasis Bay', 'a sealed bay of sleep pods', [])],
    door: ['Bridge', 'Stasis Bay'], key: { item: 'a scratched red keycard', room: 'Quartermaster Office', loot: 'Scratched red keycard' },
    place: { captive: 'Stasis Bay', boss: 'Bridge', beast: 'Spine Corridor', relic: 'Bridge' },
  },
];
const puzzleScores: number[] = [], clueScores: number[] = [];
let made = 0, tried = 0;

for (const sm of samples) for (let i = 1; i <= runs; i++) {
  tried++;
  const ctx = { name: sm.label, dungeonType: 'dungeon-crawl', story: sm.story, opening: [], partyLevel: 3, roomRange: [6, 8], crawl: true, timeBlock: '', genreBlock: '', themeFallback: 'use a fitting theme', puzzleDifficulty: difficulty } as unknown as Stage[0];
  const skeleton = { threads: sm.threads, creatures: sm.creatures, things: sm.things, leads: [] } as unknown as Stage[1];
  const plan = sm.plan as unknown as Stage[3];
  const doors = [{ between: sm.door, state: 'locked', key: { item: sm.key.item, room: sm.key.room } }] as unknown as Stage[4];
  const placement = { place: sm.place, rooms: {} } as unknown as Stage[5];
  const rooms = sm.plan.map(r => ({ name: r.name, size: r.size, connectsTo: r.connectsTo,
    ...(r.name === sm.key.room ? { loot: [{ name: sm.key.loot, hideDC: -99, contents: [sm.key.item] }] } : {}),
    ...(r.name === sm.door[0] ? { doors: [{ toRoom: sm.door[1], state: 'locked' as const, keyName: sm.key.loot }] } : {}) }));

  const started = Date.now();
  const got = await writePuzzle(ctx, skeleton, [], plan, doors, placement, localAdapter, () => {}, () => {});
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`\n================ ${sm.label} — RUN ${i} (${secs}s) ================`);
  if (!got) { console.log('NO PUZZLE'); continue; }
  made++;
  const { draft } = got;
  console.log(`"${draft.title}" — by ${draft.builder}\nWhy: ${draft.why}`);
  for (const [n, l] of draft.layers.entries()) {
    console.log(`\n-- Layer ${n + 1}: ${l.role}, ${l.shape}, in ${l.room} — ${l.object}`);
    console.log(`   Sees: ${l.spotlight}`);
    if (l.options.length) console.log(`   Options: ${l.options.join(' | ')}`);
    console.log(`   Answer: ${l.answer.join(', ') || '(its key)'}${l.key ? `  [key: ${l.key.item}, held by ${l.key.holder}]` : ''}`);
    if (l.yields) console.log(`   Inside for the next: ${l.yields.item}${l.yields.text ? ` — "${l.yields.text}"` : ''}`);
    console.log(`   Stakes: ${l.stakes} — ${l.penalty}${l.telegraph ? `\n   Telegraph: ${l.telegraph}` : ''}`);
    for (const c of l.clues) console.log(`   Clue (${c.withPuzzle ? 'with the puzzle' : `hidden: ${c.hidden}`}) "${c.title}": ${c.text}`);
    console.log(`   Hints: ${l.hints.map((h, x) => `${x + 1}) ${h}`).join('  ')}`);
  }
  const sc = await scorePuzzle(got, skeleton, rooms as never, p => post(p, process.env.EFFORT ?? 'low'), localAdapter);
  puzzleScores.push(sc.puzzle.score);
  console.log(`\n   PUZZLE ${sc.puzzle.score}/10${sc.puzzle.failed.length ? ` — failed: ${sc.puzzle.failed.join('; ')}` : ''}`);
  for (const c of sc.clues) { clueScores.push(c.score.score); console.log(`   CLUE "${c.title}" (layer ${c.layer}) ${c.score.score}/10${c.score.failed.length ? ` — failed: ${c.score.failed.join('; ')}` : ''}`); }
}
const avg = (xs: number[]) => xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '-';
console.log(`\n== ${made}/${tried} puzzles; average puzzle ${avg(puzzleScores)}/10, average clue ${avg(clueScores)}/10 (${clueScores.length} clues)`);
