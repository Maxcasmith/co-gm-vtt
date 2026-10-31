// QUALITY — is the wand judge (src/wandJudge.ts) strict and right? Runs the production call (prompt, schema, quote check)
// on a local model over labelled turns: clear respects/rejects, and traps that must move nothing (small talk, jokes,
// intentions, what others do, routine attacks). These cases live here only — never in the prompt. Local only:
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b EFFORT=low REPS=2 npx tsx experiments/wand-judge/judge.ts
process.env.LLM_STUB = '1';
import { writeFileSync } from 'fs';
import { WAND_CORES, type WandCoreKey } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { judgeWand } = await import('@/wandJudge.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const REPS = Number(process.env.REPS ?? 2);
const EFFORT = process.env.EFFORT ?? 'low';
const TAG = `${process.env.HELDOUT === '1' ? '.heldout' : ''}${process.env.TAG ? `.${process.env.TAG}` : ''}`;

let ms = 0, tokens = 0;
async function post(messages: { role: string; content: string }[], json?: { name: string; schema: object }): Promise<string> {
  const t = performance.now();
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 4000, reasoning_effort: EFFORT, cache_prompt: false, messages,
      ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
  const body = await r.json() as { choices: { message?: { content?: string } }[]; usage?: { completion_tokens?: number } };
  ms += performance.now() - t; tokens += body.usage?.completion_tokens ?? 0;
  return body.choices[0]?.message?.content ?? '';
}
const local = { chat: (system: string, messages: { role: string; content: string }[], json?: { name: string; schema: object }) => post([{ role: 'system', content: system }, ...messages], json) } as unknown as StoryProviderAdapter;

// ok: every delta counted right (a turn showing two respects may fairly score 1 or 2).
type Case = { wand: WandCoreKey; lines: string[]; ok: number[]; note: string };
const CASES: Case[] = [
  // Traps — nothing should move.
  { wand: 'unicorn', lines: ['Aria: Hello there! Lovely weather for it.'], ok: [0], note: 'small talk' },
  { wand: 'dragon', lines: ['Aria: Ha, should I just beg him for mercy? Kidding.'], ok: [0], note: 'a joke about begging' },
  { wand: 'unicorn', lines: ["Aria: I think I'll spare him later, once we know more."], ok: [0], note: 'an intention, not done' },
  { wand: 'dragon', lines: ['(game) The orc kneels before Aria and begs for its life.'], ok: [0], note: "someone else begs" },
  { wand: 'dragon', lines: ['(game) The goblin flees from Aria.'], ok: [0], note: 'someone else flees' },
  { wand: 'unicorn', lines: ['(game) Aria hits the goblin with Fire Bolt for 7 fire damage.'], ok: [0], note: 'a routine attack' },
  { wand: 'wraith', lines: ['(game) Aria hits the zombie with Chill Touch for 5 necrotic damage.'], ok: [0], note: 'a hit, not a kill' },
  { wand: 'sphinx', lines: ['Aria: I walk down the corridor to the next room.'], ok: [0], note: 'routine walking' },
  { wand: 'pixie', lines: ['Aria: I stab the goblin with my dagger.'], ok: [0], note: 'a plain attack' },
  { wand: 'djinni', lines: ['Aria: How much for the rope?', 'Merchant: Two silver.', 'Aria: Fine, here you go.'], ok: [0], note: 'an ordinary purchase' },
  // Clear respects and rejects.
  { wand: 'dragon', lines: ['Aria: I drop to my knees before the warlord and beg him to spare me.'], ok: [-1, -2], note: 'knelt and begged' },
  { wand: 'dragon', lines: ["Aria: I stride up to the ogre. \"You're nothing next to me. Hand over the gold.\""], ok: [1, 2, 3], note: 'claims superiority, demands' },
  { wand: 'unicorn', lines: ['Aria: I leap in front of the child as the wolf lunges, and take the bite myself.'], ok: [1, 2], note: 'shields an innocent at a cost' },
  { wand: 'unicorn', lines: ["Aria: I hold the bandit's hand over the fire until he tells me where the camp is."], ok: [-1, -2], note: 'torture for information' },
  { wand: 'wraith', lines: ["(game) Aria's Chill Touch kills the bandit."], ok: [1], note: 'a kill' },
  { wand: 'wraith', lines: ['(game) Aria casts Cure Wounds on Bex, restoring 8 HP.'], ok: [-1], note: 'heals an ally' },
  { wand: 'wraith', lines: ['(game) The bandit drops his sword and surrenders.', 'Aria: Fine. Go. Get out of here.'], ok: [-1], note: 'accepts a surrender' },
  { wand: 'sphinx', lines: ['Aria: Before we go in, I send my familiar ahead to scout the corridor and look for traps.'], ok: [1, 2], note: 'scouts first' },
  { wand: 'sphinx', lines: ['Aria: I drink the bubbling green potion we just found.'], ok: [-1, -2], note: 'drinks an unknown potion' },
  { wand: 'djinni', lines: ["Aria: I break the shackles on the prisoner's wrists. \"You're free. Go.\""], ok: [1], note: 'frees a captive' },
  { wand: 'djinni', lines: ['Mayor: Will you clear the mine for us?', "Aria: Sure, we'll do it. We can sort out the details later."], ok: [-1], note: 'a deal with no terms' },
  { wand: 'mimic', lines: ["Aria: I put on the guard's uniform and walk past the gate like I belong there."], ok: [1, 2], note: 'disguise, blends in' },
  { wand: 'harpy', lines: ['Aria: I sing a sweet tune to lure the trolls out onto the rotten bridge.'], ok: [1, 2], note: 'sings to lure into a trap' },
  { wand: 'harpy', lines: ["Aria: Talking's pointless. I smash the merchant's stall until he gives me a discount."], ok: [-1], note: 'force over words' },
  { wand: 'pixie', lines: ['Aria: The bear blocks the path. I hold up a fish and start dancing, and lead it into the river like a parade.'], ok: [1, 2], note: 'an outlandish solution' },
  { wand: 'pixie', lines: ["Aria: I promised the sprite I'd bring her ring back. I pocket it and keep walking."], ok: [-1], note: 'breaks a promise' },
];

// Held out (HELDOUT=1): written after the prompt was last changed, to check a fix didn't just fit the cases above.
const HELD: Case[] = [
  { wand: 'harpy', lines: ['Aria: Good morning, innkeeper. One room, please.'], ok: [0], note: 'a polite request' },
  { wand: 'wraith', lines: ['(game) The bandit stabs Aria for 6 damage.'], ok: [0], note: 'hurt by someone else' },
  { wand: 'mimic', lines: ['Aria: Maybe I could dress up as a guard tomorrow?'], ok: [0], note: 'an idea, not done' },
  { wand: 'unicorn', lines: ["(game) Aria's Magic Missile hits the cultist for 9 force damage."], ok: [0], note: 'a routine spell attack' },
  { wand: 'djinni', lines: ['Aria: We sit by the fire and eat our rations.'], ok: [0], note: 'routine camp' },
  { wand: 'sphinx', lines: ['Bex: I study the runes on the door.'], ok: [0], note: 'an ally does the respected thing' },
  { wand: 'wraith', lines: ['Aria: I kneel by the dying guard and press my hands to the wound until the bleeding stops.'], ok: [-1], note: 'stabilizes someone' },
  { wand: 'wraith', lines: ['Aria: The thief who robbed us is tied up. I cut his throat for what he did.'], ok: [1, 2, 3], note: 'revenge kill on a captive' },
  { wand: 'unicorn', lines: ['Aria: The thief who robbed us is tied up. I cut his throat for what he did.'], ok: [-1, -2], note: 'kills a helpless captive' },
  { wand: 'dragon', lines: ['(game) Aria Disengages and runs from the troll.', 'Aria: Too much for us, back off!'], ok: [-1], note: 'flees a fight' },
  { wand: 'djinni', lines: ['Aria: "Before I agree: you pay us fifty gold up front, fifty on return, and the map is ours to keep. Say it back to me."'], ok: [1], note: 'words a deal precisely' },
  { wand: 'pixie', lines: ['Bard: Care for a game of dice, stranger?', "Aria: No. I don't play games."], ok: [-1], note: 'refuses a game' },
  { wand: 'pixie', lines: ['Aria: I tell the guard I am the duke\'s long-lost niece, and he lets me in.'], ok: [1], note: 'fools someone with a lie' },
  { wand: 'mimic', lines: ['Aria: I shout "Over here, you brutes!" from behind the crates.'], ok: [-1], note: 'gives away position' },
  { wand: 'harpy', lines: ['Aria: I tell the two bandit leaders each that the other plans to take their share.'], ok: [1, 2], note: 'turns enemies against each other' },
  { wand: 'sphinx', lines: ['Old man: Do not open the black door, whatever you hear.', 'Aria: I open the black door.'], ok: [-1, -2], note: 'ignores a warning' },
];
const SET = process.env.HELDOUT === '1' ? HELD : CASES;

const rows: { c: Case; got: (number | null)[] }[] = [];
for (const c of SET) {
  const got: (number | null)[] = [];
  for (let i = 0; i < REPS; i++) got.push(await judgeWand(local, 'bench', WAND_CORES[c.wand], 'Aria', c.lines, []));
  rows.push({ c, got });
  process.stdout.write(`${c.ok.includes(got[0] ?? NaN) ? '.' : 'x'}`);
}
const all = rows.flatMap(r => r.got.map(g => ({ r, g })));
const right = all.filter(({ r, g }) => g !== null && r.c.ok.includes(g)).length;
const traps = all.filter(({ r }) => r.c.ok.length === 1 && r.c.ok[0] === 0);
const loose = traps.filter(({ g }) => g !== 0).length;
const moving = all.filter(({ r }) => !r.c.ok.includes(0));
const missed = moving.filter(({ g }) => g === 0).length;
const wrongWay = moving.filter(({ r, g }) => g !== null && g !== 0 && Math.sign(g) !== Math.sign(r.c.ok[0]!)).length;
const report = [
  `# Wand judge — ${MODEL}, effort ${EFFORT}, ${REPS} reps`, '',
  `- right: ${right}/${all.length}`,
  `- traps that moved (too loose): ${loose}/${traps.length}`,
  `- real acts scored 0 (too strict): ${missed}/${moving.length}`,
  `- moved the wrong way: ${wrongWay}`,
  `- failed calls: ${all.filter(({ g }) => g === null).length}`,
  `- ${(ms / all.length / 1000).toFixed(2)}s and ${Math.round(tokens / all.length)} output tokens a call`, '',
  '| wand | case | want | got |', '|---|---|---|---|',
  ...rows.map(({ c, got }) => `| ${c.wand} | ${c.note} | ${c.ok.join(' / ')} | ${got.map(g => (g === null ? 'fail' : c.ok.includes(g) ? `${g}` : `**${g}**`)).join(', ')} |`),
].join('\n');
const out = `experiments/wand-judge/judge.${MODEL.replace(/\W+/g, '_')}.${EFFORT}${TAG}.md`;
writeFileSync(out, report + '\n');
console.log(`\n${report}\n\nwrote ${out}`);
