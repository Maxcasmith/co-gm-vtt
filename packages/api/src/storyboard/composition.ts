// Pass 3: the composition. Reads the roadmap and the cast, and plans the shots: where a picture can tell what the words
// don't (a state change in the same framing, a reveal by camera move, an image that comes back), each shot's canvas,
// layers, camera and transition. A beat may take two shots (the same composition in two states).
// General on purpose (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
import { z } from 'zod';
import { FILM_CANVASES, FILM_EFFECTS, FILM_GRADES, type FilmView } from 'shared';
import { runPass, type PassProvider, type PassResult } from './runPass.ts';
import { leakedNames, namedStrangers, packText, type SourcePack } from './sourcePack.ts';
import { HOUSE_MEDIUM, OFF_TONE_LIGHT, toneStyle } from './style.ts';
import type { Roadmap } from './roadmap.ts';
import type { Cast } from './cast.ts';

export const SHOT_RANGE = { min: 5, max: 7 } as const;
const MAX_LAYERS = 3;
export const MAX_EFFECTS = 4;
// A close push-in on a pair's shared subject; any other shot keeps to a gentle move.
const MAX_ZOOM = 250, GENTLE_ZOOM = 160, GENTLE_CHANGE = 15;
const MAX_GRADES = 3;
// What each grade is for, and words in a beat (what happens, how the speaker feels) that call for it.
const GRADE_FOR = { cold: 'sorrow', warm: 'safety, love or hope', bleak: 'numb aftermath', dread: 'a threat about to land', night: 'danger in the dark', memory: 'a remembered past' } as const;
const GRADE_FEELS: Partial<Record<string, RegExp>> = {
  cold: /\b(?:grie[fv]\w*|sad\w*|sorrow\w*|loss|dead|death|died|dies|dying|mourn\w*|heartbr\w*|despair\w*|tears?|weep\w*|bereav\w*|devastat\w*|shatter\w*|horror|shock\w*)\b/i,
  warm: /\b(?:saf(?:e|ety)|hope\w*|relie[fv]\w*|love\w*|joy\w*|warm\w*|home|comfort\w*|happ(?:y|iness)|content\w*|proud|pride|peace\w*|trust\w*|recover\w*|breath\w*|healed|well again)\b/i,
  bleak: /\b(?:numb\w*|empty|emptiness|aftermath|alone|lonel\w*|hollow|weary|exhaust\w*|defeat\w*|stripped|gone|ruin\w*|grie[fv]\w*|loss|lost)\b/i,
  dread: /\b(?:dread\w*|fear\w*|afraid|threat\w*|danger\w*|menac\w*|urgen\w*|before (?:night|dawn|it)|time is|running out|captives?|hunt\w*|stalk\w*|warn\w*|uneas\w*|alarm\w*)\b/i,
  night: /\b(?:night|dark\w*|dusk|midnight|moonless|shadows?)\b/i,
  memory: /\b(?:remember\w*|memor\w*|years ago|once|used to|childhood|before|past|grew up|as a child)\b/i,
};
// Weather effects, and words that put a shot inside with no way out to the weather.
const WEATHER = new Set(['rain', 'snow', 'fog']);
const INDOORS = /\b(?:room|bedroom|bed|bedside|kitchen|hall|chamber|cellar|attic|study|workshop|tavern|inn|interior|indoors|inside|hearth|fireside|table|desk)\b/i;
const OPENING = /\b(?:window|doorway|door|threshold|porch|outside|outdoors|yard|street|road|courtyard)\b/i;

const text = z.string().trim().min(1);
const view = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), zoom: z.number().min(100).max(MAX_ZOOM) });
const layer = z.object({
  id: text,
  role: z.enum(['plate', 'subject', 'overlay', 'light']),
  shows: text,
  cast: z.array(z.string()),
  reuse: z.string().nullable(),
  depth: z.number().min(0.5).max(1.6),
  fade: z.enum(['none', 'in', 'out']),
});
const compositionSchema = z.object({
  look: z.object({ medium: text, palette: text, light: text }),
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
    grade: z.object({ from: z.enum(FILM_GRADES), to: z.enum(FILM_GRADES).nullable() }),
    effects: z.array(z.object({ kind: z.enum(FILM_EFFECTS), strength: z.enum(['light', 'heavy']) })).max(MAX_EFFECTS),
  })).min(SHOT_RANGE.min).max(SHOT_RANGE.max),
});
export type Composition = z.infer<typeof compositionSchema>;
export type CompositionShot = Composition['shots'][number];

export function compositionSystem(kind: SourcePack['kind'], genre?: SourcePack['genre']): string {
  const house = toneStyle(genre);
  const party = kind === 'character'
    ? 'The hero appears as the cast describes them. Nobody else from the party ever appears.'
    : 'The party never appears: no figure, silhouette, hands or boots standing in for the players. People of the world are fine.';
  return `You are the director of photography for the opening cutscene of a tabletop RPG: ${SHOT_RANGE.min} to ${SHOT_RANGE.max} still images, each with a slow camera move, under one voiceover. The roadmap's beats are decided; the voiceover is being written from them. You plan the pictures.

${party}

Find where the pictures can tell the story without words:
- A state change: the same composition shown twice, before and after (light to dark, whole to broken, someone there and then gone). Give the second shot "pairOf" the first shot's id, the same canvas and framing, and its own changed "light". The first shot's transition is "state-dissolve". Use at most one pair, on the beat where something changes for the speaker.
- A reveal by camera move: start on one thing and move to the thing that changes its meaning. A tall canvas lets the camera tilt; a wide canvas lets it pan.
- An image that comes back: the motif, seen again with a new meaning.
- It narrows: early shots are wider, the last shot is close on the person and what they stand to lose, and it holds. In a character's opening, the last shot shows the hero doing the handoff (setting out, taking up the thing that matters), never listening or remembering.
- The first shot of a pair may show the end of the beat before it (the good moment), so the change lands on the beat that breaks it.

Each shot:
- "beat": the roadmap beat it shows. Every beat gets one shot, or two when it holds a state change.
- "canvas": landscape (16:9) for a held shot; tall to tilt up or down; wide to pan sideways.
- "framing": wide, medium, close or detail. Never three close shots in a row; at least one wide and one detail shot in the film.
- "says": what this picture tells that the words don't, in one sentence.
- "light": its lighting in a few words (warm low sun, cold blue dusk, one lamp).
- "subjectAt": where the focal subject sits on the canvas, in percent from the top left.
- Someone dead or badly hurt is shown lying still with eyes closed, as if asleep — never blood, wounds or gore. The voiceover says what happened; the picture keeps the same framing, so a paired shot still matches.
- Bodies the image model can draw: each person's hands do at most one thing (both on one object, or one busy and one at rest); never two hands busy in different parts of the frame, and no twisted or tangled poses. A detail shot of hands shows one hand doing one thing. Carried gear stays stowed unless the shot is about using it.
- People act, they don't mime: someone telling news simply talks, someone remembering simply looks — no gestures that act out the words.
- One picture, one place, one moment: never a split screen, a montage or a memory shown beside the present in the same image.
- "layers", bottom first, at most ${MAX_LAYERS}: a "plate" (the scene) always first; add a "subject" layer (one person or one object on a transparent background, so it can move at its own depth — never a group or an exchange between people; keep those in the plate) only when a camera move should show depth; an "overlay" (something that lies across the whole picture: a symbol, smoke, snow, rain) or a "light" (a beam or glow) only when it carries meaning. "shows" describes what is in that layer only. "cast" lists the cast ids in it. "reuse" is the id of an earlier layer to use again as it is, or null. "depth": 1 for the plate, about 1.2 for a near subject, 0.8 for far sky. "fade": "in" or "out" when the layer should appear or disappear during the shot, else "none".
- "camera": the view's centre (x, y in percent of the canvas) and zoom (100 shows the whole canvas; higher is closer) at the start and the end. Most shots move gently: zoom between 100 and ${GENTLE_ZOOM}, changing by ${GENTLE_CHANGE} or less. The subject must be in view at the end.
- Push-in and pull-back, only on a pair (the same subject in both shots): the first shot can push in from wide to a close-up of the shared subject (its "subjectAt", zoom up to ${MAX_ZOOM}), and the paired shot starts exactly there and pulls back out — so the change lands on the subject's face or the thing that changed, then the room around it is revealed. Both shots of a pair keep the same "subjectAt".
- "grade": a colour mood laid over the picture. Grades have a purpose and are used sparingly: most shots are "neutral"; a grade marks a moment whose feeling needs it, and only that feeling — "cold" only for sorrow (a death, a loss, grief), "warm" only for safety, love or hope, "bleak" only for numb aftermath, "dread" only for a threat about to land, "night" only for danger in the dark, "memory" only for a remembered past. "to" shifts into a second grade over the shot (hope draining into sorrow), or null. A paired shot's change is often a change of grade. At most half the shots carry a grade, and at most ${MAX_GRADES} different grades in the film.
- "effects": atmosphere drawn over the picture — layered together when a moment needs several (fog with rain, flicker with dust), at most ${MAX_EFFECTS} and each kind once — only where the place or the moment calls for it: "fog" (mist, mystery), "rain", "snow", "embers" (fire, sparks), "dust" (motes in still air), "flicker" (lamplight or firelight), "vignette" (closing in, intimacy). "light" or "heavy". Weather (rain, snow, fog) is yours to add for atmosphere where it suits the place and the moment — the material needn't mention it — but only outdoors or at an open window or door, never indoors, and never against what the material says (no rain in a drought, no snow in summer heat). Each effect must belong to that shot's place and moment; don't scatter effects across shots for variety. Most shots need none or one; a few want two or three.
- "transition" to the next shot: "cut" when the next shot lands hard, "dissolve" when it flows on, "fade-black" for a break in time, "state-dissolve" before a paired shot. The last shot ends with "fade-black".

"look" fixes the palette and light so every image matches. The medium is set: ${kind === 'character' ? "the hero's portrait sets it" : HOUSE_MEDIUM} The mood is the campaign's: ${house.mood} Never ${house.avoid}. Your "look" and each shot's "light" keep to both.
Show the world's own signature sights from the material — its strange landscapes, creatures, light and weather — so the opening is where players first see what makes this world itself, not a generic version of it.

Rules: show only what the roadmap and cast give you; nothing that suggests a clue, secret or link the roadmap doesn't make; no writing or lettering in any picture. Return only the JSON object.`;
}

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
    for (const l of s.layers) {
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
  const beatOf = new Map(roadmap.beats.map(b => [b.id, b]));
  c.shots.forEach((s, i) => {
    const b = beatOf.get(s.beat);
    const feeling = b ? [b.happens, b.feelingBefore, b.feelingAfter].join(' ') : '';
    for (const g of [s.grade.from, s.grade.to]) {
      const fits = g ? GRADE_FEELS[g] : null;
      if (fits && !fits.test(feeling)) problems.push(`Shot ${i + 1} is graded "${g}", but its beat isn't that feeling (${GRADE_FOR[g as keyof typeof GRADE_FOR]}) — use "neutral" or the grade its feeling calls for.`);
    }
  });
  const graded = c.shots.filter(s => s.grade.from !== 'neutral' || (s.grade.to && s.grade.to !== 'neutral')).length;
  if (graded > Math.ceil(c.shots.length / 2)) problems.push(`${graded} of ${c.shots.length} shots carry a grade; at most half — leave the rest "neutral".`);
  const grades = new Set(c.shots.flatMap(s => [s.grade.from, ...(s.grade.to ? [s.grade.to] : [])]));
  if (grades.size > MAX_GRADES) problems.push(`The film uses ${grades.size} grades (${[...grades].join(', ')}); keep it to ${MAX_GRADES} or fewer — a grade changes only when the feeling does.`);
  c.shots.forEach((s, i) => {
    const weather = s.effects.filter(e => WEATHER.has(e.kind)).map(e => e.kind);
    const where = [s.says, ...s.layers.map(l => l.shows)].join(' ');
    if (weather.length && INDOORS.test(where) && !OPENING.test(where)) problems.push(`Shot ${i + 1} is indoors: no ${weather.join(' or ')} there (weather only outdoors or at an open window or door).`);
  });
  if (c.shots.at(-1)?.transition !== 'fade-black') problems.push('The last shot must end with "fade-black".');
  const strangers = namedStrangers(pack, JSON.stringify(c));
  if (strangers.length) problems.push(`The party hasn't met these people yet — call them by what they are ("the warden", "the collector"), never by name: ${strangers.join(', ')}.`);
  const offTone = OFF_TONE_LIGHT[pack.genre?.tone ?? 'standard'];
  if (offTone) {
    const bright = [c.look.light, c.look.palette, ...c.shots.map(s => s.light)].filter(t => offTone.test(t));
    if (bright.length) problems.push(`This is a ${pack.genre!.tone} campaign: its light stays dark and low — avoid ${toneStyle(pack.genre).avoid}: "${bright.join('" | "')}"`);
  }
  const leaked = leakedNames(pack, JSON.stringify(c));
  if (leaked.length) problems.push(`These must stay out of the pictures: ${leaked.join(', ')}.`);
  return problems;
}

/** A pair marked on the wrong shot (the first naming the second) is turned round: the second names the first. */
export function repairPairs(c: Composition): Composition {
  const shots = c.shots.map(s => ({ ...s, grade: { ...s.grade } }));
  shots.forEach((s, i) => {
    const next = shots[i + 1];
    if (s.pairOf && next && s.pairOf === next.id && !next.pairOf) { next.pairOf = s.id; s.pairOf = null; }
  });
  // The second of a pair picks up exactly where the first's camera stopped, so the change lands without a jump.
  shots.forEach((s, i) => {
    const first = shots[i - 1];
    if (!s.pairOf || first?.id !== s.pairOf) return;
    // A pair is one composition: the second keeps the first's canvas and framing, and the first hands over by state-dissolve.
    s.camera = { ...s.camera, from: { ...first.camera.to } };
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
const PAIR_GRADES = ['cold', 'dread', 'bleak', 'night', 'warm', 'memory'] as const;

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

export function writeComposition(provider: PassProvider, pack: SourcePack, roadmap: Roadmap, cast: Cast, notes?: string[]): Promise<PassResult<Composition>> {
  return runPass(provider, {
    name: 'storyboard_composition',
    system: compositionSystem(pack.kind, pack.genre),
    material: {
      ...(pack.genre ? { setting: pack.genre } : {}),
      speaker: roadmap.speaker, handoff: roadmap.handoff, motif: roadmap.motif, echo: roadmap.echo,
      // The world itself, so the pictures can show its own strange sights, not just the story's events.
      ...(pack.kind === 'character' ? {} : { world: packText(pack).slice(0, 2500) }),
      beats: roadmap.beats.map(({ id, purpose, happens, feelingBefore, feelingAfter }) => ({ id, purpose, happens, feelingBefore, feelingAfter })),
      cast: [...cast.people.map(p => ({ id: p.id, name: p.name, hero: p.isHero })), ...cast.things.map(t => ({ id: t.id, name: t.name }))],
    },
    schema: compositionSchema,
    repair: c => sorrowCold(gradePairs(neutralWrongGrades(repairPairs(c), roadmap), roadmap), roadmap),
    check: c => checkComposition(pack, roadmap, cast, c),
    ...(notes ? { notes } : {}),
  });
}
