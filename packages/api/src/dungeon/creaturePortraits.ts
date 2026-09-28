import path from 'path';
import sharp from 'sharp';
import type { AppConfig, CampaignGenre, CreatureTypeMap, DungeonEntity } from 'shared';
import type { GridRect } from './tilesets.ts';
import { CAMPAIGNS_DIR, CREATURES_DIR } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { catalogueGenre, parseTemplateKey, readCreatureBucket, slotTemplates, templateDir } from './creatureCatalogue.ts';
import { generateTilesetAtlas } from '../providers/openai.ts';
import { buildCreaturePortraitPrompt } from '../session-processor/imagePrompts.ts';
import { detectGridBoundaries } from './gridDetect.ts';
import { logError } from '../logger.ts';

const BATCH_SIZE = 16;
const GRID_SIZE = 4; // 16 cells, 4x4
const ATLAS_SIZE = 1024; // fixed size every raw atlas gets force-resized to before grid detection/cropping
const INSET_FRACTION = 0.02; // extra margin past the detected line, to clear its thickness/anti-aliasing

// Red key-color check passed into the shared detector (see gridDetect.ts/props.ts) — distinguishes
// buildCreaturePortraitPrompt's flat red background (kept in the final portrait, unlike props'
// magenta which gets chroma-keyed out) from real drawn portrait content.
const RED_KEY: [number, number, number] = [224, 20, 20];
const RED_THRESHOLD = 70;
function isRed(r: number, g: number, b: number): boolean {
  const dr = r - RED_KEY[0], dg = g - RED_KEY[1], db = b - RED_KEY[2];
  return dr * dr + dg * dg + db * db < RED_THRESHOLD * RED_THRESHOLD;
}

// Blank filler cells (padding an under-full batch out to 16, see buildCreaturePortraitPrompt) used
// to be solid black — indistinguishable from the thin black grid lines to detectGridBoundaries's
// darkness scan, which corrupted boundary detection for any batch under 16 real creatures (the
// common case). Now magenta: distinct from both the black grid lines and the red creature
// background, so a blank cell can never register as a line, and isBackgroundOrBlank below keeps it
// out of the "real content" count for the outer-border trim too.
const MAGENTA_KEY: [number, number, number] = [255, 0, 255];
const MAGENTA_THRESHOLD = 70;
function isMagenta(r: number, g: number, b: number): boolean {
  const dr = r - MAGENTA_KEY[0], dg = g - MAGENTA_KEY[1], db = b - MAGENTA_KEY[2];
  return dr * dr + dg * dg + db * db < MAGENTA_THRESHOLD * MAGENTA_THRESHOLD;
}
function isBackgroundOrBlank(r: number, g: number, b: number): boolean {
  return isRed(r, g, b) || isMagenta(r, g, b);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * A nemesis skips the catalogue — it's the one enemy meant to look like itself — so its portrait is
 * stored against the nemesis, inside its campaign: campaigns/<cid>/nemeses/<id>/portrait_01.jpg. Drawn
 * the first time the nemesis appears in a fight, then reused on every return; deleted with the campaign.
 * Set on the NemesisRecord's stat block at creation (effects.ts), so the URL itself says where the file
 * lives and nothing downstream needs the campaign id.
 */
export function nemesisPortraitUrl(campaignId: string, nemesisId: string): string {
  return `/api/campaigns/${campaignId}/nemeses/${nemesisId}/portrait`;
}

export function nemesisPortraitDir(campaignId: string, nemesisId: string): string {
  return path.join(CAMPAIGNS_DIR, campaignId, 'nemeses', nemesisId);
}

const NEMESIS_URL = /^\/api\/campaigns\/([^/]+)\/nemeses\/([^/]+)\/portrait$/;

interface PendingPortrait {
  /** Storage dir the portrait lands in — a catalogue template's, or a nemesis's own. */
  dir: string;
  name: string;
  appearance: string;
  isBoss: boolean | undefined;
}

/**
 * Where each creature's portrait should come from. A catalogue-built creature draws its TEMPLATE —
 * generic name and appearance ("Zombie"), never the instance's flavour ("Mechanic Zombie") — so the
 * one image passes for every creature that reuses it. A nemesis draws itself. Anything else (a
 * fallback-stats creature, a summon) has no portraitSrc and gets none.
 */
function pendingFor(entity: DungeonEntity, genre: CampaignGenre, bucket: CreatureTypeMap): PendingPortrait | undefined {
  const sb = entity.statBlock;
  if (entity.type !== 'creature' || !sb?.portraitSrc) return undefined;
  const parsed = parseTemplateKey(sb.templateKey);
  if (parsed) {
    const template = slotTemplates(bucket, parsed.type, parsed.size)[parsed.slug];
    const appearance = template?.statBlock.appearance ?? sb.appearance;
    if (!appearance) return undefined;
    return { dir: templateDir(genre, sb.templateKey!), name: template?.statBlock.name ?? sb.name, appearance, isBoss: sb.isBoss };
  }
  const nemesis = NEMESIS_URL.exec(sb.portraitSrc);
  if (nemesis && sb.appearance) {
    return { dir: nemesisPortraitDir(nemesis[1]!, nemesis[2]!), name: sb.name, appearance: sb.appearance, isBoss: sb.isBoss };
  }
  return undefined;
}

// Called unawaited from generateDungeon() (never blocks dungeon generation) and awaited by the
// encounter start (the party enters a finished arena). Every creature already carries its
// portraitSrc from the resolve step (creatureResolve.ts) or the nemesis path, so this only has to
// make the file exist: dedupe by target dir, skip anything already on disk, batch the rest into
// groups of 16 through the same atlas-request/resize/crop shape tilesets.ts uses.
export async function generateCreaturePortraits(entities: DungeonEntity[], config: AppConfig, genre: CampaignGenre | undefined): Promise<void> {
  if (!config.image.generateBestiaryPortraits) return;
  const g = catalogueGenre(genre);

  const bucket = await readCreatureBucket(g);
  const needed = new Map<string, PendingPortrait>();
  for (const entity of entities) {
    const pending = pendingFor(entity, g, bucket);
    if (!pending || needed.has(pending.dir)) continue;
    if (await getMediaStore().exists(path.join(pending.dir, 'portrait_01.jpg'))) continue;
    needed.set(pending.dir, pending);
  }

  const apiKey = config.apiKeys.openai;
  if (!apiKey || !needed.size) return;

  for (const batch of chunk([...needed.values()], BATCH_SIZE)) {
    await generateIsolatingRejections(batch, apiKey);
  }
}

function isSafetyRejection(err: unknown): boolean {
  return err instanceof Error && /safety system/i.test(err.message);
}

// One flagged description rejects the whole atlas — and since the same creatures batch together
// again next time, it would keep blocking the other 15 forever. On a safety rejection, split the
// batch in half and retry each half, down to single creatures, so only the flagged one goes
// without (and the log names it).
// ponytail: worst case one flagged creature in 16 costs ~9 image calls instead of 1; fine while
// rejections are rare (3 in the logs to 2026-09-27). Pre-screening descriptions is the upgrade.
async function generateIsolatingRejections(batch: PendingPortrait[], apiKey: string): Promise<void> {
  try {
    await generateBatch(batch, apiKey);
  } catch (err) {
    if (!isSafetyRejection(err) || batch.length === 1) {
      logError(`dungeon/creaturePortraits:generateCreaturePortraits [${batch.map(b => b.name).join(', ')}]`, err);
      return;
    }
    const mid = Math.ceil(batch.length / 2);
    await generateIsolatingRejections(batch.slice(0, mid), apiKey);
    await generateIsolatingRejections(batch.slice(mid), apiKey);
  }
}

const MAX_ATLAS_ATTEMPTS = 3;

async function generateBatch(batch: PendingPortrait[], apiKey: string): Promise<void> {
  console.log(`[creaturePortraits] generating portraits for: ${batch.map(b => b.name).join(', ')}`);
  const prompt = buildCreaturePortraitPrompt(batch.map(b => ({ name: b.name, appearance: b.appearance, ...(b.isBoss ? { isBoss: true } : {}) })));

  // A detected grid shape that doesn't match the requested GRID_SIZE x GRID_SIZE isn't just cosmetic
  // — cropping against it maps batch[i] to detected-column-i, which silently grabs the wrong region
  // (confirmed live: a mismatched 6x1 detection produced a "Herald" portrait that was actually two
  // OTHER creatures spliced together across a real divider). Root cause for under-full batches:
  // buildCreaturePortraitPrompt used to pad unused cells with solid-BLACK "blank square" placeholders
  // (to keep the real cells' grid consistent) — indistinguishable from the thin black dividing lines
  // to detectGridBoundaries's darkness scan, corrupting the boundary math wherever blanks were. Fixed
  // at the source: blanks are now magenta (see isBackgroundOrBlank below), so they never read as
  // dark. This reject-and-retry stays as a second line of defense against whatever the model draws
  // wrong on its own — never crop against a shape we didn't ask for.
  let atlas: Buffer | undefined, rows: number[] | undefined, cols: number[] | undefined;
  for (let attempt = 1; attempt <= MAX_ATLAS_ATTEMPTS; attempt++) {
    console.log(`[creaturePortraits] requesting atlas… (attempt ${attempt}/${MAX_ATLAS_ATTEMPTS})`);
    const rawAtlas = await generateTilesetAtlas(prompt, apiKey, '1024x1024');

    // Persisted unmodified, before the resize/crop below — same review purpose as props.ts's _source
    // save. Not exposed through any route or the bestiary manifest (routes/creatures.ts skips this
    // directory): this is just an on-disk copy to inspect later, not a feature.
    const rawMeta = await sharp(rawAtlas).metadata();
    const sourceExt = rawMeta.format === 'png' ? 'png' : 'jpg';
    const sourceDir = path.join(CREATURES_DIR, '_source');
    await getMediaStore().put(path.join(sourceDir, `portraits_${Date.now()}.${sourceExt}`), rawAtlas);

    // Force-resized to a fixed size before detection/cropping, same as props.ts — the model doesn't
    // always return exactly the requested size, but the grid must still be evenly 4x4 for tileSize math.
    const candidateAtlas = await sharp(rawAtlas).resize(ATLAS_SIZE, ATLAS_SIZE, { fit: 'fill' }).toBuffer();
    const { width, height } = await sharp(candidateAtlas).metadata();
    if (!width || !height) throw new Error('Portrait atlas has no dimensions');

    // buildCreaturePortraitPrompt asks the model to draw a thin black line on every internal cell
    // boundary — a visual fence keeping busts from bleeding into the row below. Crop between whatever
    // lines actually got drawn (same detectGridBoundaries pipeline props.ts uses), never a naive even
    // division — a bust drawn slightly oversized bleeds across the row boundary otherwise, cutting two
    // different creatures' heads in half into the same cell.
    // Only the rows/cols that hold a real creature (batch.length cells, not the full 16) get cropped
    // below, so that's all this needs to check — an under-full batch's trailing blank cells have no
    // dividing line between them (nothing to fence), which used to collapse the unused trailing rows
    // and fail this check on a perfectly good atlas (confirmed live: real 7-creature crop came out
    // correct off an atlas detected as 4x3, discarded anyway, wasting 2 retries). Still guards against
    // the genuine misdetection this loop exists for (confirmed live: a mismatched 6x1 detection spliced
    // two other creatures into one crop) by requiring exact GRID_SIZE columns and enough rows to reach
    // every real cell.
    const boundaries = await detectGridBoundaries(candidateAtlas, width, height, isBackgroundOrBlank);
    const actualCols = boundaries.cols.length - 1, actualRows = boundaries.rows.length - 1;
    const neededRows = Math.ceil(batch.length / GRID_SIZE);
    if (actualCols === GRID_SIZE && actualRows >= neededRows) {
      atlas = candidateAtlas; rows = boundaries.rows; cols = boundaries.cols;
      break;
    }
    console.warn(`[creaturePortraits] attempt ${attempt}: detected a ${actualCols}x${actualRows} grid, needed ${GRID_SIZE}x${neededRows}+ — discarding and ${attempt < MAX_ATLAS_ATTEMPTS ? 're-requesting' : 'giving up'}`);
  }
  if (!atlas || !rows || !cols) {
    console.error(`[creaturePortraits] gave up on batch [${batch.map(b => b.name).join(', ')}] after ${MAX_ATLAS_ATTEMPTS} attempts — no portraits written, will retry whenever this creature is next needed`);
    return;
  }

  // GRID_SIZE columns and at least one boundary past every real cell's row are guaranteed at this
  // point (the loop above only breaks once that holds), so batch[i]'s row/col lookups below are safe.
  const rects: GridRect[] = [];
  batch.forEach((b, i) => {
    const r = Math.floor(i / GRID_SIZE), c = i % GRID_SIZE;
    rects.push({ material: b.dir, left: cols[c]!, top: rows[r]!, width: cols[c + 1]! - cols[c]!, height: rows[r + 1]! - rows[r]! });
  });

  await Promise.all(rects.map(async rect => {
    if (rect.width <= 0 || rect.height <= 0) return;
    const dir = rect.material;
    const insetX = Math.round(rect.width * INSET_FRACTION);
    const insetY = Math.round(rect.height * INSET_FRACTION);
    const tile = await sharp(atlas).extract({
      left: rect.left + insetX,
      top: rect.top + insetY,
      width: rect.width - insetX * 2,
      height: rect.height - insetY * 2,
    }).jpeg({ quality: 90 }).toBuffer();
    await getMediaStore().put(path.join(dir, 'portrait_01.jpg'), tile);
  }));
  console.log(`[creaturePortraits] wrote ${rects.length} portraits to storage/creatures/`);
}
