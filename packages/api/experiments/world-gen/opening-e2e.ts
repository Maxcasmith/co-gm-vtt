// PROBE — the campaign opening end to end on the local model, through the game's own code: pass 1 of world gen for a
// throwaway campaign (seed, town lore, stocking with its timed starting scene, finish), then session one's arrival
// (runRecap), then the scene quest's plan and world events (planQuest). Pass 1.5 is stopped (its frame call fails) so
// only the start town is built. Everything stays local (experiments/autoplay/localOnly.ts); images are off, so the
// storyboards are not covered here (experiments/world-gen/opening.ts checks the world storyboard's beats).
//   FROM=veyr-c3 RUNS=1 KEEP=1 npx tsx experiments/world-gen/opening-e2e.ts   (from packages/api)
//   FROM: a campaign whose concept, tags and party are copied. KEEP=1 leaves the throwaway campaign for a look.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WorldEvent } from 'shared';
import { forceLocalOnly, localAdapter } from '../autoplay/localOnly.ts';
await import('@/session.ts');
const { STORAGE_ROOT } = await import('@/storage/index.ts');
const { readCampaignFile, readEntity, readManifest, readQuestsById, upsertQuests, getWorldMeta, listEntitySlugs } = await import('@/storage.ts');
const { runBackgroundPasses } = await import('@/worldGen.ts');
const { loadState } = await import('@/worldGenCore.ts');
const { readArchive, readEvents } = await import('@/storyEvents/store.ts');
const { runRecap } = await import('@/session.ts');
const { planQuest } = await import('@/quests/plan.ts');
const { readPlan } = await import('@/quests/plan.ts');

console.log(`model: ${await forceLocalOnly()}`);
const llm = await localAdapter();
// The frame provider also writes pass 1's seed: only pass 1.5's regions frame is refused.
const stop = (prompt: string) => { if (prompt.includes('laying out the skeleton')) throw new Error('probe: pass 1.5 stopped'); };
const failFrame = { ...llm, stream: async (prompt: string, onToken: (t: string) => void) => { stop(prompt); return llm.stream(prompt, onToken); }, complete: async (prompt: string) => { stop(prompt); return llm.complete(prompt); } } as typeof llm;
const FROM = process.env.FROM ?? 'veyr-c3';
const CAMPAIGNS = path.join(STORAGE_ROOT, 'campaigns');
let fails = 0;
const flag = (ok: boolean, what: string) => { if (!ok) fails++; console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${what}`); };
const party = /(^|[^a-z])party([^a-z]|$)/i;

for (let run = 1; run <= Number(process.env.RUNS ?? 1); run++) {
  const slug = `__probe-opening-${Date.now()}`, dir = path.join(CAMPAIGNS, slug), src = path.join(CAMPAIGNS, FROM);
  console.log(`\n════ run ${run}: ${slug}`);
  // A fresh campaign as the lobby makes one: its concept and tags, the party, nothing generated yet.
  const world = JSON.parse(await fs.readFile(path.join(src, 'world.json'), 'utf-8'));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'world.json'), JSON.stringify({ id: randomUUID(), name: `Probe ${run}`, campaignDir: slug, type: 'campaign', concept: world.concept, testWorld: true, generating: {}, createdAt: new Date().toISOString() }, null, 2));
  await fs.copyFile(path.join(src, 'meta.json'), path.join(dir, 'meta.json'));
  await fs.cp(path.join(src, 'party'), path.join(dir, 'party'), { recursive: true });

  const t0 = Date.now();
  await runBackgroundPasses(slug, { seed: llm, lore: llm, frame: failFrame });
  const raw = await readCampaignFile(slug, 'worldgen.json');
  if (!raw) { flag(false, 'pass 1 wrote worldgen.json'); continue; }
  const st = loadState(raw);
  console.log(`  pass 1 in ${Math.round((Date.now() - t0) / 1000)}s`);
  flag(st.pass1.finished, 'pass 1 finished');
  const town = st.regions.flatMap(r => r.settlements).find(s => s.slug === st.startSlug);
  console.log(`\n── town: ${town?.name}\n  draw: ${town?.brief.draw}\n  seal: ${st.pass1.seal}`);
  flag(!!town?.brief.draw?.trim(), 'the town has a draw');
  flag((await readManifest(slug))?.currentLocation === st.startSlug, 'session one opens at the town itself');

  // The scene: a world event window on a place in town, its start fired, its end pending.
  const scene = st.pass1.scene, place = st.pass1.startLocation;
  console.log(`\n── scene at ${place}\n  quest: ${scene?.quest}\n  until: ${scene?.until}\n  happens: ${scene?.happens}\n  over: ${scene?.over}\n  wentTo: ${scene?.wentTo}`);
  flag(!!place && !!scene, 'a starting place and its scene window');
  flag(!/(^|[^a-z])gates?([^a-z]|$)|town walls?/i.test(`${place} ${scene?.happens}`), `the scene is inside the town, away from where the party comes in (${place})`);
  if (!place || !scene) { if (!process.env.KEEP) await fs.rm(dir, { recursive: true, force: true }); continue; }
  const [pending, fired] = await Promise.all([readEvents(slug), readArchive(slug)]);
  const start = fired.find(e => e.source === 'world' && e.id.endsWith('-start'));
  const end = pending.find(e => e.source === 'world' && e.id.endsWith('-end'));
  flag(start?.status === 'DEPLOYED', 'the scene\'s start fired');
  flag((await readEntity(slug, 'location', place))?.includes(scene.happens.slice(0, 40)) ?? false, 'its note is on the place');
  const hours = end ? ((end.triggers[0]!.world_time_reached ?? 0) - st.pass1.worldTimeSecs) / 3600 : NaN;
  flag(hours >= 2 && hours <= 10, `its end waits ${hours}h (2–10)`);
  flag(!party.test(`${scene.happens} ${scene.over}`), 'the notes never mention the party');
  flag(!!scene.wentTo && !!end?.effects.some(fx => fx.type === 'notes:add' && fx.entity.slug === scene.wentTo), 'the end note also goes where its people went');
  const [quest] = await readQuestsById(slug, [scene.quest]);
  flag(quest?.relatedLocation === place, `the scene's quest "${quest?.name}" belongs to its place`);

  // Session one's arrival, as the game opens it.
  const meta = await getWorldMeta(slug);
  const { text, isFirstSession } = await runRecap(slug);
  // Quoted speech ("Keep out! Stay inside.") counts as part of its sentence.
  const sentences = text.trim().replace(/["“][^"”]*?([.!?]?)["”]/g, 'Q$1').split(/(?<=[.!?]["”’*]*)\s+/).filter(Boolean).length;
  console.log(`\n── arrival (${sentences} sentences, seal ${meta?.seal ? 'held' : 'none'})\n${text.trim().replace(/^/gm, '  ')}`);
  flag(isFirstSession, 'first session');
  flag(sentences >= 4 && sentences <= 7, '4–6 sentences (7 tolerated)');
  // A sign of the scene: a word of its own or its place's name (5+ letters, not the town's) carried into the arrival.
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{5,}/g) ?? []);
  const townWords = words(town?.name ?? '');
  const placeName = (await readEntity(slug, 'location', place))?.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? '';
  // The place's own words count from 3 letters ("inn").
  const placeWords = new Set(placeName.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const said3 = new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const shared = [...words(scene.happens)].filter(w => !townWords.has(w) && words(text).has(w))
    .concat([...placeWords].filter(w => w !== 'the' && !townWords.has(w) && said3.has(w)));
  flag(shared.length > 0, `a sign of the scene in the arrival (${shared.join(', ') || 'none'})`);
  // Its hidden part never reaches the players: no word of it the scene's own note and the town brief don't share.
  const hidden = (await readEntity(slug, 'location', place))?.split('## DM Notes')[1]?.toLowerCase().match(/[a-z]{7,}/g) ?? [];
  const leaked = [...new Set(hidden)].filter(w => words(text).has(w) && !words(`${scene.happens} ${placeName} ${town?.name} ${JSON.stringify(town?.brief)}`).has(w));
  console.log(`  hidden words in the arrival (read by eye): ${leaked.join(', ') || 'none'}`);
  const told = text.match(/until (?!further notice)[^.,;!?]*|\d{1,2}:\d{2}|o['’]clock|release time|when it (lifts|opens)/i)?.[0];
  flag(!told, `the seal's end never given${told ? ` ("${told}")` : ''}`);
  const heroes = (await fs.readdir(path.join(dir, 'party'))).length;
  const group = heroes === 1 && text.match(/you all|each of you|all of you|the others/i)?.[0];
  flag(!group, `one hero is spoken to alone${group ? ` ("${group}")` : ''}`);
  // Nobody met yet: no NPC of the world named, the guard's seal line included (whole names, and their last part).
  const npcNames = (await Promise.all((await listEntitySlugs(slug, 'npc')).map(n => readEntity(slug, 'npc', n, ['profile']))))
    .map(p => p?.match(/^#\s+(.+)$/m)?.[1]?.trim()).filter((n): n is string => !!n);
  const said = npcNames.flatMap(n => [n, n.split(/\s+/).at(-1)!]).filter(n => n.length >= 4 && new RegExp(`(^|[^A-Za-z])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z]|$)`).test(text));
  flag(!said.length, `no NPC named${said.length ? ` (${[...new Set(said)].join(', ')})` : ''}`);

  // The party takes the scene's quest: its plan sees the window, and its own events never clash with it.
  if (quest) {
    await upsertQuests(slug, [{ ...quest, status: 'open' }]);
    await planQuest(slug, quest.id, null, llm);
    const plan = await readPlan(slug, quest.id);
    console.log(`\n── plan\n  truth: ${plan?.truth}`);
    flag(!!plan?.truth, 'planned');
    const all = [...await readEvents(slug), ...await readArchive(slug)] as WorldEvent[];
    const ids = all.map(e => e.id);
    flag(ids.length === new Set(ids).size, `no two events share an id (${ids.join(', ')})`);
    flag(all.some(e => e.id === end!.id && e.status === 'PENDING'), 'the scene\'s end still waits');
    for (const e of all.filter(x => x.source === 'plan')) console.log(`  plan event ${e.id}: ${e.effects.map(fx => 'body' in fx ? fx.body : fx.type).join(' | ')}`);
  }
  if (!process.env.KEEP) await fs.rm(dir, { recursive: true, force: true });
}
console.log(`\n${fails ? `${fails} FAIL` : 'all OK'}`);
