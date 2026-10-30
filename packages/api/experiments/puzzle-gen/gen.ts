// EXPERIMENTS ONLY — local model, never the paid chain. The staged manifest for a few saved crawls, each with its
// puzzle (dungeon/puzzleStage.ts), checked against Max's framework where a check can be mechanical; plus one admin
// puzzle normalized (dungeon/puzzlePool.ts) to see the template it makes. Nothing is written to storage.
//   npx tsx experiments/puzzle-gen/gen.ts [difficulty] [campaign...]   (from packages/api)
process.env.LLM_STUB = '1';
import { readFileSync } from 'node:fs';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { fetchManifest } = await import('@/dungeon/manifest.ts');
const { buildPuzzleNormalizePrompt, parseNormalizedPuzzle } = await import('@/dungeon/puzzlePool.ts');
const { localAdapter, post } = await import('../manifest-split/local.ts');

const [difficulty = 'medium', ...slugs] = process.argv.slice(2);
const campaigns = slugs.length ? slugs : ['castle-black-22-10-26-19-52', 'camp-haven-26-10-2026-14-17', 'the-tribe-must-die', 'get-famous-or-die-trying'];

// The admin side: a puzzle as an admin would write it, into a template. Admin data, not a prompt.
const ADMIN = `Setting: Hags hut in the swamp. The setback: a door they needed to get through was sealed shut by vines. A case of three uniquely coloured potions sat outside the door with little information. Around the hut two notes were hidden which spoke about potions, their physical description and their ingredients; the third was in the case with the potions. In the kitchen was a recipe list of ingredients and their effects. Using the recipes and notes they identify which potions are deadly and which one gets them through the door: a blink potion. The case was iron and locked by a signet engraving; the party first had to find the family ring, guarded by a boss, to open it.`;
console.log('== normalize');
console.log(JSON.stringify(parseNormalizedPuzzle(await post(buildPuzzleNormalizePrompt(ADMIN))), null, 2));

let pass = 0, total = 0;
const check = (ok: boolean, what: string) => { total++; if (ok) pass++; console.log(`  ${ok ? '✔' : '✘'} ${what}`); };

for (const slug of campaigns) {
  const gen = JSON.parse(readFileSync(`storage/campaigns/${slug}/crawlgen.json`, 'utf8')) as { synopsis: string; opening?: unknown[] };
  let lore: string | undefined;
  try { lore = readFileSync(`storage/campaigns/${slug}/lore.md`, 'utf8'); } catch { /* none */ }
  const started = Date.now();
  const m = await fetchManifest(slug, 'dungeon-crawl', localAdapter, gen.synopsis, [6, 8], 1, () => {}, (gen.opening ?? []) as never, undefined, undefined, lore, undefined, s => console.log(`[${slug} ${Math.round((Date.now() - started) / 1000)}s] ${s}`), undefined, 'medium', difficulty as never);
  console.log(`\n== ${slug} (${difficulty})`);
  const p = m.puzzle;
  check(!!p, 'has a puzzle');
  if (!p) continue;
  console.log(JSON.stringify(p, null, 2));
  const roomOfLoot = (name?: string) => m.rooms.find(r => (r.loot ?? []).some(l => l.name === name))?.name;
  const lootRoom = (item: string) => m.rooms.find(r => (r.loot ?? []).some(l => (l.contents ?? []).includes(item)))?.name;
  const rooms = p.layers.map((l, i) => l.container ? roomOfLoot(l.container) : i === p.layers.length - 1 && p.seal ? `(door to ${p.seal.beyond})` : undefined);
  check(!!p.builder && !!p.why, `who and why: ${p.builder} — ${p.why}`);
  check(!!p.guards, `guards: ${p.guards}`);
  const last = p.layers.at(-1)!;
  const inside = last.container ? m.rooms.flatMap(r => r.loot ?? []).find(l => l.name === last.container)?.contents ?? [] : [];
  check(!!p.seal || inside.length > 0, `the last lock holds it: ${p.seal ? `seals ${p.seal.beyond}` : inside.join('; ')}`);
  check(new Set(rooms).size === rooms.length, `layered: ${p.layers.length} puzzle(s) in ${rooms.join(' → ')}`);
  const found = p.layers.flatMap(l => l.clues).filter(c => lootRoom(c) && !rooms.includes(lootRoom(c)));
  check(found.length > 0, `starts before it starts: ${found.length} clue(s) in other rooms — ${found.map(c => `${c} @ ${lootRoom(c)}`).join('; ')}`);
  check(p.layers.every(l => l.stakes !== 'lethal' || !!l.telegraph), 'stakes: lethal ones telegraphed');
  check(p.layers.every((l, i) => !rooms[i] || rooms[i]!.startsWith('(') || (m.rooms.find(r => r.name === rooms[i])?.spotlight ?? []).includes(l.spotlight)), 'clear before clever: each spotlight leads its room');
  check(p.layers.every(l => l.hints.length >= 3), 'help: 3+ hints a layer');
}
console.log(`\n${pass}/${total} checks passed`);
