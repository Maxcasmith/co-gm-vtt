// PROBE — Test Battle's boss generation (testBattle/bosses.ts generateBoss: the manifest's concept wording, then
// resolveCreatures and the focused boss-kit calls) on the local model, saved to the boss list like any generated boss.
// Prints every call's job, tokens and time, and the totals.
//   npx tsx experiments/boss-gen/generate.ts "an idea, or nothing"   (from packages/api)   PARTY=4 LEVEL=1 EFFORT=low
process.env.LLM_STUB = '1';
const { generateBoss, readBoss } = await import('@/testBattle/bosses.ts');
const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');

// Which call a prompt is, by the words only it uses.
const JOBS: [string, string][] = [
  ['designing the boss of a D&D dungeon', 'concept'], ['writing D&D 2024 (5.5e) stat blocks', 'stat block (resolve)'],
  ['For each D&D creature below, its body', 'template bodies'], ['writing the lore', 'lore'], ['Your job: what it looks like', 'appearance'],
  ['its OWN signature attacks', 'stats'], ['Your job: its body', 'parts'], ['telegraphed set pieces', 'set pieces'],
  ['You design its', 'setback concepts'], ['Turn this D&D boss setback', 'setback commands'], ['in the fight as its HP falls', 'movesets'], ['the weapon its killer takes', 'loot'],
  ['the one thing that turns this fight', 'weakness'], ['BEFORE the fight', 'clues'], ['Which part carries which ability', 'holds'],
];
interface Call { job: string; retry: boolean; prompt: number; completion: number; reasoning: number; ms: number }
const calls: Call[] = [];
const complete = async (content: string) => {
  const t0 = Date.now();
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  const j = await r.json() as { choices: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } } };
  calls.push({
    job: JOBS.find(([k]) => content.includes(k))?.[1] ?? 'other', retry: content.includes('Your last answer was'),
    prompt: j.usage?.prompt_tokens ?? 0, completion: j.usage?.completion_tokens ?? 0, reasoning: j.usage?.completion_tokens_details?.reasoning_tokens ?? 0, ms: Date.now() - t0,
  });
  return j.choices[0]?.message?.content ?? '';
};
const adapter = { complete, stream: (p: string) => complete(p), chat: () => { throw new Error('unused'); }, validateKey: async () => true };
const t0 = Date.now();
const entry = await generateBoss(process.argv[2] ?? '', Number(process.env.PARTY ?? 4), Number(process.env.LEVEL ?? 1), () => {}, () => {}, adapter);
const wall = Date.now() - t0;
console.log('CALLS');
for (const c of calls) console.log(`  ${(c.job + (c.retry ? ' (retry)' : '')).padEnd(26)} in ${String(c.prompt).padStart(5)}  out ${String(c.completion).padStart(5)} (thinking ${String(c.reasoning).padStart(4)})  ${(c.ms / 1000).toFixed(1).padStart(5)}s`);
const sum = (k: 'prompt' | 'completion' | 'reasoning' | 'ms') => calls.reduce((s, c) => s + c[k], 0);
console.log(`TOTAL ${calls.length} calls: in ${sum('prompt')}, out ${sum('completion')} (thinking ${sum('reasoning')}), ${sum('prompt') + sum('completion')} tokens; call time ${(sum('ms') / 1000).toFixed(1)}s, wall time ${(wall / 1000).toFixed(1)}s`);
console.log(`BOSS ${entry.id}`);
console.log(JSON.stringify(await readBoss(entry.id), null, 2));
process.exit(0);
