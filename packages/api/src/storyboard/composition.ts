// Pass 3: the composition. Reads the roadmap and the cast, and plans the shots: where a picture can tell what the words
// don't (a state change in the same framing, a reveal by camera move, an image that comes back), each shot's canvas,
// layers, camera and transition. A beat may take two shots (the same composition in two states).
// General on purpose (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
import { z } from 'zod';
import { FILM_CANVASES, type FilmView } from 'shared';
import { runPass, wordCount, type PassProvider, type PassResult } from './runPass.ts';
import { leakedNames, namedStrangers, packText, type SourcePack } from './sourcePack.ts';
import { HOUSE_MEDIUM, OFF_TONE_LIGHT, toneStyle } from './style.ts';
import type { Roadmap } from './roadmap.ts';
import type { Cast } from './cast.ts';
import { DIRECTOR_EFFECTS, DIRECTOR_GRADES, EFFECT_FOR, GRADE_FEELS, GRADE_FOR, MAX_EFFECTS, MAX_GRADES, PLAN_MOVES, planEntry, type ShotPlan } from './shotPlan.ts';

export { MAX_EFFECTS };

export const SHOT_RANGE = { min: 5, max: 7 } as const;
const MAX_LAYERS = 4;
const MAX_LAYERED_SHOTS = 2;
// A close push-in on a pair's shared subject; any other shot keeps to a gentle move.
const MAX_ZOOM = 250, GENTLE_ZOOM = 160, GENTLE_CHANGE = 15;
// How close a pair's push-in lands when the model didn't make one.
const PAIR_ZOOM = 220;
// Weather effects, and words that put a shot inside with no way out to the weather.
const WEATHER = new Set(['rain', 'snow', 'fog']);
const INDOORS = /\b(?:room|bedroom|bed|bedside|kitchen|hall|chamber|cellar|attic|study|workshop|tavern|inn|interior|indoors|inside|hearth|fireside|table|desk)\b/i;
const OPENING = /\b(?:window|doorway|door|threshold|porch|outside|outdoors|yard|street|road|courtyard)\b/i;
/** A shot set inside with no way out to the weather. */
const indoors = (s: { says: string; layers: Array<{ shows: string }> }) => { const where = [s.says, ...s.layers.map(l => l.shows)].join(' '); return INDOORS.test(where) && !OPENING.test(where); };

const text = z.string().trim().min(1);
const view = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), zoom: z.number().min(100).max(MAX_ZOOM) });
const layer = z.object({
  id: text,
  role: z.enum(['plate', 'subject', 'overlay', 'light']),
  shows: text,
  cast: z.array(z.string()),
  reuse: z.string().nullable(),
  depth: z.number().min(0.5).max(1.6),
  appear: z.number().min(0).max(1),
  leave: z.number().min(0).max(1).nullable(),
});
const compositionSchema = z.object({
  look: z.object({ medium: text, palette: text, light: text }),
  // The shot plan (its own pass), carried along so checks and repairs hold the shots to it.
  plan: z.array(planEntry),
  shots: z.array(z.object({
    id: text,
    beat: text,
    pairOf: z.string().nullable(),
    canvas: z.enum(['landscape', 'tall', 'wide']),
    framing: z.enum(['wide', 'medium', 'close', 'detail']),
    says: text,
    light: text,
    subjectAt: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) }),
    layers: z.array(layer).min(1).max(MAX_LAYERS),
    camera: z.object({ from: view, to: view, easing: z.enum(['linear', 'ease-in-out', 'ease-out']) }),
    transition: z.enum(['cut', 'dissolve', 'fade-black', 'state-dissolve']),
    layering: z.enum(['none', 'progression', 'arrival']),
    grade: z.object({ from: z.enum(DIRECTOR_GRADES), to: z.enum(DIRECTOR_GRADES).nullable() }),
    effects: z.array(z.object({ kind: z.enum(DIRECTOR_EFFECTS), strength: z.enum(['light', 'heavy']) })).max(MAX_EFFECTS),
  })).min(SHOT_RANGE.min).max(SHOT_RANGE.max),
});
export type Composition = z.infer<typeof compositionSchema>;
// What the model writes: the plan is given, not written.
const shotsSchema = compositionSchema.omit({ plan: true });
export type CompositionShot = Composition['shots'][number];

export function compositionSystem(kind: SourcePack['kind'], genre?: SourcePack['genre']): string {
  const house = toneStyle(genre);
  const party = kind === 'character'
    ? 'The hero appears as the cast describes them. Nobody else from the party ever appears.'
    : 'The party never appears: no figure, silhouette, hands or boots standing in for the players. People of the world are fine.';
  return `You are the director of photography for the opening cutscene of a tabletop RPG: ${SHOT_RANGE.min} to ${SHOT_RANGE.max} still images, each with a slow camera move, under one voiceover. The roadmap's beats are decided; the voiceover is being written from them. You plan the pictures.

${party}

The storytelling is planned: "plan" in the material gives each beat its tool, camera move, join, grade and atmosphere. Build each beat's shots to do exactly what its entry says:
- "pair": two shots of the same composition, before and after the change. The first shows the plan's "subject" still whole and pushes in from wide to a close-up of it, graded "gradeBefore"; the paired shot starts on that close view after the change and pulls back, graded "grade".
- "progression": one shot, layering "progression": an empty plate of the place and two or three subject layers of the same person, one per moment, appearing in order.
- "arrival": one shot, layering "arrival": the place as the plate, and the one who comes (or goes) as a subject layer that appears after the start (or leaves before the end).
- "reveal": one shot whose camera pans (wide canvas) or tilts (tall canvas) from where the beat starts to the thing that changes its meaning.
- "held": one picture, everything in its plate.
- Each beat's "subject" is what its shots centre on: it sits at "subjectAt" and the camera ends on it.
- "move", "join", "grade" and "effects" are that beat's camera move, its last shot's transition, its shots' grade and their atmosphere.
- A state change: the same composition shown twice, before and after (light to dark, whole to broken, someone there and then gone). Give the second shot "pairOf" the first shot's id, the same canvas and framing, and its own changed "light". The first shot's transition is "state-dissolve". Use at most one pair, on the beat where something changes for the speaker.
- It narrows: early shots are wider, the last shot is close on the person and what they stand to lose, and it holds. In a character's opening, the last shot shows the hero doing the handoff (setting out, taking up the thing that matters), never listening or remembering.
- The first shot of a pair may show the end of the beat before it (the good moment), so the change lands on the beat that breaks it.

Each shot:
- "beat": the roadmap beat it shows. Every beat gets one shot, or two when it holds a state change.
- "canvas": landscape (16:9) for a held shot; tall to tilt up or down; wide to pan sideways. Choose it for the move the beat needs, not for variety.
- "framing" sets how near the listener stands, so pick it for what the beat is about: "wide" puts someone in their world (where they are, how small or alone they are in it, what surrounds them); "medium" is a person doing something, near enough to read the act; "close" is a face or a single thing up close, for a feeling or for what matters most; "detail" is one object or one hand, for the clue, keepsake or small act the story turns on. Never three close shots in a row; at least one wide and one detail shot in the film.
- "says": what this picture tells that the words don't, in one sentence.
- "light": its lighting in a few words (warm low sun, cold blue dusk, one lamp).
- "subjectAt": where the focal subject sits on the canvas, in percent from the top left.
- Someone dead or badly hurt is shown lying still with eyes closed, as if asleep — never blood, wounds or gore. The voiceover says what happened; the picture keeps the same framing, so a paired shot still matches.
- Bodies the image model can draw: each person's hands do at most one thing (both on one object, or one busy and one at rest); never two hands busy in different parts of the frame, and no twisted or tangled poses. A detail shot of hands shows one hand doing one thing. Carried gear stays stowed unless the shot is about using it.
- People act, they don't mime: someone telling news simply talks, someone remembering simply looks — no gestures that act out the words.
- One picture, one place, one moment: never a split screen, a montage or a memory shown beside the present in the same image.
- "layering" — whether this shot is one picture or a backdrop with figures laid over it. "none" is one plate with everything in it. Layer a shot only when its beat calls for one of these, and at most ${MAX_LAYERED_SHOTS} shots in the film:
  - "progression": time passing in one place — the same person in two or three moments over one backdrop (at the forge, then quenching the blade, then asleep beside it), each a separate subject layer that appears in turn; whether the earlier ones leave or stay is your choice.
  - "arrival": someone or something appears in, or leaves, a place we already see.
- "layers", bottom first, at most ${MAX_LAYERS}: a "plate" always first. In a layered shot the plate is only the place itself — no people or creatures; each person or object is its own "subject" layer (one figure or one object, whole, on a transparent background, never a group). An "overlay" (something across the whole picture: a symbol, smoke, snow, rain) or a "light" (a beam or glow) only when it carries meaning. "shows" describes what is in that layer only, in a full sentence. "cast" lists the cast ids in it. "reuse" is the id of an earlier layer to use again as it is, or null. "depth": 1 for the plate, about 1.2 for a near subject, 0.8 for far sky. "appear": when the layer comes in, as a fraction of the shot (0 = there from the start); "leave": when it goes, or null to stay.
- "camera": the view's centre (x, y in percent of the canvas) and zoom (100 shows the whole canvas; higher is closer) at the start and the end. Every move says something; choose it for what the shot tells:
  - A pan (wide canvas) or tilt (tall canvas) carries the eye from one thing to another, and the second thing gets the weight: from the person to what they face, from the calm to the threat, from the thing to who it belongs to, from the ground up to what looms over it. Start where the beat starts and end on what it means. Never pan or tilt just to show more of a place.
  - A slow drift in keeps attention on the subject and draws the listener closer; a slow drift out lets the place take over, leaving the subject smaller in it.
  - A still hold, no move at all, is for a moment that must be looked at, not moved through: the camera stops because the world has stopped (a body, a decision, a face that has just understood, an ending). Stillness after movement lands like silence after noise, so it is strongest used rarely.
  Most shots move gently: zoom between 100 and ${GENTLE_ZOOM}, changing by ${GENTLE_CHANGE} or less. The subject must be in view at the end.
- Push-in and pull-back, only on a pair (the same subject in both shots): the first shot can push in from wide to a close-up of the shared subject (its "subjectAt", zoom up to ${MAX_ZOOM}), and the paired shot starts exactly there and pulls back out — so the change lands on the subject's face or the thing that changed, then the room around it is revealed. Both shots of a pair keep the same "subjectAt".
- "grade": a colour mood laid over the picture. Grades have a purpose and are used sparingly: most shots are "neutral"; a grade marks a moment whose feeling needs it, and only that feeling — "cold" only for sorrow (a death, a loss, grief, the numb aftermath), "warm" only for safety, love or hope, "dread" only for a threat about to land or danger in the dark, "memory" only for a remembered past. "to" shifts into a second grade over the shot (hope draining into sorrow), or null. A paired shot's change is often a change of grade. At most half the shots carry a grade, and at most ${MAX_GRADES} different grades in the film.
- "effects": atmosphere drawn over the picture — layered together when a moment needs several (fog with rain, flicker with dust), at most ${MAX_EFFECTS} and each kind once — only where the place or the moment calls for it, for what it makes the listener feel: ${EFFECT_FOR}. "light" or "heavy": heavy only when the feeling is the whole point of the shot. Weather (rain, snow, fog) is yours to add for atmosphere where it suits the place and the moment — the material needn't mention it — but only outdoors or at an open window or door, never indoors, and never against what the material says (no rain in a drought, no snow in summer heat). Each effect must belong to that shot's place and moment; don't scatter effects across shots for variety. Most shots need none or one; a few want two or three.
- "transition" to the next shot — how the two moments are joined, so it carries feeling too: "cut" is sudden; the next moment lands hard (a shock, a blow, news that breaks in, a jump in urgency). "dissolve" lets one moment melt into the next: the two belong together and time flows on (a train of thought, cause into effect, a memory giving way to now). "fade-black" is a pause and a breath: time passes or a chapter closes, and the dark lets what just happened sink in (after a death, before the years that follow, the end). "state-dissolve" is only before a paired shot: the same place changes in front of us. Choose by what sits between the two shots; a run of cuts feels breathless, a run of dissolves feels dreamlike. The last shot ends with "fade-black".

"look" fixes the palette and light so every image matches. The medium is set: ${kind === 'character' ? "the hero's portrait sets it" : HOUSE_MEDIUM} The mood is the campaign's: ${house.mood} Never ${house.avoid}. Your "look" and each shot's "light" keep to both.
Show the world's own signature sights from the material — its strange landscapes, creatures, light and weather — so the opening is where players first see what makes this world itself, not a generic version of it.

Rules: show only what the roadmap and cast give you; nothing that suggests a clue, secret or link the roadmap doesn't make; no writing or lettering in any picture. Return only the JSON object.`;
}

/** Text with what it rules out taken away: 'no bright sunlight' asks for none. */
const unsaid = (t: string) => t.replace(/\b(?:no|never|avoid\w*|without|not)\b[^,.;:]*/gi, '');

/** The view kept where the canvas can show it: the player clamps the same way, so the check reads what will be seen. */
function inView(canvas: CompositionShot['canvas'], v: FilmView, at: { x: number; y: number }): boolean {
  const { width: W, height: H } = FILM_CANVASES[canvas];
  const fit = W / H > 16 / 9 ? { w: H * 16 / 9, h: H } : { w: W, h: W * 9 / 16 };
  const w = fit.w * 100 / v.zoom, h = fit.h * 100 / v.zoom;
  const left = Math.min(Math.max(v.x / 100 * W - w / 2, 0), W - w), top = Math.min(Math.max(v.y / 100 * H - h / 2, 0), H - h);
  const px = at.x / 100 * W, py = at.y / 100 * H;
  return px >= left && px <= left + w && py >= top && py <= top + h;
}

export function checkComposition(pack: SourcePack, roadmap: Roadmap, cast: Cast, c: Composition): string[] {
  const problems: string[] = [];
  const beats = roadmap.beats.map(b => b.id);
  const shotBeats = c.shots.map(s => s.beat);
  for (const b of beats) if (!shotBeats.includes(b)) problems.push(`Beat "${b}" has no shot.`);
  for (const b of shotBeats) if (!beats.includes(b)) problems.push(`There is no beat "${b}".`);
  if (shotBeats.some((b, i) => i > 0 && beats.indexOf(b) < beats.indexOf(shotBeats[i - 1]!))) problems.push('Shots must follow the beats in order.');
  const shotIds = c.shots.map(s => s.id);
  if (new Set(shotIds).size !== shotIds.length) problems.push('Every shot needs its own id.');
  const castIds = new Set([...cast.people, ...cast.things].map(e => e.id));
  const layerIds: string[] = [];
  const pairs = c.shots.filter(s => s.pairOf);
  if (pairs.length > 1) problems.push('Use at most one paired shot.');
  c.shots.forEach((s, i) => {
    const n = `Shot ${i + 1}`;
    if (s.layers[0]?.role !== 'plate') problems.push(`${n}: the first layer must be the plate.`);
    const subjects = s.layers.filter(l => l.role === 'subject');
    if (s.layering === 'none' && subjects.length) problems.push(`${n} lays subjects over its plate but its layering is "none": draw them into the plate, or say why it is layered ("progression", "arrival" or "depth").`);
    if (s.layering !== 'none' && !subjects.length) problems.push(`${n} is layered for "${s.layering}" but has no subject layer.`);
    if (s.layering === 'progression') {
      if (subjects.length < 2) problems.push(`${n} is a progression: it needs two or three subject layers, one per moment.`);
      if (subjects.some((l, k) => k > 0 && l.appear <= subjects[k - 1]!.appear)) problems.push(`${n} is a progression: each moment appears after the one before (rising "appear").`);
    }
    if (s.layering === 'arrival' && !subjects.some(l => l.appear > 0 || l.leave !== null)) problems.push(`${n} is an arrival: its subject must appear after the start or leave before the end.`);
    for (const l of s.layers) {
      if (!l.reuse && wordCount(l.shows) < 4) problems.push(`${n}: layer "${l.id}" shows "${l.shows}" — describe what is in it in a full sentence.`);
      if (l.leave !== null && l.leave <= l.appear) problems.push(`${n}: layer "${l.id}" leaves before it appears.`);
      if (l.reuse && !layerIds.includes(l.reuse)) problems.push(`${n}: layer "${l.id}" reuses "${l.reuse}", which no earlier shot has.`);
      for (const id of l.cast) if (!castIds.has(id)) problems.push(`${n}: "${id}" is not in the cast.`);
      layerIds.push(l.id);
    }
    if (s.pairOf) {
      const first = c.shots[i - 1];
      if (first?.id !== s.pairOf) problems.push(`${n} pairs with "${s.pairOf}", but a pair must follow the shot it pairs with.`);
      else {
        if (first.canvas !== s.canvas || first.framing !== s.framing) problems.push(`${n} must use the same canvas and framing as the shot it pairs with.`);
        if (Math.hypot(first.subjectAt.x - s.subjectAt.x, first.subjectAt.y - s.subjectAt.y) > 15) problems.push(`${n} pairs with the shot before but its subject has moved: a pair keeps the same subject in the same place.`);
        if ((first.grade.to ?? first.grade.from) === (s.grade.to ?? s.grade.from)) problems.push(`${n} pairs with the shot before but its grade doesn't change: a pair is for a change of feeling, so the second needs the grade its moment calls for (or don't pair them).`);
        if (first.transition !== 'state-dissolve') problems.push(`Shot ${i}: its transition must be "state-dissolve", since the next shot pairs with it.`);
      }
    }
    const dy = Math.abs(s.camera.to.y - s.camera.from.y), dx = Math.abs(s.camera.to.x - s.camera.from.x);
    const dz = Math.abs(s.camera.to.zoom - s.camera.from.zoom);
    const paired = !!s.pairOf || c.shots[i + 1]?.pairOf === s.id;
    if ((dz > GENTLE_CHANGE || Math.max(s.camera.from.zoom, s.camera.to.zoom) > GENTLE_ZOOM) && !paired) problems.push(`${n} pushes in or pulls back, but that's only for a pair sharing the same subject: keep it a gentle move (zoom ${GENTLE_ZOOM} or less, changing by ${GENTLE_CHANGE} or less).`);
    // A push-in travels toward its subject: that sideways move isn't a pan.
    const pushing = dz >= 30;
    if (!pushing && dy > 15 && s.canvas !== 'tall' && Math.min(s.camera.from.zoom, s.camera.to.zoom) < 130) problems.push(`${n} tilts the camera: use a tall canvas.`);
    if (!pushing && dx > 15 && s.canvas !== 'wide' && Math.min(s.camera.from.zoom, s.camera.to.zoom) < 130) problems.push(`${n} pans the camera: use a wide canvas.`);
    if (!inView(s.canvas, s.camera.to, s.subjectAt)) problems.push(`${n}: the subject is out of view when the camera stops.`);
    if (i >= 2 && [s, c.shots[i - 1], c.shots[i - 2]].every(x => x?.framing === 'close')) problems.push(`${n}: three close shots in a row; vary the framing.`);
  });
  if (!c.shots.some(s => s.framing === 'wide')) problems.push('The film needs at least one wide shot.');
  const layered = c.shots.filter(s => s.layering !== 'none').length;
  if (layered > MAX_LAYERED_SHOTS) problems.push(`${layered} shots are layered; at most ${MAX_LAYERED_SHOTS} — the rest are one picture each (layering "none").`);
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b]));
  c.shots.forEach((s, i) => {
    const b = beatOf.get(s.beat);
    const feeling = b ? [b.happens, b.feelingBefore, b.feelingAfter].join(' ') : '';
    for (const g of [s.grade.from, s.grade.to]) {
      const fits = g ? GRADE_FEELS[g] : null;
      if (fits && !fits.test(feeling)) problems.push(`Shot ${i + 1} is graded "${g}", but its beat isn't that feeling (${GRADE_FOR[g as keyof typeof GRADE_FOR]}) — use "neutral" or the grade its feeling calls for.`);
    }
  });
  // Counted by beat: a pair's two shots are one graded moment.
  const gradedBeats = new Set(c.shots.filter(s => s.grade.from !== 'neutral' || (s.grade.to && s.grade.to !== 'neutral')).map(s => s.beat)).size;
  const beatCount = new Set(c.shots.map(s => s.beat)).size;
  if (gradedBeats > Math.ceil(beatCount / 2)) problems.push(`${gradedBeats} of ${beatCount} beats carry a grade; at most half — leave the rest "neutral".`);
  const grades = new Set(c.shots.flatMap(s => [s.grade.from, ...(s.grade.to ? [s.grade.to] : [])]).filter(g => g !== 'neutral'));
  if (grades.size > MAX_GRADES) problems.push(`The film uses ${grades.size} grades (${[...grades].join(', ')}); keep it to ${MAX_GRADES} or fewer — a grade changes only when the feeling does.`);
  c.shots.forEach((s, i) => {
    const weather = s.effects.filter(e => WEATHER.has(e.kind)).map(e => e.kind);
    if (weather.length && indoors(s)) problems.push(`Shot ${i + 1} is indoors: no ${weather.join(' or ')} there (weather only outdoors or at an open window or door).`);
  });
  if (c.shots.at(-1)?.transition !== 'fade-black') problems.push('The last shot must end with "fade-black".');
  // The players' own characters are theirs to imagine: a world or dungeon board never pictures them.
  if (pack.kind !== 'character') c.shots.forEach((s, i) => {
    if (s.layers.some(l => /\b(?:the party|the players?|adventurers|our heroes|the heroes)\b/i.test(l.shows))) problems.push(`Shot ${i + 1} pictures the party: they never appear — show the place, the people of the world, or what waits for them.`);
  });
  const strangers = namedStrangers(pack, JSON.stringify(c));
  if (strangers.length) problems.push(`The party hasn't met these people yet — call them by what they are ("the warden", "the collector"), never by name: ${strangers.join(', ')}.`);
  const offTone = OFF_TONE_LIGHT[pack.genre?.tone ?? 'standard'];
  if (offTone) {
    const bright = [c.look.light, c.look.palette, ...c.shots.map(s => s.light)].filter(t => offTone.test(unsaid(t)));
    if (bright.length) problems.push(`This is a ${pack.genre!.tone} campaign: its light stays dark and low — avoid ${toneStyle(pack.genre).avoid}: "${bright.join('" | "')}"`);
  }
  problems.push(...checkPlan(roadmap, c));
  const leaked = leakedNames(pack, JSON.stringify(c));
  if (leaked.length) problems.push(`These must stay out of the pictures: ${leaked.join(', ')}.`);
  return problems;
}

/** In a layered shot the people are their own layers: the plate under them is the place alone, so nobody is drawn
 * twice (once in the backdrop, once laid over it). */
export function barePlates(c: Composition): Composition {
  return { ...c, shots: c.shots.map(s => !s.layers.some(l => l.role === 'subject') ? s
    : { ...s, layers: s.layers.map(l => l.role === 'plate' ? { ...l, cast: [] } : l) }) };
}

// Which layered shots keep their layers when a film has too many: the ones that tell the most.
const LAYERING_WEIGHT = { progression: 2, arrival: 1, none: 0 } as const;

type PlanMove = (typeof PLAN_MOVES)[number];

/** The camera move a shot makes, as the plan names them. */
function moveOf(s: CompositionShot): PlanMove {
  const dz = s.camera.to.zoom - s.camera.from.zoom;
  const dx = Math.abs(s.camera.to.x - s.camera.from.x), dy = Math.abs(s.camera.to.y - s.camera.from.y);
  if (dx > 15 && dx >= dy) return 'pan';
  if (dy > 15) return 'tilt';
  if (dz > 3) return 'drift-in';
  if (dz < -3) return 'drift-out';
  return 'hold';
}

/** The shots against the plan (the plan's own rules are its pass's): each beat's shots doing what its plan says. */
export function checkPlan(roadmap: Roadmap, c: Composition): string[] {
  const problems: string[] = [];
  for (const p of c.plan) {
    const shots = c.shots.filter(s => s.beat === p.beat);
    if (!shots.length) continue;
    const name = `Beat "${p.beat}"`;
    const paired = shots.some(s => s.pairOf);
    if ((p.tool === 'pair') !== paired) problems.push(p.tool === 'pair' ? `${name} is planned as a pair but has no paired shot.` : `${name} has a paired shot but its plan says "${p.tool}".`);
    for (const kind of ['progression', 'arrival'] as const) {
      const has = shots.some(s => s.layering === kind);
      if ((p.tool === kind) !== has) problems.push(p.tool === kind ? `${name} is planned as "${kind}" but no shot of it is layered that way.` : `${name} has a "${kind}" shot but its plan says "${p.tool}".`);
    }
    if (!paired) for (const s of shots) {
      const made = moveOf(s);
      if (made !== p.move) problems.push(`${name}'s plan says "${p.move}" but shot "${s.id}" makes a ${made}.`);
    }
  }
  return problems;
}

/** What the plan settles in code: each beat's join becomes its last shot's transition, and a drift or hold the plan
 * names but the shot didn't make is made gently. Pans and tilts need their canvas, so those stay the model's to fix. */
export function followPlan(c: Composition): Composition {
  const plan = c.plan;
  const planOf = new Map(plan.map(p => [p.beat, p]));
  // A beat planned as a pair, shot twice, with the second not marked: it is marked.
  const marked = c.shots.map((s, i) => {
    const prev = c.shots[i - 1];
    return planOf.get(s.beat)?.tool === 'pair' && !s.pairOf && prev?.beat === s.beat && !prev.pairOf
      && c.shots.filter(x => x.beat === s.beat).length === 2 ? { ...s, pairOf: prev.id } : s;
  });
  const shots = marked.map((s, i) => {
    const p = planOf.get(s.beat);
    if (!p) return s;
    const next = marked[i + 1];
    let out = s;
    // The plan's grade and atmosphere are the beat's: the first of a pair takes the grade before the change. Weather
    // the plan gave a beat stays out of its indoor shots.
    out = { ...out, grade: { from: next?.pairOf === s.id ? p.gradeBefore : p.grade, to: null } };
    const strength = new Map(s.effects.map(e => [e.kind, e.strength]));
    const inside = indoors(s);
    out = { ...out, effects: p.effects.filter(kind => !(inside && WEATHER.has(kind))).map(kind => ({ kind, strength: strength.get(kind) ?? 'light' as const })) };
    // Figures laid on a beat planned for progression or arrival take that layering.
    if (s.layering === 'none' && (p.tool === 'progression' || p.tool === 'arrival') && s.layers.some(l => l.role === 'subject')) out = { ...out, layering: p.tool };
    // An arrival whose figure is there from the start and never leaves isn't one: the last figure comes in a third of the way.
    if (out.layering === 'arrival' && !out.layers.some(l => l.role === 'subject' && (l.appear > 0 || l.leave !== null))) {
      const last = out.layers.map(l => l.role).lastIndexOf('subject');
      if (last > 0) out = { ...out, layers: out.layers.map((l, k) => k === last ? { ...l, appear: 0.3 } : l) };
    }
    // A pan needs a wide canvas and a tilt a tall one; nothing is drawn yet, so the canvas follows the move.
    const made = moveOf(s);
    if ((made === 'pan' || made === 'tilt') && made === p.move && Math.min(s.camera.from.zoom, s.camera.to.zoom) < 130) out = { ...out, canvas: made === 'pan' ? 'wide' : 'tall' };
    // A planned pan or tilt the shot didn't make is made: from the far side of the canvas, travelling to the subject.
    const paired0 = s.pairOf || next?.pairOf === s.id;
    if (!paired0 && (p.move === 'pan' || p.move === 'tilt') && made !== p.move) {
      const at = s.subjectAt, pan = p.move === 'pan';
      const start = pan ? { x: at.x > 50 ? 15 : 85, y: at.y } : { x: at.x, y: at.y > 50 ? 15 : 85 };
      out = { ...out, canvas: pan ? 'wide' : 'tall', camera: { ...s.camera, from: { ...start, zoom: 100 }, to: { x: at.x, y: at.y, zoom: 105 } } };
    }
    if (next?.beat !== s.beat && !next?.pairOf) out = { ...out, transition: i === c.shots.length - 1 ? 'fade-black' : p.join };
    const paired = s.pairOf || next?.pairOf === s.id;
    if (!paired && (p.move === 'drift-in' || p.move === 'drift-out' || p.move === 'hold') && moveOf(s) !== p.move) {
      const near = Math.min(GENTLE_ZOOM, Math.max(s.camera.from.zoom, s.camera.to.zoom, 100 + 10));
      const far = near - 10;
      const at = { x: s.camera.to.x, y: s.camera.to.y };
      const camera = p.move === 'hold' ? { ...s.camera, to: { ...s.camera.from } }
        : p.move === 'drift-in' ? { ...s.camera, from: { ...at, zoom: far }, to: { ...at, zoom: near } }
        : { ...s.camera, from: { ...at, zoom: near }, to: { ...at, zoom: far } };
      out = { ...out, camera };
    }
    // The camera ends on its subject: a stop that leaves it out of frame is turned toward it.
    if (!inView(out.canvas, out.camera.to, out.subjectAt)) out = { ...out, camera: { ...out.camera, to: { ...out.camera.to, x: out.subjectAt.x, y: out.subjectAt.y } } };
    return out;
  });
  return { ...c, plan, shots };
}

/** Layering kept to what tells something: a reason with no figure to lay is dropped, and past the film's limit the
 * weakest layered shots fold their figures back into one picture. */
export function tidyLayering(c: Composition): Composition {
  const shots = c.shots.map(s => s.layering !== 'none' && !s.layers.some(l => l.role === 'subject') ? { ...s, layering: 'none' as const } : s);
  const keep = new Set(shots.map((s, i) => [s, i] as const).filter(([s]) => s.layering !== 'none')
    .sort((a, b) => LAYERING_WEIGHT[b[0].layering] - LAYERING_WEIGHT[a[0].layering] || a[1] - b[1]).slice(0, MAX_LAYERED_SHOTS).map(([, i]) => i));
  return { ...c, shots: shots.map((s, i) => {
    if (keep.has(i) || !s.layers.some(l => l.role === 'subject')) return s;
    const subjects = s.layers.filter(l => l.role === 'subject');
    const [plate, ...rest] = s.layers;
    return {
      ...s, layering: 'none' as const,
      layers: [{ ...plate!, shows: [plate!.shows, ...subjects.map(l => l.shows)].map(t => t.trim().replace(/[.!?]?$/, '.').replace(/^./, c => c.toUpperCase())).join(' '), cast: [...new Set([...plate!.cast, ...subjects.flatMap(l => l.cast)])] }, ...rest.filter(l => l.role !== 'subject')],
    };
  }) };
}

/** Views written as fractions (0.5) instead of percent (50) are scaled up: else the camera sits in the top-left corner. */
export function percentViews(c: Composition): Composition {
  return { ...c, shots: c.shots.map(s => {
    const points = [s.camera.from, s.camera.to, s.subjectAt];
    if (!points.every(p => p.x <= 1 && p.y <= 1)) return s;
    const up = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x * 100, y: p.y * 100 });
    return { ...s, subjectAt: up(s.subjectAt), camera: { ...s.camera, from: up(s.camera.from), to: up(s.camera.to) } };
  }) };
}

/** A pair marked on the wrong shot (the first naming the second) is turned round: the second names the first. */
export function repairPairs(c: Composition): Composition {
  const shots = c.shots.map(s => ({ ...s, grade: { ...s.grade } }));
  shots.forEach((s, i) => {
    const next = shots[i + 1];
    if (s.pairOf && next && s.pairOf === next.id && !next.pairOf) { next.pairOf = s.id; s.pairOf = null; }
    // A pair mark naming no shot just before it, with the next shot on the same beat: the mark belongs on that next shot.
    else if (s.pairOf && shots[i - 1]?.id !== s.pairOf && next?.beat === s.beat && !next.pairOf) { next.pairOf = s.id; s.pairOf = null; }
  });
  // The second of a pair picks up exactly where the first's camera stopped, so the change lands without a jump.
  shots.forEach((s, i) => {
    const first = shots[i - 1];
    if (!s.pairOf || first?.id !== s.pairOf) return;
    // A pair is one composition: the second keeps the first's canvas and framing, and the first hands over by state-dissolve.
    // The first pushes in on the subject and the second pulls back from it: a pair that doesn't is given the move.
    const at = { x: first.subjectAt.x, y: first.subjectAt.y };
    if (first.camera.to.zoom - first.camera.from.zoom < 60) first.camera = { ...first.camera, from: { x: 50, y: 50, zoom: 100 }, to: { ...at, zoom: PAIR_ZOOM } };
    s.camera = { ...s.camera, from: { ...first.camera.to } };
    if (s.camera.from.zoom - s.camera.to.zoom < 60) s.camera = { ...s.camera, to: { x: 50, y: 50, zoom: 100 } };
    s.canvas = first.canvas; s.framing = first.framing;
    first.transition = 'state-dissolve';
  });
  // A big push or pull on a shot that isn't in a pair is eased back to a gentle move toward its subject.
  shots.forEach((s, i) => {
    if (s.pairOf || shots[i + 1]?.pairOf === s.id) return;
    const clamp = (z: number) => Math.min(GENTLE_ZOOM, z);
    const from = clamp(s.camera.from.zoom), to = clamp(s.camera.to.zoom);
    s.camera = { ...s.camera, from: { ...s.camera.from, zoom: from }, to: { ...s.camera.to, zoom: Math.abs(to - from) > GENTLE_CHANGE ? from + Math.sign(to - from) * GENTLE_CHANGE : to } };
  });
  return { ...c, shots };
}

/** A grade the beat's feeling doesn't call for falls back to neutral: it's better ungraded than graded wrong. */
export function neutralWrongGrades(c: Composition, roadmap: Roadmap): Composition {
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b]));
  const fits = (g: string | null, feeling: string) => !g || !GRADE_FEELS[g] || GRADE_FEELS[g]!.test(feeling);
  return { ...c, shots: c.shots.map(s => {
    const b = beatOf.get(s.beat);
    const feeling = b ? [b.happens, b.feelingBefore, b.feelingAfter].join(' ') : '';
    const from = fits(s.grade.from, feeling) ? s.grade.from : 'neutral';
    const to = fits(s.grade.to, feeling) ? s.grade.to : null;
    return { ...s, grade: { from, to } };
  }) };
}

// The order a pair's second shot looks for a grade its moment calls for.
const PAIR_GRADES = ['cold', 'dread', 'warm', 'memory'] as const;

/** A film that shows a death with no cold grade anywhere marks it: the first beat where someone dies takes "cold" on
 * its last shot (the after of a pair), so sorrow is never left ungraded. */
export function sorrowCold(c: Composition, roadmap: Roadmap): Composition {
  if (c.shots.some(s => s.grade.from === 'cold' || s.grade.to === 'cold')) return c;
  const death = roadmap.beats.find(b => /\b(?:dead|death|died|dies|killed|murdered|corpse)\b/i.test(b.happens));
  const i = death ? c.shots.map(s => s.beat).lastIndexOf(death.id) : -1;
  if (i < 0 || c.shots[i]!.grade.from !== 'neutral') return c;
  return { ...c, shots: c.shots.map((s, j) => j === i ? { ...s, grade: { from: 'cold', to: null } } : s) };
}

/** A pair whose second shot kept the first's grade gets the grade its own beat calls for; with none, it stops being a
 * pair (the first shot then dissolves on normally). */
export function gradePairs(c: Composition, roadmap: Roadmap): Composition {
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b]));
  const shots = c.shots.map(s => ({ ...s, grade: { ...s.grade } }));
  shots.forEach((s, i) => {
    const first = shots[i - 1];
    if (!s.pairOf || first?.id !== s.pairOf || (first.grade.to ?? first.grade.from) !== (s.grade.to ?? s.grade.from)) return;
    const b = beatOf.get(s.beat);
    const feeling = b ? [b.happens, b.feelingBefore, b.feelingAfter].join(' ') : '';
    const fit = PAIR_GRADES.find(g => g !== (first.grade.to ?? first.grade.from) && GRADE_FEELS[g]!.test(feeling));
    if (fit) s.grade = { from: fit, to: null };
    else { s.pairOf = null; first.transition = 'dissolve'; }
  });
  return { ...c, shots };
}

export async function writeComposition(provider: PassProvider, pack: SourcePack, roadmap: Roadmap, cast: Cast, plan: ShotPlan, notes?: string[]): Promise<PassResult<Composition>> {
  const result = await runPass(provider, {
    name: 'storyboard_composition',
    system: compositionSystem(pack.kind, pack.genre),
    material: {
      ...(pack.genre ? { setting: pack.genre } : {}),
      speaker: roadmap.speaker, handoff: roadmap.handoff, motif: roadmap.motif, echo: roadmap.echo,
      // The world itself, so the pictures can show its own strange sights, not just the story's events.
      ...(pack.kind === 'character' ? {} : { world: packText(pack).slice(0, 2500) }),
      beats: roadmap.beats.map(({ id, purpose, happens, feelingBefore, feelingAfter }) => ({ id, purpose, happens, feelingBefore, feelingAfter })),
      cast: [...cast.people.map(p => ({ id: p.id, name: p.name, hero: p.isHero })), ...cast.things.map(t => ({ id: t.id, name: t.name }))],
      plan,
    },
    schema: shotsSchema,
    repair: c => barePlates(tidyLayering(sorrowCold(gradePairs(neutralWrongGrades(repairPairs(followPlan(percentViews({ ...c, plan }))), roadmap), roadmap), roadmap))),
    check: c => checkComposition(pack, roadmap, cast, { ...c, plan }),
    ...(notes ? { notes } : {}),
  });
  return { ...result, value: { ...result.value, plan } };
}
