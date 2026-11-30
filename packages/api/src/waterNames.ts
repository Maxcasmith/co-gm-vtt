import type { ContinentInfo, WorldMapState } from 'shared';
import { islandChains, landmassOf, seaAnchors, type Landmass } from 'shared';
import { CLEAR_PROSE } from './clearProse.ts';
import { getConfig, listCampaigns, readCampaignFile, readWorldMap, updateWorldMap } from './storage.ts';
import { ask, loadState, worldGenProviders } from './worldGenCore.ts';
import type { StoryProviderAdapter } from './providers/index.ts';
import { logError } from './logger.ts';

// Names for the world's island chains and seas (WorldInfo.islands / seas), so the World view and the
// hex map can label them. The shapes come from the seed (islandChains, seaAnchors); one small call
// names them all against the continents, after the continents are named. Never fatal: a failed call
// leaves them unnamed and the next server start tries again.

/** The nearest continent to a point, by distance to its coast's rough radius. */
function nearestContinent(land: Landmass, x: number, y: number, names: Map<string, string>): { name: string; far: boolean } {
  const cs = land.seeds.filter(s => s.kind === 'continent');
  const gap = (s: (typeof cs)[number]) => Math.hypot(s.x - x, s.y - y) - Math.max(s.rx, s.ry);
  const near = cs.reduce((m, s) => (gap(s) < gap(m) ? s : m));
  return { name: names.get(near.id) ?? near.id, far: gap(near) > 40 };
}

export function buildWaterNamesPrompt(worldSummary: string, chains: string[], seas: string[]): string {
  return `${CLEAR_PROSE}

You are a master world-builder for tabletop RPGs. Name the island chains and seas of the world below, and give each a hook.

WORLD:
${worldSummary}

ISLAND CHAINS (in this order):
${chains.map((c, i) => `${i + 1}. ${c}`).join('\n')}

SEAS (in this order):
${seas.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{ "islands": [{ "name": "string", "hook": "string — one sentence" }], "seas": [{ "name": "string", "hook": "string — one sentence" }] }

Requirements:
- Exactly ${chains.length} island chains and ${seas.length} seas, in the order listed.
- A lone island is named as one island; a chain of several as a group of islands. A sea is named as open water.
- No name may reuse a continent's name or the world's name, or another name here.
- Each hook says what a sailor knows of it — who lives there or sails it, what danger or wonder it holds. True to the world and its continents, and distinct from each other.`;
}

/** Names `map`'s island chains and seas, or null when it has no continents or the call fails. */
export async function waterNamesFor(slug: string, map: WorldMapState, worldSummary: string, provider: StoryProviderAdapter): Promise<{ islands: ContinentInfo[]; seas: ContinentInfo[] } | null> {
  if (!map.world) return null;
  const land = landmassOf(map.seed);
  const names = new Map(map.world.continents.map(c => [c.id, c.name]));
  const chains = islandChains(land), seas = seaAnchors(land);
  const chainText = chains.map(c => {
    const near = nearestContinent(land, c.x, c.y, names);
    return `${c.islands.length === 1 ? 'a lone island' : `${c.islands.length} islands`}, ${near.far ? `far out at sea, nearest ${near.name}` : `off the coast of ${near.name}`}`;
  });
  const seaText = seas.map(s => `between ${names.get(s.between[0]) ?? s.between[0]} and ${names.get(s.between[1]) ?? s.between[1]}`);
  try {
    const got = await ask<{ islands?: Array<{ name?: string; hook?: string }>; seas?: Array<{ name?: string; hook?: string }> }>(provider,
      buildWaterNamesPrompt(worldSummary, chainText, seaText), { slug, kind: 'waterNames', label: 'The islands and seas' });
    // A name the model left out stays unnamed (unlabelled) rather than getting a stand-in.
    const named = (ids: string[], list: typeof got.islands) => ids.flatMap((id, i) => {
      const name = list?.[i]?.name?.trim();
      return name ? [{ id, name, hook: list?.[i]?.hook?.trim() ?? '' }] : [];
    });
    return { islands: named(chains.map(c => c.id), got.islands), seas: named(seas.map(s => s.id), got.seas) };
  } catch (err) { logError('waterNames', err); return null; }
}

/** Names a campaign's islands and seas if it has continents and they aren't named yet. */
export async function nameWaters(slug: string, provider?: StoryProviderAdapter): Promise<void> {
  const map = await readWorldMap(slug);
  if (!map?.world || map.world.islands || map.world.seas) return;
  const raw = await readCampaignFile(slug, 'worldgen.json');
  const world = raw ? loadState(raw).world : undefined;
  const summary = `# ${map.world.name ?? world?.name ?? ''}\n${world?.overview ?? ''}\n\nContinents:\n${map.world.continents.map(c => `- ${c.name} — ${c.hook}`).join('\n')}`;
  const got = await waterNamesFor(slug, map, summary, provider ?? worldGenProviders(await getConfig()).seed);
  if (!got) return;
  await updateWorldMap(slug, m => { if (m.world) Object.assign(m.world, got); });
}

/** On server start: name the islands and seas of any campaign built before they were named. */
export async function resumeWaterNames(): Promise<void> {
  try { for (const c of await listCampaigns()) await nameWaters(c.id); }
  catch (err) { logError('waterNames:resume', err); }
}
