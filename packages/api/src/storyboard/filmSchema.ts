// What a saved board may hold (the storyboard builder, docs/CO-GM.md chunk 5b): a film the client's player can play
// (shared types/storyboardFilm.ts), every layer drawing a picture it has, every picture its own board's. Capped so a
// board stays a short opening, not a file of any size.
import { z } from 'zod';
import { SCENARIO_SLIDE_COUNT, SLIDE_COUNT } from '../dungeon/storyboard.ts';
import { FILM_CANVASES, FILM_EFFECTS, FILM_GRADES, type FilmTransition, type FilmLayerRole, type StoryboardFilm } from 'shared';

const ID = z.string().regex(/^[\w-]{1,60}$/);
const canvas = z.enum(Object.keys(FILM_CANVASES) as [keyof typeof FILM_CANVASES, ...(keyof typeof FILM_CANVASES)[]]);
const view = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), zoom: z.number().min(100).max(400) }).strict();
const fade = z.object({ at: z.number().min(0).max(1), ms: z.number().int().min(0).max(10_000) }).strict();
const ROLES = ['plate', 'subject', 'overlay', 'light'] as const satisfies readonly FilmLayerRole[];
const TRANSITIONS = ['cut', 'dissolve', 'fade-black', 'state-dissolve'] as const satisfies readonly FilmTransition[];
/** A picture file the board's routes serve (routes/campaigns.ts STORYBOARD_ASSET). */
const FILE = /^storyboard-[a-z0-9-]+\.(png|jpg)$/;

const filmSchema = z.object({
  version: z.literal(2),
  kind: z.enum(['character', 'campaign', 'dungeon']),
  speaker: z.string().max(120),
  assets: z.array(z.object({
    id: ID,
    role: z.enum(ROLES),
    canvas,
    transparent: z.boolean(),
    prompt: z.string().max(2000),
    reference: z.string().max(60).optional(),
    url: z.string().max(400).optional(),
  }).strict()).max(60),
  shots: z.array(z.object({
    id: ID,
    beat: z.string().max(500),
    canvas,
    lines: z.array(z.string().max(500)).max(20),
    camera: z.object({ from: view, to: view, easing: z.enum(['linear', 'ease-in-out', 'ease-out']) }).strict(),
    layers: z.array(z.object({ asset: ID, depth: z.number().min(0.1).max(4), fadeIn: fade.optional(), fadeOut: fade.optional() }).strict()).min(1).max(8),
    pairOf: ID.optional(),
    grade: z.object({ from: z.enum(FILM_GRADES), to: z.enum(FILM_GRADES).optional() }).strict().optional(),
    effects: z.array(z.object({ kind: z.enum(FILM_EFFECTS), strength: z.enum(['light', 'heavy']) }).strict()).max(4).optional(),
    holdMs: z.number().int().min(0).max(20_000),
    transition: z.object({ effect: z.enum(TRANSITIONS), ms: z.number().int().min(0).max(5_000) }).strict(),
  }).strict()).min(1).max(40),
}).strict();

/** An old slideshow board's slide (routes/campaigns.ts /storyboard/:n): a film made from it may show it. */
const SLIDE = new RegExp(`^[1-${Math.max(SLIDE_COUNT, SCENARIO_SLIDE_COUNT)}]$`);

/** The film, or why it can't be saved. `ownBase` is where this board's pictures are served from (…/storyboard-asset/),
 * `slideBase` its old slideshow's slides (…/storyboard/). */
export function readFilm(raw: unknown, ownBase: string, slideBase: string): StoryboardFilm | string {
  const parsed = filmSchema.safeParse(raw);
  if (!parsed.success) return `That storyboard can't be saved: ${parsed.error.issues[0]?.path.join('.') || 'film'} — ${parsed.error.issues[0]?.message ?? 'invalid'}`;
  const film = parsed.data as StoryboardFilm;
  const assets = new Set(film.assets.map(a => a.id));
  const shots = new Set(film.shots.map(s => s.id));
  if (assets.size !== film.assets.length || shots.size !== film.shots.length) return 'Each picture and shot needs its own id';
  for (const a of film.assets) {
    const own = (base: string, file: RegExp) => !!a.url?.startsWith(base) && file.test(a.url.slice(base.length));
    if (a.url !== undefined && !own(ownBase, FILE) && !own(slideBase, SLIDE)) return `The picture ${a.id} isn't one of this storyboard's`;
  }
  for (const s of film.shots) {
    if (s.layers.some(l => !assets.has(l.asset))) return `Shot ${s.id} draws a picture the storyboard doesn't have`;
    if (s.pairOf !== undefined && !shots.has(s.pairOf)) return `Shot ${s.id} pairs with a shot the storyboard doesn't have`;
    if (new Set(s.effects?.map(e => e.kind)).size !== (s.effects?.length ?? 0)) return `Shot ${s.id} has the same effect twice`;
  }
  return film;
}
