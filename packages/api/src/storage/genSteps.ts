// Generation that picks up where it stopped. Every unit of generation work — a model call and the
// files it writes — runs as a named step. While it runs, each file it creates is journalled first
// (storage/mirror.ts); once its outcome is recorded (worldgen.json / crawlgen.json saved) the
// journal goes. A journal still there after a crash or a failure is a step that never finished: the
// files it created are deleted and the step runs again from scratch, from the files earlier steps
// committed. Must run inside the campaign's generation run (mirrorGeneration), so the saved
// adventure's copies go too.
import path from 'path';
import { getMediaStore, getTextStore } from './index.ts';
import { inStep, mirrorKey, type StepJournal } from './mirror.ts';

// `ns` keeps one generation's journals apart from another's in the same campaign (a continent
// generated in play, continentGen.ts) — a run's roll-back only ever touches its own.
const journalDir = (slug: string, ns: string) => path.join('campaigns', slug, ns);
// Step ids are `<step>` or `<step>.<slug>` — already safe as file names.
const journalKey = (slug: string, id: string, ns: string) => path.join(journalDir(slug, ns), `${id}.json`);

/** Runs step `id`. `settle` records the outcome and says whether the step is done: done, its files
 * stay; not done (it gave up and listed a failure), what it created is deleted for a clean retry. A
 * step that throws is rolled back and the error rethrown. */
export async function genStep(slug: string, id: string, fn: () => Promise<void>, settle: () => Promise<boolean>, ns = 'genjournal'): Promise<void> {
  const key = journalKey(slug, id, ns);
  try {
    await inStep(path.join('campaigns', slug), key, fn);
  } catch (err) {
    await rollBack(key);
    throw err;
  }
  if (await settle()) await getTextStore().delete(key);
  else await rollBack(key);
}

/** Before a run: every step a crash cut off is undone — unless `isDone` says its outcome was saved
 * just before the crash, when only its journal goes. Returns how many steps were undone. */
export async function rollBackUnfinished(slug: string, isDone: (id: string) => boolean, ns = 'genjournal'): Promise<number> {
  const names = await getTextStore().list(journalDir(slug, ns));
  let undone = 0;
  for (const name of names.filter(n => n.endsWith('.json'))) {
    const key = path.join(journalDir(slug, ns), name);
    if (isDone(name.slice(0, -'.json'.length))) { await getTextStore().delete(key); continue; }
    await rollBack(key);
    undone++;
  }
  return undone;
}

async function rollBack(key: string): Promise<void> {
  const text = getTextStore();
  const raw = await text.get(key);
  if (raw) {
    const created = JSON.parse(raw) as StepJournal;
    await Promise.all([...created.text.map(k => text.delete(k)), ...created.media.map(k => getMediaStore().delete(k))]);
    // A local store keeps the emptied folders, which would still list as entities.
    const parents = new Set([...created.text, ...created.media].map(k => path.dirname(k)));
    for (const dir of parents) await dropIfEmpty(dir);
  }
  await text.delete(key);
}

async function dropIfEmpty(dir: string): Promise<void> {
  for (const d of [dir, mirrorKey(dir)]) {
    if (!d) continue;
    const [texts, media] = await Promise.all([getTextStore().list(d), getMediaStore().list(d)]);
    if (!texts.length && !media.length) await Promise.all([getTextStore().deletePrefix(d), getMediaStore().deletePrefix(d)]);
  }
}
