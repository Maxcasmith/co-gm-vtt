// PROBE — the campaign opening on the local model, rebuilt from a real campaign's saved world-gen state (nothing written
// to storage): the world seed's town "draw", the starting town's stocking with its timed starting scene, the arrival
// narration, the world storyboard's beats (text only, no image), and a quest plan built on the scene's world events.
// Prints each answer and flags what can be checked by code; the prose is read by eye.
//   CAMPAIGN=veyr-c3 RUNS=1 EFFORT=low npx tsx experiments/world-gen/opening.ts   (from packages/api)
//   Env: ADAPT_URL (http://localhost:8008/v1), ADAPT_MODEL (openai/gpt-oss-20b)
process.env.LLM_STUB = '1';
import type { WorldEvent } from 'shared';
import type { WorldGenState } from '@/worldGenCore.ts';
// Enter the import cycle at session.ts (see needs.ts).
await import('@/session.ts');
const { buildWorldSeedPrompt, buildSettlementSeedPrompt, STARTING_SCENES } = await import('@/prompts.ts');
const { buildArrivalOpeningPrompt } = await import('@/session-processor/prompts.ts');
const { writeRoadmap } = await import('@/storyboard/roadmap.ts');
const { worldPack } = await import('@/storyboard/sourcePack.ts');
const { briefText, worldSummary, loadState } = await import('@/worldGenCore.ts');
const { readCampaignFile, readEntity, listCharacters, readWorldMap } = await import('@/storage.ts');
const { buildAdapter } = await import('@/providers/index.ts');
const { parseLlmJson } = await import('@/utils/llmJson.ts');
const { buildEventsPrompt, clockSecs, eventPlaces, readEventsAnswer, sceneWindow, windowPair } = await import('@/storyEvents/write.ts');
const { eventLines } = await import('@/storyEvents/context.ts');
const { premisePrompt } = await import('@/quests/planPrompts.ts');
const { overNote } = await import('@/worldGen.ts');

const CID = process.env.CAMPAIGN ?? 'veyr-c3';
const RUNS = Number(process.env.RUNS ?? 1);
const llm = buildAdapter({ provider: 'custom', model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', baseUrl: process.env.ADAPT_URL ?? 'http://localhost:8008/v1' } as never, '',
  { temperature: 0.8, reasoning_effort: process.env.EFFORT ?? 'low', max_tokens: 12000 });
const ask = (prompt: string) => llm.complete(prompt);
// Retried once on a malformed reply, as worldGen's ask() does.
const json = async <T>(prompt: string): Promise<T> => {
  for (let i = 0; i < 2; i++) try { return parseLlmJson<T>(await ask(prompt)); } catch { /* retry */ }
  console.log('  FAIL unreadable JSON twice');
  return {} as T;
};
const flag = (ok: boolean, what: string) => console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${what}`);
const clock = (secs: number) => `${String(Math.floor((secs % 86400) / 3600)).padStart(2, '0')}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}`;

const raw = await readCampaignFile(CID, 'worldgen.json');
if (!raw) throw new Error(`no worldgen.json in ${CID}`);
const st: WorldGenState = loadState(raw);
const meta = JSON.parse((await readCampaignFile(CID, 'meta.json')) ?? 'null') as { tags?: string[]; concept?: { name: string; description: string } } | null;
const region = st.regions[0]!, town = region.settlements.find(s => s.slug === st.startSlug)!;
const background = await readEntity(CID, 'location', town.slug, ['background']);
const heroes = (await listCharacters(CID)).map(c => ({ name: c.name, ...(c.backstory ? { backstory: c.backstory } : {}) }));
const map = await readWorldMap(CID);
const start = st.pass1.worldTimeSecs;
console.log(`${CID}: ${st.world.name}; starts in ${town.name} at ${clock(start)}; ${heroes.length} heroes\n`);

for (let run = 1; run <= RUNS; run++) {
  console.log(`════ run ${run}`);

  // 1. World seed: the town's draw.
  if (meta?.tags && meta.concept) {
    const seed = await json<{ town?: { name?: string; brief?: { draw?: string } } }>(buildWorldSeedPrompt(meta.tags, meta.concept.name, meta.concept.description));
    console.log(`\n── 1. seed: town ${seed.town?.name}\n  draw: ${seed.town?.brief?.draw}`);
    flag(!!seed.town?.brief?.draw?.trim(), 'town has a draw');
  } else console.log('\n── 1. seed: skipped (meta has no tags/concept)');
  // The rest uses the campaign's own saved town: a world from before "draw" has none.
  const draw = town.brief.draw ?? undefined;

  // 2. Stocking with the timed starting scene.
  const scene = STARTING_SCENES[run % STARTING_SCENES.length]!;
  const stock = await json<{ locations?: Array<{ name?: string; description?: string; npcs?: Array<{ name?: string; quest?: { name?: string; description?: string } }> }>; startingLocation?: { name?: string; quest?: string; until?: string; happens?: string; over?: string; wentTo?: string } }>(
    buildSettlementSeedPrompt({
      worldSummary: worldSummary(st), region: `${region.name} — ${region.description}`,
      faction: `${region.faction.name} — ${region.faction.description} Goals: ${region.faction.goals}`,
      settlement: { name: town.name, tier: town.tier, brief: briefText(town.brief) }, ...(background ? { background } : {}),
      existingNames: [...region.settlements.map(s => s.name), ...region.sites.map(p => p.name), region.faction.name],
      locationCount: 6, startingScene: scene, startsAt: clock(start), seal: st.pass1.seal,
    }));
  const sl = stock.startingLocation;
  const place = stock.locations?.find(l => l.name?.toLowerCase() === sl?.name?.toLowerCase());
  const quests = (place?.npcs ?? []).map(n => n.quest).filter(q => q?.name);
  const quest = quests.find(q => q!.name!.toLowerCase() === sl?.quest?.trim().toLowerCase()) ?? quests[0];
  const end = clockSecs(sl?.until);
  const len = end === null ? null : (end - (start % 86400) + 86400) % 86400 / 3600;
  console.log(`\n── 2. stocking (scene: ${scene})\n  at: ${sl?.name}\n  quest: ${sl?.quest}  [place's quests: ${quests.map(q => q!.name).join(' | ')}]\n  until: ${sl?.until} (${len?.toFixed(1)}h)\n  happens: ${sl?.happens}\n  over: ${sl?.over}`);
  flag(!!sl?.name && !!place, 'startingLocation is one of the locations');
  flag(!!quest && quest.name!.toLowerCase() === sl?.quest?.trim().toLowerCase(), 'quest names one of that place\'s NPC quests');
  flag(len !== null && len >= 2 && len <= 10, 'until is HH:MM, 2–10h after the start');
  flag(!!sl?.happens?.trim() && !!sl?.over?.trim(), 'happens and over written');
  const others = (stock.locations ?? []).filter(l => l !== place && l.name).map(l => l.name!.toLowerCase());
  flag(others.includes(sl?.wentTo?.trim().toLowerCase() ?? ''), 'wentTo is one of the other locations');
  flag(!/(^|[^a-z])(party|if)([^a-z]|$)/i.test(`${sl?.happens} ${sl?.over}`), 'notes never mention the party or an "if" (as written)');
  if (sl?.over) console.log(`  over as stored: ${overNote(sl.over)}`);
  if (!place || !sl?.happens || !sl.over || !quest) { console.log('  (scene incomplete: later steps skipped)\n'); continue; }

  // 3. Arrival narration. Summaries approximated: world.md's head and the town's background (session.ts keeps its own private).
  const worldMd = (await readCampaignFile(CID, 'world.md')) ?? '';
  const summaries = [`### world.md\n${worldMd.slice(0, 1000)}`, background ? `### ${town.name}\n${background.slice(0, 1500)}` : ''].filter(Boolean).join('\n\n');
  const notes = `# ${place.name}\n${place.description ?? ''}\n\n${sl.happens}`;
  const opening = await ask(buildArrivalOpeningPrompt(st.world.name, summaries, { town: town.name, ...(draw ? { draw } : {}), heroes, scene: { name: place.name!, notes }, seal: st.pass1.seal }));
  const sentences = opening.trim().split(/(?<=[.!?]["”’*]*)\s+/).filter(Boolean).length;
  console.log(`\n── 3. arrival (${sentences} sentences)\n${opening.trim().replace(/^/gm, '  ')}`);
  flag(sentences >= 4 && sentences <= 6, '4–6 sentences');
  flag(!opening.toLowerCase().includes(place.name!.toLowerCase().replace(/^the /, '')), 'the scene\'s place not named outright (read by eye: hinted, not described)');

  // 4. World storyboard roadmap (the director's first pass; storyboard/probe.ts runs the rest).
  let beats: Array<{ purpose: string; happens: string }> = [];
  try {
    const pack = worldPack({
      name: st.world.name, overview: st.world.overview, currentState: st.world.currentState,
      town: { name: town.name, region: region.name, ...(town.brief.character ? { character: town.brief.character } : {}), ...(draw ? { draw } : {}) },
      seal: st.pass1.seal, scene: { place: place.name!, happens: sl.happens },
    });
    beats = (await writeRoadmap(llm, pack)).value.beats;
  } catch (err) { console.log(`  roadmap unreadable: ${(err as Error).message.slice(0, 200)}`); }
  console.log(`
── 4. world storyboard roadmap (${beats.length})
${beats.map((b, i) => `  ${i + 1}. [${b.purpose}] ${b.happens}`).join('
')}`);
  flag(beats.length >= 4 && beats.length <= 6, '4–6 beats');

  // 5. Plan built on the scene's events: the premise fits them, the events call doesn't write them again.
  const placeSlug = Object.entries(map?.locations ?? {}).find(([, l]) => l.parent === town.slug)?.[0] ?? town.slug;
  const window = sceneWindow(start, sl.until);
  const pair = windowPair('scene-quest', { kind: 'location', slug: placeSlug }, window, sl.happens, sl.over, 'world')
    .map((e, i) => ({ ...e, status: i === 0 ? 'DEPLOYED' : 'PENDING' }) as unknown as WorldEvent);
  // The note names a real place of this map; the scene's own place is new, so its name stands in.
  const scheduled = eventLines(pair, map).join('\n').replaceAll(map?.locations[placeSlug]?.name ?? '\u0000', place.name!);
  const premise = await json<{ truth?: string; wants?: string; stakes?: string; villain?: { name: string; what: string } }>(premisePrompt({
    quest: { name: quest.name!, description: quest.description ?? '' }, shape: 'mystery', goals: ['The party learns the truth behind it.'], questlineGoals: [],
    scheduled, giver: '', town: `${town.name}: ${briefText(town.brief)}`, size: 'medium', twist: false, level: 1, sites: [], payCapGp: 50,
  }));
  console.log(`\n── 5. plan\n  scheduled:\n${scheduled.replace(/^/gm, '    ')}\n  truth: ${premise.truth}`);
  flag(!!premise.truth, 'premise written (read by eye: fits the scene and its end)');
  const plan = { truth: premise.truth ?? '', wants: premise.wants ?? '', stakes: premise.stakes ?? '', ...(premise.villain ? { villain: premise.villain } : {}), town: town.slug } as never;
  const places = map ? eventPlaces(map, plan, [placeSlug]) : new Map();
  const evRaw = await ask(buildEventsPrompt(plan, quest.name!, [...places.values()].map(p => p.name), clock(start), scheduled));
  const events = readEventsAnswer(evRaw, 'scene-quest', places, start, town.slug);
  const starts = events.map(e => (e.triggers[0] as { world_time_reached?: number }).world_time_reached).filter((t): t is number => t !== undefined);
  console.log(`  new events: ${events.length ? events.map(e => `${e.id} → ${(e.effects[0] as { body?: string }).body ?? ''}`).join('\n              ') : 'none'}`);
  flag(!starts.some(t => t >= window.from && t <= window.to), 'no new event inside the scene\'s own window (would be a second schedule for it)');
  console.log('');
}
