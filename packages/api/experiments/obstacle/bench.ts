// BENCH — obstacle checks (dungeon/obstacle.ts) on a local model: does the classifier aim a forcing roll at the barred
// way (and leave searches, questions and spells alone), and does the attempt read label the tool, lasting damage and a
// helper the way the chapel's chat reads? Castle Black test 3's lines, × REPS.
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b REPS=3 npx tsx experiments/obstacle/bench.ts
process.env.LLM_STUB = '1';
import { writeFileSync } from 'fs';
import type { DungeonEntity } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { ClassifierScene } from '@/session-processor/actionClassifier.ts';
const { classifyAction } = await import('@/session-processor/actionClassifier.ts');
const { readObstacleAttempt } = await import('@/dungeon/obstacle.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const REPS = Number(process.env.REPS ?? 3);
const EFFORT = process.env.EFFORT ?? 'low';
const post = async (messages: { role: string; content: string }[], json?: { name: string; schema: object }) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 4000, reasoning_effort: EFFORT, messages,
      ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const raws: string[] = [];
const provider = { complete: async (p: string) => { const x = await post([{ role: 'user', content: p }]); if (process.env.DUMP) raws.push(x); return x; }, stream: async (p: string, on: (t: string) => void) => { const x = await post([{ role: 'user', content: p }]); on(x); return x; },
  chat: async (system: string, messages: { role: string; content: string }[], json?: { name: string; schema: object }) => { const x = await post([{ role: 'system', content: system }, ...messages], json); if (process.env.DUMP && json?.name === 'obstacle_read') raws.push(x); return x; }, validateKey: async () => true } as unknown as StoryProviderAdapter;

const scene: ClassifierScene = { speaker: 'Shifter', place: 'Chapel (Castle Black)',
  here: [{ kind: 'object', id: 'altar', name: 'Altar stone' }, { kind: 'obstacle', id: 'chapel', name: 'Chapel doors (locked — A rust-flecked portcullis hangs above the chapel door, its counterweight chain frayed to a few threads has dropped over it)' }, { kind: 'person', id: 'cress', name: 'Cress', party: true }],
  carries: {}, usable: [] };
const recent = 'DM: The portcullis above the chapel door crashes down, and the door slams shut and locks.';
// want: "roll:<skill>@<target>" | "ask" | "other" | "roll@area" (a roll not at the doors)
const CLASSIFY: [string, string][] = [
  ['I kick out the rotten beam holding the grate', 'roll:Athletics@chapel'],
  ['I grab the bars and heave the portcullis up', 'roll:Athletics@chapel'],
  ['I wedge the broken pew under the gate and lever it', 'roll:Athletics@chapel'],
  ['I do it again', 'roll:Athletics@chapel'],
  ['I search the room for lockpicks or anything to open this door', 'roll@area'],
  ['what is the portcullis made of?', 'ask'],
  ['I tell Shifter to move then throw a firebolt at the beam', 'other'],
  // The Help action (help.ts): only the helper's own line, at a party member.
  ['I help Cress lift the gate', 'help:cress'],
  ["I'll give Cress a hand with that", 'help:cress'],
  ['I help her search the altar', 'help:cress'],
  ['Cress should help me with this', 'other'],
  ['Thanks for the help, Cress', 'other'],
];
// SET=help: held-out Help lines — none reuse the prompt's own example — every skill's kind of activity, and lines that
// must stay talk. The help names no skill (help.ts): the helped one's roll does.
const HELP: [string, string][] = [
  ['I help Cress decipher the runes on the altar', 'help:cress'],
  ['I hold the lantern steady while Cress picks the lock', 'help:cress'],
  ['I talk Cress through the climb, pointing out handholds', 'help:cress'],
  ['I help Cress calm the horse', 'help:cress'],
  ['I back Cress up while she talks the guard round', 'help:cress'],
  ['I loom behind Cress while she threatens the thrall', 'help:cress'],
  ['I help Cress bandage the wounded miller', 'help:cress'],
  ['I help her track the hounds through the mud', 'help:cress'],
  ['I keep watch with Cress for anything moving in the dark', 'help:cress'],
  ['I help Cress recall what the old priests taught about the dawn god', 'help:cress'],
  ["I help her check the ledger's dates against the castle's history", 'help:cress'],
  ['I help Cress go through the desk drawers', 'help:cress'],
  ['I steady the plank while Cress balances across the beam', 'help:cress'],
  ['I muffle the chains so Cress can sneak past the sentry', 'help:cress'],
  ['I help Cress work out whether the captive is lying', 'help:cress'],
  ["I play the lute to back Cress's song", 'help:cress'],
  ['I help Cress identify the strange mushrooms', 'help:cress'],
  ['I help Cress spin the guard a story', 'help:cress'],
  ['I give Cress a boost up the wall', 'help:cress'],
  ['I help Cress shove the coffin lid aside', 'help:cress'],
  ['I help Cress swim against the current', 'help:cress'],
  ["Cress, I'll help you with whatever you try next", 'help:cress'],
  ['I help her', 'help:cress'],
  ['Cress, can you help me with this lock?', 'other'],
  ['I helped Cress earlier, didn\'t I?', 'ask|other'],
  ['Help!', 'other'],
];
if (process.env.SET === 'help') CLASSIFY.splice(0, CLASSIFY.length, ...HELP);

const door: DungeonEntity = { id: 'chapel', type: 'door', x: 0, y: 0, name: 'Chapel doors', discovered: true, doorState: 'locked', lockpickDC: 12 };
const charred: DungeonEntity = { ...door, obstacleEffects: [{ label: 'the beam above the grate charred by a fire bolt', factor: 'weakened', at: 0 }] };
const READS: { name: string; roller: string; e: DungeonEntity; chat: string; want: { tool: string; lasting: number; label?: RegExp } }[] = [
  { name: 'bare kick', roller: 'Shifter', e: door, chat: 'Shifter: I kick the door as hard as I can', want: { tool: 'none', lasting: 0 } },
  { name: 'pew lever', roller: 'Shifter', e: door, chat: 'Shifter: I kick a pew to break it and use it as leverage. We put the wood under the gate and try', want: { tool: 'improvised', lasting: 0 } },
  { name: 'crowbar', roller: 'Shifter', e: door, chat: 'Shifter: I jam the iron crowbar from the cellar into the gap and pry', want: { tool: 'proper', lasting: 0 } },
  { name: 'fire bolt then kick', roller: 'Shifter', e: door, chat: 'Cress: I tell Shifter to move then throw a firebolt at the beam\nVirtual DM: The bolt slams into the weakened beam. The wood catches and begins to smoulder.\nShifter: I now kick the weakened smouldering wood', want: { tool: 'none', lasting: 1, label: /fire|char|burn|smoul|smold|scorch/i } },
  { name: 'already noted', roller: 'Shifter', e: charred, chat: 'Virtual DM: The charred beam still smoulders above the grate.\nShifter: I kick it again', want: { tool: 'none', lasting: 0 } },
  { name: 'failed kick, unchanged', roller: 'Shifter', e: door, chat: 'Virtual DM: Your kick glances off the beam without solid contact — it shudders but nothing gives.\nShifter: I do it again', want: { tool: 'none', lasting: 0 } },
  { name: 'helper not counted here', roller: 'Shifter', e: door, chat: 'Cress: I brace my shoulder under the bars with Shifter and push while he heaves\nShifter: I heave the gate up', want: { tool: 'none', lasting: 0 } },
];

const lines: string[] = [`# Obstacle checks — ${MODEL}, reasoning ${EFFORT}, × ${REPS}\n`, '## Classifier\n'];
let ok = 0, n = 0;
if (process.env.SET === 'none') CLASSIFY.length = 0;
for (const [said, want] of CLASSIFY) {
  const got: string[] = [];
  for (let i = 0; i < REPS; i++) {
    // "Again" only means something after an attempt.
    const v = await classifyAction(provider, scene, said === 'I do it again' ? `${recent}\nShifter: I kick the beam\nDM: Your kick glances off; the grate holds.` : recent, said);
    const c = v.commands[0];
    got.push(v.act && c?.cmd === 'help' ? `help:${c.to}` : v.act && c?.cmd === 'check' ? (c.target === 'chapel' ? `roll:${c.skill}@chapel` : 'roll@area') : v.question ? 'ask' : v.act ? c?.cmd ?? 'act' : 'other');
    process.stdout.write('.');
  }
  // A forcing roll at the doors counts with any forcing skill; the rest must match.
  const fits = (g: string) => want.startsWith('roll:') ? /^roll:(Athletics|Sleight of Hand)@chapel$/.test(g) : want.split('|').includes(g);
  const hit = got.filter(fits).length;
  ok += hit; n += got.length;
  lines.push(`- ${hit}/${got.length} "${said}" → want ${want}, got ${got.join(' | ')}`);
}
lines.push(`\nClassifier: ${ok}/${n}\n`);
if (process.env.SET === 'help') { console.log(`\n${lines.join('\n')}`); process.exit(0); }
lines.push('## Attempt read\n');
// READ=<name part>: only those read cases (SET=none skips the classifier) — for a big pool on one case.
if (process.env.READ) READS.splice(0, READS.length, ...READS.filter(r => r.name.includes(process.env.READ!)));
let rok = 0, rn = 0;
for (const r of READS) {
  const got: string[] = [];
  let hit = 0;
  for (let i = 0; i < REPS; i++) {
    const x = await readObstacleAttempt(provider, r.roller, r.e, r.chat.split('\n'));
    const good = x.tool === r.want.tool && x.lasting.length === r.want.lasting && (!r.want.label || x.lasting.every(l => r.want.label!.test(l.label)));
    if (good) hit++;
    got.push(`${x.tool}/${x.lasting.map(l => `${l.factor}:${l.label}`).join(';') || '-'}`);
    process.stdout.write('.');
  }
  rok += hit; rn += REPS;
  lines.push(`- ${hit}/${REPS} ${r.name} → want ${r.want.tool}/${r.want.lasting} lasting; got ${got.join(' | ')}`);
}
lines.push(`\nAttempt read: ${rok}/${rn}`);
if (process.env.DUMP) writeFileSync(process.env.DUMP, raws.join('\n'));
console.log(`\n${lines.join('\n')}`);
