// NPC face sets: 5x5 atlases of one species and gender, generated from the admin Faces page and cut into 25
// token faces on the creature-portrait grid (dungeon/gridCut.ts). A friendly humanoid NPC in a dungeon draws a
// random face from its species and gender (withNpcFaces, at dungeon build) instead of a shared catalogue portrait; a
// world NPC gets one from its profile's race and gender the first time it's talked to (worldNpcFace, conversationPortrait.ts).
import path from 'path';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { SPECIES, faceLineages, shuffle, type EnemyStatBlock, type NpcFaceGender, type NpcFaceMap, ALL_SOURCES } from 'shared';
import { getMediaStore, getTextStore } from '@/storage/index.ts';
import { generateImageFromReference, generateTilesetAtlas } from '@/providers/openai.ts';
import { buildNpcFacePrompt } from '@/session-processor/artPrompts.ts';
import { requestGridCells } from '@/dungeon/gridCut.ts';

const MAP_KEY = 'npc-faces.json';
const FACES_DIR = 'npc-faces';
const STYLE_REF_KEY = path.join(FACES_DIR, '_style-ref.jpg');
const GRID = 5;
// Cells come off a 1024 atlas at ~190px; Lanczos up to this fixed square so every face is the same size
// and holds up in a dialogue window. Deterministic and free — no detail is invented.
const FACE_SIZE = 384;

const URL_PREFIX = '/api/npc-faces/';
export const faceUrl = (species: string, gender: NpcFaceGender, setId: string, face: string) =>
  `${URL_PREFIX}${encodeURIComponent(species)}/${gender}/${setId}/${face}`;
export const isFaceUrl = (src: string | undefined) => !!src?.startsWith(URL_PREFIX);
const setDir = (species: string, gender: NpcFaceGender, setId: string) => path.join(FACES_DIR, species, gender, setId);

export const isFaceSpecies = (s: unknown): s is string => typeof s === 'string' && SPECIES.includes(s);
export const isFaceGender = (g: unknown): g is NpcFaceGender => g === 'Male' || g === 'Female';
/** A lineage this species draws faces for — and only one: a species with lineages needs one, a species without takes none. */
export function isFaceLineage(species: string, subspecies: unknown): subspecies is string | undefined {
  const lineages = faceLineages(species, ALL_SOURCES).map(l => l.name);
  return lineages.length ? typeof subspecies === 'string' && lineages.includes(subspecies) : subspecies === undefined;
}

export async function readFaceMap(): Promise<NpcFaceMap> {
  const raw = await getTextStore().get(MAP_KEY);
  return raw === null ? {} : (JSON.parse(raw) as NpcFaceMap);
}

// Generation runs for a minute; two at once (different species) would both read the map, then the second
// write drops the first's set. Every read-modify-write goes through this one queue.
// ponytail: in-process lock — fine for one API process; needs a real lock if the API ever scales out.
let queue: Promise<unknown> = Promise.resolve();
function updateFaceMap(fn: (map: NpcFaceMap) => void): Promise<void> {
  const run = queue.then(async () => {
    const map = await readFaceMap();
    fn(map);
    await getTextStore().put(MAP_KEY, JSON.stringify(map, null, 2));
  });
  queue = run.catch(() => undefined);
  return run;
}


// The transparent model sometimes PAINTS transparency — the grey checkerboard editors show behind alpha — instead of
// leaving the pixels empty (confirmed live: a Human Male sheet, about a third of the cells). Engine-side repair, not
// a retry: flood from the cell's edges and clear what's background. Near-transparent pixels always count (the
// "transparent" cells come back at alpha 1-23 with a faint checker/vignette still in their colour — a ghost over any
// background). A painted checker only counts in a cell that has one — its corners are opaque — and then only pixels
// matching one of its flat tones, sampled from those corners. "Any light grey" was wrong: it flooded away white drow
// hair wherever it touched the cell's edge (confirmed live).
const CHECKER_MAX_CHROMA = 14;
const CHECKER_MIN_LUMA = 150;
const CHECKER_TONE_TOLERANCE = 10;
const RESIDUE_MAX_ALPHA = 48;
// The face sheet's grid lines are magenta, not black (buildNpcFacePrompt): nothing in a face is that colour, and the
// transparent model draws parts of its lines semi-transparent, which an opaque-black check missed (confirmed live:
// an orc sheet lost two rows). Any line left at a face's edge after the inset is cleared by the flood below.
const isMagenta = (r: number, g: number, b: number) => r > 170 && b > 170 && g < 110;
const magentaLine = (r: number, g: number, b: number, a: number) => a >= 64 && isMagenta(r, g, b);
// What's left after the flood that's nearly solid becomes solid: a sheet that came back mostly painted has the whole
// figure at alpha ~245, which lets the background show through the face (confirmed live: a tiefling sheet).
const SOLID_MIN_ALPHA = 180;
export async function clearPaintedChecker(tile: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(tile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const rgb = (p: number) => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!] as const;
  const greyish = ([r, g, b]: readonly [number, number, number]) => Math.max(r, g, b) - Math.min(r, g, b) <= CHECKER_MAX_CHROMA && (r + g + b) / 3 >= CHECKER_MIN_LUMA;
  // The checker's tones: each opaque, light-grey corner (a 4px inset clears any grid-line sliver), or none at all.
  const tones = [[4, 4], [width - 5, 4], [4, height - 5], [width - 5, height - 5]]
    .map(([x, y]) => y! * width + x!)
    .filter(p => data[p * 4 + 3]! > 200 && greyish(rgb(p)))
    .map(rgb);
  const passable = (p: number) => {
    if (data[p * 4 + 3]! <= RESIDUE_MAX_ALPHA) return true;
    const c = rgb(p);
    if (isMagenta(...c)) return true;
    return tones.some(t => Math.abs(t[0] - c[0]) + Math.abs(t[1] - c[1]) + Math.abs(t[2] - c[2]) <= CHECKER_TONE_TOLERANCE * 3);
  };
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p] || !passable(p)) continue;
    seen[p] = 1;
    data[p * 4 + 3] = 0;
    const x = p % width;
    if (x > 0) stack.push(p - 1);
    if (x < width - 1) stack.push(p + 1);
    if (p >= width) stack.push(p - width);
    if (p < width * (height - 1)) stack.push(p + width);
  }
  for (let i = 3; i < data.length; i += 4) if (data[i]! >= SOLID_MIN_ALPHA) data[i] = 255;
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

// The model draws a cut-out bust floating with a margin (asking it to run the bust off the cell's edge made it paint a
// background instead of leaving one — confirmed live). The square portrait is made here: trim to what's drawn, centre
// it, and seat its straight chest cut on the bottom edge, with a little headroom.
const HEADROOM = 0.06;
export async function seatBust(tile: Buffer, size: number): Promise<Buffer> {
  const { data, info } = await sharp(tile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3]! <= RESIDUE_MAX_ALPHA) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return sharp(tile).resize(size, size, { fit: 'cover' }).png().toBuffer(); // nothing drawn — leave as is
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const side = Math.max(w, Math.ceil(h / (1 - HEADROOM)));
  const left = Math.floor((side - w) / 2);
  const bust = await sharp(tile).extract({ left: minX, top: minY, width: w, height: h }).toBuffer();
  // Two pipelines: sharp runs resize before extend inside one, whatever order they're chained in.
  const seated = await sharp(bust).extend({ top: side - h, bottom: 0, left, right: side - w - left, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return sharp(seated)
    .resize(size, size, { kernel: 'lanczos3' })
    .sharpen({ sigma: 0.6 })
    .png().toBuffer();
}

// A sheet with (nearly) no empty pixels was painted, not cut out — the model drew a checkerboard where the background
// should be (confirmed live). Re-requested rather than saved; a real cut-out sheet is a third background or more.
const MIN_TRANSPARENT_SHARE = 0.15;
export async function paintedSheet(raw: Buffer): Promise<string | undefined> {
  const { data } = await sharp(raw).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let empty = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]! <= RESIDUE_MAX_ALPHA) empty++;
  const share = empty / (data.length / 4);
  return share < MIN_TRANSPARENT_SHARE ? `only ${Math.round(share * 100)}% of the sheet is transparent — the background was painted` : undefined;
}

export async function generateFaceSet(species: string, gender: NpcFaceGender, subspecies: string | undefined, apiKey: string): Promise<string | undefined> {
  const ref = await getMediaStore().get(STYLE_REF_KEY);
  const prompt = buildNpcFacePrompt(species, gender, subspecies, !!ref);
  const tiles = await requestGridCells({
    request: () => ref ? generateImageFromReference(prompt, ref, apiKey, '1024x1024', 'transparent') : generateTilesetAtlas(prompt, apiKey, '1024x1024', 'transparent'),
    grid: GRID, needed: GRID * GRID, isBackground: () => false,
    isLinePixel: magentaLine,
    reject: paintedSheet,
    sourceDir: path.join(FACES_DIR, '_source'), sourcePrefix: `${subspecies ?? species}_${gender}`.replace(/\s+/g, '-'), label: 'npcFaces',
  });
  if (!tiles) return undefined;
  const id = randomUUID();
  const faces = tiles.map((_, i) => `face_${String(i + 1).padStart(2, '0')}.png`);
  await Promise.all(tiles.map(async (tile, i) => getMediaStore().put(path.join(setDir(species, gender, id), faces[i]!),
    await seatBust(await clearPaintedChecker(tile), FACE_SIZE))));
  await updateFaceMap(map => {
    const bySpecies = map[species] ??= {};
    (bySpecies[gender] ??= []).push({ id, createdAt: Date.now(), ...(subspecies ? { subspecies } : {}), faces });
  });
  return id;
}

/** Erase one face, or the whole set when `face` is omitted. A set left with no faces goes too. */
export async function deleteFaces(species: string, gender: NpcFaceGender, setId: string, face?: string): Promise<void> {
  await updateFaceMap(map => {
    const sets = map[species]?.[gender];
    const set = sets?.find(s => s.id === setId);
    if (!sets || !set) return;
    set.faces = face ? set.faces.filter(f => f !== face) : [];
    if (!set.faces.length) sets.splice(sets.indexOf(set), 1);
  });
  const dir = setDir(species, gender, setId);
  await (face ? getMediaStore().delete(path.join(dir, face)) : getMediaStore().deletePrefix(dir));
}

export async function readFace(species: string, gender: NpcFaceGender, setId: string, face: string): Promise<Buffer | null> {
  if (!/^face_\d+\.(jpg|png)$/.test(face) || !/^[\w-]+$/.test(setId)) return null;
  return getMediaStore().get(path.join(setDir(species, gender, setId), face));
}

export const readStyleRef = () => getMediaStore().get(STYLE_REF_KEY);
export const deleteStyleRef = () => getMediaStore().delete(STYLE_REF_KEY);
export async function writeStyleRef(image: Buffer): Promise<void> {
  await getMediaStore().put(STYLE_REF_KEY, await sharp(image).jpeg({ quality: 92 }).toBuffer());
}

/**
 * `n` face URLs for this species, lineage and gender, all different until the pool runs out (then it starts over).
 * Only that lineage's sets — a Drow never wears a High Elf's face. Empty when no set exists for them.
 */
export function pickFaces(map: NpcFaceMap, species: string, gender: NpcFaceGender, subspecies: string | undefined, n: number, roll: () => number = Math.random): string[] {
  const pool = (map[species]?.[gender] ?? []).filter(s => s.subspecies === subspecies).flatMap(s => s.faces.map(f => faceUrl(species, gender, s.id, f)));
  if (!pool.length) return [];
  const out: string[] = [];
  while (out.length < n) out.push(...shuffle(pool, roll));
  return out.slice(0, n);
}

/** A person the party meets as a person: talks first, a humanoid of a known species, lineage and gender, and not the boss (who keeps its own look). */
const wearsFace = (b: EnemyStatBlock): b is EnemyStatBlock & { species: string; gender: NpcFaceGender } =>
  b.meets === 'talks' && !b.isBoss && b.creatureType === 'Humanoid' && isFaceSpecies(b.species) && isFaceGender(b.gender) && isFaceLineage(b.species, b.subspecies);
const faceKey = (b: EnemyStatBlock) => `${b.species}/${b.subspecies ?? ''}/${b.gender}`;

/**
 * Each friendly NPC among `blocks` gets a face from its species and gender as its portraitSrc, no two alike
 * while the pool lasts. Set once at dungeon build, so it rides every later copy of the block (placement,
 * pending spawns, encounter re-buys) and the NPC keeps the same face. One with no matching set keeps its
 * catalogue portrait.
 */
export function withNpcFaces<T extends EnemyStatBlock>(blocks: T[], map: NpcFaceMap, roll: () => number = Math.random): T[] {
  const counts = new Map<string, number>();
  for (const b of blocks.filter(wearsFace)) counts.set(faceKey(b), (counts.get(faceKey(b)) ?? 0) + 1);
  const picks = new Map([...counts].map(([key, n]) => {
    const [species, subspecies, gender] = key.split('/') as [string, string, NpcFaceGender];
    return [key, pickFaces(map, species, gender, subspecies || undefined, n, roll)];
  }));
  return blocks.map(b => {
    if (!wearsFace(b)) return b;
    const face = picks.get(faceKey(b))?.shift();
    return face ? { ...b, portraitSrc: face } : b;
  });
}

/**
 * The species and lineage a world NPC's free-text race names ("Wood Elf", "Drow", "Gold Dragonborn"), or undefined
 * when it names no face species, or a species with lineages without naming one: a plain "Elf" gets no face rather than
 * a guessed lineage. A lineage names its species on its own ("Drow"), except a dragon colour, which is an ordinary word.
 */
export function faceSpeciesOf(race: string): { species: string; subspecies?: string } | undefined {
  const named = (name: string) => new RegExp(`\\b${name}\\b`, 'i').test(race);
  const species = SPECIES.find(named)
    ?? SPECIES.find(s => s !== 'Dragonborn' && faceLineages(s, ALL_SOURCES).some(l => named(l.name)));
  if (!species) return undefined;
  const subspecies = faceLineages(species, ALL_SOURCES).find(l => named(l.name))?.name;
  return isFaceLineage(species, subspecies) ? { species, ...(subspecies ? { subspecies } : {}) } : undefined;
}

/** A world NPC's gender: its profile's **Gender:**, or for one written before that field, the pronouns its text uses. */
export function faceGenderOf(md: string): NpcFaceGender | undefined {
  const field = md.match(/\*\*Gender:\*\*\s*([^|\n]+)/)?.[1]?.trim();
  if (field) return field.toLowerCase() === 'male' ? 'Male' : field.toLowerCase() === 'female' ? 'Female' : undefined;
  const he = md.match(/\b(he|him|his|himself)\b/gi)?.length ?? 0;
  const she = md.match(/\b(she|her|hers|herself)\b/gi)?.length ?? 0;
  return he > she ? 'Male' : she > he ? 'Female' : undefined;
}

/**
 * A face for a world (non-dungeon) NPC from its entity text's race and gender, none of `taken` while the pool lasts;
 * undefined when either is unknown or no set matches.
 */
export function worldNpcFace(md: string, map: NpcFaceMap, taken: ReadonlySet<string> = new Set(), roll: () => number = Math.random): string | undefined {
  const race = md.match(/\*\*Race:\*\*\s*([^|\n]+)/)?.[1]?.trim();
  const look = race ? faceSpeciesOf(race) : undefined;
  const gender = faceGenderOf(md);
  if (!look || !gender) return undefined;
  // One more than taken, all different while the pool lasts — so one is free unless the pool is used up.
  const picks = pickFaces(map, look.species, gender, look.subspecies, taken.size + 1, roll);
  return picks.find(f => !taken.has(f)) ?? picks[0];
}

const SPECIES_FORMS: Record<string, string> = { elven: 'Elf', elves: 'Elf', dwarven: 'Dwarf', dwarves: 'Dwarf', halflings: 'Halfling', orcs: 'Orc', orcish: 'Orc', humans: 'Human', tieflings: 'Tiefling', dragonborns: 'Dragonborn' };
const SHE = /\b(she|her|hers|herself|woman|women|lady|girl|mother|grandmother|wife|daughter|sister|aunt|widow|matron|crone|maid|madam)\b/gi;
const HE = /\b(he|him|his|himself|man|men|lord|boy|father|grandfather|husband|son|brother|uncle|lad|fellow|sir)\b/gi;

/** The bare-bones read of who someone is from words about them: a species (or a lineage) and a gender, each only when the
 * words say it. `name` first ("Old Mother Brakka", "the dwarf at the bar"), then the reply around them. */
export function lookFromWords(name: string, seen = ''): { species?: string; subspecies?: string; gender?: NpcFaceGender } {
  const normal = (t: string) => t.replace(/\b[a-z]+\b/gi, w => SPECIES_FORMS[w.toLowerCase()] ?? w);
  const look = faceSpeciesOf(normal(name)) ?? faceSpeciesOf(normal(seen))
    ?? (() => { const s = SPECIES.find(sp => new RegExp(`\\b${sp}\\b`, 'i').test(normal(`${name} ${seen}`))); return s ? { species: s } : undefined; })();
  const count = (t: string, re: RegExp) => t.match(re)?.length ?? 0;
  const gender = (t: string): NpcFaceGender | undefined => count(t, HE) > count(t, SHE) ? 'Male' : count(t, SHE) > count(t, HE) ? 'Female' : undefined;
  const g = gender(name) ?? gender(seen);
  return { ...look, ...(g ? { gender: g } : {}) };
}

/**
 * Someone the party starts talking with who has no Race yet (a shopkeeper the DM made up): their look on the spot —
 * what the words say, the rest picked from the face sets there are, so they always get a face when one fits. Returns
 * the profile's Race and Gender; undefined only when no face set exists at all.
 * ponytail: words, not a model — "the old woman by the dwarf's forge" can read as a dwarf; a wrong guess is one face.
 */
export function lookOnTheSpot(name: string, seen: string, map: NpcFaceMap, roll: () => number = Math.random): { race: string; gender: NpcFaceGender } | undefined {
  const said = lookFromWords(name, seen);
  const sets = Object.entries(map).flatMap(([species, byGender]) => (['Female', 'Male'] as const).flatMap(gender =>
    (byGender[gender] ?? []).filter(s => s.faces.length).map(s => ({ species, gender, subspecies: s.subspecies }))));
  const fits = (want: { species?: string | undefined; subspecies?: string | undefined; gender?: NpcFaceGender | undefined }) => sets.filter(s => (!want.species || s.species === want.species)
    && (!want.subspecies || s.subspecies === want.subspecies) && (!want.gender || s.gender === want.gender));
  const pool = [fits(said), fits({ ...said, subspecies: undefined }), fits({ gender: said.gender }), sets].find(p => p.length);
  if (!pool) return undefined;
  const pick = pool[Math.floor(roll() * pool.length)]!; // pool is non-empty
  const race = !pick.subspecies ? pick.species : pick.subspecies.includes(pick.species) ? pick.subspecies : `${pick.subspecies} ${pick.species}`;
  return { race, gender: pick.gender };
}
