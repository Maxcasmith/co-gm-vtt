// A saved adventure is generated alongside its game: inside a generation run (mirrorGeneration),
// every file written under the campaign's folder is written into the saved adventure's folder too.
// Play never runs inside one, so the saved copy only ever holds what generation made — a fresh
// template while the game itself is being played. See CLAUDE-README "Saved adventures".
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'path';
import type { TextStore } from './types.ts';

export const SAVED_ADVENTURES_DIR = 'saved-adventures';

const run = new AsyncLocalStorage<{ from: string; to: string }>();

/** Runs `fn` as a generation run of `campaignSlug` — its writes, and those of anything it starts,
 * land in saved adventure `adventureSlug` as well. */
export function mirrorGeneration<T>(campaignSlug: string, adventureSlug: string, fn: () => T): T {
  return run.run({ from: path.join('campaigns', campaignSlug), to: path.join(SAVED_ADVENTURES_DIR, adventureSlug) }, fn);
}

/** The rest of the calling async function — and anything it starts — becomes a generation run of
 * `campaignSlug`. For a request handler that only learns its slug part-way through (`/generate`);
 * elsewhere prefer mirrorGeneration. */
export function enterGeneration(campaignSlug: string, adventureSlug: string): void {
  run.enterWith({ from: path.join('campaigns', campaignSlug), to: path.join(SAVED_ADVENTURES_DIR, adventureSlug) });
}

/** Runs `fn` outside any generation run — for play that generation sets off (an announcement). */
export function outsideMirror<T>(fn: () => T): T {
  return run.exit(fn);
}

/** Where a write to `key` is mirrored, or null outside a generation run or outside its campaign. */
export function mirrorKey(key: string): string | null {
  const target = run.getStore();
  if (!target) return null;
  const rel = path.relative(target.from, key);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? path.join(target.to, rel) : null;
}

/** The saved adventure folder this generation run writes to, or null. */
export function mirrorDir(): string | null {
  return run.getStore()?.to ?? null;
}

// ── Generation steps ─────────────────────────────────────────────────────────
// Inside a step (storage/genSteps.ts), every file a write creates is noted in that step's journal
// BEFORE it's written, so a crash at any point leaves a list of exactly what the unfinished step
// made. Files the step only overwrote aren't noted: they were there before it, and its rerun writes
// them again. Play never runs inside a step, so nothing players made is ever listed.

export type StoreKind = 'text' | 'media';
export interface StepJournal { text: string[]; media: string[] }
interface StepRun { dir: string; journalKey: string; seen: Set<string>; created: StepJournal; written: Promise<void> }

const stepRun = new AsyncLocalStorage<StepRun>();

/** Runs `fn` as a generation step writing under campaign folder `dir`, journalled at `journalKey`. */
export function inStep<T>(dir: string, journalKey: string, fn: () => Promise<T>): Promise<T> {
  return stepRun.run({ dir, journalKey, seen: new Set(), created: { text: [], media: [] }, written: Promise.resolve() }, fn);
}

async function noteCreated(key: string, kind: StoreKind, exists: (key: string) => Promise<boolean>, journal: TextStore): Promise<void> {
  const s = stepRun.getStore();
  if (!s || s.seen.has(key) || key === s.journalKey) return;
  const rel = path.relative(s.dir, key);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
  s.seen.add(key);
  if (await exists(key)) return;
  s.created[kind].push(key);
  // One journal write at a time per step; a write always carries everything noted so far.
  s.written = s.written.then(() => journal.put(s.journalKey, JSON.stringify(s.created)));
  await s.written;
}

interface Writable<T> { put(key: string, content: T): Promise<void>; delete(key: string): Promise<void>; exists(key: string): Promise<boolean> }

/** `store` with put and delete mirrored inside a generation run, and new files journalled inside a
 * generation step (to `journal` — the unmirrored text store). */
export function mirrored<S extends Writable<T>, T>(store: S, kind: StoreKind, journal: () => TextStore): S {
  return {
    ...store,
    async put(key: string, content: T) {
      await noteCreated(key, kind, k => store.exists(k), journal());
      await store.put(key, content);
      const to = mirrorKey(key);
      if (to) await store.put(to, content);
    },
    async delete(key: string) {
      await store.delete(key);
      const to = mirrorKey(key);
      if (to) await store.delete(to);
    },
  };
}
