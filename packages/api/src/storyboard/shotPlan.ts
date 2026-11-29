// Pass 2b: the shot plan. Before any picture is composed, each beat is read for what it is about and given the
// storytelling tools that tell it: a pair, a progression, an arrival, a reveal or a held picture; a camera move; how it
// joins the next beat; its grade; its atmosphere. A pass of its own, so the choice isn't lost among the composition's
// layout rules. The composition then builds shots to match, and code holds it to the plan.
// General on purpose (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
import { z } from 'zod';
import type { FilmEffect, FilmGrade } from 'shared';
import { runPass, type PassProvider, type PassResult } from './runPass.ts';
import type { SourcePack } from './sourcePack.ts';
import type { Roadmap } from './roadmap.ts';

// The grades and atmospheres the director picks from: the ones that each tell a feeling of their own. The player
// renders a few more (night, bleak, vignette) so older runs still play; they overlapped these and were rarely chosen.
export const DIRECTOR_GRADES = ['neutral', 'warm', 'cold', 'dread', 'memory'] as const satisfies readonly FilmGrade[];
export const DIRECTOR_EFFECTS = ['fog', 'rain', 'snow', 'embers', 'dust', 'flicker'] as const satisfies readonly FilmEffect[];
export const PLAN_TOOLS = ['pair', 'progression', 'arrival', 'reveal', 'held'] as const;
export const PLAN_MOVES = ['drift-in', 'drift-out', 'pan', 'tilt', 'hold'] as const;
export const MAX_HOLDS = 2;
export const MAX_EFFECTS = 4;
export const MAX_GRADES = 3;
// What each grade is for, and words in a beat (what happens, how the speaker feels) that call for it.
export const GRADE_FOR = { cold: 'sorrow or its numb aftermath', warm: 'safety, love or hope', dread: 'a threat about to land, or danger in the dark', memory: 'a remembered past' } as const;
export const GRADE_FEELS: Partial<Record<string, RegExp>> = {
  cold: /\b(?:numb\w*|aftermath|hollow|grie[fv]\w*|sad\w*|sorrow\w*|loss|dead|death|died|dies|dying|mourn\w*|heartbr\w*|despair\w*|tears?|weep\w*|bereav\w*|devastat\w*|shatter\w*|horror|shock\w*)\b/i,
  warm: /\b(?:saf(?:e|ety)|hope\w*|relie[fv]\w*|love\w*|joy\w*|warm\w*|home|comfort\w*|happ(?:y|iness)|content\w*|proud|pride|peace\w*|trust\w*|recover\w*|breath\w*|healed|well again)\b/i,
  dread: /\b(?:dread\w*|fear\w*|afraid|threat\w*|danger\w*|menac\w*|urgen\w*|before (?:night|dawn|it)|time is|running out|captives?|hunt\w*|stalk\w*|warn\w*|uneas\w*|alarm\w*|terror\w*|night|dark\w*|shadows?)\b/i,
  memory: /\b(?:remember\w*|memor\w*|years ago|once|used to|childhood|before|past|grew up|as a child)\b/i,
};
/** What each atmosphere makes the listener feel; read by the plan and the composition alike. */
export const EFFECT_FOR = '"fog" hides what is beyond and makes the unknown close (mystery, something unseen); "rain" weighs a moment down (grief, hardship, a cold welcome); "snow" is stillness and cold that cuts people off (isolation, a hush); "embers" carry heat and ruin (fire, war, something burning down or forged); "dust" is still air where time has stopped (abandonment, age, a long wait); "flicker" is fragile light that might go out (lamplight, firelight, unease close by)';

const text = z.string().trim().min(1);
export const planEntry = z.object({
  beat: text,
  about: text,
  subject: text,
  tool: z.enum(PLAN_TOOLS),
  move: z.enum(PLAN_MOVES),
  join: z.enum(['cut', 'dissolve', 'fade-black']),
  gradeBefore: z.enum(DIRECTOR_GRADES),
  grade: z.enum(DIRECTOR_GRADES),
  effects: z.array(z.enum(DIRECTOR_EFFECTS)).max(MAX_EFFECTS),
});
export const planSchema = z.object({ plan: z.array(planEntry) });
export type ShotPlan = z.infer<typeof planEntry>[];

export const SHOT_PLAN_SYSTEM = `You plan the storytelling of a short opening cutscene for a tabletop RPG: still images with slow camera moves under one voiceover. The beats are decided. For each beat, decide how the pictures will tell it. Every tool below carries story the words don't; each is for one kind of moment, so read what the beat is about and reach for the tool that tells that.

One entry per beat, in order:
- "about": what the beat is about, in a few words — what turns, what passes, who comes, what is hidden, what is felt.
- "subject": the one person or thing the beat turns on, as the beats name them — the one the pictures centre on. For a pair, the one that changes (not whoever watches it change); for a reveal, the thing the camera ends on; for an arrival, the one who comes or goes.
- "tool":
  - "pair": the beat turns on one person or thing (what someone loves, loses, fears or wants) and then it changes. Shown twice in the same framing: first pushing in on it while it is still whole, so all attention is pulled to it; then, after the change, pulling away from it, so the space opening round it shows what the change cost. On one beat at most — the one where the story turns (usually the beat whose purpose is "break"); never on a beat that only threatens, warns or hides something (that is a reveal).
  - "progression": a stretch of time in one place (learning, work, a long search, a wait, a recovery). One backdrop with the same person in two or three moments, appearing in order, so one picture shows time passing and what they did with it.
  - "arrival": someone comes or goes, and that changes the place.
  - "reveal": the meaning is in something the first glance misses. The camera starts on one thing and travels to the thing that changes its meaning.
  - "held": one picture, looked at. Most beats.
- "move": the camera on the beat's picture. "drift-in" draws the listener toward the subject (attention, closeness, rising tension); "drift-out" lets the place take over as the subject grows small (loneliness, aftermath, scale); "pan" travels sideways from one thing to the thing that matters; "tilt" travels up or down from one thing to the thing that matters; "hold" is stillness: the camera stops because the world has stopped (a loss, a decision, an ending) — strongest used rarely, at most ${MAX_HOLDS} beats. A "reveal" pans or tilts. For a pair, write the move of its first picture.
- "join": how the beat gives way to the next, so it is chosen for what the next beat opens with. "cut" is sudden: the next moment breaks in (a blow, a shock, news, a jump in urgency). "dissolve" flows on: cause into effect, one thought into the next. "fade-black" is a pause and a breath: time passes, or a loss must sink in before we go on. Choose each by what lies between the two beats; a run of dissolves feels dreamlike, a run of cuts breathless. The last beat is always "fade-black".
- "grade": the colour of the beat's feeling, or "neutral" when no single feeling is strong enough to colour the whole picture: "warm" safety, love, hope, home; "cold" sorrow — a death, a loss, the numb aftermath; "dread" a threat about to land, danger in the dark; "memory" a remembered past, years ago — a beat set in the past takes "memory" even when what is remembered was happy. At most half the beats graded, and at most ${MAX_GRADES} grades in the film.
- "gradeBefore": for a pair, the grade before the change (the turn is often a change of grade: warm into cold, calm into dread); for any other beat, the same as "grade".
- "effects": the atmosphere the beat's place and moment call for, for what it makes the listener feel: ${EFFECT_FOR}. Weather (fog, rain, snow) only outdoors or at an open window or door. [] when nothing calls for it.

A tool, a grade or an effect goes only where its beat calls for it — never one of each for variety, never on a beat just because it is next. A film usually needs two or three tools in all. Return only the JSON object.`;

/** The plan's own rules: every beat once in order, a tool somewhere, a pair at most once, few holds and grades. */
export function checkShotPlan(roadmap: Roadmap, plan: ShotPlan): string[] {
  const problems: string[] = [];
  const ids = roadmap.beats.map(b => b.id);
  if (plan.map(p => p.beat).join('|') !== ids.join('|')) problems.push(`One entry per beat, in order: ${ids.join(', ')}.`);
  if (!plan.some(p => p.tool !== 'held')) problems.push('Every beat is "held": find the beat that turns, the stretch of time, the arrival or the hidden meaning, and give it its tool.');
  if (plan.filter(p => p.tool === 'pair').length > 1) problems.push('"pair" on one beat at most: the one where the story turns.');
  // A subject named as the beat names it ("the sister"), not a stand-in ("the protagonist", "the scene").
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b.happens.toLowerCase()]));
  for (const p of plan) {
    const words = p.subject.toLowerCase().match(/[\p{L}'’]{4,}/gu) ?? [];
    if (!words.some(w => beatOf.get(p.beat)?.includes(w.replace(/s$/, '')))) problems.push(`Beat "${p.beat}": its subject "${p.subject}" isn't in the beat — name the person or thing as the beat does.`);
  }
  for (const p of plan) if (p.tool === 'reveal' && p.move !== 'pan' && p.move !== 'tilt') problems.push(`Beat "${p.beat}" is a reveal: its move is "pan" or "tilt".`);
  const graded = plan.filter(p => p.grade !== 'neutral' || p.gradeBefore !== 'neutral').length;
  if (graded > Math.ceil(plan.length / 2)) problems.push(`${graded} of ${plan.length} beats are graded; at most half — the rest "neutral".`);
  const grades = new Set(plan.flatMap(p => [p.grade, p.gradeBefore]).filter(g => g !== 'neutral'));
  if (grades.size > MAX_GRADES) problems.push(`${grades.size} grades (${[...grades].join(', ')}); at most ${MAX_GRADES}.`);
  if (plan.length > 2 && plan.slice(0, -1).every(p => p.join === 'dissolve')) problems.push('Every beat dissolves into the next: choose each join by what lies between — a cut where the next moment breaks in, a fade to black where time passes or a loss must sink in.');
  return problems;
}

// The order a pair looks for the grade after its change.
const PAIR_AFTER = ['cold', 'dread', 'warm', 'memory'] as const;

// The next beat opening on a jump in time ("Years later…"): the beat before it fades to black.
const TIME_JUMP = /^[^.!?]*?\b(?:years?|seasons?|decades?|generations?|winters?|summers?|months)\s+(?:pass|passed|later|went by|go by|on)\b|^\s*(?:long after|in time|much later)\b/i;

/** What the plan's rules settle in code: the last beat, and a beat before a jump in time, fade to black; holds past the limit drift, a grade the beat's
 * feeling doesn't call for falls back to neutral, and a non-pair beat keeps one grade. */
export function repairShotPlan(roadmap: Roadmap, plan: ShotPlan): ShotPlan {
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b]));
  const holds = plan.map((p, i) => p.move === 'hold' ? i : -1).filter(i => i >= 0);
  const loosen = new Set(holds.slice(0, Math.max(0, holds.length - MAX_HOLDS)));
  return plan.map((p, i) => {
    const b = beatOf.get(p.beat);
    const feeling = b ? [b.happens, b.feelingBefore, b.feelingAfter].join(' ') : '';
    const fits = (g: string) => !GRADE_FEELS[g] || GRADE_FEELS[g]!.test(feeling);
    const grade = fits(p.grade) ? p.grade : 'neutral';
    const gradeBefore = p.tool !== 'pair' ? grade : fits(p.gradeBefore) ? p.gradeBefore : 'neutral';
    // A pair's change is a change of feeling: an after left neutral takes the grade its after-feeling calls for.
    const after = p.tool === 'pair' && grade === 'neutral' ? PAIR_AFTER.find(g => g !== gradeBefore && GRADE_FEELS[g]!.test(b?.feelingAfter ?? '')) ?? grade : grade;
    return { ...p, grade: after, gradeBefore, ...(loosen.has(i) ? { move: 'drift-in' as const } : {}), ...(i === plan.length - 1 || TIME_JUMP.test(beatOf.get(plan[i + 1]?.beat ?? '')?.happens ?? '') ? { join: 'fade-black' as const } : {}) };
  });
}

export async function writeShotPlan(provider: PassProvider, pack: SourcePack, roadmap: Roadmap, notes?: string[]): Promise<PassResult<ShotPlan>> {
  const result = await runPass(provider, {
    name: 'storyboard_shot_plan',
    system: SHOT_PLAN_SYSTEM,
    material: {
      ...(pack.genre ? { setting: pack.genre } : {}),
      beats: roadmap.beats.map(({ id, purpose, happens, feelingBefore, feelingAfter }) => ({ id, purpose, happens, feelingBefore, feelingAfter })),
    },
    schema: planSchema,
    repair: v => ({ plan: repairShotPlan(roadmap, v.plan) }),
    check: v => checkShotPlan(roadmap, v.plan),
    ...(notes ? { notes } : {}),
  });
  return { ...result, value: result.value.plan };
}
