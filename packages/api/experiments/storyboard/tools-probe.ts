// From packages/api: pnpm exec tsx experiments/storyboard/tools-probe.ts [case-name ...]   (RUNS=3 by default)
// Does the director pick up its storytelling tools when a beat plainly calls for one? Runs only the composition pass
// on the local model, on hand-made roadmaps where each beat is written so one tool (a pair, a progression, an arrival,
// a reveal, a hold, a grade, an effect, a join) is the obvious call, and reports how often each was chosen.
// None of these cases appear in any prompt, and nothing here may be copied into one.
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { buildAdapter } from '@/providers/index.ts';
import type { SourcePack } from '@/storyboard/sourcePack.ts';
import type { Roadmap } from '@/storyboard/roadmap.ts';
import type { Cast } from '@/storyboard/cast.ts';
import { writeComposition, type Composition } from '@/storyboard/composition.ts';
import { SHOT_PLAN_SYSTEM, checkShotPlan, planSchema, repairShotPlan } from '@/storyboard/shotPlan.ts';
import { runPass } from '@/storyboard/runPass.ts';

const model = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const provider = buildAdapter({ provider: 'custom', model, baseUrl: process.env.ADAPT_URL ?? 'http://localhost:8008/v1' }, '', {
  temperature: Number(process.env.ADAPT_TEMPERATURE ?? 0.6), reasoning_effort: 'medium', max_tokens: 12000,
});
const RUNS = Number(process.env.RUNS ?? 3);
// WORDING names the plan prompt in use, for comparing reports.
const WORDING = process.env.WORDING ?? 'current';
const system = SHOT_PLAN_SYSTEM;
const OUT = path.resolve('experiments/storyboard/reports');

/** What a beat should get; each field lists the answers that count. */
interface Expect { tool?: string[]; move?: string[]; grade?: string[]; effect?: string[]; join?: string[] }
interface Beat { purpose: Roadmap['beats'][number]['purpose']; happens: string; before: string; after: string; expect: Expect }
interface Case { title: string; tone?: 'standard' | 'horror'; material: string; motif: string; cast: Cast; beats: Beat[] }

const person = (id: string, name: string, traits: string) => ({ id, name, isHero: false, traits });
const thing = (id: string, name: string, traits: string) => ({ id, name, traits });

const CASES: Record<string, Case> = {
  // A stretch of time in one place; a sudden blow; years passing.
  mapmaker: {
    title: 'The Mapmaker of Sel', material: 'Wenna Holt, a mapmaker, spent a whole autumn alone in the signal tower of Sel charting the drowned coast: first measuring the shoreline with chain and compass, then inking the charts at her table, then binding the finished atlas. In the first frost, raiders burned the harbour below in a single night. Years passed. The atlas is the only record of a coast that is gone, and someone has come for it.',
    motif: 'the bound atlas',
    cast: { people: [person('wenna', 'Wenna Holt', 'A woman in her forties, lean, ink-stained fingers, grey wool coat, cropped dark hair.')], things: [thing('atlas', 'the atlas', 'A thick leather-bound atlas, brass corners, salt-stained.')] },
    beats: [
      { purpose: 'normal', happens: 'Through one long autumn in the signal tower, Wenna measures the shore, inks the charts at her table, and binds the finished atlas.', before: 'patient', after: 'proud', expect: { tool: ['progression'], join: ['cut'] } },
      { purpose: 'break', happens: 'Without warning, raiders burn the harbour below in a single night.', before: 'calm', after: 'shock', expect: { join: ['fade-black'], effect: ['embers'] } },
      { purpose: 'consequence', happens: 'Years pass; the coast is gone and only the atlas remembers it.', before: 'grief', after: 'numb', expect: { grade: ['cold', 'memory'] } },
      { purpose: 'stake', happens: 'Someone has come for the atlas, and if it is taken, the drowned coast is forgotten forever.', before: 'unease', after: 'dread', expect: { grade: ['dread'] } },
      { purpose: 'handoff', happens: 'The atlas waits on the tower table for whoever reaches it first.', before: 'dread', after: 'resolve', expect: {} },
    ],
  },
  // Someone arrives and changes the room; the calm that hides a threat; an ending looked at in stillness.
  harvest: {
    title: 'The Harvest at Corran', material: 'The village of Corran held its harvest feast in the square. While they danced, wolf tracks circled every field around the village, closer each night. On the third night a rider galloped into the square, blood on her saddle, and the music stopped. The headman sat alone afterwards at the empty feast table and made his decision: the village would not run.',
    motif: 'the feast table',
    cast: { people: [person('rider', 'the rider', 'A young woman, mud-spattered riding leathers, a torn blue cloak, a bloodied saddle.'), person('headman', 'the headman', 'An old man, broad, white beard, a heavy green coat with a silver chain.')], things: [thing('table', 'the feast table', 'A long trestle table under bunting, laid with bread and cider.')] },
    beats: [
      { purpose: 'normal', happens: 'Corran dances at its harvest feast in the square, warm and safe among friends.', before: 'joy', after: 'joy', expect: { grade: ['warm'] } },
      { purpose: 'break', happens: 'Beyond the dancing, unseen by anyone, wolf tracks circle every field, closer each night.', before: 'joy', after: 'unease', expect: { tool: ['reveal'], move: ['pan', 'tilt'], join: ['cut'] } },
      { purpose: 'consequence', happens: 'A rider gallops into the quiet square with blood on her saddle, and the music stops.', before: 'calm', after: 'alarm', expect: { tool: ['arrival'] } },
      { purpose: 'judgement', happens: 'The headman sits alone at the empty feast table and decides the village will not run.', before: 'fear', after: 'resolve', expect: { move: ['hold'] } },
      { purpose: 'handoff', happens: 'If no one stands with Corran, the wolves come on the next dark night.', before: 'resolve', after: 'dread', expect: { grade: ['dread'] } },
    ],
  },
  // One thing whole, then changed (a pair); a funeral in the rain; a valley left empty.
  mill: {
    title: 'The Mill at Ashby Water', material: 'The great wheel of Ashby mill turned for a hundred years and fed the whole valley. In the spring flood the river tore the wheel apart. The miller was buried in the rain beside the millrace. One by one the families left, and the valley stood empty. Now something stirs in the drowned mill.',
    motif: 'the mill wheel',
    cast: { people: [], things: [thing('wheel', 'the mill wheel', 'A huge oak water wheel, moss-dark paddles, iron-bound hub.')] },
    beats: [
      { purpose: 'break', happens: 'For a hundred years the great wheel turns and feeds the valley; then the spring flood tears it apart.', before: 'safety', after: 'loss', expect: { tool: ['pair'] } },
      { purpose: 'consequence', happens: 'The miller is buried in the rain beside the millrace.', before: 'grief', after: 'grief', expect: { effect: ['rain'], grade: ['cold'] } },
      { purpose: 'judgement', happens: 'One by one the families leave, until the valley stands empty.', before: 'sorrow', after: 'loneliness', expect: { move: ['drift-out'] } },
      { purpose: 'stake', happens: 'Something stirs in the drowned mill, and the valley road is the only way in.', before: 'stillness', after: 'dread', expect: { effect: ['fog'], grade: ['dread'] } },
      { purpose: 'handoff', happens: 'What will you do when you reach the mill?', before: 'dread', after: 'resolve', expect: {} },
    ],
  },
  // Indoor atmospheres: a candlelit vigil, dust in a sealed archive, a trap closing in; snow cutting a pass off.
  archive: {
    title: 'The Sealed Archive', tone: 'horror', material: 'High in the mountains, snow closed the pass to the monastery of Iver for the winter. Inside, the monks kept a candlelit vigil over Brother Aule, who had read the forbidden book. The book had come from the sealed archive, untouched for three hundred years, where dust lay thick over every shelf. On the last night of the vigil the archive door slammed shut behind the novice Petra, and the walls began to close.',
    motif: 'the forbidden book',
    cast: { people: [person('aule', 'Brother Aule', 'An old monk, gaunt, shaved head, brown wool habit.'), person('petra', 'Petra', 'A novice in her twenties, small, cropped red hair, grey habit.')], things: [thing('book', 'the forbidden book', 'A black book with a cracked spine and iron clasps.')] },
    beats: [
      { purpose: 'normal', happens: 'Snow closes the mountain pass and cuts the monastery off from the world for the winter.', before: 'calm', after: 'isolated', expect: { effect: ['snow'] } },
      { purpose: 'break', happens: 'In a candlelit cell the monks keep vigil over Brother Aule, who read the forbidden book.', before: 'unease', after: 'fear', expect: { effect: ['flicker'] } },
      { purpose: 'consequence', happens: 'The book came from the sealed archive, untouched for three hundred years.', before: 'fear', after: 'dread', expect: { effect: ['dust'], join: ['cut'] } },
      { purpose: 'stake', happens: 'The archive door slams shut behind Petra and the walls begin to close in.', before: 'dread', after: 'terror', expect: { join: ['fade-black'] } },
      { purpose: 'handoff', happens: 'If no one opens the archive before dawn, Petra is lost with the book.', before: 'terror', after: 'resolve', expect: {} },
    ],
  },
  // A remembered past, then warmth turning to grief; a night attack.
  homecoming: {
    title: 'The Return to Hollin', material: 'As children, the people of Hollin swam in the lake below the old oak every summer. Now they gather at the oak to welcome home the soldiers from the war, lanterns lit, families waiting. Only one soldier walks out of the dusk. That night, shapes come out of the lake.',
    motif: 'the old oak',
    cast: { people: [person('soldier', 'the soldier', 'A man in his thirties, bandaged arm, mud-brown army coat, no helmet.')], things: [thing('oak', 'the old oak', 'A vast oak on the lake shore, a rope swing hanging from one bough.')] },
    beats: [
      { purpose: 'normal', happens: 'Years ago, as children, the people of Hollin swam in the lake below the old oak every summer.', before: 'joy', after: 'longing', expect: { grade: ['memory'] } },
      { purpose: 'break', happens: 'The families wait at the oak with lanterns to welcome the soldiers home, full of hope; only one soldier walks out of the dusk.', before: 'hope', after: 'grief', expect: { tool: ['pair'], grade: ['warm', 'cold'] } },
      { purpose: 'consequence', happens: 'The families walk home in silence under the lanterns.', before: 'grief', after: 'numb', expect: { join: ['dissolve', 'fade-black'] } },
      { purpose: 'stake', happens: 'That night, in the dark, shapes come out of the lake.', before: 'numb', after: 'terror', expect: { grade: ['dread'] } },
      { purpose: 'handoff', happens: 'If no one stands at the shore, Hollin will not see morning.', before: 'terror', after: 'resolve', expect: {} },
    ],
  },
};

function packOf(c: Case): SourcePack {
  return { kind: 'campaign', title: c.title, sections: [{ label: 'The world', text: c.material }], hidden: [], genre: { setting: 'fantasy', tone: c.tone ?? 'standard' } };
}

function roadmapOf(c: Case): Roadmap {
  return {
    speaker: { who: 'An unnamed narrator', person: 'third', stance: 'Tells it plainly, as something that happened.' },
    want: 'To keep what matters.', obstacle: 'What is coming.', stake: c.beats.find(b => b.purpose === 'stake')?.happens ?? '',
    handoff: c.beats.at(-1)!.happens, echo: { phrase: c.motif, firstMeaning: 'what was', lastMeaning: 'what is left' }, motif: c.motif, keepOpen: [],
    beats: c.beats.map((b, i) => ({ id: `b${i + 1}`, purpose: b.purpose, happens: b.happens, facts: [{ quote: c.material.split('.')[0]!, certainty: 'established' as const }], feelingBefore: b.before, feelingAfter: b.after, link: '' })),
  };
}

/** What the film did on one beat, in the same words as Expect. */
function chosen(comp: Composition, beat: string) {
  const shots = comp.shots.filter(s => s.beat === beat);
  const plan = comp.plan.find(p => p.beat === beat);
  const tool = shots.some(s => s.pairOf) ? 'pair' : shots.find(s => s.layering === 'progression' || s.layering === 'arrival')?.layering ?? plan?.tool ?? '—';
  return {
    tool, move: plan?.move ?? '—',
    grade: [...new Set(shots.flatMap(s => [s.grade.from, s.grade.to ?? s.grade.from]))],
    effect: [...new Set(shots.flatMap(s => s.effects.map(e => e.kind)))],
    join: shots.at(-1)?.transition ?? '—',
  };
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CASES);
const tally = new Map<string, { hit: number; of: number }>();
const lines: string[] = [`# Tool pickup — ${model}, ${RUNS} runs per case, wording ${WORDING}`, ''];
for (const name of names) {
  const c = CASES[name]!;
  const roadmap = roadmapOf(c);
  for (let run = 1; run <= RUNS; run++) {
    const t = Date.now();
    const planned = await runPass(provider, {
      name: 'storyboard_shot_plan', system,
      material: { setting: packOf(c).genre, beats: roadmap.beats.map(({ id, purpose, happens, feelingBefore, feelingAfter }) => ({ id, purpose, happens, feelingBefore, feelingAfter })) },
      schema: planSchema, repair: v => ({ plan: repairShotPlan(roadmap, v.plan) }), check: v => checkShotPlan(roadmap, v.plan),
    });
    const plan = { value: planned.value.plan, problems: planned.problems };
    const comp = await writeComposition(provider, packOf(c), roadmap, c.cast, plan.value);
    const value = comp.value, problems = [...plan.problems.map(p => `plan: ${p}`), ...comp.problems];
    lines.push(`## ${name} #${run} — ${Math.round((Date.now() - t) / 1000)}s, ${problems.length} problems left`);
    c.beats.forEach((b, i) => {
      const got = chosen(value, `b${i + 1}`);
      const marks = Object.entries(b.expect).map(([k, want]) => {
        const have = got[k as keyof typeof got];
        const hit = (Array.isArray(have) ? have : [have]).some(h => want.includes(h));
        const key = `${k}:${want.join('/')}`;
        const was = tally.get(key) ?? { hit: 0, of: 0 };
        tally.set(key, { hit: was.hit + (hit ? 1 : 0), of: was.of + 1 });
        return `${hit ? '✓' : '✗'} ${k} ${want.join('/')}`;
      });
      lines.push(`- b${i + 1} [${got.tool}, ${got.move}, ${got.grade.join('→')}, ${got.effect.join('+') || 'no effect'}, ${got.join}] ${marks.join(' · ') || ''}`);
    });
    if (problems.length) lines.push(...problems.map(p => `  - left: ${p}`));
    console.log(lines.slice(-c.beats.length - 1 - problems.length).join('\n'));
  }
}
lines.push('', '## Pickup', ...[...tally].sort().map(([k, v]) => `- ${k}: ${v.hit}/${v.of}`));
console.log(lines.slice(lines.indexOf('## Pickup')).join('\n'));
await mkdir(OUT, { recursive: true });
const file = path.join(OUT, `tools-${WORDING}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
await writeFile(file, lines.join('\n'));
console.log(`\nReport: ${file}`);
