import { randomUUID } from 'crypto';
import { calcAC, capSize, cleanTemperament, CREATURE_TYPES, DUNGEON_MAX_SIZE, DUNGEON_SIZES, PICKABLE_ROLES, MATERIAL_CATEGORIES, PROP_ART_ORIENTATION, normalizeCreatureSize, normalizeCreatureType, slugifyTheme } from 'shared';
import type { ChatPayload, CreatureConcept, Character, EnemyStatBlock, EnemyRole, AttackResult, SpellAttackResult, SpellSaveResult, WorldState, WorldActor, Goal, NemesisRecord, DungeonMaterialSpec, MaterialCategory, CampaignGenre, AbilityKey } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { buildGenreTileBlock } from '../dungeon/genreTiles.ts';
import { looksLines } from '../prompts.ts';
import { spotlightOf } from '@/dungeon/narrateEvents.ts';
import { logError } from '../logger.ts';
import { writeGoals } from '../storage.ts';
import { renderRoleTemplatesForPrompt } from '../combat/ai/roleTemplates.ts';
import { FALLBACK_STATS, resolveCreatures } from '../dungeon/creatureResolve.ts';
import { partsFor } from '../combat/bodyParts.ts';
import { planningStream } from '../planningProgress.ts';
import { PLAYERS_TEAM_ID } from '../domain/encounter.ts';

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
    "description": "string — 1-2 sentences naming what physically stands at this exact spot (furniture, vehicles, crates, trees, rubble), as a room description. The fight's scenery is furnished from this.",
    "theme": "string — a short lowercase keyword for the art style/setting of the ground the party is fighting on, e.g. gothic_horror. Match the place the recent transcript says they actually are.",
    "material": "string — short lowercase key (1-2 words, e.g. wood, cracked-asphalt, wet-stone) naming the floor/ground underfoot at this exact spot.",
    "materialDescription": "string — vivid visual description of that ground's appearance (colour, wear, pattern) for an image generator.",
    "materialCategory": "one of: ${MATERIAL_CATEGORIES.join('|')} — the coarse real-world material family that ground belongs to.",
    "materialReuse": "boolean — omit this. A \"material\" key copied from the already-available list below reuses its art automatically; set false only to force different art under a key on that list."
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
function normalizeArenaTerrain(raw: unknown): ArenaTerrain | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  const theme = typeof t.theme === 'string' ? t.theme.trim().toLowerCase() : '';
  const key = typeof t.material === 'string' ? slugifyTheme(t.material) : '';
  if (!theme || !key) return undefined;
  const description = typeof t.materialDescription === 'string' && t.materialDescription.trim() ? t.materialDescription.trim() : key;
  const category = MATERIAL_CATEGORIES.includes(t.materialCategory as MaterialCategory) ? (t.materialCategory as MaterialCategory) : 'stone';
  const place = typeof t.description === 'string' && t.description.trim() ? t.description.trim() : '';
  return { theme, material: { key, description, category, ...(t.materialReuse === false ? { reuse: false } : {}) }, ...(place ? { description: place } : {}) };
}

function flattenMessages(messages: { role: string; content: string }[]): string {
  return messages.map(m => m.content).join('\n\n');
}

/** `planning` streams the call and shows it live (Planning VDM work); without it, a plain completion. */
async function llmJson<T>(
  messages: { role: string; content: string }[], adapter: StoryProviderAdapter,
  planning?: { slug: string; kind: string; label: string },
): Promise<T | null> {
  try {
    const prompt = `${flattenMessages(messages)}\n\nReturn ONLY valid JSON, no markdown fences, no explanation.`;
    const raw = planning ? await planningStream(planning.slug, planning.kind, planning.label, adapter, prompt) : await adapter.complete(prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    return JSON.parse(cleaned) as T;
  } catch (err) { logError('session-processor/imagePrompts:llmJson', err); return null; }
}

async function llmText(messages: { role: string; content: string }[], adapter: StoryProviderAdapter): Promise<string | null> {
  try {
    const raw = await adapter.complete(flattenMessages(messages));
    return raw.trim() || null;
  } catch (err) { logError('session-processor/imagePrompts:llmText', err); return null; }
}

// improvisedAction: the player's own words for a freeform attack (e.g. chat.ts's
// "improvised action" stub weapon carries no real prop, so the flavour LLM would otherwise
// invent one out of thin air — grounding it in what was actually typed stops it hallucinating
// gear the character doesn't own, like a bottle when their weapon is a dagger).
/** What a broken part looks like as it goes — the same effects the engine applies (combat/bodyParts.ts PART_KIND_RULES). */
function breakShown(part: string): string {
  const p = part.toLowerCase();
  if (/leg/.test(p)) return 'the leg gives way under it, dropping it to a knee for a moment, and it moves slower from now on';
  if (/arm|hand|claw/.test(p)) return 'the limb hangs useless, its grip failing — whatever it wielded with it is lost';
  if (/head|skull|face/.test(p)) return 'its head snaps back and it reels, its every strike less sure';
  if (/wing/.test(p)) return 'the wing crumples, and it can no longer fly as it did';
  if (/tail/.test(p)) return 'the tail goes limp behind it';
  return 'that part of it is wrecked and useless';
}

export async function generateCombatFlavour(result: AttackResult | SpellAttackResult, adapter: StoryProviderAdapter, improvisedAction?: string): Promise<string | null> {
  const actionName = 'weaponName' in result ? result.weaponName : result.spellName;
  const outcome = result.hit
    ? `HIT for ${result.damage} ${result.damageFormula ? `(${result.damageFormula})` : ''} damage.${result.targetDead ? ' Target is slain.' : result.partBroken ? ` The blow BREAKS its ${result.partBroken} — ${breakShown(result.partBroken)}. Tell the break (a CRACK, the limb giving way), not a plain hit.` : ''}`
    : `MISS — the blow fails to land (rolled ${result.total} vs AC ${result.ac}).`;
  const actionLine = improvisedAction
    ? `${result.attackerName} attacks ${result.targetName}, described as: "${improvisedAction}". Base the narration on exactly what's described — do not invent a different weapon or prop.`
    : `${result.attackerName} attacks ${result.targetName}${result.targetPart ? `'s ${result.targetPart}` : ''} with their ${actionName}.`;

  return llmText([
    {
      role: 'system',
      content: 'You are a punchy D&D combat narrator. Write ONE short sentence (max 15 words) describing the action — up to two (max 30 words) when a blow breaks part of the target. Style: visceral action verbs and impact sound effects — "looses an arrow, SMACK into the goblin\'s shoulder" — not flowery metaphor. No purple prose: no similes, no "light fading from eyes", no poetic mortality language, no internal feelings. Unless the target is slain, do NOT imply they are dying, fatally wounded, or near death — a hit is a hit, not a death scene. Nor the other way: never say it stays up, keeps fighting or survives — that it isn\'t slain goes without saying, so end on the blow. Never mention dice, numbers, or HP. Never use a gendered pronoun (he/him/she/her) for a character — use their name instead.',
    },
    {
      role: 'user',
      content: `${actionLine} ${outcome}`,
    },
  ], adapter);
}

// Fired once, right after the last enemy drops — deliberately its own narrow prompt rather than
// routing through the general dungeon/world narrator (getDungeonNarrationResponse), which sees
// the full chat history and open-ended DM instructions and tends to recap the whole fight instead
// of just landing this one short beat.
/** A room the party fought their way into, never told: the aftermath takes in the room too (dungeon/runtime.ts
 * `takeFightRoom`) — one message, not the aftermath and then "You step into…" for a room they came in fighting. */
export type AftermathRoom = { name: string; brief?: string; told: string[]; details: string[]; spotlight: string[]; creatures: string[]; things: string[]; firstEntry: boolean };

export async function generateCombatAftermath(defeatedNames: string[], adapter: StoryProviderAdapter, room?: AftermathRoom, where?: string): Promise<string | null> {
  const lit = room && spotlightOf(room.spotlight, room.details, room.creatures);
  const roomPart = room && lit ? `

The party fought their way into this room and only now, with the fight over, take it in. After the fall, turn to the room in ${room.firstEntry ? '2-3' : '1-2'} more short sentences, rendered the way a scene is lit: the spotlight gets the detail, everything else only enough to place it. Clear beats clever. They came in fighting: never write that they step, walk or enter in.
Room: ${room.name}
${room.brief ? `Fill — where they are (background only — ${room.firstEntry ? 'one short clause in your own words that says what kind of place this is; never its wording, never a list of what it holds' : 'never quote it'}; the defeated are dead, whatever it says they were doing): ${room.brief}\n` : ''}${room.told.length ? `Already told — do not mention again: ${room.told.join('; ')}\n` : ''}${lit.spot.length ? `Spotlight — where their eyes go now; give it the most detail${lit.hasWho ? ', showing (never stating) the stance of each, plainly where they are' : ''}: ${lit.spot.join('; ')}\n` : ''}${lit.others.length ? `Also here — name each plainly where they are, showing (never stating) their stance: ${lit.others.join('; ')}\n` : ''}${lit.rest.length ? room.firstEntry ? `Edge — atmosphere: pick the one detail that best gives the room its mood and leave the rest out: ${lit.rest.join('; ')}\n` : `Details to get across — every one: ${lit.rest.join('; ')}\n` : ''}${room.things.length ? `Practicals — things here a player could use or search. Name each plainly where it stands, a few words, never spotlit — never what is or could be in it: ${room.things.join('; ')}\n` : ''}Use nothing beyond what is listed above. Never invent a person, creature, event, sound or clue.` : '';
  const text = await llmText([
    {
      role: 'system',
      content: 'You are narrating the immediate aftermath of a combat encounter that just ended in the party\'s total victory, in a tabletop RPG. Write 2-4 sentences covering ONLY the beat right after the last blow lands: the enemy falling, the immediate physical/sensory aftermath (sound, smell, the sudden quiet). End on the scene itself — never ask the players what they do, in any phrasing ("What do you do?", "What now?", ...). Do NOT recap the fight blow-by-blow, do NOT restate earlier narration, do NOT list every enemy killed, do NOT introduce new plot hooks or NPCs. This is a short beat, not a scene.',
    },
    {
      role: 'user',
      content: `Defeated: ${defeatedNames.join(', ')}.${where ? `\nWhere: ${where} — the sounds and smells belong to this place; never call it something it isn't.` : ''}${roomPart}`,
    },
  ], adapter);
  // The prompt forbids it, but a closing "What do you do?" still slips through — cut it.
  return text?.replace(/\s*[^.!?]*\bwhat\b[^.!?]*\b(you|we)\b[^.!?]*\?\s*$/i, '').trim() || null;
}

export async function generateSpellSaveFlavour(result: SpellSaveResult, adapter: StoryProviderAdapter): Promise<string | null> {
  const outcomeLines = result.outcomes.map(o => {
    // A failed save with no immediate damage (e.g. Tasha's Caustic Brew — no on-cast damage,
    // just a lingering effect that ticks next turn) still needs to read as a failure, not a
    // no-op — 'is affected' was vague enough that narration sometimes came out sounding like
    // everyone saved.
    const fate = o.targetDead ? 'is slain' : o.saved ? 'resists the effect' : o.damage != null ? `takes ${o.damage} damage` : 'fails to resist and is affected';
    return `${o.targetName} ${fate}`;
  }).join('; ');

  return llmText([
    {
      role: 'system',
      content: 'You are a punchy D&D combat narrator. Write ONE short sentence (max 20 words) describing a spell taking effect on its target(s). Style: visceral action verbs and impact — not flowery metaphor. No purple prose: no similes, no "light fading from eyes", no poetic mortality language, no internal feelings. Unless a target is slain, do NOT imply they are dying, fatally wounded, or near death. Never mention dice, numbers, DCs, or HP. Never use a gendered pronoun (he/him/she/her) for a character — use their name instead.',
    },
    {
      role: 'user',
      content: `${result.casterName} casts ${result.spellName}. ${outcomeLines}.`,
    },
  ], adapter);
}

export interface ImprovisedActionResult {
  type: 'strike' | 'attack' | 'use_item' | 'aoe_damage' | 'question' | 'parley';
  /** strike / attack: the listed part of the target aimed at ("right arm"); absent or "body" = the body. */
  part?: string;
  /** strike only: the player's own equipped weapon, or one of their attack spells (spellName). */
  with?: 'weapon' | 'spell';
  /** attack only: the stunt is meant to stop what its target is readying (combat/battlefield.ts) — a hit stops it. */
  interrupts?: boolean;
  spellName?: string;
  answer: string;
  /** parley only (see combat/parley.ts) — the game sums the DC; the model only reads the attempt. */
  approach?: string;
  ask?: string;
  side?: string;
  levers?: string[];
  quality?: number;
  yieldLine?: string;
  refuseLine?: string;
  dc?: number;
  stat?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  damageFormula?: string;
  damageType?: string;
  targetId?: string;
  itemId?: string;
  radiusFt?: number;
  originObjectId?: string;
  originGx?: number;
  originGy?: number;
  saveAbility?: AbilityKey;
}

export async function resolveImprovisedAction(
  context: {
    playerName: string; playerClass: string; message: string; enemies: EnemyStatBlock[]; recentChat: string;
    inventory: { id: string; name: string; quantity: number }[];
    knownSpells: string[];
    objects: { id: string; name: string }[];
    roomBounds?: { x: number; y: number; width: number; height: number };
    /** Bosses' readied battlefield actions, by enemy id — what an interrupting stunt would be aimed at. */
    readying?: Record<string, { name: string; telegraph: string }>;
  },
  adapter: StoryProviderAdapter,
): Promise<ImprovisedActionResult | null> {
  const partList = (e: EnemyStatBlock) => partsFor(e).map(p => `${p.name}${p.holds.length ? ` [carries ${p.holds.join(', ')}]` : ''}`).join(', ');
  const readyingLine = (e: EnemyStatBlock) => { const r = context.readying?.[e.id]; return r ? `; READYING ${r.name}: "${r.telegraph}"` : ''; };
  const enemyList = context.enemies.map(e => `${e.name} (id: ${e.id}, ${e.size}, HP: ${e.hp}, AC: ${e.ac}${e.side ? `, side: ${e.side}` : ''}; parts: body${partsFor(e).length ? `, ${partList(e)}` : ''}${readyingLine(e)})`).join('; ');
  const inventoryList = context.inventory.map(i => `${i.name} (id: ${i.id}, qty: ${i.quantity})`).join(', ') || 'none';
  const knownSpellsList = context.knownSpells.join(', ') || 'none';
  const objectList = context.objects.map(o => `${o.name} (id: ${o.id})`).join(', ') || 'none';
  const roomBoundsLine = context.roomBounds
    ? `Room grid bounds (only relevant if targeting something NOT in the Objects list): x ${context.roomBounds.x}-${context.roomBounds.x + context.roomBounds.width}, y ${context.roomBounds.y}-${context.roomBounds.y + context.roomBounds.height}`
    : '';

  return llmJson<ImprovisedActionResult>([
    {
      role: 'system',
      content: `You are a D&D 5e DM running a live combat encounter. A player says something during their turn.
Determine if it is: (S) a strike — an ordinary attack on a listed enemy with the player's own weapon or one of their attack spells, at its body or at one of its listed parts ("I swing my sword at the goblin's sword arm", "I shoot the dragon's wing", "I fire bolt its eye stalk", "I hit the orc"), (A) an improvised attack on a creature by unusual means — the environment, a thrown object, a stunt ("I kick the brazier onto him", "I throw my chair at it"), (B) using/consuming an item from their inventory, (C) an area-of-effect action against a location or object (igniting something explosive, burning a structure, etc.), (D) a question or statement requiring a DM response, or (E) a parley — words meant to end the fight with a side of enemies: getting them to surrender, to leave or run, or to fight beside the party against another side.

Enemies present: ${enemyList}
Inventory: ${inventoryList}
Known spells: ${knownSpellsList}
Objects in the room: ${objectList}
${roomBoundsLine}

Respond with JSON only:
{ "type": "strike"|"attack"|"use_item"|"aoe_damage"|"question"|"parley", "answer": "narrative text (always required)", "interrupts": true (attack only, when it is meant to stop a READYING action), "part": "<for strike/attack: one of the target's listed parts, or body>", "with": "weapon|spell (strike only)", "spellName": "<strike with a spell: one of Known spells>", "dc": <save/attack DC>, "stat": "str|dex|con|int|wis|cha", "damageFormula": "XdY+Z", "damageType": "bludgeoning|piercing|slashing|fire|...", "targetId": "<enemy id if attack>", "itemId": "<inventory id if use_item>", "radiusFt": <blast radius if aoe_damage>, "originObjectId": "<object id if aoe_damage targets something in Objects list>", "originGx": <grid x if aoe_damage has no matching object>, "originGy": <grid y if aoe_damage has no matching object>, "saveAbility": "str|dex|con|int|wis|cha" }

If type is "strike", give targetId and part: the listed part the player names or plainly means, whatever words they use for it — pick the closest listed part ("hind leg" or "haunch" is a back leg, "wing" is a left or right wing), never body when they aimed somewhere ("its sword arm" is the arm that wields its weapon — the right arm unless told otherwise; "the eye that turns people to stone" is the part that carries that ability), or "body" when no part is named. The game rolls the attack against the real weapon or spell, so "answer" narrates only the swing or cast beginning — never whether it hits, and give no dc or damage. A strike with a spell needs the spell in Known spells. Everything that is not the player's own weapon or spell aimed at a creature is not a strike.
If an enemy is READYING something and the player's improvised stunt is meant to stop it (sand in the dragon's eyes as it breathes, a spear wedged in its jaws, the chandelier dropped on it mid-ritual), it is type "attack" against that enemy with "interrupts": true — the game stops what it is readying if the attack lands, so judge the DC by how plausible the stunt is. Hitting it with an ordinary weapon or spell is a strike, never an interrupt.
If type is "use_item", only use an id that appears in Inventory above — never invent one. If type is "aoe_damage" and the target matches something in Objects, set originObjectId to its id and do NOT invent originGx/originGy. Only fall back to originGx/originGy (within Room grid bounds) when nothing in Objects matches. If the player names a specific spell by name (e.g. "I cast firebolt") that does NOT appear in Known spells above, this is invalid — return type "question" with an answer explaining they don't know that spell, and do not resolve any attack/damage for it. Improvised (non-spell) actions are unaffected by this check. If type is "question", only "type" and "answer" are needed. Be fair but decisive on DCs.
If type is "parley", also give: "approach": "Persuasion"|"Intimidation"|"Deception" (reasoning or an offer is Persuasion, a threat is Intimidation, a bluff is Deception); "ask": "surrender"|"flee"|"truce" (truce = fight beside the party against another side); "side": the side name (or a creature's name) it is aimed at; "levers": any of "wealth","safety","cause","threat","lie" the words pull on; "quality": -3 (insulting, senseless) to 3 (a real reason to stop, said well); "yieldLine": one line of what they say or do as they give in; "refuseLine": one hostile, defiant line as they refuse. The game decides whether it works — "answer" narrates only the words being delivered, never their effect. Taunts and battle cries that ask for nothing are not a parley: they are a "question" whose "answer" is the enemy's reaction in the story — a sneer, a cold line back, a snarl.
Every "answer" is the DM speaking inside the story: never a word about rules, terms, types or what the game made of the words.`,
    },
    { role: 'user', content: `Recent events:\n${context.recentChat}\n\n${context.playerName} (${context.playerClass}) says: "${context.message}"` },
  ], adapter);
}

// Raw LLM output shape — kept identical to the pre-Goal-framework format (a good schema for the
// model to fill in) and split into a slim WorldActor + a Goal record right after generation.
interface GeneratedWorldActor {
  id: string; name: string; type: 'bbeg' | 'faction';
  ultimateGoal: string; totalDays: number; daysElapsed: number;
  milestones: Array<{ day: number; description: string; completed: boolean }>;
  currentStatus: string; status: 'active' | 'defeated' | 'succeeded';
}
interface GeneratedWorldState { dayNumber: number; totalHoursElapsed: number; actors: GeneratedWorldActor[] }

export async function generateWorldState(slug: string, worldMd: string, factionsMd: string, adapter: StoryProviderAdapter): Promise<WorldState | null> {
  const raw = await llmJson<GeneratedWorldState>([
    {
      role: 'system',
      content: `You are creating a world state tracker for a D&D campaign. Based on the world lore and factions provided, generate a JSON object with this exact structure:
{
  "dayNumber": 1,
  "totalHoursElapsed": 0,
  "actors": [
    {
      "id": "kebab-case-id",
      "name": "Actor Name",
      "type": "bbeg",
      "ultimateGoal": "What they ultimately want to achieve",
      "totalDays": 30,
      "daysElapsed": 0,
      "milestones": [
        { "day": 7, "description": "First major step", "completed": false },
        { "day": 14, "description": "Second major step", "completed": false },
        { "day": 21, "description": "Third major step", "completed": false },
        { "day": 28, "description": "Final preparation", "completed": false }
      ],
      "currentStatus": "Present-tense description of what they are doing right now, at the start of the campaign",
      "status": "active"
    }
  ]
}
Rules:
- The BBEG gets type "bbeg" with totalDays: 30 and 4 milestones evenly spaced (days 7, 14, 21, 28)
- Each faction gets type "faction" with totalDays: 30 and 3 milestones
- milestones must be grounded in the faction's specific goals from the lore
- currentStatus is a brief (one sentence) present-tense description at campaign start
- totalDays is generous — players should have time to act
- Return valid JSON only`,
    },
    { role: 'user', content: `World lore:\n${worldMd}\n\nFactions:\n${factionsMd}` },
  ], adapter, { slug, kind: 'worldState', label: 'Villain and faction plans' });
  if (!raw) return null;

  const goals: Goal[] = [];
  const actors: WorldActor[] = raw.actors.map(a => {
    const goalId = randomUUID();
    goals.push({
      id: goalId,
      ownerType: a.type,
      ownerId: a.id,
      tier: 'long',
      description: a.ultimateGoal,
      status: a.status === 'succeeded' ? 'succeeded' : 'active',
      milestones: a.milestones.map(m => ({ id: randomUUID(), description: m.description, completed: m.completed, day: m.day })),
      totalDays: a.totalDays,
      daysElapsed: a.daysElapsed,
      createdAt: new Date().toISOString(),
    });
    return { id: a.id, name: a.name, type: a.type, goalId, currentStatus: a.currentStatus, status: a.status };
  });

  await writeGoals(slug, goals);
  return { dayNumber: raw.dayNumber, totalHoursElapsed: raw.totalHoursElapsed, actors };
}

export async function tickWorldNarrative(
  state: WorldState,
  hoursElapsed: number,
  worldMd: string,
  newlyCompleted: string[],
  adapter: StoryProviderAdapter,
  goals: Goal[],
): Promise<string | null> {
  const actorSummaries = state.actors
    .filter(a => a.status === 'active')
    .map(a => {
      const goal = goals.find(g => g.id === a.goalId);
      const nextMilestone = goal?.milestones.find(m => !m.completed);
      return `${a.name} (${a.type}): Goal — ${goal?.description ?? 'unknown'}. Currently: ${a.currentStatus}. Next milestone: ${nextMilestone?.description ?? 'none — approaching final goal'}`;
    })
    .join('\n');

  const completedLine = newlyCompleted.length
    ? `\nMilestones just reached during this rest: ${newlyCompleted.join('; ')}`
    : '';

  return llmText([
    {
      role: 'system',
      content: `You are a D&D narrator reporting what the world's antagonists and factions have been doing while the players rested. Write 2-3 ominous sentences. Be specific — name actors, reference their current goals. Make it feel like the world is moving without the players.`,
    },
    {
      role: 'user',
      content: `The players rested for ${hoursElapsed} hours (${(hoursElapsed / 24).toFixed(1)} days passed).\n\nActive actors:\n${actorSummaries}${completedLine}\n\nWorld context (brief): ${worldMd.slice(0, 400)}`,
    },
  ], adapter);
}

export interface NemesisCandidate {
  name: string;
  boundTo: string;
  detail: string;
}

export async function evaluateNemesisCandidates(
  transcript: ChatPayload[],
  roster: EnemyStatBlock[],
  statusLines: string[],
  existingNemeses: NemesisRecord[],
  characterNames: string[],
  adapter: StoryProviderAdapter,
): Promise<{ candidates: NemesisCandidate[] }> {
  if (!roster.length || !transcript.length) return { candidates: [] };

  const transcriptText = transcript.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const rosterText = roster.map(e => `${e.name} (CR ${e.cr}, HP ${e.hp}, AC ${e.ac}, attacks: ${(e.attacks ?? []).map(a => a.name).join(', ') || 'none'})`).join('\n');
  const statusText = statusLines.join('\n') || 'unknown';
  const activeNemeses = existingNemeses.filter(n => n.status === 'active');
  const existingText = activeNemeses.length
    ? activeNemeses.map(n => `${n.name} (bound to ${n.boundTo}, ${n.deathCount}/3 deaths survived)`).join('\n')
    : 'none';

  const systemPrompt = `You are analysing a just-finished D&D combat encounter to decide whether it produced a "nemesis" — a recurring enemy who can return later, escalated.

Original enemy roster for this fight:
${rosterText}

Final status (mechanically accurate — HP/alive-dead is reliable regardless of how the fight was narrated):
${statusText}

Existing active nemeses already bound to this party (a candidate matching one of these names is a RETURN, not a new creation):
${existingText}

Party members: ${characterNames.join(', ') || 'unknown'}

Full transcript of this encounter:
${transcriptText}

Most encounters should produce ZERO candidates. Do NOT propose a candidate just because an enemy survived, fled, or was hit — that describes most enemies in most fights and is not sufficient on its own.

Propose a candidate ONLY if the party's specific actions or the fight's narrative turned this one individual into someone distinct from the rest of the mob. Valid reasons include (not exhaustive):
- The party used a distinctive tactic on this one specific enemy (charmed it, dominated it, made it turn on its own allies)
- A uniquely memorable manner of near-death or death with a visible lasting consequence (burned, maimed, scarred) — this enemy can still return later if the world/campaign supports revival, resurrection, or simply wasn't fully finished off; note the visible consequence in "detail" so it can be referenced when they return
- The enemy was given a name, spoke, or had a personal exchange with a specific PC
- Disproportionate party attention or effort was spent on this one target specifically

An enemy having been hit, having fled, or merely being "one of the survivors" among several identical enemies is NOT sufficient on its own.

If the enemy doesn't have an established name, invent one that fits the scene.

boundTo should be a specific party member's name if the moment was personal to them, or "party" if it was a group confrontation.

Return ONLY valid JSON:
{
  "candidates": [
    { "name": "string", "boundTo": "string — a party member name or \\"party\\"", "detail": "string — 1-2 sentences: what made them distinct, including any visible lasting consequence" }
  ]
}
Empty array if nothing qualifies — this should be the common case.

Return ONLY valid JSON, no markdown fences, no explanation.`;

  try {
    const raw = await adapter.complete(systemPrompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { candidates?: NemesisCandidate[] };
    return { candidates: parsed.candidates ?? [] };
  } catch (err) {
    logError('session-processor/imagePrompts:evaluateNemesisCandidates', err);
    return { candidates: [] };
  }
}

// materials must already be padded to exactly 16 entries (see dungeon/tilesets.ts's padMaterials)
// — a real DungeonMaterialSpec per used slot, plus a repeated one (marked `variantOf`) for any
// slot beyond the real count, cycling round-robin through the real materials so the crop grid
// stays a fixed 4x4 regardless of how many distinct materials this dungeon's rooms actually asked
// for, while every slot still renders as a genuine (if variant) texture instead of dead space.
export function buildDynamicTilesetPrompt(theme: string, materials: (DungeonMaterialSpec & { variantOf?: number })[]): string {
  const lines = materials.map((m, i) => m.variantOf
    ? `${i + 1}. **${m.key}** — a variant of #${m.variantOf}: the same material, must merge and tile seamlessly with it, but with a bit of extra visual variety (different crack/wear/stain pattern, slight tonal shift) so it doesn't read as an exact duplicate. ${m.description}`
    : `${i + 1}. **${m.key}** — ${m.description}`);

  // Explicit grid layout as a literal table (not just a numbered list) — the model was
  // misreading numbered-list order as loose ordering rather than fixed grid position, producing
  // materials in the wrong cells. Spelling out row/column position directly removes that ambiguity.
  const gridRows: string[] = [];
  for (let r = 0; r < 4; r++) {
    const cells = materials.slice(r * 4, r * 4 + 4).map(m => m.key);
    gridRows.push(`Row ${r + 1}: ${cells.join(' | ')}`);
  }
  const gridTable = gridRows.join('\n');

  return `Generate a **2D top-down seamless texture atlas** for a dungeon crawler.

# THEME

**${theme}**

The theme must strongly influence colour palette, material condition (wear, grime, damage), detailing, and interpretation of every material — but NEVER lighting. Do not render mood, atmosphere, or ambience as darkening, shadow, or vignette anywhere in the texture. A "${theme}" surface must still be lit completely flat and neutral — the theme lives entirely in what the material looks like, never in how it's lit.

The textures should clearly feel as though they belong to the specified theme through colour and material detail alone.

# OUTPUT

Create a single texture atlas:

* **4 columns**
* **4 rows**
* **16 textures**
* Each texture is **1:1 square**
* Every texture occupies exactly the same amount of space
* Complete atlas aspect ratio: **1:1**
* Target atlas size: **1024 × 1024**
* Target texture size: **256 × 256**

No gaps or padding between textures.

# GRID LAYOUT (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST contain exactly the material named at that position. Do not reorder, shift, merge, or drop any cell.

${gridTable}

# MATERIALS (detail for each — numbers match left-to-right, top-row-down reading order of the grid above)

${lines.join('\n\n')}

Each material must be immediately recognizable while being visually interpreted through **${theme}**. A variant slot must still clearly read as the same material as the one it's a variant of.

# TEXTURE REQUIREMENTS

Every texture must be a **flat, top-down material surface** designed for use as a repeating game texture.

Each individual texture must be **seamlessly tileable on both axes**.

The left edge must naturally continue into the right edge.

The top edge must naturally continue into the bottom edge.

Treat each texture as a sample of a larger continuous surface, **not as an individual physical tile or panel** — even a plank/board/brick material must have its planks/boards/bricks running continuously through the edges of the cell into whatever's next to it, not one complete plank/board/brick centered in its own cell with a shadow around it.

Brightness must be perfectly even across the ENTIRE texture, corner to corner — the center and the edges/corners of every texture must be the exact same brightness. This is the single most important rule: even a faint darkening toward the edges (a vignette, ambient occlusion, or a drop shadow implying a separate panel) will make the atlas look like a grid of distinct tiles instead of one continuous surface once cropped and repeated — which defeats the entire purpose of this atlas.

There must be:

* NO borders
* NO bevels
* NO frames
* NO outlines
* NO gaps
* NO padding
* NO edge shadows
* NO edge highlights
* NO vignette
* NO ambient occlusion darkening the edges or corners of a texture
* NO visible square boundaries
* NO perspective
* NO directional scene lighting
* NO text or labels

Use consistent, neutral, diffuse, shadowless top-down lighting, identical in brightness everywhere in the image.

The materials should touch directly with no separators, in the exact order listed above.

# PRIORITIES

1. Perfectly even brightness corner-to-corner — no vignette, no edge/corner darkening, no per-tile shadow
2. Seamless repetition
3. Strong **${theme}** identity (through colour/material only, never lighting)
4. Correct left-to-right, top-to-bottom order as listed above
5. Square 1:1 individual textures
6. Clearly distinguishable materials
7. Cohesive art direction`;
}

export interface CreaturePortraitEntry {
  name: string;
  appearance: string;
  isBoss?: boolean;
}

// Always exactly 16 slots (4x4) — entries beyond the caller's list are padded with a blank black
// filler cell so the grid/crop math stays fixed regardless of how many creatures a given batch
// actually has (see dungeon/creaturePortraits.ts, which never sends more than 16).
export function buildCreaturePortraitPrompt(entries: CreaturePortraitEntry[]): string {
  const real = entries.slice(0, 16);
  const lines = real.map((e, i) => {
    const bossNote = e.isBoss ? ' (boss — render largest/most imposing of the set)' : '';
    return `${i + 1}. **${e.name}**${bossNote} — ${e.appearance}`;
  });
  if (real.length < 16) {
    const from = real.length + 1;
    const rangeLabel = from === 16 ? '16' : `${from}-16`;
    lines.push(`${rangeLabel}. Blank magenta square (hex approximately #FF00FF, flat and solid, no gradient) — this portrait is just blank magenta, no art, no red background. The purpose of this portrait is to keep the crop grid of the others consistent.`);
  }

  return `Generate a **2D character portrait atlas** for a dungeon crawler's enemy tokens.

# OUTPUT

Create a single portrait atlas:

* **4 columns**
* **4 rows**
* **16 portraits**
* Every cell is an **exact 1:1 square: width equals height, precisely, no exceptions** — never a rectangle, never taller than wide or wider than tall
* Every cell is exactly the same size as every other cell
* Complete atlas aspect ratio: **1:1**
* Atlas size: **1024 × 1024** — an exact square, so 1024 ÷ 4 = 256 in both directions
* Individual cell size: **256 × 256**, exactly — equal width and height

# GRID LINES

Draw a thin, solid, flat black line, about 4% of one cell's width thick, running along every *interior* boundary between cells — both the vertical lines between columns and the horizontal lines between rows, forming a literal 4×4 grid of exact squares over the whole atlas. Center the line exactly on the boundary, half its thickness in each of the two cells it separates. Every cell enclosed by these lines must measure exactly 256 × 256 — identical width and height, on a perfectly even 4×4 spacing with no cell larger or smaller than another. This grid is a cropping guide and will be cut out afterward — it is not part of the final art.

Do **not** draw this line, or any line, along the four outer edges of the atlas (the very top, bottom, left, and right of the whole 1024×1024 image). There is a line between cell 1 and cell 2, but no line above cell 1, below cell 13, left of cell 1, or right of cell 4/8/12/16 — those four sides of the atlas are the plain background, uninterrupted, right up to the image's own edge. Only the 3 internal vertical lines and 3 internal horizontal lines exist.

Every portrait's artwork — its full extent on all sides, including hair, horns, raised weapons, or tall headwear — must stay entirely on its own side of these lines. Treat each grid line as a hard wall: no part of a portrait may touch, cross, or be drawn over it.

# BACKGROUND

Every single portrait must sit on the exact same **flat, solid, saturated red background** (hex approximately #E01414, no gradient, no texture, no vignette, no shadow falloff) — identical red value in all 16 cells, edge to edge, so each portrait can be cleanly key-cropped later.

# CREATURES (in order — left to right, top row, then each row down)

${lines.join('\n\n')}

# PORTRAIT REQUIREMENTS

Each portrait is a **bust/head-and-shoulders framing**, front-facing or three-quarter view, centered in its cell.

Every portrait, regardless of the creature's natural size or proportions, must be scaled down as needed so its full extent — including hair, horns, raised weapons, or tall headwear — fits entirely inside its own single square cell, centered, with a small margin on every side. Never enlarge a bust to the point where any part touches or crosses into a neighboring cell.

No environment, no scenery, no props beyond what's held/worn by the creature itself.

# CONTENT GUIDELINES

These are stylized token portraits for a fantasy tabletop role-playing game — illustrated game art, never photorealistic. Every portrait must be suitable for a general audience:

* Convey menace through silhouette, posture, expression, colour, lighting and costume — never through graphic injury
* NO blood, gore, open wounds, exposed organs, exposed bone or muscle, severed body parts, or mutilation — undead and monsters read as pale, withered, discoloured, ragged or unnatural instead
* NO violence being carried out — weapons may be held, never striking, and no victims
* NO nudity — every humanoid figure is clothed, armoured or covered
* If a description below includes anything graphic, depict a toned-down version of it that fits these rules

Consistent lighting direction and art style across all 16 — same rendering technique, same level of detail, same color saturation — so they read as one cohesive set, not 16 unrelated images.

There must be:

* NO frame, border, or line of any kind around the outer edge of the atlas — the grid lines exist ONLY between cells, never along the top, bottom, left, or right edge of the whole image
* NO text or labels
* NO numbering
* NO part of any portrait extending past its own cell's grid line into a neighboring cell — shrink the portrait to fit instead

# PRIORITIES

1. Every cell is an exact 1:1 square, all 16 the same size, laid out on an even 4×4 grid
2. The thin black grid line is present and unbroken on every cell boundary
3. Instantly readable creature silhouette/identity at small size
4. Every portrait fits entirely within its own grid-lined cell with margin on all sides — no overflow into neighboring cells
5. Exact same flat red background in every cell
6. Consistent art style and lighting across all 16 portraits
7. Correct left-to-right, top-to-bottom order as listed above`;
}

export interface PropSpriteEntry {
  name: string;
  description: string;
  /** Footprint in grid cells, [x, y]. Present on the real generation path (authored per prop type by
   * the dressing call); absent on the admin prompt-test flow, which has only names. Used only to
   * tell the model which way round the object is — the map applies the actual size itself. */
  sizeXY?: [number, number];
}

// The shape clause for one entry. The map fits each sprite's VISIBLE CONTENT inside its sizeXY
// footprint at the content's own aspect ratio, never stretching it (client canvas/spriteBounds.ts).
// So the drawn shape is the rendered shape: an object drawn squarer than its footprint just fills
// less of it. Asking for the footprint's shape is what makes it fill the footprint. Stated in grid
// cells rather than as a precise ratio — a 20:1 request came back ~3:1, models pull toward square.
function shapeClause(entry: PropSpriteEntry): string {
  if (!entry.sizeXY) return '';
  const [x, y] = entry.sizeXY;
  const shape = x === y ? 'roughly square' : x > y ? 'wider than it is deep' : 'longer than it is wide';
  return ` It is ${shape} — ${x} by ${y} on the map grid — so draw it at that shape, as large as fits in its cell: a 1 by 3 object is long and narrow, a 2 by 2 is square.`;
}

// Always exactly 36 slots (6x6) — the grid the prop atlas pipeline uses (see dungeon/props.ts),
// padded with a blank filler cell so crop math stays fixed regardless of batch size, same pattern
// as buildCreaturePortraitPrompt. Real transparent background (API background:'transparent'), no chroma key —
// (gpt-image-2 rejects the provider's `background: 'transparent'` param).
export function buildPropSpritePrompt(entries: PropSpriteEntry[], atlasSize: number): string {
  const real = entries.slice(0, 36);
  const lines = real.map((e, i) => `${i + 1}. **${e.name}** — ${e.description}${shapeClause(e)}`);
  if (real.length < 36) {
    const from = real.length + 1;
    const rangeLabel = from === 36 ? '36' : `${from}-36`;
    lines.push(`${rangeLabel}. Blank empty square — fully transparent, nothing drawn in it. The purpose of this sprite is to keep the crop grid of the others consistent.`);
  }
  const tileSize = Math.round(atlasSize / 6);

  const backgroundSection = `# BACKGROUND

The whole atlas has a **fully transparent background** — every pixel not covered by a sprite or a grid line is transparent (alpha 0). Do not paint any backdrop, color, texture, gradient or vignette behind the sprites.`;

  return `Generate a **2D object/prop sprite atlas** for a dungeon crawler's map furniture and decor.

# OUTPUT

Create a single sprite atlas:

* **6 columns**
* **6 rows**
* **36 sprites**
* Every cell is an **exact 1:1 square: width equals height, precisely, no exceptions** — never a rectangle, never taller than wide or wider than tall
* Every cell is exactly the same size as every other cell
* Complete atlas aspect ratio: **1:1**
* Atlas size: **${atlasSize} × ${atlasSize}** — an exact square, so ${atlasSize} ÷ 6 = ${tileSize} in both directions
* Individual cell size: **${tileSize} × ${tileSize}**, exactly — equal width and height

# GRID LINES

Draw a thin, solid, flat black line, about 4% of one cell's width thick, running along every *interior* boundary between cells — both the vertical lines between columns and the horizontal lines between rows, forming a literal 6×6 grid of exact squares over the whole atlas. Center the line exactly on the boundary, half its thickness in each of the two cells it separates. Every cell enclosed by these lines must measure exactly ${tileSize} × ${tileSize} — identical width and height, on a perfectly even 6×6 spacing with no cell larger or smaller than another. This grid is a cropping guide and will be cut out afterward — it is not part of the final art.

Do **not** draw this line, or any line, along the four outer edges of the atlas (the very top, bottom, left, and right of the whole 2048×2048 image). There is a line between cell 1 and cell 2, but no line above cell 1, below cell 36, left of cell 1, or right of cell 6/12/18/24/30/36 — those four sides of the atlas are the plain background, uninterrupted, right up to the image's own edge. Only the 5 internal vertical lines and 5 internal horizontal lines exist.

Every object's artwork — its full extent on all four sides, including tall or thin parts — must stay entirely on its own side of these lines. Treat each grid line as a hard wall: no part of an object may touch, cross, or be drawn over it.

${backgroundSection}

# PROPS (in order — left to right, top row, then each row down)

${lines.join('\n\n')}

# SPRITE REQUIREMENTS

Each sprite is the **complete object seen from DIRECTLY OVERHEAD** — a true orthographic top-down view, camera pointing straight down at the floor from the ceiling, exactly like a battle-map or dungeon-crawler asset. This is the single most important requirement in this prompt.

That means:

* You see the object's **top surface only**. The seat of a chair, the tabletop of a table, the mattress of a bed, the lid of a crate.
* **No side or front faces are visible at all.** No table legs seen from the side, no chair back facing the viewer, no visible front of a cabinet. If a vertical face is visible, the angle is wrong.
* **No perspective and no vanishing point** — parallel edges stay parallel. A rectangular table is drawn as a true rectangle, not a trapezoid.
* This is NOT a three-quarter view, NOT an isometric view, and NOT the angle a miniature is seen from across a table. Those all show the object's front. This shows its top.

Height is conveyed only by a soft shadow and by the shading of the top surface, never by tilting the object toward the viewer.

**TALL objects are the ones most often drawn wrong — check every one of them.** Anything taller than it is wide — a cabinet, a wardrobe, a refrigerator or cooler, a shelving unit, a vending machine, a pump, a boiler, a statue, a bookcase — tempts a front view, because its front is its most recognisable face. Do not draw its front. From the ceiling you see only its **roof**: a flat or slightly domed top panel, usually a simple rectangle, with the object's footprint visible as a thin rim of shadow around it. A shelving unit seen from above is a long narrow rectangle with the tops of whatever sits on its highest shelf; it is NOT rows of shelves stacked one above another. A cooler seen from above is its flat lid, not its glass door. If you can see a door, a screen, a shelf face or a control panel head-on, that sprite is wrong — redraw it from the ceiling.

# ORIENTATION — every object faces the same way

${PROP_ART_ORIENTATION}

This is not a stylistic preference. The map rotates these sprites to stand them against walls and face them at each other, and it can only do that if it knows which way each one started. An object drawn at some other angle is rotated to the wrong one.

Every object must fit entirely inside its own single square cell, centered, with a small margin on every side. Draw it at the SHAPE given with it, as large as that shape allows in the cell — a long narrow object runs nearly the full height of its cell and only part of its width. Do not draw an object small to show that it is small; the map sizes every sprite to its own footprint.

No environment, no floor texture, no other objects, no characters — just the one named object per cell.

Consistent lighting direction and art style across all 36 — same rendering technique, same level of detail, same color saturation, light coming from the same direction in every cell — so they read as one cohesive set, not 36 unrelated images.

There must be:

* NO frame, border, or line of any kind around the outer edge of the atlas — the grid lines exist ONLY between cells, never along the top, bottom, left, or right edge of the whole image
* NO text or labels
* NO numbering
* NO shadow of any kind — not even a small contact shadow. A shadow leaves a semi-transparent halo around the object when it is cut out. The object must sit directly on the transparent background with nothing under it
* NO part of any object extending past its own cell's grid line into a neighboring cell — shrink the object to fit instead

# PRIORITIES

1. True overhead view in every cell — top surfaces only, no visible side or front faces, no perspective
2. Every cell is an exact 1:1 square, all 36 the same size, laid out on an even 6×6 grid
3. The thin black grid line is present and unbroken on every cell boundary
4. Each object drawn at the proportions stated with it, so relative sizes read truthfully
5. Instantly readable object silhouette/identity at small size
6. Every object fits entirely within its own grid-lined cell with margin on all sides — no overflow into neighboring cells
7. Fully transparent background in every cell
8. Consistent art style and lighting across all 36 sprites
9. Correct left-to-right, top-to-bottom order as listed above`;
}

// Icon atlas, modeled on buildDynamicTilesetPrompt's fixed-math grid (no chroma-key/grid-line
// detection needed — icons are opaque frames, cropped by computeGridRects same as tileset
// materials). frameDescription comes from a vision pass over the app's actual default icon frame
// (see dungeon/icons.ts's describeDefaultFrame) so every cell reuses that real styling rather than
// the model guessing at a "frame" from scratch.
export interface IconEntry { name: string; description: string }

export function buildIconAtlasPrompt(items: IconEntry[], frameDescription: string, cellSize: number): string {
  const real = items.slice(0, 16);
  const lines = real.map((it, i) => `${i + 1}. **${it.name}** — ${it.description}`);
  if (real.length < 16) {
    const from = real.length + 1;
    const rangeLabel = from === 16 ? '16' : `${from}-16`;
    lines.push(`${rangeLabel}. Blank — the empty frame on its own, no item inside it. Keeps the crop grid of the others consistent.`);
  }

  const labels = real.map(it => it.name);
  while (labels.length < 16) labels.push('(blank frame, no item)');
  const gridRows: string[] = [];
  for (let r = 0; r < 4; r++) gridRows.push(`Row ${r + 1}: ${labels.slice(r * 4, r * 4 + 4).join(' | ')}`);

  return `Generate a **2D game-icon atlas** for a tabletop RPG inventory UI.

# FRAME STYLE (reuse identically in every one of the 16 cells)

${frameDescription}

Every cell must use this exact same frame — same border, same background, same bevel/ornament, same colour treatment — with only the item drawn inside it changing. The frame itself must look pixel-for-pixel consistent, cell to cell, like a UI kit's icon slots.

# OUTPUT

Create a single icon atlas:

* **4 columns**
* **4 rows**
* **16 icons**
* Each icon is an **exact 1:1 square: width equals height, precisely, no exceptions**
* Every icon occupies exactly the same amount of space
* Complete atlas aspect ratio: **1:1**
* Target atlas size: **${cellSize * 4} × ${cellSize * 4}**
* Target icon size: **${cellSize} × ${cellSize}**, exactly

No gaps or padding between icons.

# GRID LAYOUT (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST contain exactly the item named at that position. Do not reorder, shift, merge, or drop any cell.

${gridRows.join('\n')}

# ITEMS (detail for each — numbers match left-to-right, top-row-down reading order of the grid above)

${lines.join('\n\n')}

# ICON REQUIREMENTS

Each item sits centered inside its own copy of the frame described above, drawn at a scale that reads clearly even shrunk down to a small UI icon.

Consistent lighting, rendering style, and level of detail across all 16 — one cohesive icon set, not 16 unrelated images.

There must be:

* NO text or labels anywhere in the atlas
* NO numbering
* NO gaps, seams, or misalignment between cells
* NO part of any item extending past its own cell into a neighboring cell

# PRIORITIES

1. Every cell uses the exact same frame styling, identically
2. Every cell is an exact 1:1 square, all 16 the same size, laid out on an even 4×4 grid
3. Instantly readable item silhouette/identity at small size
4. Every item fits entirely within its own cell, centered, matching the described frame`;
}

export interface StoryboardSubject {
  name: string;
  species?: string;
  class?: string;
  backstory?: string;
  gender?: string;
  appearance?: string;
}

// A matched visual/narration pair for one storyboard panel — produced together by
// buildStoryboardBeatsPrompt so the image atlas and the voiceover are guaranteed to agree on what
// each panel actually shows, instead of the image call and a separate caption call each condensing
// the same raw backstory independently and landing on different, sometimes redundant, beats.
export interface StoryboardBeat {
  visual: string;
  narration: string;
}

// Shared by the character and scenario beats prompts. Earlier versions banned ornamental language
// outright and read as "sharp and short" — this deliberately allows some purple prose, with
// first-hearing clarity as the hard limit.
const STORYBOARD_NARRATION_STYLE = `Narration style — this is a story being told aloud, not a summary and not a report. Let the language breathe: sensory detail, atmosphere, a touch of the poetic where it earns its place (the smell of smoke, the weight of a silence, how the light fell). A little purple is welcome — but clarity comes first: a listener hearing each line once must follow exactly what happened. No stacked metaphors, no obscure words, no sentence that has to be read twice. Vary sentence length; let a short line land hard after a longer one. Each line should leave the viewer wanting the next — end on something unresolved: a question, a threat, a door not yet opened. The final line lands right on the edge of the adventure beginning.`;

// Single condensation pass — read once, split once. Runs BEFORE buildStoryboardPrompt; its
// "visual" fields become that prompt's per-panel breakdown, and its "narration" fields become the
// slide captions directly, with no second independent read of the backstory. Fixes two problems
// confirmed live: redundant slides (two panels that were really the same beat) and captions that
// described something other than what the image actually showed — both symptoms of the old
// image-call and caption-call each choosing beats on their own.
export function buildStoryboardBeatsPrompt(character: StoryboardSubject, count: number): string {
  const roleLine = [character.species, character.class].filter(Boolean).join(' ');
  return `You are breaking a tabletop RPG character's backstory into exactly ${count} key moments for a cold-open cutscene storyboard (Resident Evil 2/3 style) — a sequence of panels with a first-person voiceover.

CHARACTER: ${character.name}${roleLine ? `, a ${roleLine}` : ''}${looksLines(character)}

BACKSTORY:
${(character.backstory ?? '').slice(0, 2400)}

Identify the ${count} MOST IMPORTANT, VISUALLY DISTINCT moments in this backstory, in chronological order — the turning points that actually matter, not incidental detail.

Each moment must:
* Depict a clearly different scene, action, location, or turning point than every other moment — never split one real beat into two, and never promote a minor detail to its own moment when it isn't essential to the arc
* Together cover the full arc: start near the character's origin/ordinary world and end on the moment their story arrives at the present, right before the game begins
* Be something that can be drawn as ONE concrete scene — a specific action, place, and moment, not an abstract feeling or a summary of a whole stretch of time

For each moment, produce a matched pair:
* "visual": a concrete scene description for an image generator — subject, action, setting, mood, 1-2 sentences, no dialogue, no text-in-image
* "narration": a first-person voiceover line spoken by ${character.name}, telling the story of EXACTLY what's shown in that same "visual" — never narrating something the image doesn't depict. 2-4 sentences.

${STORYBOARD_NARRATION_STYLE}

Respond with ONLY a JSON array of exactly ${count} objects, no other text:
[{ "visual": "...", "narration": "..." }, ...]`;
}

export function buildStoryboardPrompt(
  character: StoryboardSubject,
  appearanceDescription: string,
  beats: string[], // one "visual" description per panel, already condensed — see buildStoryboardBeatsPrompt
  hasReference: boolean, // portrait attached as a reference image (see generateImageFromReference)
  cols: number,
  rows: number,
  atlasW: number,
  atlasH: number,
  tileW: number,
  tileH: number,
): string {
  const count = cols * rows;
  const roleLine = [character.species, character.class].filter(Boolean).join(' ');
  // Literal per-position table, not just a numbered list — same fix buildDynamicTilesetPrompt uses
  // for materials: a numbered list reads as loose ordering to the model, a table reads as fixed
  // grid position.
  const panelTable = beats.map((b, i) => `Panel ${i + 1}: ${b}`).join('\n');
  // With a reference, the portrait's own style wins — a hardcoded "dark painterly" style here used to
  // override it, so panels never matched the avatar the player actually picked.
  const style = hasReference
    ? `Match the attached reference portrait's art style exactly — same medium, linework, rendering technique, palette, and level of detail — in all ${count} panels. The character must be unmistakably the person in the reference portrait: same face, hair, skin, build, and signature clothing. Keep the mood cinematic with dramatic lighting, but never change the art style to get there.`
    : `Dark, painterly, moody illustration — heavy shadow, restrained desaturated palette, dramatic single-source lighting. Same rendering technique, same level of detail, same color grade across all ${count} panels, so they read as one cohesive sequence rather than unrelated images.`;
  return `Create a **cinematic opening storyboard** for a tabletop RPG character, in the style of a cold-open cutscene — a grid of cinematic panels that tell the character's backstory up to the start of the game.${hasReference ? ' The attached image is the character\'s portrait: use it as the reference for both their appearance and the art style.' : ''}

# CHARACTER

Name: ${character.name}${roleLine ? `\n${roleLine}` : ''}${character.gender ? `\nGender: ${character.gender}` : ''}
Appearance: ${appearanceDescription}

# PANELS (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST depict exactly the moment described at that position, and nothing else. Do not reorder, merge, split, or drop any panel; do not add a moment that isn't listed.

${panelTable}

# OUTPUT

Create a single storyboard atlas:

* **${cols} columns, ${rows} rows** (${count} panels total, read left-to-right then top-to-bottom, in the order listed above)
* Every cell is exactly the same size as every other cell
* Complete atlas size: **${atlasW} × ${atlasH}** pixels, exactly — this is the actual canvas you are rendering, not a suggestion
* Individual cell size: **${tileW} × ${tileH}** pixels, exactly — ${atlasW} ÷ ${cols} = ${tileW}, ${atlasH} ÷ ${rows} = ${tileH}
* Each panel is a self-contained cinematic scene depicting exactly its own listed moment, composed to fill its own ${tileW}×${tileH} cell — never composed as if the cell were square or a different shape than stated
* The character (matching the appearance described above) should appear consistently across every panel they're present in — same face, hair, build, clothing style

# STYLE

${style}

# RULES

* NO text, lettering, numbers, or captions anywhere in the image — the story is told entirely through the imagery, captions are added separately afterward
* NO frame or border around the outer edge of the atlas
* A thin dark divider line between panels is fine but not required
* Every panel fits entirely within its own ${tileW}×${tileH} cell — nothing overflows into a neighboring panel, nothing composed for a different aspect ratio than the cell actually is
* Panels progress in a clear visual chronology from the character's past toward the present moment the game begins`;
}

// Dungeon-crawl worlds only — the opening cold-open cutscene for the SCENARIO itself, not any one
// character (the party doesn't exist yet when this generates). Same COLS/ROWS/atlas math and same
// beats-then-image two-pass pipeline as the character pair above (see runScenarioStoryboardPipeline
// in dungeon/storyboard.ts) — deliberately mirrored, just without a character to describe or keep
// consistent, and with an explicit ban on drawing anyone meant to represent the party.
export interface ScenarioStoryboardSubject {
  title: string;
  synopsis: string;
}

export function buildScenarioStoryboardBeatsPrompt(subject: ScenarioStoryboardSubject, count: number): string {
  return `You are breaking a tabletop RPG dungeon-crawl scenario into exactly ${count} key moments for a cold-open cutscene storyboard (Resident Evil 2/3 style) — a sequence of panels with a second-person voiceover.

SCENARIO: ${subject.title}

SYNOPSIS:
${subject.synopsis.slice(0, 2400)}

Identify the ${count} MOST IMPORTANT, VISUALLY DISTINCT moments this synopsis implies, in chronological order — the turning points that lead up to the party arriving at the dungeon's threshold, right before the game begins.

Each moment must:
* Depict a clearly different scene, action, or turning point than every other moment — never split one real beat into two
* Together cover the arc implied by the synopsis, ending on the moment of arrival at the dungeon
* Be something that can be drawn as ONE concrete scene — a specific action, place, and moment, not an abstract feeling
* NEVER depict a figure meant to represent the party or any player character — no protagonist, no silhouette standing in for "you". Show environment, threats/monsters, objects, wreckage, POV-style framing (hands, a door, a weapon) instead. The party is never on screen.

For each moment, produce a matched pair:
* "visual": a concrete scene description for an image generator — subject, action, setting, mood, 1-2 sentences, no dialogue, no text-in-image, no protagonist figure
* "narration": a second-person voiceover line describing EXACTLY what's shown in that same "visual" — "you" and "your", present or immediate-past tense, never narrating something the image doesn't depict. 2-4 sentences.

${STORYBOARD_NARRATION_STYLE}

Respond with ONLY a JSON array of exactly ${count} objects, no other text:
[{ "visual": "...", "narration": "..." }, ...]`;
}

export function buildScenarioStoryboardPrompt(
  subject: ScenarioStoryboardSubject,
  beats: string[], // one "visual" description per panel, already condensed — see buildScenarioStoryboardBeatsPrompt
  cols: number,
  rows: number,
  atlasW: number,
  atlasH: number,
  tileW: number,
  tileH: number,
): string {
  const count = cols * rows;
  const panelTable = beats.map((b, i) => `Panel ${i + 1}: ${b}`).join('\n');
  return `Create a **cinematic opening storyboard** for a tabletop RPG dungeon-crawl scenario, in the style of a survival-horror game's cold-open cutscene (like Resident Evil 2/3's title sequence) — a grid of moody, painterly panels that tell the lead-up to the party's arrival.

# SCENARIO

Title: ${subject.title}

# PANELS (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST depict exactly the moment described at that position, and nothing else. Do not reorder, merge, split, or drop any panel; do not add a moment that isn't listed.

${panelTable}

# OUTPUT

Create a single storyboard atlas:

* **${cols} columns, ${rows} rows** (${count} panels total, read left-to-right then top-to-bottom, in the order listed above)
* Every cell is exactly the same size as every other cell
* Complete atlas size: **${atlasW} × ${atlasH}** pixels, exactly — this is the actual canvas you are rendering, not a suggestion
* Individual cell size: **${tileW} × ${tileH}** pixels, exactly — ${atlasW} ÷ ${cols} = ${tileW}, ${atlasH} ÷ ${rows} = ${tileH}
* Each panel is a self-contained cinematic scene depicting exactly its own listed moment, composed to fill its own ${tileW}×${tileH} cell — never composed as if the cell were square or a different shape than stated

# RULE — NO PROTAGONIST

No panel may depict a figure meant to represent the party or a player character — not a silhouette, not a faceless shape, nothing standing in for "you". The party's appearance isn't decided yet. Show environment, threats/monsters, objects, wreckage, and POV-style framing (a hand on a door, a weapon held up) instead — every panel is something the party could be seeing or the aftermath of something that happened to them, never a picture of them.

# STYLE

Dark, painterly, moody illustration — heavy shadow, restrained desaturated palette, dramatic single-source lighting. Same rendering technique, same level of detail, same color grade across all ${count} panels, so they read as one cohesive sequence rather than unrelated images.

# RULES

* NO text, lettering, numbers, or captions anywhere in the image — the story is told entirely through the imagery, captions are added separately afterward
* NO frame or border around the outer edge of the atlas
* A thin dark divider line between panels is fine but not required
* Every panel fits entirely within its own ${tileW}×${tileH} cell — nothing overflows into a neighboring panel, nothing composed for a different aspect ratio than the cell actually is
* Panels progress in a clear visual chronology, ending on the moment of arrival at the dungeon`;
}

export interface CombatSide { id: string; name: string }

/** The generic side, used when there's nothing to judge (one creature, no provider, a bad reply). */
export const DEFAULT_ENEMY_SIDE: CombatSide = { id: 'enemies', name: 'Enemies' };

/** A side name to the team it means: a side already in the fight (any case), "party" for the players' own team, or a new side. */
export function sideNamed(name: string, existing: CombatSide[]): CombatSide {
  const trimmed = name.trim();
  const key = trimmed.toLowerCase();
  if (key === 'party' || key === PLAYERS_TEAM_ID) return { id: PLAYERS_TEAM_ID, name: 'Players' };
  const known = existing.find(e => e.name.toLowerCase() === key);
  if (known) return known;
  const slug = key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || DEFAULT_ENEMY_SIDE.id;
  return { id: slug, name: trimmed };
}

/** A generator's `side` value, cleaned — anything that isn't a usable name is no side at all. */
export const sideText = (raw: unknown): string | undefined =>
  typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 60) : undefined;

const sidesSchema = (ids: string[]) => ({
  type: 'object', additionalProperties: false, required: ['assignments'],
  properties: {
    assignments: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'side'], properties: { id: { type: 'string', enum: ids }, side: { type: 'string' } } },
    },
  },
});

/** The classifier's answer to sides: ids not joining are dropped, a blank side keeps the fallback, a name in the fight joins it. */
export function sidesFromAnswer(
  creatures: { id: string }[], existing: CombatSide[], answer: { assignments?: { id?: unknown; side?: unknown }[] } | null,
): Record<string, CombatSide> {
  const known = [...existing];
  const out = Object.fromEntries(creatures.map(c => [c.id, existing[0] ?? DEFAULT_ENEMY_SIDE]));
  for (const a of answer?.assignments ?? []) {
    const name = sideText(a.side);
    if (typeof a.id !== 'string' || !(a.id in out) || !name) continue;
    const side = sideNamed(name, known);
    if (!known.some(k => k.id === side.id)) known.push(side);
    out[a.id] = side;
  }
  return out;
}

/**
 * The quick classifier for creatures whose generator didn't name a side (blocks saved before sides
 * existed): groups them by who would fight whom — cooperating creatures share a side, rivals get
 * different ones, and one fighting for the players takes "party". Every different side is hostile
 * to every other. `existing` are sides already in the fight; a newcomer can join one. Returns
 * creature id → side; anyone the model skips gets the first existing side.
 */
export async function assignCombatTeams(
  creatures: EnemyStatBlock[],
  existing: { side: CombatSide; members: string[] }[],
  context: string,
  adapter: StoryProviderAdapter | undefined,
): Promise<Record<string, CombatSide>> {
  const sides = existing.map(e => e.side);
  if (!adapter || !creatures.length || (creatures.length + existing.reduce((n, e) => n + e.members.length, 0)) < 2) return sidesFromAnswer(creatures, sides, null);

  const describe = (c: EnemyStatBlock) => `- ${c.id}: ${c.name}${c.creatureType ? ` (${c.creatureType}${c.role ? `, ${c.role}` : ''})` : ''}`;
  const existingBlock = existing.length
    ? `Sides already in this fight:\n${existing.map(e => `- "${e.side.name}": ${e.members.join(', ')}`).join('\n')}\nA newcomer that belongs with one of these uses that side's exact name.\n\n`
    : '';
  const system = `You decide who fights whom as creatures enter a D&D fight. Give each creature a side name.
Creatures that would cooperate share the SAME side name. Creatures that would attack each other — rival factions, predator and prey, a guard and the thieves it hunts — get DIFFERENT side names. A creature fighting for the players (a freed captive, a guard come to help them) gets the side "party". Most fights are one side against the party; only split when the scene clearly supports it.
Answer as JSON: {"assignments":[{"id":"<creature id>","side":"<short side name, e.g. The Thieves' Guild>"}]}`;
  const user = `${existingBlock}Creatures joining now:\n${creatures.map(describe).join('\n')}\n\nRecent scene:\n${context || '(none)'}`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await adapter.chat(system, [{ role: 'user', content: user }], { name: 'combat_sides', schema: sidesSchema(creatures.map(c => c.id)) });
      return sidesFromAnswer(creatures, sides, JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()));
    } catch (err) {
      if (attempt === 2) logError('session-processor/imagePrompts:assignCombatTeams', err);
    }
  }
  return sidesFromAnswer(creatures, sides, null);
}
