// The storyboard builder's edits (docs/CO-GM.md, chunk 5b): pure changes to a film, kept to what the server saves
// (api storyboard/filmSchema.ts) — ids of the allowed form, every layer a picture the board has.
import type { FilmAsset, FilmShot, StoryboardFilm, StoryboardSlide } from 'shared';

export const blankFilm = (kind: StoryboardFilm['kind'], speaker: string): StoryboardFilm => ({ version: 2, kind, speaker, assets: [], shots: [] });

/** An id not yet in `taken`, from `base`: `base`, then `base-2`, `base-3`… */
function freshId(base: string, taken: string[]): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'picture';
  if (!taken.includes(stem)) return stem;
  let n = 2;
  while (taken.includes(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

/** Its id from `name` (an uploaded file's) when given, else from the prompt. */
export function addPicture(film: StoryboardFilm, pic: { prompt: string; url?: string; role?: FilmAsset['role']; name?: string }): StoryboardFilm {
  const role = pic.role ?? 'plate';
  const asset: FilmAsset = {
    id: freshId(pic.name ?? pic.prompt, film.assets.map(a => a.id)), role, canvas: 'landscape', transparent: role !== 'plate',
    prompt: pic.prompt, ...(pic.url ? { url: pic.url } : {}),
  };
  return { ...film, assets: [...film.assets, asset] };
}

export const updatePicture = (film: StoryboardFilm, id: string, patch: Partial<Omit<FilmAsset, 'id'>>): StoryboardFilm =>
  ({ ...film, assets: film.assets.map(a => (a.id === id ? { ...a, ...patch } : a)) });

/** What the picture is drawn from (its likeness or style), or nothing. */
export const setReference = (film: StoryboardFilm, id: string, reference: string | null): StoryboardFilm =>
  ({ ...film, assets: film.assets.map(a => (a.id !== id ? a : reference ? { ...a, reference } : (({ reference: _r, ...rest }) => rest)(a))) });

/** Off every shot and out of every other picture's reference. */
export function removePicture(film: StoryboardFilm, id: string): StoryboardFilm {
  return {
    ...film,
    assets: film.assets.filter(a => a.id !== id).map(a => (a.reference === id ? (({ reference: _r, ...rest }) => rest)(a) : a)),
    shots: film.shots.map(s => ({ ...s, layers: s.layers.filter(l => l.asset !== id) })),
  };
}

/** A new shot at the end, showing the board's first background. */
export function addShot(film: StoryboardFilm): StoryboardFilm {
  const plate = film.assets.find(a => a.role === 'plate') ?? film.assets[0];
  const shot: FilmShot = {
    id: freshId('shot', film.shots.map(s => s.id)), beat: '', canvas: plate?.canvas ?? 'landscape', lines: [],
    camera: { ...CAMERA_MOVES[1]!.views, easing: 'ease-in-out' }, // a slow push in
    layers: plate ? [{ asset: plate.id, depth: 1 }] : [], holdMs: 1500, transition: { effect: 'dissolve', ms: 800 },
  };
  return { ...film, shots: [...film.shots, shot] };
}

export const updateShot = (film: StoryboardFilm, id: string, patch: Partial<Omit<FilmShot, 'id'>>): StoryboardFilm =>
  ({ ...film, shots: film.shots.map(s => (s.id === id ? { ...s, ...patch } : s)) });

type Views = Pick<FilmShot['camera'], 'from' | 'to'>;
const still = (zoom: number) => ({ x: 50, y: 50, zoom });
/** The builder's plain camera moves; anything else is set by hand under Fine-tune. Pans and tilts start zoomed in, so
 * there is picture to move across. */
export const CAMERA_MOVES: { move: string; label: string; views: Views }[] = [
  { move: 'still', label: 'Still', views: { from: still(100), to: still(100) } },
  { move: 'push', label: 'Push in', views: { from: still(100), to: still(130) } },
  { move: 'pull', label: 'Pull out', views: { from: still(130), to: still(100) } },
  { move: 'pan-left', label: 'Pan left', views: { from: { x: 65, y: 50, zoom: 125 }, to: { x: 35, y: 50, zoom: 125 } } },
  { move: 'pan-right', label: 'Pan right', views: { from: { x: 35, y: 50, zoom: 125 }, to: { x: 65, y: 50, zoom: 125 } } },
  { move: 'tilt-up', label: 'Tilt up', views: { from: { x: 50, y: 65, zoom: 125 }, to: { x: 50, y: 35, zoom: 125 } } },
  { move: 'tilt-down', label: 'Tilt down', views: { from: { x: 50, y: 35, zoom: 125 }, to: { x: 50, y: 65, zoom: 125 } } },
];

/** Which plain move the camera makes, or null when it was set by hand. */
export function cameraMove(camera: FilmShot['camera']): string | null {
  const same = (a: FilmShot['camera']['from'], b: FilmShot['camera']['from']) => a.x === b.x && a.y === b.y && a.zoom === b.zoom;
  return CAMERA_MOVES.find(m => same(m.views.from, camera.from) && same(m.views.to, camera.to))?.move ?? null;
}

/** The shot's camera making that plain move, at the easing it had. */
export const setCameraMove = (film: StoryboardFilm, id: string, move: string): StoryboardFilm => {
  const views = CAMERA_MOVES.find(m => m.move === move)?.views;
  return views ? { ...film, shots: film.shots.map(s => (s.id === id ? { ...s, camera: { ...s.camera, ...views } } : s)) } : film;
};

/** The picture a shot shows at the bottom, for its thumbnail. */
export const shotPicture = (film: StoryboardFilm, shot: FilmShot): FilmAsset | undefined => film.assets.find(a => a.id === shot.layers[0]?.asset);

/** The shots (1-based) a picture is in. */
export const shotsUsing = (film: StoryboardFilm, id: string): number[] =>
  film.shots.flatMap((s, i) => (s.layers.some(l => l.asset === id) ? [i + 1] : []));

/** And any shot paired with it loses the pairing. */
export const removeShot = (film: StoryboardFilm, id: string): StoryboardFilm => ({
  ...film,
  shots: film.shots.filter(s => s.id !== id).map(s => (s.pairOf === id ? (({ pairOf: _p, ...rest }) => rest)(s) : s)),
});

/** One place earlier (-1) or later (1); the same film when it can't move. */
export function moveShot(film: StoryboardFilm, id: string, by: -1 | 1): StoryboardFilm {
  const i = film.shots.findIndex(s => s.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= film.shots.length) return film;
  const shots = [...film.shots];
  [shots[i], shots[j]] = [shots[j]!, shots[i]!];
  return { ...film, shots };
}

/** Why Save would be refused, or null. The server checks it all again. */
export function saveProblem(film: StoryboardFilm): string | null {
  if (!film.shots.length) return 'Add a shot first';
  const empty = film.shots.findIndex(s => !s.layers.length);
  return empty >= 0 ? `Shot ${empty + 1} shows no picture` : null;
}

/** An old slideshow board as a film to start from: a shot per slide, showing it, its caption read a sentence a line.
 * The slides stay where they are (the server keeps them beside the film). */
export function filmFromSlides(slides: StoryboardSlide[], kind: StoryboardFilm['kind'], speaker: string): StoryboardFilm {
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  return slides.reduce((film, slide, i) => {
    const withPicture = addPicture(film, { prompt: slide.caption, url: slide.url, name: `slide ${i + 1}` });
    const withShot = addShot(withPicture);
    const shot = withShot.shots.at(-1)!;
    const lines = [...sentences.segment(slide.caption)].map(s => s.segment.trim().slice(0, 500)).filter(Boolean).slice(0, 20);
    return updateShot(withShot, shot.id, { layers: [{ asset: withPicture.assets.at(-1)!.id, depth: 1 }], lines });
  }, blankFilm(kind, speaker));
}
