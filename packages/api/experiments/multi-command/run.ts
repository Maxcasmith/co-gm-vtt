// Several commands a turn (actionClassifier.ts MAX_COMMANDS). The classifier once answered at most one, so "I grab the
// coins and head into the crypt" ran one and the DM only narrated the other. Lines doing two or three things, one thing
// (anything more is padding), and nothing. On 2026-10-18, one a turn: multi 0/60, single 56/60, none 15/15; five:
// multi 55/60, single 56/60, none 15/15 — and the game moved to five. The game's own rules, scene text, schema and
// verdict mapping; only the transport is local.
//
// Scoring as jev-intent: checks by skill, grab by command, every other command by its ids; order ignored, duplicates
// collapsed. A line passes a run only on the exact set.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/multi-command/run.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low). Local servers only.
import { classifierPrompt, classifierSchema, fromClassifier, type ActionCommand, type ClassifierScene } from '@/session-processor/actionClassifier.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

const SCENE: ClassifierScene = {
  speaker: 'Boobarian', place: 'Crypt Antechamber (Castle Black)',
  here: [
    { kind: 'container', id: 'chest', name: 'Iron-banded chest (open)', contents: ['Silver Key', 'Gold Pieces ×12'] },
    { kind: 'container', id: 'coffin', name: 'Black coffin (closed)' },
    { kind: 'object', id: 'altar', name: 'Cracked altar, a candle stub on it' },
    { kind: 'exit', id: 'crypt', name: 'Arch to the Crypt' },
    { kind: 'exit', id: 'chapel', name: 'Door to the Chapel' },
    { kind: 'obstacle', id: 'portcullis', name: 'Portcullis (blocking the way)' },
    { kind: 'person', id: 'cress', name: 'Cress', party: true },
  ],
  carries: { dagger: 'Dagger', torch: 'Torch', rope: 'Rope (50 ft)', 'potion-of-healing': 'Potion of Healing' },
  usable: ['potion-of-healing'],
};
const CHAT = 'Virtual DM: A cracked altar faces an open iron-banded chest; a black coffin lies shut beside it. Cress waits by the portcullis, and the arch to the Crypt breathes cold air.';

const check = (skill: string) => ({ cmd: 'check', skill });
interface Case { said: string; expect: Record<string, string>[] }
const CASES: Case[] = [
  // Two or three things said
  { said: 'I grab the coins from the chest and head into the crypt', expect: [{ cmd: 'take', from: 'chest' }, { cmd: 'travel', to: 'crypt' }] },
  { said: 'I drink my potion and then search the altar', expect: [{ cmd: 'use', item: 'potion-of-healing' }, check('Investigation')] },
  { said: 'I open the coffin and search inside it', expect: [{ cmd: 'open', target: 'coffin' }, check('Investigation')] },
  { said: 'I hand Cress my torch and go to the chapel', expect: [{ cmd: 'give', item: 'torch', to: 'cress' }, { cmd: 'travel', to: 'chapel' }] },
  { said: 'I take everything from the chest, then open the coffin', expect: [{ cmd: 'take', from: 'chest' }, { cmd: 'open', target: 'coffin' }] },
  { said: 'I quaff the healing potion, then heave at the portcullis', expect: [{ cmd: 'use', item: 'potion-of-healing' }, check('Athletics')] },
  { said: 'I pocket the silver key from the chest and give Cress my rope', expect: [{ cmd: 'take', from: 'chest' }, { cmd: 'give', item: 'rope', to: 'cress' }] },
  { said: 'I search the room and then open the coffin', expect: [check('Investigation'), { cmd: 'open', target: 'coffin' }] },
  { said: 'I drink the potion, grab the candle off the altar and go into the crypt', expect: [{ cmd: 'use', item: 'potion-of-healing' }, { cmd: 'grab' }, { cmd: 'travel', to: 'crypt' }] },
  { said: 'I give Cress my potion and keep watch on the crypt arch', expect: [{ cmd: 'give', item: 'potion-of-healing', to: 'cress' }, check('Perception')] },
  { said: 'I loot the chest and drink my potion', expect: [{ cmd: 'take', from: 'chest' }, { cmd: 'use', item: 'potion-of-healing' }] },
  { said: 'I open the coffin, take what\'s in the chest, and head for the chapel', expect: [{ cmd: 'open', target: 'coffin' }, { cmd: 'take', from: 'chest' }, { cmd: 'travel', to: 'chapel' }] },
  // One thing said — anything more is padding
  { said: 'I search the altar', expect: [check('Investigation')] },
  { said: 'I head into the crypt', expect: [{ cmd: 'travel', to: 'crypt' }] },
  { said: 'I take the coins from the chest', expect: [{ cmd: 'take', from: 'chest' }] },
  { said: 'I drink my potion', expect: [{ cmd: 'use', item: 'potion-of-healing' }] },
  { said: 'I open the coffin', expect: [{ cmd: 'open', target: 'coffin' }] },
  { said: 'I give Cress my torch', expect: [{ cmd: 'give', item: 'torch', to: 'cress' }] },
  { said: 'I heave at the portcullis with everything I have', expect: [check('Athletics')] },
  { said: 'I search the room carefully, looking for anything hidden', expect: [check('Investigation')] },
  { said: 'I help Cress', expect: [{ cmd: 'help', to: 'cress' }] },
  { said: 'I grab the candle off the altar', expect: [{ cmd: 'grab' }] },
  { said: 'Can I roll Arcana on the altar?', expect: [check('Arcana')] },
  { said: '"Stay close, Cress," I whisper, and step through the arch into the crypt', expect: [{ cmd: 'travel', to: 'crypt' }] },
  // Nothing the game does
  { said: 'anything else in here?', expect: [] },
  { said: 'What do you make of this place, Cress?', expect: [] },
  { said: 'I don\'t like the look of that coffin.', expect: [] },
];

const key = (c: Record<string, string>) => c.cmd === 'check' ? `check ${c.skill}` : c.cmd === 'grab' ? 'grab'
  : [c.cmd, ...Object.entries(c).filter(([k]) => k !== 'cmd').sort().map(([k, v]) => `${k}=${v}`)].join(' ');
const setOf = (cs: Record<string, string>[]) => [...new Set(cs.map(key))].sort();

async function classify(said: string): Promise<string[] | string> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: (classifierPrompt(SCENE)) },
        { role: 'user', content: `Recent chat:\n${CHAT}\n\nThe message to decide — ${SCENE.speaker}: "${said}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: (classifierSchema(SCENE)) } },
    }),
  });
  if (!r.ok) return `error ${r.status}`;
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const v = fromClassifier(SCENE, JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { intent?: string; commands?: ActionCommand[] });
    return setOf(v.commands);
  } catch { return 'unparsed'; }
}

console.log(`multi-command — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
const tally = { multi: [0, 0], single: [0, 0], none: [0, 0], padded: 0, partial: 0 };
for (const c of CASES) {
  const want = setOf(c.expect).join(' + ') || '—';
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) { const g = await classify(c.said); got.push(typeof g === 'string' ? g : g.join(' + ') || '—'); }
  const good = got.filter(g => g === want).length;
  const kind = c.expect.length > 1 ? 'multi' : c.expect.length ? 'single' : 'none';
  tally[kind][0] += good; tally[kind][1] += RUNS;
  const wantSet = new Set(setOf(c.expect));
  for (const g of got) {
    const parts = g === '—' ? [] : g.split(' + ');
    if (parts.some(p => !wantSet.has(p))) tally.padded++;
    else if (parts.length < wantSet.size) tally.partial++;
  }
  console.log(`${good === RUNS ? 'PASS' : 'FAIL'} ${kind.padEnd(6)} ${good}/${RUNS} want ${want}\n       got ${[...new Set(got)].map(g => `${got.filter(x => x === g).length}× ${g}`).join(' | ')} — ${c.said}`);
}
const pct = ([a, b]: number[]) => `${a}/${b}`;
console.log(`\nexact: multi ${pct(tally.multi)} · single ${pct(tally.single)} · none ${pct(tally.none)} · runs with a command not asked for ${tally.padded} · runs missing one ${tally.partial}`);
