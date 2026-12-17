import { BASE_LAYER, compileArena, PROP_CATEGORIES, slugifyTheme, tileKey, type AiArea, type AiFeature, type Dungeon, type DungeonEntity, type GmPaletteProp, type PropCategory } from 'shared';
import { getConfig } from '../storageConfig.ts';
import { getWorldMeta } from '../storage.ts';
import { dungeonById } from '../state.ts';
import { withUsageTags } from '../usage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '../providers/index.ts';
import { applyArenaTerrain, furnishArena } from '../dungeon/index.ts';
import { generatePropSprites } from '../dungeon/props.ts';
import { readPropBucket } from '../dungeon/propCatalogue.ts';
import { buildGenreTileBlock } from '../dungeon/genreTiles.ts';
import { arenaTerrainFields, normalizeArenaTerrain, type ArenaTerrain } from '../session-processor/encounterEnemies.ts';
import { readLibraryArena, saveLibraryArena } from '../storageArenas.ts';
import { aiOffMessage, aiOnFor } from './gate.ts';
import { blankArena, checkArenaSize, editArena } from './arenaEdit.ts';
import { paletteEntry } from './arenaRoutes.ts';
import { GmRefusal } from './refusal.ts';

// The arena editor's AI helpers (docs/CO-GM.md, chunk 2b). Each one runs the pipeline a generated map already uses —
// the arena terrain an open-world fight gets, the dungeon prop passes, the prop art — so it improves with them, and
// each lands through the editor's own checks. Behind the GM's switches: Scenes for the map, Props for art.

const MAX_BRIEF = 1000;
const MAX_PROP_SIDE = 10;

function needs(cid: string, feature: AiFeature, area: AiArea): void {
  if (!aiOnFor(cid, feature, area)) throw new GmRefusal(aiOffMessage(area));
}

function briefOf(brief: unknown): string {
  if (typeof brief !== 'string' || !brief.trim() || brief.length > MAX_BRIEF) throw new GmRefusal(`Describe it in up to ${MAX_BRIEF} characters`);
  return brief.trim();
}

/** The model's reply as an object, or nothing (fenced or chatty replies included). */
function jsonOf(raw: string): Record<string, unknown> | null {
  const body = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  try { return body ? JSON.parse(body) as Record<string, unknown> : null; } catch { return null; }
}

/** The arena-from-a-brief call (feature arenaBrief): stable text first, the GM's own words last. `genreBlock` is the
 * game's already-drawn floors (buildGenreTileBlock), for reuse. */
export function arenaBriefPrompt(brief: string, width: number, height: number, genreBlock: string): string {
  return `You are laying out a battle map for a tabletop roleplaying game from the Game Master's description of the place. Return ONLY valid JSON:
{
  "name": "string — a short name for this place, 2-4 words",
${arenaTerrainFields("the GM's description", "the GM's description")}
}
${genreBlock}
Read only the description below for what the place is. Do not add creatures; the map is the place alone.

The map is ${width} by ${height} squares of 5 ft.
The GM's description: ${brief}`;
}

/** The reply's name and ground, or null when it gave no usable ground. */
export function readArenaBrief(raw: string): { name?: string; terrain: ArenaTerrain } | null {
  const reply = jsonOf(raw);
  const terrain = normalizeArenaTerrain(reply);
  if (!terrain) return null;
  const name = typeof reply?.name === 'string' && reply.name.trim() ? reply.name.trim().slice(0, 80) : undefined;
  return { terrain, ...(name ? { name } : {}) };
}

/** A new library arena from the GM's description: the ground and light read from it, floored wall to wall, then
 * furnished by the dungeon prop passes. Saved, and returned for the editor. */
export async function buildArena(cid: string, brief: unknown, width: unknown, height: unknown): Promise<Dungeon> {
  needs(cid, 'arenaBrief', 'scenes');
  const text = briefOf(brief);
  checkArenaSize(width, height);
  const genre = (await getWorldMeta(cid))?.genre;
  const config = await getConfig();
  const adapter = getFeatureProviderOr(config, 'arenaBrief', getFeatureProvider(config, 'dungeonGeneration', 'scenes'));
  const prompt = arenaBriefPrompt(text, width, height as number, await buildGenreTileBlock(genre));
  const read = readArenaBrief(await withUsageTags({ campaign: cid }, () => adapter.complete(prompt)));
  if (!read) throw new GmRefusal('The AI gave no ground to build on. Try again, or say what the floor is');
  const { terrain } = read;
  const name = read.name ?? text.slice(0, 40);

  const arena = blankArena(name, width, height);
  const tiles = arena.layers![0]!.tiles;
  for (let gy = 0; gy < arena.height; gy++) for (let gx = 0; gx < arena.width; gx++) tiles[tileKey(gx, gy)] = { theme: '', material: terrain.material.key };
  compileArena(arena); // floor everywhere: the one room covering it is what the terrain and props fill
  await withUsageTags({ campaign: cid }, async () => {
    await applyArenaTerrain(arena, terrain, config, genre);
    await furnishArena(arena, terrain, 0, config, adapter, 'scenes', genre);
  });
  for (const e of arena.entities) e.layerId ??= BASE_LAYER;
  compileArena(arena);
  await saveLibraryArena(cid, arena);
  return arena;
}

/** Furnishes a map (live or library) from the GM's description, keeping clear of everyone standing on it, as one
 * edit: refused whole if it can't be placed.
 * shortcut: furnishes the map's first room only — fine for arenas (one room); a generated dungeon's other rooms need
 * the room picked once the GM asks to dress one. */
export async function dressMap(cid: string, mapId: unknown, brief: unknown, toGm: (arena: Dungeon) => void): Promise<void> {
  needs(cid, 'propSelection', 'scenes');
  const text = briefOf(brief);
  const map = typeof mapId === 'string' ? (dungeonById(cid, mapId) ?? await readLibraryArena(cid, mapId)) : null;
  if (!map) throw new GmRefusal('No such map');
  const scratch = structuredClone(map);
  // Stand-ins on every token's cell, so the layout counts them as taken. Never kept.
  scratch.entities.push(...Object.values(scratch.positions ?? {}).map((p, i): DungeonEntity => ({
    id: `token-${i}`, type: 'object', name: `token-${i}`, discovered: false, x: p.gx, y: p.gy, width: 1, height: 1,
  })));
  const before = new Set(scratch.entities.map(e => e.id));
  const material = scratch.rooms[0]?.material ?? '';
  const terrain: ArenaTerrain = { theme: scratch.theme ?? scratch.tilesetSlug ?? '', material: { key: material, description: material, category: 'stone' }, description: text };
  const genre = (await getWorldMeta(cid))?.genre;
  const config = await getConfig();
  await withUsageTags({ campaign: cid }, () => furnishArena(scratch, terrain, 0, config, getFeatureProvider(config, 'propSelection', 'scenes'), 'scenes', genre));
  const added = scratch.entities.filter(e => !before.has(e.id));
  if (!added.length) throw new GmRefusal('The AI found nothing to add');
  await editArena(cid, map.id, added.map(entity => ({ op: 'place', entity })), toGm);
}

/** Draws a new prop into the game's setting (or finds it already drawn), for the palette. */
export async function drawProp(cid: string, spec: { noun?: unknown; description?: unknown; category?: unknown; width?: unknown; height?: unknown }): Promise<GmPaletteProp> {
  needs(cid, 'propImages', 'propArt');
  const noun = typeof spec.noun === 'string' ? slugifyTheme(spec.noun) : '';
  if (!noun || noun.length > 60) throw new GmRefusal('Name the prop in a few words');
  const description = briefOf(spec.description);
  if (!PROP_CATEGORIES.includes(spec.category as PropCategory)) throw new GmRefusal('Pick what kind of prop it is');
  const category = spec.category as PropCategory;
  const side = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PROP_SIDE;
  if (!side(spec.width) || !side(spec.height)) throw new GmRefusal(`A prop is 1 to ${MAX_PROP_SIDE} cells a side`);
  const genre = (await getWorldMeta(cid))?.genre;
  if (!genre) throw new GmRefusal('This game has no setting to draw props for');
  const config = await getConfig();
  await withUsageTags({ campaign: cid }, () => generatePropSprites([{ noun, category, description, sizeXY: [spec.width as number, spec.height as number] }], config, genre));
  const entry = (await readPropBucket(genre))[category]?.[noun];
  if (!entry) throw new GmRefusal('No art came of it. Is an image model set up for props?');
  return paletteEntry(genre, category, noun, entry);
}
