import { calcAC, capSize, cleanTemperament, CREATURE_TYPES, DUNGEON_MAX_SIZE, DUNGEON_SIZES, PICKABLE_ROLES, MATERIAL_CATEGORIES, ROOM_EXPOSURES, normalizeCreatureSize, normalizeCreatureType, slugifyTheme } from 'shared';
import type { ChatPayload, CreatureConcept, Character, EnemyStatBlock, EnemyRole, NemesisRecord, DungeonMaterialSpec, MaterialCategory, CampaignGenre, RoomExposure } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { buildGenreTileBlock } from '../dungeon/genreTiles.ts';
import { logError } from '../logger.ts';
import { renderRoleTemplatesForPrompt } from '../combat/ai/roleTemplates.ts';
import { FALLBACK_STATS, resolveCreatures } from '../dungeon/creatureResolve.ts';
import { DEFAULT_ENEMY_SIDE, sideText } from './imagePrompts.ts';

// Unlike creatureType, an unrecognized/missing role stays undefined rather than defaulting —
// Creature treats "no role" as Infantry (see tacticsForRole).
function normalizeRole(r: unknown): EnemyRole | undefined {
  return PICKABLE_ROLES.find(role => role === r);
}

const FALLBACK_ENEMY: EnemyStatBlock = {
  id: 'fallback-1', name: 'Brigand', ...FALLBACK_STATS,
  creatureType: 'Humanoid',
  size: 'Medium',
  role: 'Infantry',
};

/** What the encounter model writes per enemy now — a concept for the catalogue resolve step, or a
 * pointer to a returning nemesis (whose stat block is reused exactly, never through the catalogue). */
type RawEncounterEnemy = Partial<CreatureConcept> & { nemesis?: string; side?: unknown; temperament?: unknown };

function enemyId(raw: RawEncounterEnemy, i: number): string {
  return typeof raw.id === 'string' && raw.id ? raw.id : `enemy-${i + 1}`;
}

// Positional concept id for the resolve call — the model's own ids aren't trusted to be unique.
function toEncounterConcept(raw: RawEncounterEnemy, i: number): CreatureConcept {
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Enemy ${i + 1}`;
  const role = normalizeRole(raw.role);
  return {
    id: `concept-${i}`,
    name,
    creatureType: normalizeCreatureType(raw.creatureType),
    size: capSize(normalizeCreatureSize(raw.size), DUNGEON_MAX_SIZE),
    targetCr: typeof raw.targetCr === 'number' && Number.isFinite(raw.targetCr) && raw.targetCr >= 0 ? raw.targetCr : 0.25,
    appearance: typeof raw.appearance === 'string' && raw.appearance.trim() ? raw.appearance.trim() : name,
    ...(role !== undefined ? { role } : {}),
  };
}

/** The ground fields of an arena's terrain, as asked for in a prompt's JSON (parsed by normalizeArenaTerrain). `source`
 * is what the model reads the place from: the encounter call's transcript, or a GM's brief (coGm/arenaAi.ts). */
export function arenaTerrainFields(source = 'the recent transcript', lightSource = 'the transcript'): string {
  return `    "description": "string — 1-2 sentences naming what physically stands at this exact spot (furniture, vehicles, crates, trees, rubble), as a room description. The fight's scenery is furnished from this.",
    "theme": "string — a short lowercase keyword for the art style/setting of the ground the party is fighting on, e.g. gothic_horror. Match the place ${source} says they actually are.",
    "material": "string — short lowercase key (1-2 words, e.g. wood, cracked-asphalt, wet-stone) naming the floor/ground underfoot at this exact spot.",
    "materialDescription": "string — vivid visual description of that ground's appearance (colour, wear, pattern) for an image generator.",
    "materialCategory": "one of: ${MATERIAL_CATEGORIES.join('|')} — the coarse real-world material family that ground belongs to.",
    "materialReuse": "boolean — omit this. A \"material\" key copied from the already-available list below reuses its art automatically; set false only to force different art under a key on that list.",
    "exposure": "open|windowed|enclosed — how much sky this spot gets. open: under the open sky. windowed: indoors with windows or gaps to outside. enclosed: no daylight at all (underground, sealed, deep inside). The game lights open and windowed spots from the clock itself.",
    "illumination": "number 0-1 — the light here WITHOUT daylight, from what ${lightSource} says lights it. 1.0 = lamps or torches everywhere, 0.7 = well lit with some unlit spots, 0.4 = one flickering light, 0.2 = moonlight or a faint glow, 0.0 = pitch black. Match what was narrated — a place described as dark is dark."`;
}

/** The arena floor an open-world fight is played on, authored by the same call that picks the
 * enemies — it's the only model call on that path and it already has the transcript describing
 * where the party actually is. `material.reuse` follows the genre tile map's reuse contract, same
 * as a dungeon room's (see dungeon/genreTiles.ts). */
export interface ArenaTerrain {
  theme: string;
  material: DungeonMaterialSpec;
  /** What physically stands at the spot — the arena's room description, which is what the dungeon
   * prop pass (generatePropDressing) furnishes from. */
  description?: string;
  /** How much sky the spot gets — open and windowed arenas follow the clock's daylight (shared lights.ts illuminationAt). */
  exposure?: RoomExposure;
  /** 0-1 light of the spot without daylight (the dungeon manifest's `illumination` scale). Omitted = fully lit. */
  illumination?: number;
}

export async function generateEncounterEnemies(
  messages: ChatPayload[],
  characters: Character[],
  adapter: StoryProviderAdapter,
  availableNemeses: NemesisRecord[] = [],
  combatants: string[] = [],
  genre?: CampaignGenre,
): Promise<{ enemies: EnemyStatBlock[]; terrain?: ArenaTerrain }> {
  const partyLines = characters.length
    ? characters.map(c => `- ${c.name}, level ${c.level ?? 1} ${c.class} (${c.species}), AC ${calcAC(c)}, HP ${c.currentHp ?? c.maxHp ?? '?'}/${c.maxHp ?? '?'}, equipped: ${(c.inventory ?? []).map(i => i.name).join(', ') || 'basic gear'}`).join('\n')
    : '- Unknown adventurers (assume level 1–2)';

  const transcript = messages.slice(-10).map(m => `[${m.senderName}]: ${m.text}`).join('\n');

  const nemesisBlock = availableNemeses.length
    ? `\nReturning nemeses available for this encounter (recurring enemies the party has met before):\n${availableNemeses.map(n => `- ${n.name}`).join('\n')}\nIf narratively fitting given the recent transcript, you may include one of these as one of the enemies — write that entry as just { "id": "...", "nemesis": "<exact name above>" }; its own stat block is reused as-is. Do not force it if there's no good reason for them to appear.\n`
    : '';

  const combatantBlock = combatants.length
    ? `\nThe narrative DM has already established these exact combatants in the scene: ${combatants.join(', ')}.\nGenerate one enemy per entry listed, matching what it describes (species, role, apparent equipment) — do not invent additional or different creatures, and do not drop any entry.\nException: if an entry is a named creature that matches one of the returning nemeses listed below, write it as that nemesis entry instead.\n`
    : '';

  const genreBlock = await buildGenreTileBlock(genre);

  const systemPrompt = `You are a D&D 5e DM generating a combat encounter. Return ONLY valid JSON:
{
  "enemies": [
    {
      "id": "enemy-1",
      "name": "string — this enemy's own name, flavoured to the scene (e.g. 'Mechanic Zombie'). No stat numbers — they are written in a later step.",
      "creatureType": "one of: ${CREATURE_TYPES.join('|')} — the D&D creature type as printed (an undead dragon is Undead)",
      "size": "one of: ${DUNGEON_SIZES.join('|')} — the D&D size as printed on its stat block",
      "targetCr": "number — the CR this enemy should be, scaled to the party below (e.g. 0.25)",
      "appearance": "string — 1-2 sentence physical description (build, coloring, notable features, worn/carried gear). No narrative framing — this feeds an image generator. Keep it non-graphic: no blood, gore, open wounds, exposed organs/bone/muscle or severed parts — convey menace through build, posture, colouring, clothing and expression.",
      "role": "one of: ${PICKABLE_ROLES.join('|')}",
      "side": "string — who this enemy fights for, a short name (e.g. The Ashcult). Enemies that cooperate use the EXACT same name; rivals that would also attack each other (two factions, predator and prey) use different ones. Most fights are one side.",
      "temperament": { "bargaining": 0-1, "bravery": 0-1, "faith": 0-1, "greed": 0-1, "pride": 0-1, "suspicion": 0-1 } — how it can be talked out of a fight. bargaining: will it deal at all (0 = mindless, a beast in a frenzy, or a thrall bound to its master — it can never be talked down). bravery: holds against threats and losses (low = breaks and runs). faith: devotion to its master or cause (a thrall is 1). greed: swayed by payment. pride: takes threats and insults badly. suspicion: sees through lies.
    }
  ],
  "terrain": {
${arenaTerrainFields()}
  }
}
${nemesisBlock}${combatantBlock}${genreBlock}
"terrain" describes where this fight is physically happening — read the recent transcript and use the actual location (a tavern floor, a forest track, a rain-slick street), not a generic dungeon. Always return it.
Rules: 1-3 enemies, MEDIUM difficulty scaled to the party's ACTUAL current state below — real level, AC, and current HP, not an assumed standard 4-person party. A party of one gets a correspondingly lighter encounter than a party of four; a party already down HP from a prior fight gets a lighter encounter than a party at full HP. Use official 5e monsters as reference for what fits, and pick each targetCr to fit the party size and state given.${combatants.length ? '' : ' Base the enemies on whoever/whatever is described as hostile in the recent transcript below — do not introduce a creature type unconnected to what has already been narrated.'}

Every enemy needs a role — pick whichever fits what's actually being narrated, and vary roles across a multi-enemy group rather than giving them all the same one:
${renderRoleTemplatesForPrompt()}

Return ONLY valid JSON, no markdown fences, no explanation.`;

  try {
    const raw = await adapter.complete(`${systemPrompt}\n\nParty:\n${partyLines}\n\nRecent events:\n${transcript}`);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { enemies?: RawEncounterEnemy[]; terrain?: Record<string, unknown> };
    const raws = parsed.enemies ?? [];
    const terrain = normalizeArenaTerrain(parsed.terrain);
    if (!raws.length) return { enemies: [FALLBACK_ENEMY], ...(terrain ? { terrain } : {}) };

    // Nemeses bypass the catalogue — they're the one enemy meant to look and fight like itself.
    const nemesisFor = (raw: RawEncounterEnemy) => availableNemeses.find(n => n.name === raw.nemesis || n.name === raw.name);
    const concepts = raws.map((raw, i) => ({ raw, i })).filter(({ raw }) => !nemesisFor(raw)).map(({ raw, i }) => toEncounterConcept(raw, i));
    const resolved = new Map((await resolveCreatures(concepts, genre, partyLines, adapter)).map(b => [b.id, b]));
    const enemies = raws.map((raw, i): EnemyStatBlock => {
      const nemesis = nemesisFor(raw);
      // Its stored block already points at its own campaign-local portrait (set in effects.ts).
      const side = sideText(raw.side) ?? DEFAULT_ENEMY_SIDE.name;
      const temperament = cleanTemperament(raw.temperament);
      const mind = { side, ...(temperament ? { temperament } : {}) };
      if (nemesis) return { ...nemesis.statBlock, id: enemyId(raw, i), ...mind };
      return { ...resolved.get(`concept-${i}`)!, id: enemyId(raw, i), ...mind }; // every non-nemesis raw became concept-${i}, and resolveCreatures answers every concept
    });
    return { enemies, ...(terrain ? { terrain } : {}) };
  } catch (err) {
    logError('session-processor/imagePrompts:generateEncounterEnemies', err);
    return { enemies: [FALLBACK_ENEMY] };
  }
}

// Same conservative parsing the dungeon manifest uses: a terrain block missing the two fields that
// actually drive art (theme + material key) is dropped entirely rather than half-applied, leaving
// the arena exactly as it renders today. An unrecognised category falls back to 'stone'.
export function normalizeArenaTerrain(raw: unknown): ArenaTerrain | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  const theme = typeof t.theme === 'string' ? t.theme.trim().toLowerCase() : '';
  const key = typeof t.material === 'string' ? slugifyTheme(t.material) : '';
  if (!theme || !key) return undefined;
  const description = typeof t.materialDescription === 'string' && t.materialDescription.trim() ? t.materialDescription.trim() : key;
  const category = MATERIAL_CATEGORIES.includes(t.materialCategory as MaterialCategory) ? (t.materialCategory as MaterialCategory) : 'stone';
  const place = typeof t.description === 'string' && t.description.trim() ? t.description.trim() : '';
  const exposure = ROOM_EXPOSURES.includes(t.exposure as RoomExposure) ? (t.exposure as RoomExposure) : undefined;
  const illumination = typeof t.illumination === 'number' && Number.isFinite(t.illumination) ? Math.min(1, Math.max(0, t.illumination)) : undefined;
  return {
    theme, material: { key, description, category, ...(t.materialReuse === false ? { reuse: false } : {}) },
    ...(place ? { description: place } : {}), ...(exposure ? { exposure } : {}), ...(illumination !== undefined ? { illumination } : {}),
  };
}
