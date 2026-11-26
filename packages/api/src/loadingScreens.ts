import path from 'path';
import { randomUUID } from 'crypto';
import type { LoadingScreens, LoadingTipKind } from 'shared';
import { getMediaStore, getTextStore } from '@/storage/index.ts';
import { serialized } from '@/dungeon/creatureCatalogue.ts';

// The loading screens' content: loading.json holds each kind's tips and the image list, the files live under loading/.

const KEY = 'loading.json';
const DIR = 'loading';

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp'] as const;
/** The JSON body limit is 15mb (state.ts) and base64 adds a third — this keeps an upload under it. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** A stored file name — the only shape the file routes accept, so a request can't walk out of the folder. */
export const IMAGE_FILE = new RegExp(`^[\\w-]+\\.(${IMAGE_EXTS.join('|')})$`);
const MAX_TIP_CHARS = 300;

export async function readLoadingScreens(): Promise<LoadingScreens> {
  const raw = await getTextStore().get(KEY);
  const data = (raw === null ? {} : JSON.parse(raw)) as Partial<LoadingScreens>;
  return { tips: { combat: data.tips?.combat ?? [], dungeon: data.tips?.dungeon ?? [] }, images: data.images ?? [] };
}

const writes = serialized();
const update = (fn: (data: LoadingScreens) => void) => writes(async () => {
  const data = await readLoadingScreens();
  fn(data);
  await getTextStore().put(KEY, JSON.stringify(data, null, 2));
  return data;
});

/** A submitted tip list: trimmed, empties dropped. Null if it isn't a list of strings or one is too long. */
export function cleanTips(input: unknown): string[] | null {
  if (!Array.isArray(input) || !input.every((t): t is string => typeof t === 'string')) return null;
  const tips = input.map(t => t.trim()).filter(Boolean);
  return tips.every(t => t.length <= MAX_TIP_CHARS) ? tips : null;
}

export const setTips = (kind: LoadingTipKind, tips: string[]) => update(data => { data.tips[kind] = tips; });

export const readImage = (file: string) => getMediaStore().get(path.join(DIR, file));

export async function addImage(ext: string, bytes: Buffer): Promise<LoadingScreens> {
  const file = `${randomUUID()}.${ext}`;
  await getMediaStore().put(path.join(DIR, file), bytes);
  return update(data => { data.images.push(file); });
}

export async function removeImage(file: string): Promise<LoadingScreens> {
  const data = await update(d => { d.images = d.images.filter(f => f !== file); });
  await getMediaStore().delete(path.join(DIR, file));
  return data;
}
