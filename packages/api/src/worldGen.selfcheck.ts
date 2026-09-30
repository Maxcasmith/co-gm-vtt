// Runnable check for layered world generation — `tsx src/worldGen.selfcheck.ts` from packages/api.
// Canned model replies (no real model): pass 1 builds regions, factions, settlements and the map and
// stocks the starting town; the background passes add lore and stock every other town; a pass that
// dies part-way stays not-done and a second run finishes it.
import assert from 'node:assert';
import type { StoryProviderAdapter } from './providers/index.ts';
import {
  deleteCampaign, listEntitySlugs, listQuestIds, readCampaignFile, readEntity, readEntityQuestIds, readManifest, readWorldMap, readWorldState,
} from './storage.ts';
import { regionContext } from './session-processor/index.ts';
import { runBackgroundPasses, runPass1, type WorldGenProviders, type WorldGenState } from './worldGen.ts';

const SLUG = '__selfcheck-worldgen__';

const REGIONS = ['Ashmoor', 'Tidereach', 'Greyspire'];
const grid = [{ col: 1, row: 1 }, { col: 2, row: 1 }, { col: 1, row: 0 }];

function reply(prompt: string): string {
  if (prompt.includes('laying out the skeleton')) {
    return JSON.stringify({
      world: { name: 'Testworld', overview: 'A test world.', currentState: 'Trouble.', hooks: ['a hook'] },
      regions: REGIONS.map((name, i) => ({
        name, description: `${name} lands.`, grid: grid[i], known: true, capital: `${name} City`, tension: 'rivals',
        faction: { name: `${name} Council`, description: 'rulers', goals: 'rule', methods: 'decree' },
      })),
      startingRegion: 'Ashmoor', startingTime: '09:30',
    });
  }
  if (prompt.includes('filling in one region')) {
    const region = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    const bearings = ['north', 'south', 'east', 'west', 'north-east', 'south-west'];
    return JSON.stringify({
      settlements: [
        { name: `${region} City`, tier: 'capital', type: 'city', hint: 'heart', terrain: 'plains', water: null, known: true, brief: { character: 'The capital.' } },
        // Every region has a "Millbrook" — slugs must not collide across regions.
        ...bearings.map((b, i) => ({ name: i === 0 ? 'Millbrook' : `${region} Town ${i}`, tier: 'town', type: 'town', hint: `${b}, 4 leagues`, terrain: 'plains', water: null, brief: { character: 'A town.', tension: 'bandits' } })),
      ],
      sites: [{ name: `${region} Cave`, type: 'cave', hint: 'north-west, 6 leagues', terrain: 'hills', water: null, brief: 'Wolves.' }],
    });
  }
  if (prompt.includes('stocking one settlement')) {
    const town = prompt.match(/SETTLEMENT: (.+) \(/)![1]!;
    // Pass 3 casts pass 2's secret-holders onto the first two NPCs.
    const castRoles = prompt.includes('CAST —') ? ['head of council', 'foreman'] : [];
    const locations = Array.from({ length: 10 }, (_, i) => ({
      name: i === 0 ? 'The Red Lion' : `${town} Place ${i}`, kind: 'inn', description: 'A room.', hidden: 'SECRET cellar.',
      npcs: [{ name: `${town} Keeper ${i}`, role: 'keeper', race: 'human', occupation: 'keeper', personality: 'gruff', motivation: 'coin', secret: 'debts', factionAffiliation: null, crossFactionTie: null,
        quest: { id: 'lost-ring', name: 'Lost Ring', description: 'Find my ring.' }, castRole: castRoles[i] ?? null }],
    }));
    return JSON.stringify({ locations, ...(prompt.includes('Session one opens at') ? { startingLocation: { name: `${town} Place 3`, description: 'Arrival: a yard.\n\nElsewhere here: the office.' } } : {}) });
  }
  if (prompt.includes('working out one settlement')) {
    const town = prompt.match(/SETTLEMENT: (.+) \(/)![1]!;
    return JSON.stringify({
      design: `**Why it's here** ${town} sells iron to every side.`,
      secrets: [{ secret: `${town}'s seams are running dry`, holders: [
        { role: 'head of council', knowledge: 'knows', knows: 'Two years of ore left.', silence: 'Neutrality dies with it.', talks: 'Cornered with proof.',
          quest: { id: 'council-quest', name: 'Council Quest', description: 'Carry a sealed offer.' } },
        { role: 'foreman', knowledge: 'suspects', knows: 'Fewer carts each month.', silence: 'Blames the council.', talks: 'Over a drink.',
          quest: { id: 'foreman-quest', name: 'Foreman Quest', description: 'Check the deep seam.' } },
      ] }],
      background: town === 'Millbrook' ? 'Mills grain.' : 'Walled; imports grain.',
      additions: town.endsWith(' City') ? [{ location: { name: 'Toll House', kind: 'toll', description: 'A gate.', hidden: 'Bribes.' }, npcs: [] }] : [],
    });
  }
  if (prompt.includes('working out one region')) {
    const region = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    return JSON.stringify({ design: `**Why it's here** ${region} feeds the war.`, background: `${region} runs on grain.` });
  }
  if (prompt.includes('tying a sandbox world')) {
    return JSON.stringify({ history: 'Old wars.', tradeRoutes: ['Ashmoor to Tidereach: grain by the coast road'], countdown: 'Famine in a week.', acts: [{ act: 1, conditions: ['x'] }] });
  }
  if (prompt.includes('world state tracker')) {
    return JSON.stringify({ dayNumber: 1, totalHoursElapsed: 0, actors: [{ id: 'council', name: 'Council', type: 'faction', ultimateGoal: 'rule', totalDays: 30, daysElapsed: 0, milestones: [], currentStatus: 'ruling', status: 'active' }] });
  }
  if (prompt.includes('wilderness sites')) {
    const region = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    return JSON.stringify({ sites: [{ name: `${region} Cave`, description: 'A dark mouth.', hidden: 'Wolf den.', quest: { id: 'wolves', name: 'Wolves', description: 'Clear the den.' } }] });
  }
  throw new Error(`unexpected prompt: ${prompt.slice(0, 120)}`);
}

const adapter = (fail?: (prompt: string) => boolean): StoryProviderAdapter => ({
  complete: async prompt => { if (fail?.(prompt)) throw new Error('model down'); return reply(prompt); },
  stream: async () => '', chat: async () => '', validateKey: async () => true,
});
const good: WorldGenProviders = { frame: adapter(), seed: adapter(), lore: adapter() };

await deleteCampaign(SLUG);
try {
  // ── Pass 1 ──
  const progress: string[] = [];
  const name = await runPass1(SLUG, { tags: ['fantasy'], conceptName: 'Test', conceptDescription: 'A test.', worldId: 'seed-1' }, good, m => progress.push(m));
  assert.strictEqual(name, 'Testworld');
  assert.ok(progress.some(p => p.startsWith('Ashmoor:')), `per-region progress: ${progress}`);

  const map = (await readWorldMap(SLUG))!;
  const settlements = Object.entries(map.locations).filter(([, l]) => l.kind === 'settlement');
  assert.strictEqual(settlements.length, 21, '3 regions × (capital + 6 towns)');
  assert.ok(map.locations['millbrook'] && map.locations['millbrook-tidereach'], 'duplicate town names get their own slugs');
  assert.strictEqual(new Set(settlements.map(([, l]) => `${l.hex.q},${l.hex.r}`)).size, 21, 'no two settlements share a hex');
  assert.ok(map.roads.length > 0, 'roads built');

  const st = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  const start = map.locations[st.startSlug]!;
  assert.strictEqual(start.parent, 'ashmoor', 'start in the starting region');
  assert.ok(start.visitedAt !== undefined, 'start town visited');

  const manifest = (await readManifest(SLUG))!;
  assert.strictEqual(manifest.worldTimeSecs, 9 * 3600 + 30 * 60);
  const opening = await readEntity(SLUG, 'location', manifest.currentLocation!);
  assert.ok(opening?.includes('Arrival: a yard.'), 'opens on the starting location with its arrival notes');
  assert.strictEqual(map.locations[manifest.currentLocation!]!.parent, st.startSlug, 'starting spot is inside the start town, on the map');

  assert.strictEqual((await listEntitySlugs(SLUG, 'faction')).length, 3, 'one faction per region');
  assert.ok((await readEntity(SLUG, 'faction', 'ashmoor-council'))?.includes('[[ashmoor]]'));
  const undiscovered = await listQuestIds(SLUG, 'undiscovered');
  assert.strictEqual(undiscovered.length, 10, 'only the start town is stocked in pass 1 — every NPC with a quest');
  assert.ok(undiscovered.includes('lost-ring'), 'ten NPCs asked for the same quest id; each got its own file');
  const startLoc = manifest.currentLocation!;
  assert.strictEqual((await readEntityQuestIds(SLUG, 'location', startLoc)).length, 1, 'quest hooked on its location');
  assert.ok(!(await readEntity(SLUG, 'location', 'millbrook-tidereach', ['background'])), 'no lore for other regions before pass 2');
  // The party's own region and town are worked out in pass 1, and the town stocked around them.
  assert.ok((await readEntity(SLUG, 'location', 'ashmoor', ['background']))?.includes('Ashmoor feeds the war.'), 'starting region design in pass 1');
  assert.ok((await readEntity(SLUG, 'location', st.startSlug, ['background']))?.includes('## Secrets'), 'starting town design and secrets in pass 1');
  assert.deepStrictEqual([st.pass2.regions, st.pass2.settlements], [['ashmoor'], [st.startSlug]], 'pass 2 will skip them');
  const startTown = map.locations[st.startSlug]!.name;
  const castKeeper = await readEntity(SLUG, 'npc', `${startTown} Keeper 0`.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  assert.ok(castKeeper?.includes('Two years of ore left.'), `starting town's secret-holders cast when it's stocked: ${castKeeper}`);
  assert.ok(undiscovered.includes('council-quest') && undiscovered.includes('foreman-quest'), 'holders carry their quests');

  // ── Background passes: the seeding model dies, so pass 3 is left unfinished ──
  await runBackgroundPasses(SLUG, { ...good, seed: adapter(p => p.includes('stocking one settlement') || p.includes('wilderness sites')) });
  let after = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  assert.strictEqual(after.done, false, 'a failed pass is not done');
  assert.strictEqual(after.pass2.regions.length, 3, 'pass 2 finished');
  const millbrook = (await readEntity(SLUG, 'location', 'millbrook', ['background']))!;
  assert.ok(/## Design Notes[\s\S]*## Secrets[\s\S]*seams are running dry[\s\S]*## Background\nMills grain\./.test(millbrook), `design, then secrets, then logistics:\n${millbrook}`);
  assert.ok((await readCampaignFile(SLUG, 'world.md'))?.includes('## Trade Routes'), 'world lore appended');
  assert.ok((await readWorldState(SLUG))?.actors.length, 'world-state made in pass 2');
  assert.ok((await readWorldMap(SLUG))!.locations['toll-house'], 'logistics addition placed inside its settlement');
  assert.strictEqual(after.pass3.settlements.length, 0);

  // ── Restart: the rest gets done ──
  await runBackgroundPasses(SLUG, good);
  after = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  assert.strictEqual(after.done, true, 'finished on the second run');
  assert.strictEqual(after.pass3.settlements.length, 20, 'every other settlement stocked');
  const tidereachTown = (await readWorldMap(SLUG))!.locations;
  assert.ok(Object.values(tidereachTown).some(l => l.parent === 'millbrook-tidereach'), 'pass 3 places are inside their town');
  assert.ok((await readEntity(SLUG, 'location', 'ashmoor-cave'))?.includes('A dark mouth.'), 'site described');
  // 10 per stocked town (cast NPCs carry their holder quest instead), plus 3 sites.
  assert.strictEqual((await listQuestIds(SLUG, 'undiscovered')).length, 10 * 21 + 3, 'a quest per NPC, plus one per site');
  const castForeman = await readEntity(SLUG, 'npc', 'tidereach-town-2-keeper-1');
  assert.ok(castForeman?.includes('Fewer carts each month.'), `pass 3 casts the secret-holders as NPCs: ${castForeman}`);
  assert.ok(after.regions.every(r => r.settlements.every(s => s.cast?.length === 2)), 'cast list kept in the plan');

  // The DM's per-turn context: this region, its faction, this town — nothing from other regions.
  const finalMap = (await readWorldMap(SLUG))!;
  const ctx = (await regionContext(SLUG, finalMap, finalMap.locations[st.startSlug]!.hex, manifest.currentLocation)).join('\n');
  assert.ok(ctx.includes('Ashmoor runs on grain.') && ctx.includes('Ashmoor feeds the war.') && ctx.includes('Ashmoor Council'), `region design, lore and faction: ${ctx}`);
  assert.ok(ctx.includes('### Settlement'), 'the town the starting spot is in');
  assert.ok(!ctx.includes('Tidereach runs on grain.'), 'other regions stay out');

  console.log('worldGen selfcheck passed');
} finally {
  await deleteCampaign(SLUG);
}
