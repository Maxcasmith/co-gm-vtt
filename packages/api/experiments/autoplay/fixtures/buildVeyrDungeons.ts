// Builds the dungeon-quest fixture (docs/AUTOPLAY-PLAN.md, phase 4.9): Veyr with two Bellcross jobs rewritten as
// delves, planned once by the real Planning VDM on the local model until each plan has a site (a dungeon), then put
// back to undiscovered and snapshotted into fixtures/veyr-dungeons/. Every dungeon-quest run copies the snapshot, so it
// starts from the same plans. Run once (again only to refresh it), from packages/api:
//   npx tsx experiments/autoplay/fixtures/buildVeyrDungeons.ts
// Env: TRIES (4 fresh copies at most).
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { forceLocalOnly } from '../localOnly.ts';

/** The two jobs, rewritten: each comes to a head somewhere dangerous outside town that the giver doesn't know — the
 * planner places it, and the party has to find it (a giver who knows where breaks the planner's own rule). */
const DELVES: Record<string, { name: string; description: string; relatedLocation: string; hook: { place: string; note: string } }> = {
  'rescue-above-the-washroom': {
    name: 'Bring Back the Lamplighter',
    description: 'Our lamplighter went out past the town ditch three nights ago and never came back; his lantern turned up in the reeds. Find out where he went and bring him home, alive if he still is. I will pay what the shelter can spare.',
    // A wilderness site of its own is what makes a quest large — planned with a site (quests/planTypes.ts sizeFor).
    relatedLocation: 'splitcap-cave',
    // The giver's place keeps the old job in its DM notes otherwise, and the DM offers that one (autoplay 2026-11-25).
    hook: { place: 'candle-court', note: 'The shelter's lamplighter went out past the town ditch three nights ago and never came back; his lantern was found in the reeds. Tessa wants him found and brought home, and will pay what the shelter can spare.' },
  },
  'open-the-reserve-frames': {
    name: 'End the Night Hunter',
    description: 'Something hunts the lanes at night and my warning bells ring every time it passes. Find where it lairs outside town and end it, so the bell-keepers can sleep. I can pay you from the watch fund.',
    relatedLocation: 'badger-shelf-cave',
    hook: { place: 'the-split-bell', note: 'Something hunts the lanes at night; the warning bells ring every time it passes. Oren wants its lair outside town found and the thing ended, and will pay from the watch fund.' },
  },
};

const OUT = path.join(import.meta.dirname, 'veyr-dungeons');

/** The paragraph under a place's **Kind:** line (its DM notes' hook) becomes `note`. */
async function rewriteHook(campaignDir: string, place: string, note: string): Promise<void> {
  const file = path.join(campaignDir, 'entities', 'location', place, 'profile.md');
  const lines = (await fs.readFile(file, 'utf8')).split('
');
  const at = lines.findIndex(l => l.startsWith('**Kind:**'));
  if (at < 0 || !lines[at + 1]) throw new Error(`${place} has no DM notes hook to rewrite`);
  lines[at + 1] = note;
  await fs.writeFile(file, lines.join('
'));
}
const SCRATCH = '__fixture-veyr-dungeons';
const TRIES = Number(process.env.TRIES ?? 4);
/** Not part of the starting state a run should copy. */
const SKIP = new Set(['cover.png', 'chat.json', 'sessions', 'logs']);

await forceLocalOnly();
const { copyAdventureToCampaign } = await import('@/adventures/storage.ts');
const { deleteCampaign, readQuest, upsertQuests } = await import('@/storage.ts');
const { planQuest, readPlan } = await import('@/quests/plan.ts');

let built = false;
for (let attempt = 1; attempt <= TRIES && !built; attempt++) {
  await deleteCampaign(SCRATCH).catch(() => {});
  await copyAdventureToCampaign('veyr', SCRATCH, 'Veyr — dungeon quests');
  const sites: string[] = [];
  for (const [id, rewrite] of Object.entries(DELVES)) {
    const quest = await readQuest(SCRATCH, id);
    if (!quest) throw new Error(`veyr has no quest "${id}"`);
    await upsertQuests(SCRATCH, [{ ...quest, ...rewrite, status: 'open' }]);
    console.log(`[fixture] attempt ${attempt}: planning "${rewrite.name}"…`);
    const plan = await planQuest(SCRATCH, id, null) ?? await readPlan(SCRATCH, id);
    if (plan?.site) sites.push(`${rewrite.name} → ${plan.site.name} (${plan.site.slug}), ${plan.leads.length} lead(s)`);
    else { console.log(`[fixture] "${rewrite.name}" came back with no site — fresh copy`); break; }
  }
  if (sites.length !== Object.keys(DELVES).length) continue;
  const scratchDir = path.resolve(import.meta.dirname, '../../../storage/campaigns', SCRATCH);
  for (const { hook } of Object.values(DELVES)) await rewriteHook(scratchDir, hook.place, hook.note);
  // Taken in the run, not here: the quests go back on offer with their plans kept (planQuest skips a planned quest).
  // Their questlines stay as planning left them — the goals a taken quest would have.
  for (const id of Object.keys(DELVES)) {
    const q = (await readQuest(SCRATCH, id))!;
    await upsertQuests(SCRATCH, [{ ...q, status: 'undiscovered', log: [] }]);
  }
  await fs.rm(OUT, { recursive: true, force: true });
  const src = path.resolve(import.meta.dirname, '../../../storage/campaigns', SCRATCH);
  await fs.cp(src, OUT, { recursive: true, filter: p => !SKIP.has(path.basename(p)) });
  console.log(`[fixture] written ${OUT}\n  ${sites.join('\n  ')}`);
  built = true;
}
await deleteCampaign(SCRATCH).catch(() => {});
if (!built) { console.error(`[fixture] no plan with a site in ${TRIES} tries`); process.exit(1); }
process.exit(0);
