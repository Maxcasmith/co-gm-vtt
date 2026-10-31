// Portrait frames for the NPC conversation portrait: generated four at a time from typed tags on one transparent
// sheet (the cheapest per frame), cut by quadrant, and picked per campaign in Game Settings (HouseRules.npcPortraitFrame).
import path from 'path';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { NpcFrame } from 'shared';
import { getMediaStore, getTextStore } from '@/storage/index.ts';
import { generateTilesetAtlas } from '@/providers/openai.ts';
import { buildNpcFramePrompt } from '@/session-processor/artPrompts.ts';

const LIST_KEY = 'npc-frames.json';
const FRAMES_DIR = 'npc-frames';
const SHEET = 1024;
const FRAME_SIZE = 512;
const frameKey = (id: string) => path.join(FRAMES_DIR, `${id}.png`);

export async function readFrames(): Promise<NpcFrame[]> {
  const raw = await getTextStore().get(LIST_KEY);
  return raw === null ? [] : (JSON.parse(raw) as NpcFrame[]);
}

// Same reason as npcFaces.ts's queue: a generation takes a while, and two at once must not drop each other's frames.
// ponytail: in-process lock — fine for one API process.
let queue: Promise<unknown> = Promise.resolve();
function updateFrames(fn: (frames: NpcFrame[]) => NpcFrame[]): Promise<void> {
  const run = queue.then(async () => getTextStore().put(LIST_KEY, JSON.stringify(fn(await readFrames()), null, 2)));
  queue = run.catch(() => undefined);
  return run;
}

/**
 * The four frames on a transparent 2×2 sheet: each quarter trimmed to what's drawn in it, then stretched to fill the
 * square — the border runs corner to corner with no gap at the edges, even when the model draws it a little off-square.
 * An empty quarter (the model drew fewer) is skipped.
 */
export async function cutFrameSheet(sheet: Buffer): Promise<Buffer[]> {
  const square = await sharp(sheet).resize(SHEET, SHEET, { fit: 'fill' }).ensureAlpha().png().toBuffer();
  const half = SHEET / 2;
  const cut = await Promise.all([0, 1, 2, 3].map(async i => {
    const quarter = await sharp(square).extract({ left: (i % 2) * half, top: Math.floor(i / 2) * half, width: half, height: half }).toBuffer();
    if ((await sharp(quarter).stats()).channels[3]!.max === 0) return undefined; // nothing drawn here
    return sharp(await sharp(quarter).trim().toBuffer()).resize(FRAME_SIZE, FRAME_SIZE, { fit: 'fill' }).png().toBuffer();
  }));
  return cut.filter((b): b is Buffer => !!b);
}

export async function generateFrames(tags: string[], apiKey: string): Promise<NpcFrame[]> {
  const sheet = await generateTilesetAtlas(buildNpcFramePrompt(tags), apiKey, `${SHEET}x${SHEET}`, 'transparent');
  await getMediaStore().put(path.join(FRAMES_DIR, '_source', `${Date.now()}.png`), sheet);
  const made = await Promise.all((await cutFrameSheet(sheet)).map(async png => {
    const frame: NpcFrame = { id: randomUUID(), tags, createdAt: Date.now() };
    await getMediaStore().put(frameKey(frame.id), png);
    return frame;
  }));
  await updateFrames(frames => [...frames, ...made]);
  return made;
}

export async function deleteFrame(id: string): Promise<void> {
  await updateFrames(frames => frames.filter(f => f.id !== id));
  await getMediaStore().delete(frameKey(id));
}

export function readFrame(id: string): Promise<Buffer | null> {
  return /^[\w-]+$/.test(id) ? getMediaStore().get(frameKey(id)) : Promise.resolve(null);
}
