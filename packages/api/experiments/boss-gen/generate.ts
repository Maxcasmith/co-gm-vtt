// PROBE — Test Battle's boss generation (testBattle/bosses.ts generateBoss: the manifest's concept wording, then
// resolveCreatures and writeBossKit unchanged) on the local model, saved to the boss list like any generated boss.
//   npx tsx experiments/boss-gen/generate.ts "an idea, or nothing"   (from packages/api)   PARTY=4 LEVEL=1
process.env.LLM_STUB = '1';
const { generateBoss, readBoss } = await import('@/testBattle/bosses.ts');
const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const complete = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const adapter = { complete, stream: (p: string) => complete(p), chat: () => { throw new Error('unused'); }, validateKey: async () => true };
const t0 = Date.now();
const entry = await generateBoss(process.argv[2] ?? '', Number(process.env.PARTY ?? 4), Number(process.env.LEVEL ?? 1), s => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`), () => {}, adapter);
console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] done`);
console.log(JSON.stringify(await readBoss(entry.id), null, 2));
process.exit(0);
