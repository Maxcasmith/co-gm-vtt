import { readFile, writeFile, mkdir, readdir, rm, cp, rename } from 'fs/promises';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { TextStore, MediaStore } from './types.ts';

const __dir = path.dirname(fileURLToPath(import.meta.url));
// Same physical directory the old flat storage.ts always used — keeps existing on-disk data
// valid with zero migration when STORAGE_TEXT_BACKEND/STORAGE_MEDIA_BACKEND are left at `local`.
// STORAGE_ROOT env: tests point it at a temp dir so admin-route tests never touch real data.
export const STORAGE_ROOT = process.env.STORAGE_ROOT ? path.resolve(process.env.STORAGE_ROOT) : path.resolve(__dir, '../../storage');

const TMP_SUFFIX = '.tmp';

function sharedOps() {
  return {
    async delete(key: string): Promise<void> {
      await rm(path.join(STORAGE_ROOT, key), { force: true });
    },
    async exists(key: string): Promise<boolean> {
      return existsSync(path.join(STORAGE_ROOT, key));
    },
    async list(prefix: string): Promise<string[]> {
      const dir = path.join(STORAGE_ROOT, prefix);
      if (!existsSync(dir)) return [];
      // A write in flight is a .tmp sibling (see put) — never a real entry.
      return (await readdir(dir)).filter(name => !name.endsWith(TMP_SUFFIX));
    },
    async copyPrefix(srcPrefix: string, dstPrefix: string): Promise<void> {
      const srcPath = path.join(STORAGE_ROOT, srcPrefix);
      if (!existsSync(srcPath)) return;
      const dstPath = path.join(STORAGE_ROOT, dstPrefix);
      await mkdir(path.dirname(dstPath), { recursive: true });
      await cp(srcPath, dstPath, { recursive: true });
    },
    async deletePrefix(prefix: string): Promise<void> {
      // maxRetries: a fire-and-forget write (chat post) can land mid-delete and leave the folder ENOTEMPTY.
      await rm(path.join(STORAGE_ROOT, prefix), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    },
  };
}

/** Windows refuses a rename over a file something else has open for a moment (a concurrent read, antivirus, the indexer): EPERM/EBUSY/EACCES. It clears in milliseconds, so retry. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { return await rename(from, to); }
    catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await new Promise(r => setTimeout(r, 25 * (attempt + 1)));
    }
  }
}

export const localTextStore: TextStore = {
  ...sharedOps(),
  async get(key: string): Promise<string | null> {
    try { return await readFile(path.join(STORAGE_ROOT, key), 'utf-8'); }
    catch { return null; }
  },
  // Write-then-rename: a reader never sees a half-written file (getCharacter once parsed one
  // mid-combat — "Unexpected end of JSON input"). rename is atomic within a directory.
  async put(key: string, content: string): Promise<void> {
    const full = path.join(STORAGE_ROOT, key);
    await mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${randomUUID()}${TMP_SUFFIX}`;
    try {
      await writeFile(tmp, content, 'utf-8');
      await renameWithRetry(tmp, full);
    } catch (err) {
      // The folder (or our tmp file in it) was deleted mid-write — a campaign deleted while a fire-and-forget
      // chat post was in flight, so there's nothing left to write into. The mkdir above means ENOENT can
      // only be that race. Anything else is a real failure.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
  },
};

export const localMediaStore: MediaStore = {
  ...sharedOps(),
  async get(key: string): Promise<Buffer | null> {
    try { return await readFile(path.join(STORAGE_ROOT, key)); }
    catch { return null; }
  },
  async put(key: string, data: Buffer): Promise<void> {
    const full = path.join(STORAGE_ROOT, key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  },
};
