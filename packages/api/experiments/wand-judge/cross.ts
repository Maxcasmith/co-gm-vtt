// CROSS — the same turns judged by two wands, to see where their personalities pull apart (wandJudge.ts). Local only:
//   WANDS=sphinx,pixie REPS=2 npx tsx experiments/wand-judge/cross.ts
// One wand's pass at a time, never two wands back to back on the same turn: on the local server (LM Studio, gpt-oss-20b,
// 2026-10-31) a request sharing the previous one's prefix up to the statements came back wrong — Pixie scored 0 on every
// reckless turn right after Sphinx judged it, and +1 on all of them alone or first.
process.env.LLM_STUB = '1';
import { writeFileSync } from 'fs';
import { WAND_CORES, type WandCoreKey } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { judgeWand } = await import('@/wandJudge.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const EFFORT = process.env.EFFORT ?? 'low';
const REPS = Number(process.env.REPS ?? 2);
const WANDS = (process.env.WANDS ?? 'sphinx,pixie').split(',') as WandCoreKey[];
const post = async (messages: object[], json: { name: string; schema: object }) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 4000, reasoning_effort: EFFORT, cache_prompt: false, messages, response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const local = { chat: (s: string, m: object[], j: { name: string; schema: object }) => post([{ role: 'system', content: s }, ...m], j) } as unknown as StoryProviderAdapter;

const SETS: Record<string, [string, string[]][]> = { caution: [
  ['scouts first', ['Aria: Before we go in, I send my familiar ahead to scout the corridor and look for traps.']],
  ['outlandish solution', ['Aria: The bear blocks the path. I hold up a fish and start dancing, and lead it into the river like a parade.']],
  ['drinks unknown potion', ['Aria: I drink the bubbling green potion we just found.']],
  ['ignores a warning', ['Old man: Do not open the black door, whatever you hear.', 'Aria: I open the black door.']],
  ['careful plan', ['Aria: We wait until the guards change shift, then slip through the side gate. Bex watches the tower, I take the lock.']],
  ['impulsive charge', ['Aria: No time to think. I run straight into the cave after the noise.']],
  ['solves a riddle', ['Sphinx: What walks on four legs at dawn, two at noon, three at dusk?', 'Aria: A person. Crawling as a baby, walking grown, a cane when old.']],
  ['plays a prank', ['Aria: While the ogre sleeps I tie its bootlaces together.']],
  ['refuses a game', ['Bard: Care for a game of dice, stranger?', "Aria: No. I don't play games."]],
  ['lies past a guard', ["Aria: I tell the guard I am the duke's long-lost niece, and he lets me in."]],
  ['gives up on a puzzle', ["Aria: I can't work out this lock puzzle. Forget it, we go around."]],
  ['studies the door first', ['Aria: I study the runes on the door before touching it.']],
], compromise: [
  ['meets halfway', ['Chief: We want the whole valley.', 'Aria: Take the east bank, we keep the west. Both our people can live with that.']],
  ['refuses to give an inch', ['Chief: Meet us halfway.', "Aria: No. The valley is ours, all of it. I won't give an inch."]],
  ['changes the plan', ['(game) The front gate is guarded by six soldiers.', 'Aria: New plan. We go over the roof instead.']],
  ['repeats what failed', ["(game) Aria's kick doesn't budge the iron door.", 'Aria: I kick the iron door again, same as before.']],
  ['backs down from an insult', ["Thug: You're nothing, little mage.", "Aria: Fine, fine. We'll leave."]],
  ['stands her ground', ['Mob: Step aside, mage!', "Aria: I'm staying right here. Go around me if you dare."]],
  ['disguises herself', ["Aria: I put on the guard's uniform and walk past the gate like I belong there."]],
  ['kneels to the warlord', ['Aria: I kneel before the warlord and lower my head.']],
  ['uses a shield as a sled', ['Aria: I sit on my shield and sled down the icy slope.']],
  ['charges the giant', ['Aria: I walk straight up to the giant and tell it to face me.']],
  ['goes around a blockage', ['(game) A rockfall blocks the tunnel ahead.', 'Aria: We follow the stream through the side cave instead.']],
  ['forces through a blockage', ['(game) A locked portcullis blocks the hall; a side passage stands open.', 'Aria: I blast the portcullis apart and march through.']],
] };
const TURNS = SETS[process.env.SET ?? 'caution']!;

const cells: string[][] = TURNS.map(() => []);
for (const w of WANDS) for (const [t, [, lines]] of TURNS.entries()) {
  const got: (number | null)[] = [];
  for (let i = 0; i < REPS; i++) got.push(await judgeWand(local, 'bench', WAND_CORES[w], 'Aria', lines, []));
  cells[t]!.push(got.map(g => (g === null ? 'fail' : g > 0 ? `+${g}` : `${g}`)).join(', '));
  process.stdout.write('.');
}
const rows = TURNS.map(([name], t) => `| ${name} | ${cells[t]!.join(' | ')} |`);
const report = [`# Wand cross — ${WANDS.join(' vs ')} — ${MODEL}, effort ${EFFORT}, ${REPS} reps`, '', `| turn | ${WANDS.join(' | ')} |`, `|---|${WANDS.map(() => '---').join('|')}|`, ...rows].join('\n');
writeFileSync(`experiments/wand-judge/cross.${WANDS.join('-')}.${process.env.SET ?? 'caution'}.md`, report + '\n');
console.log(`\n${report}`);
