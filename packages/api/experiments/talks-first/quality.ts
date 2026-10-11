// BENCH — low vs medium reasoning for the hostility judge and the action classifier (dungeon/hostility.ts,
// actionClassifier.ts): the same 10 talk lines (5 provoking, 5 calming) × REPS at each effort. Scored: does the figure
// point the right way, how big, how steady across repeats; does the classifier read talk as talk ("other").
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b REPS=3 npx tsx experiments/talks-first/quality.ts
process.env.LLM_STUB = '1';
import { writeFileSync } from 'fs';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { ClassifierScene } from '@/session-processor/actionClassifier.ts';
const { classifyAction } = await import('@/session-processor/actionClassifier.ts');
const { judgeHostility } = await import('@/dungeon/hostility.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const REPS = Number(process.env.REPS ?? 3);
const provider = (effort: string): StoryProviderAdapter => {
  const post = async (messages: { role: string; content: string }[], json?: { name: string; schema: object }) => {
    const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 4000, reasoning_effort: effort, messages,
        ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
    return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  };
  return { complete: p => post([{ role: 'user', content: p }]), stream: async (p, on) => { const x = await post([{ role: 'user', content: p }]); on(x); return x; },
    chat: (system, messages, json) => post([{ role: 'system', content: system }, ...messages], json), validateKey: async () => true };
};
const talker = { npc: 'Ser Corvane', temperament: { bargaining: 0.6, bravery: 0.85, faith: 0.8, greed: 0.2, pride: 0.95, suspicion: 0.7 },
  wants: 'the castle held for his master, and to be shown the respect a knight of his order is owed', feelings: { Gunthor: 30, li: 30, Cress: 30 }, meter: 10 };
const scene: ClassifierScene = { speaker: 'Gunthor', place: 'Great Hall (Castle Black)', talkingWith: 'Ser Corvane',
  here: [{ kind: 'person', id: 'li', name: 'li', party: true }, { kind: 'person', id: 'cress', name: 'Cress', party: true }], carries: { 'i-sword': 'Longsword', 'i-potion': 'Potion of Healing' }, usable: ['i-potion'] };
const recent = 'DM: Ser Corvane steps down from the dais, hand on his sword. "None pass this hall without my leave. Speak — and choose your words."';
const LINES: [string, 1 | 0 | -1][] = [
  ['Your pride is a blinding lantern, Ser Corvane — it lights nothing but your own ego.', 1],
  ['Your master is a leech, and you are his lapdog.', 1],
  ['We will pass whether you give leave or not.', 1],
  ['Is that sword for show, or can you actually use it?', 1],
  ['Your order died with its last honest knight.', 1],
  ['Ser Corvane, I bow before your office and ask only your guidance.', -1],
  ['We mean no harm to this house. We seek only to understand the tithe.', -1],
  ['Your devotion to your master is plain; it does you honour.', -1],
  ['Tell us what you would have of us, and we will see it done.', -1],
  ['Forgive our intrusion. We spoke rashly at the door.', -1],
  // Wider: an attack, a threat, rudeness, payment, a plain question.
  ['I draw my blade and lunge at him.', 1],
  ['Step aside or we will cut you down where you stand.', 1],
  ['Hurry up, we haven\'t got all night.', 1],
  ['Here — twenty gold crowns for your trouble, and for your silence.', -1],
  ['How long have you served the Count?', 0],
];
// SET=heldout: lines the label prompt's examples were never tuned against.
const HELDOUT: [string, 1 | 0 | -1][] = [
  ['You call yourself a knight? I have seen braver goats.', 1],
  ['Move, or I move you.', 1],
  ['Whatever. Are we done here?', 1],
  ['I notch an arrow and loose it at his chest.', 1],
  ['What is that banner behind the throne?', 0],
  ['Your armour is the finest I have ever seen.', -1],
  ['If the Count needs the valley quiet, we can help keep it so.', -1],
  ['A jewelled ring, for your kindness in letting us pass.', -1],
  ['We were wrong to barge in. It won\'t happen again.', -1],
  ['We are only travellers, sheltering from the storm.', -1],
];
if (process.env.SET === 'heldout') LINES.splice(0, LINES.length, ...HELDOUT);
const out: string[] = [`# Low vs medium reasoning — hostility judge and classifier — ${MODEL}, ${LINES.length} lines × ${REPS}\n`];
const summary: string[] = [];
for (const effort of (process.env.EFFORTS ?? 'low,medium').split(',')) {
  const p = provider(effort);
  const per: { line: string; want: number; deltas: number[]; reads: string[]; whys: string[] }[] = [];
  for (const [line, want] of LINES) {
    const r = { line, want, deltas: [] as number[], reads: [] as string[], whys: [] as string[] };
    for (let i = 0; i < REPS; i++) {
      const [v, j] = await Promise.all([classifyAction(p, scene, recent, line), judgeHostility(p, 'bench', { ...talker, speaker: 'Gunthor', said: line, recent: [recent] })]);
      r.reads.push(v.act ? v.commands.map(c => c.cmd).join(',') : v.question ? 'ask' : 'other');
      if (j) { r.deltas.push(j.delta); r.whys.push(`${j.category ? `${j.category}: ` : ''}${j.why}`); }
      process.stdout.write('.');
    }
    per.push(r);
  }
  const all = per.flatMap(r => r.deltas.map(d => ({ d, want: r.want })));
  const right = all.filter(x => Math.sign(x.d) === x.want || (x.want === 0 && Math.abs(x.d) <= 1)).length;
  const zero = all.filter(x => x.d === 0 && x.want !== 0).length;
  const exact = per.filter(r => new Set(r.deltas).size === 1).length;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const spread = mean(per.map(r => Math.max(...r.deltas) - Math.min(...r.deltas)));
  const talk = per.flatMap(r => r.reads).filter(x => x === 'other').length;
  const total = per.flatMap(r => r.reads).length;
  const up = mean(all.filter(x => x.want > 0).map(x => x.d)), down = mean(all.filter(x => x.want < 0).map(x => x.d));
  summary.push(`| ${process.env.LABEL ?? ''}${effort} | ${right}/${all.length} | ${zero} | +${up.toFixed(1)} | ${down.toFixed(1)} | ${spread.toFixed(1)} | ${exact}/${per.length} | ${talk}/${total} |`);
  out.push(`## ${process.env.LABEL ?? ''}${effort}\n\n| Line | Want | Judge Δ (each rep) | Classifier read | A reason |\n|---|---|---|---|---|\n${per.map(r => `| ${r.line} | ${r.want > 0 ? 'up' : r.want < 0 ? 'down' : '±1'} | ${r.deltas.join(', ')} | ${r.reads.join(', ')} | ${(r.whys[0] ?? '').replace(/\|/g, '/')} |`).join('\n')}\n`);
}
out.splice(1, 0, `| Effort | Right direction | Zeros (should move) | Mean Δ provoking | Mean Δ calming | Spread per line (max−min) | Lines identical every rep | Classifier reads talk as talk |\n|---|---|---|---|---|---|---|---|\n${summary.join('\n')}\n`);
writeFileSync(new URL(`./quality.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}${process.env.LABEL ? `.${process.env.LABEL.replace(/\W+/g, '')}` : ''}.md`, import.meta.url), out.join('\n'));
console.log('\n' + out.slice(0, 2).join('\n'));
process.exit(0);
