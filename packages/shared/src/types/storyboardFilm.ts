// A storyboard as the player runs it: a few shots, each a camera move over one canvas of layered images, with the
// narration split into lines. Written by the storyboard director passes (api/src/storyboard), played by the client's
// film player. Older boards (StoryboardSlide lists) keep playing through the slideshow.

/** The canvas a shot's images are drawn on. The screen is 16:9: a tall canvas leaves room to tilt, a wide one to pan. */
export const FILM_CANVASES = {
  landscape: { width: 1536, height: 864 },
  tall: { width: 1024, height: 1536 },
  wide: { width: 2048, height: 1024 },
} as const;
export type FilmCanvas = keyof typeof FILM_CANVASES;

/** Where the camera looks: the view's centre in percent of the canvas (0,0 top left), and its zoom. At 100 the view
 * is the largest 16:9 window the canvas holds; 150 shows two thirds of that. */
export interface FilmView { x: number; y: number; zoom: number }

export type FilmLayerRole = 'plate' | 'subject' | 'overlay' | 'light';

export interface FilmAsset {
  id: string;
  role: FilmLayerRole;
  canvas: FilmCanvas;
  /** Drawn with a transparent background, to lie over another layer. */
  transparent: boolean;
  /** The image prompt. */
  prompt: string;
  /** Generated from this image to keep a likeness, a room or a style: the hero's portrait or an earlier asset. */
  reference?: 'portrait' | string;
  /** Set once the image exists. */
  url?: string;
}

export interface FilmLayer {
  asset: string;
  /** How far it moves against the camera: 1 moves with the plate; above 1 is nearer and moves more, below 1 is further. */
  depth: number;
  /** Fades over the shot, as fractions of its running time (0 = its start, 1 = its end). */
  fadeIn?: { at: number; ms: number };
  fadeOut?: { at: number; ms: number };
}

export type FilmTransition = 'cut' | 'dissolve' | 'fade-black' | 'state-dissolve';

/** A colour grade laid over a shot by the player (no image is redrawn): its mood. */
export const FILM_GRADES = ['neutral', 'warm', 'cold', 'bleak', 'night', 'memory', 'dread'] as const;
export type FilmGrade = typeof FILM_GRADES[number];

/** Atmosphere the player draws over a shot (no image needed). */
export const FILM_EFFECTS = ['fog', 'rain', 'snow', 'embers', 'dust', 'flicker', 'vignette'] as const;
export type FilmEffect = typeof FILM_EFFECTS[number];
export interface FilmEffectUse { kind: FilmEffect; strength: 'light' | 'heavy' }

export interface FilmShot {
  id: string;
  /** The story beat it shows (the director's roadmap). */
  beat: string;
  canvas: FilmCanvas;
  /** Narration read over this shot, one line at a time. Empty for a silent hold. */
  lines: string[];
  camera: { from: FilmView; to: FilmView; easing: 'linear' | 'ease-in-out' | 'ease-out' };
  /** Bottom first. */
  layers: FilmLayer[];
  /** Same composition as that earlier shot, in a changed state. */
  pairOf?: string;
  /** The shot's colour grade; `to` shifts into a second grade over the shot (warmth draining away, say). */
  grade?: { from: FilmGrade; to?: FilmGrade };
  /** Atmosphere over the shot, layered in order — each kind once (the director picks up to four). */
  effects?: FilmEffectUse[];
  /** How long it holds after its last line. */
  holdMs: number;
  /** How it hands over to the next shot (the last shot's is how the film ends). */
  transition: { effect: FilmTransition; ms: number };
}

export interface StoryboardFilm {
  version: 2;
  kind: 'character' | 'campaign' | 'dungeon';
  /** Whose voice the narration is in, as the roadmap set it. */
  speaker: string;
  assets: FilmAsset[];
  shots: FilmShot[];
}

/** How far a board has got, as the GM's Storyboards tab shows it: nothing saved, saved but not playable, playable. */
export type BoardStatus = 'none' | 'draft' | 'done';

/** Whether a film can play as it stands: at least one shot, every shot showing a picture, every picture drawn or
 * uploaded. Short of it, a saved board is a draft (the GM's Storyboards tab, the builder's Preview). */
export function filmReady(film: StoryboardFilm): boolean {
  return film.shots.length > 0 && film.shots.every(s => s.layers.length > 0 && s.layers.every(l => film.assets.find(a => a.id === l.asset)?.url));
}

/** The view's rectangle on the canvas in pixels, centred where asked but kept inside the canvas. */
export function filmViewRect(canvas: FilmCanvas, view: FilmView): { x: number; y: number; width: number; height: number } {
  const { width: W, height: H } = FILM_CANVASES[canvas];
  const fit = W / H > 16 / 9 ? { width: H * 16 / 9, height: H } : { width: W, height: W * 9 / 16 };
  const scale = 100 / Math.max(100, view.zoom);
  const width = fit.width * scale, height = fit.height * scale;
  const x = Math.min(Math.max(view.x / 100 * W - width / 2, 0), W - width);
  const y = Math.min(Math.max(view.y / 100 * H - height / 2, 0), H - height);
  return { x, y, width, height };
}

/** What the storyboard director passes decided, as Admin → Storyboards shows it (api storyboard/pipeline.ts Direction). */
export interface StoryboardDirectionView {
  pack: { kind: StoryboardFilm['kind']; title: string; hidden: string[] };
  roadmap: {
    speaker: { who: string; person: string; stance: string };
    want: string; obstacle: string; stake: string; handoff: string;
    echo: { phrase: string; firstMeaning: string; lastMeaning: string };
    motif: string; keepOpen: string[];
    beats: Array<{ id: string; purpose: string; happens: string; feelingBefore: string; feelingAfter: string; link: string; facts: Array<{ quote: string; certainty: string }> }>;
  };
  cast: { people: Array<{ id: string; name: string; isHero: boolean; traits: string }>; things: Array<{ id: string; name: string; traits: string }> };
  script: { beats: Array<{ beat: string; lines: string[] }> };
  composition: {
    look: { medium: string; palette: string; light: string };
    shots: Array<{ id: string; beat: string; framing: string; says: string; light: string; layering?: string; layers: Array<{ role: string; shows: string; reuse: string | null; depth: number; appear?: number; leave?: number | null; /** Runs directed before appear/leave. */ fade?: string }> }>;
  };
  review: {
    listening: { who: string; wants: string; stakes: string; whereItEnds: string; unclear: string[] };
    verdict: { script: { pass: boolean; notes: string[] }; pictures: { pass: boolean; notes: string[] } };
  };
  problems: Record<'roadmap' | 'cast' | 'script' | 'composition', string[]>;
  revised: string[];
  film: StoryboardFilm;
}

/** One kept run of the storyboard director (api storyboard/archive.ts). */
export interface StoryboardArchiveEntry {
  id: string;
  at: string;
  kind: StoryboardFilm['kind'];
  title: string;
  /** Who ran it: Admin → Storyboards, the probe, or a real game's generation. */
  source: 'admin' | 'probe' | 'generation';
  model?: string;
  campaignId?: string;
  characterId?: string;
  direction: StoryboardDirectionView;
  /** Its images are being drawn (or stopped part way: `running` false, with why in `error`). */
  drawing?: { done: number; total: number; startedAt: string; running?: boolean; error?: string };
}

export interface StoryboardArchiveSummary {
  id: string;
  at: string;
  kind: StoryboardFilm['kind'];
  title: string;
  source: StoryboardArchiveEntry['source'];
  model?: string;
  /** Its images were drawn (a real game's board). */
  drawn: boolean;
}
