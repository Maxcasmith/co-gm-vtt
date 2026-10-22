// ONE-OFF — recompose a saved boss's setbacks with the current setback calls (dungeon/bossKit.ts composeSetbacks) on the
// local model, writing its templates and setbacks into every saved copy of it. Used for the Pale Count, 2026-10-22.
//   npx tsx experiments/boss-gen/recompose.ts "The Pale Count" path/to/dungeon.json [more.json]   (from packages/api)
process.env.LLM_STUB = '1';
import { readFileSync, writeFileSync } from 'fs';
const { composeSetbacks } = await import('@/dungeon/bossKit.ts');
const { setbackCount } = await import('@/combat/setback.ts');
const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const [name, ...files] = process.argv.slice(2);
type Block = { name: string; isBoss?: boolean; cr: number; setbacks?: unknown; templates?: unknown };
const bossesIn = (d: { pendingSpawns?: { statBlock: Block }[]; entities?: { statBlock?: Block }[] }) =>
  [...(d.pendingSpawns ?? []).map(p => p.statBlock), ...(d.entities ?? []).flatMap(e => e.statBlock ? [e.statBlock] : [])].filter(b => b.isBoss && b.name === name);
const first = JSON.parse(readFileSync(files[0]!, 'utf-8'));
const boss = bossesIn(first)[0]!;
const lore = [first.story?.core, ...(first.story?.truths ?? []).map((t: { statement: string }) => t.statement)].filter(Boolean).join(' ');
const got = await composeSetbacks(boss as never, lore, setbackCount(boss.cr), { stream: (p: string) => post(p), complete: post } as never, () => {});
console.log(JSON.stringify(got, null, 2));
for (const f of files) {
  const raw = readFileSync(f, 'utf-8'), d = JSON.parse(raw);
  for (const b of bossesIn(d)) { b.templates = got.templates; b.setbacks = got.setbacks; }
  writeFileSync(f, JSON.stringify(d, null, raw.startsWith('{\n') ? 2 : undefined));
  console.log(`wrote ${f}`);
}
process.exit(0);
