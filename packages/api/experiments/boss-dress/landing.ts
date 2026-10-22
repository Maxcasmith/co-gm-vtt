// PROBE — a set piece landing told (combat/battlefield.ts landingPrompt) and the per-hit flavour line
// (session-processor/imagePrompts.ts generateCombatFlavour), on the local model, in the test arena.
// Read it: does a landing name exactly who it caught (or nobody), and does a hit line end on the blow — never "it stays
// up / keeps fighting"?   npx tsx experiments/boss-dress/landing.ts the-pale-count   (from packages/api)   REPS=2
process.env.LLM_STUB = '1';
const { readBoss } = await import('@/testBattle/bosses.ts');
const { readTestArena } = await import('@/testBattle/arena.ts');
const { roomKey } = await import('@/dungeon/index.ts');
const { landingPrompt } = await import('@/combat/battlefield.ts');
const { generateCombatFlavour } = await import('@/session-processor/imagePrompts.ts');
const { Creature } = await import('@/domain/creature.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const SURVIVES = /\b(stays? (up|upright|standing|on (its|his|her) feet)|keeps? (fighting|standing|going)|still (standing|fighting|up)|fights on|survives?|refuses to (fall|die)|doesn'?t (fall|die))\b/i;

const arena = await readTestArena();
const room = roomKey(arena, arena.rooms[0]!);
const boss = Creature.from(await readBoss(process.argv[2] ?? 'the-pale-count'));
const piece = boss.battlefieldActions[0]!;
const { faredLine } = await import('@/combat/battlefield.ts');
type F = Parameters<typeof faredLine>[0];
const CASES: F[] = [
  [],
  [{ name: 'Gia', how: 'clipped', down: false }],
  [{ name: 'Gia', how: 'full', down: false, condition: 'Prone' }, { name: 'Bex', how: 'clear', down: false }],
  [{ name: 'Gia', how: 'full', down: true }],
];
for (let rep = 1; rep <= Number(process.env.REPS ?? 2); rep++) {
  for (const fared of CASES) {
    const told = piece.telegraphs?.[0] ?? piece.telegraph;
    const strike = (await post(landingPrompt(boss, piece, told, room))).trim();
    console.log(`LANDING ${/\b(Gia|Bex|hero|party|you)\b/i.test(strike) ? '!! names people: ' : ''}${strike} ${faredLine(fared)}`); // as landingOf
  }
}
let flagged = 0;
for (let i = 0; i < 10; i++) {
  const part = i % 3 === 0 ? 'tail' : undefined;
  const line = await generateCombatFlavour({ attackerName: 'Gia', targetName: boss.name, weaponName: 'longsword', hit: i % 4 !== 3, damage: 9, damageFormula: '1d8+3', total: 17, ac: 15, ...(part ? { targetPart: part } : {}), ...(i === 6 ? { partBroken: 'tail' } : {}) } as never, { complete: post } as never);
  if (line && SURVIVES.test(line)) flagged++;
  console.log(`HIT ${SURVIVES.test(line ?? '') ? '!! ' : ''}${line}`);
}
console.log(`SURVIVES ${flagged}/10`);
process.exit(0);
