// PROBE — a boss's set-piece tellings and setback lines re-dressed for the room it's fought in (combat/battlefield.ts
// dressPrompt / applyDress), on the local model, in the test arena (testBattle/arena.ts, its room through roomKey).
// Read it: is each telling only the wind-up (nobody caught yet), and does it use the room's things and nothing else?
//   npx tsx experiments/boss-dress/dress.ts the-pale-count boss-1a657b84   (from packages/api)   REPS=1
process.env.LLM_STUB = '1';
const { readBoss } = await import('@/testBattle/bosses.ts');
const { readTestArena } = await import('@/testBattle/arena.ts');
const { roomKey } = await import('@/dungeon/index.ts');
const { dressPrompt, applyDress } = await import('@/combat/battlefield.ts');
const { Creature } = await import('@/domain/creature.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

const arena = await readTestArena();
const room = roomKey(arena, arena.rooms[0]!);
console.log(`ROOM ${room}`);
for (const id of process.argv.slice(2)) {
  for (let rep = 1; rep <= Number(process.env.REPS ?? 1); rep++) {
    const boss = Creature.from(await readBoss(id));
    const started = Date.now();
    const raw = await post(dressPrompt(boss, room));
    if (process.env.RAW) console.log(`RAW ${raw.slice(0, 4000)}`);
    const before = boss.battlefieldActions.map(a => a.telegraphs?.[0] ?? a.telegraph);
    // As dress(): once more if it answered for only some.
    if (!applyDress(boss, raw)) { console.log('  (partial — asked again)'); applyDress(boss, await post(dressPrompt(boss, room))); }
    console.log(`\n===== ${boss.name} (${((Date.now() - started) / 1000).toFixed(1)}s) =====`);
    boss.battlefieldActions.forEach((a, i) => console.log(`[${a.name}] was: ${before[i]}\n${(a.telegraphs ?? [a.telegraph]).map(t => `  - ${t}`).join('\n')}`));
    for (const s of boss.setbacks) console.log(`[setback ${s.effect.kind}] ${s.line}`);
  }
}
process.exit(0);
