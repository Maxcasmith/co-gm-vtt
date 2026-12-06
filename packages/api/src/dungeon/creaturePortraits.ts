import path from 'path';
import sharp from 'sharp';
import type { AppConfig, CampaignGenre, CreatureTypeMap, DungeonEntity } from 'shared';
import { CAMPAIGNS_DIR, CREATURES_DIR } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { catalogueGenre, parseTemplateKey, readCreatureBucket, slotTemplates, templateDir } from './creatureCatalogue.ts';
import { imageGenerator, type ImageGenerator } from '@/providers/imageChain.ts';
import { buildCreaturePortraitPrompt } from '../session-processor/imagePrompts.ts';
import { requestGridCells } from './gridCut.ts';
import { isFaceUrl } from '@/npcFaces.ts';
import { logError } from '../logger.ts';
import { imageFeatureOn } from '@/providers/index.ts';

const BATCH_SIZE = 16;
const GRID_SIZE = 4; // 16 cells, 4x4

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
  if (isFaceUrl(sb.portraitSrc)) return undefined; // a friendly NPC's face is already drawn (npcFaces.ts)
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
  if (!imageFeatureOn(config, 'bestiaryPortraits')) return;
  const g = catalogueGenre(genre);

  const bucket = await readCreatureBucket(g);
  const needed = new Map<string, PendingPortrait>();
  for (const entity of entities) {
    const pending = pendingFor(entity, g, bucket);
    if (!pending || needed.has(pending.dir)) continue;
    if (await getMediaStore().exists(path.join(pending.dir, 'portrait_01.jpg'))) continue;
    needed.set(pending.dir, pending);
  }

  const generate = imageGenerator(config, 'bestiaryPortraits');
  if (!generate || !needed.size) return;

  for (const batch of chunk([...needed.values()], BATCH_SIZE)) {
    await generateIsolatingRejections(batch, generate);
  }
}

/** One portrait drawn on its own, into `dir` (the GM's encounter designer: a creature of the GM's own) — the image, or
 * null when bestiary portraits are off or it couldn't be drawn. */
export async function drawPortrait(dir: string, name: string, appearance: string, isBoss: boolean, config: AppConfig): Promise<Buffer | null> {
  const generate = imageFeatureOn(config, 'bestiaryPortraits') ? imageGenerator(config, 'bestiaryPortraits') : null;
  if (!generate) return null;
  await generateIsolatingRejections([{ dir, name, appearance, isBoss }], generate);
  return getMediaStore().get(path.join(dir, 'portrait_01.jpg'));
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
async function generateIsolatingRejections(batch: PendingPortrait[], generate: ImageGenerator): Promise<void> {
  try {
    await generateBatch(batch, generate);
  } catch (err) {
    if (!isSafetyRejection(err) || batch.length === 1) {
      logError(`dungeon/creaturePortraits:generateCreaturePortraits [${batch.map(b => b.name).join(', ')}]`, err);
      return;
    }
    const mid = Math.ceil(batch.length / 2);
    await generateIsolatingRejections(batch.slice(0, mid), generate);
    await generateIsolatingRejections(batch.slice(mid), generate);
  }
}

async function generateBatch(batch: PendingPortrait[], generate: ImageGenerator): Promise<void> {
  console.log(`[creaturePortraits] generating portraits for: ${batch.map(b => b.name).join(', ')}`);
  const prompt = buildCreaturePortraitPrompt(batch.map(b => ({ name: b.name, appearance: b.appearance, ...(b.isBoss ? { isBoss: true } : {}) })));
  // Under-full batches are padded with magenta blanks (not black, which read as grid lines to the
  // detector — see isBackgroundOrBlank above). Raw atlases land in _source/, which routes/creatures.ts
  // skips: an on-disk copy to inspect, not a feature.
  const tiles = await requestGridCells({
    request: () => generate({ prompt, size: '1024x1024' }),
    grid: GRID_SIZE, needed: batch.length, isBackground: isBackgroundOrBlank,
    sourceDir: path.join(CREATURES_DIR, '_source'), sourcePrefix: 'portraits', label: 'creaturePortraits',
  });
  if (!tiles) {
    console.error(`[creaturePortraits] gave up on batch [${batch.map(b => b.name).join(', ')}] — no portraits written, will retry whenever this creature is next needed`);
    return;
  }
  await Promise.all(tiles.map(async (tile, i) =>
    getMediaStore().put(path.join(batch[i]!.dir, 'portrait_01.jpg'), await sharp(tile).jpeg({ quality: 90 }).toBuffer())));
  console.log(`[creaturePortraits] wrote ${tiles.length} portraits to storage/creatures/`);
}
