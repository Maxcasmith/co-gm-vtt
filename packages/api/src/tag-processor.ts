import { asGender } from './npcVoice.ts';
import type { Item, Weapon, Consumable, Ammunition, EnemyStatBlock, CheckRequest, CurrencyDenomination, QuestReward, HealingPotionTier } from 'shared';
import { HEALING_POTION_TIERS, SKILL_ABILITY, SRD_WEAPONS } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import { logError, logTagDebug } from './logger.ts';
import { toSlug } from './combat/dice.ts';
import { tierDc } from './inferDifficulty.ts';
import { parseLlmJson } from './utils/llmJson.ts';

export type AcquiredItem = Item | Weapon | Consumable | Ammunition;

export type TagEffect =
  | { type: 'inventory_add'; player: string; items: AcquiredItem[] }
  /** An ally joins the party's roster: a spell's companion (socketHandlers/combat.ts). A recruited NPC joins by recruit.ts joinParty. */
  | { type: 'party_join'; ally: EnemyStatBlock }
  | { type: 'party_leave'; allyName: string }
  | { type: 'combat_init'; combatants: string[] }
  | { type: 'scene_build'; locationName: string; detail: string }
  /** gender: the DM's [[NPC_BUILD:Name|Male:…]] — written only into a file with none yet (effects.ts). */
  | { type: 'npc_build'; npcName: string; detail: string; gender?: 'Male' | 'Female' }
  | { type: 'scene_state'; locationName: string; state: string }
  | { type: 'npc_state'; npcName: string; state: string }
  | { type: 'npc_met'; npcName: string; participants: string[] }
  | { type: 'conversation_enter'; npcName: string }
  | { type: 'conversation_leave' }
  | { type: 'npc_rel'; npcName: string; character: string; delta: number; note: string }
  | { type: 'dungeon_gen'; name: string; dungeonType: string; reopen?: boolean }
  /** voted: the party's leave vote passed (exitRoute.ts leaveVote) — unset, the tag only opens that vote. */
  | { type: 'dungeon_exit'; voted?: true }
  | { type: 'door_unlock'; characterName: string; doorName?: string }
  | { type: 'room_detail'; characterName: string; detail: string }
  | { type: 'item_used'; characterName: string; itemName: string }
  | { type: 'item_remove'; holder: string; itemName: string; quantity: number }
  /** posted: a cover notice's text, shown to players until the real job (description) is revealed. */
  | { type: 'quest_add'; id: string; name: string; description: string; relatedNpc?: string; relatedLocation?: string; reward?: QuestReward; posted?: string }
  /** The giver has told the party the real job behind a cover notice (quests/effects.ts). */
  | { type: 'quest_reveal'; id: string }
  | { type: 'quest_reward'; id: string; reward: string }
  | { type: 'missive_take'; poster: string; id: string; name: string }
  | { type: 'quest_update'; id: string; entry: string }
  | { type: 'quest_resolve'; id: string }
  /** It can't be done the way it was going — the checker decides what that means for its questline. */
  | { type: 'quest_fail'; id: string; why: string }
  | { type: 'event_learned'; id: string }
  | { type: 'event_add'; time: string; days: number; entity: string; note: string }
  | { type: 'event_cancel'; id: string }
  /** The party is back with the one who settles up: a complete questline pays (quests/effects.ts). */
  | { type: 'quest_handin'; id: string }
  | { type: 'clock'; secs: number }
  | { type: 'rumor'; locationName: string; hint?: string }
  | { type: 'travel'; locationName: string }
  /** voted: the party's leave vote passed (exitRoute.ts leaveVote) — unset, the tag only opens that vote. */
  | { type: 'leave'; locationName: string; voted?: true }
  | { type: 'place_name'; name: string }
  | { type: 'nemesis_create'; boundTo: string; name: string; detail: string; statBlock?: EnemyStatBlock }
  | { type: 'nemesis_retire'; name: string }
  | { type: 'ally_xp'; allyName: string; amount: number }
  | { type: 'ally_learn'; allyName: string; attackName: string; bonus: number; damageFormula: string }
  | { type: 'currency_add'; player: string; denom: CurrencyDenomination; amount: number }
  | { type: 'currency_remove'; player: string; denom: CurrencyDenomination; amount: number }
  | { type: 'spell_cast'; player: string; spellName: string }
  | { type: 'revivify'; caster: string; target: string };

interface ProcessResult {
  effects: TagEffect[];
  speakingAs?: string;
  checkRequests: CheckRequest[];
}

// PICKED_UP_*:Player:items. The player may be followed by "|" instead of ":" — models copy the pipe from the
// pipe-separated tags beside it (ITEM_REMOVE, REQUEST_CHECK) and the pickup was silently lost.
const TAG_RE = /\[\[([A-Z_]+):([^:|[\]]+)[:|]([^\]]+)\]\]/g;

const TEMPLATES: Record<string, string> = {
  PICKED_UP_WEAPON: `{
  "id": "string — kebab-case unique id",
  "type": "weapon",
  "name": "string",
  "baseWeapon": "string — the standard weapon it is, one of: ${Object.keys(SRD_WEAPONS).join(', ')} — or none for an improvised weapon",
  "description": "string",
  "quantity": 1,
  "damage": "string — e.g. 1d6",
  "damageType": "string — e.g. slashing",
  "attackBonus": 0,
  "range": 5,
  "properties": [],
  "isFinesse": false
}`,
  PICKED_UP_HEALING: `{
  "id": "string — kebab-case unique id",
  "name": "string — what it's called in the story; a plain potion is just \\"Potion of Healing\\"",
  "description": "string",
  "quantity": 1,
  "tier": "healing | greater | superior | supreme — a standard healing potion's strength",
  "healDice": "optional string, only for a healing item that isn't a standard potion — dice it heals, in the form XdY+Z, e.g. 1d4+1 for a watered-down draught"
}`,
  PICKED_UP_AMMO: `{
  "id": "string — kebab-case unique id",
  "type": "ammunition",
  "name": "string",
  "description": "string",
  "quantity": 20
}`,
  PICKED_UP_ITEM: `{
  "id": "string — kebab-case unique id",
  "type": "item",
  "name": "string",
  "description": "string",
  "quantity": 1,
  "heals": "none | healing | greater | superior | supreme — anything drunk or eaten to heal wounds (a potion, a draught, a salve) gets its strength; everything else is none"
}`,
};

const COIN_DENOMS: Record<string, CurrencyDenomination> = {
  platinum: 'platinum', gold: 'gold', electrum: 'electrum', silver: 'silver', bronze: 'bronze', copper: 'bronze',
};
// Loot coins carry a marker from the dungeon generator ("17 gold pieces (gp)", manifest.ts) — that's what's read.
const MARKED_COIN_RE = /^(\d+)\b[^()]*\((pp|gp|ep|sp|cp)\)\s*$/i;
const MARKER_DENOMS: Record<string, CurrencyDenomination> = { pp: 'platinum', gp: 'gold', ep: 'electrum', sp: 'silver', cp: 'bronze' };
// Dungeons generated before the marker: the coins may sit in something ("a pouch of 12 gold coins", "12 gold
// pieces in a mouldering pouch") — that pouch is just how they're carried. Anything after the coins other than
// that ("silver coin purse") stays an item.
const COIN_RE = /^(?:a (?:small |large |heavy |fat )?(?:pile|pouch|purse|bag|sack|stack|handful|scattering) of\s+)?(?:(\d+)|(an?|one)|a few|a couple(?: of)?|some|several|a handful of|a small pile of)?\s*(platinum|gold|electrum|silver|bronze|copper)\s+(?:coins?|pieces?)(?:\s*(?:[,;(—-]|\b(?:in|inside|within|from)\b).*)?$/i;

/** An item-tag name that is really coinage ("a few silver coins", "12 gold pieces") → the currency
 * it should have been, else null. Anything else — "a gold ring", "silver coin purse" — stays an item. */
export function coinPickup(name: string): { denom: CurrencyDenomination; amount: number } | null {
  const marked = name.trim().match(MARKED_COIN_RE);
  if (marked) return parseInt(marked[1]!, 10) > 0 ? { denom: MARKER_DENOMS[marked[2]!.toLowerCase()]!, amount: parseInt(marked[1]!, 10) } : null;
  const m = name.trim().match(COIN_RE);
  if (!m) return null;
  const denom = COIN_DENOMS[m[3]!.toLowerCase()]!;
  // ponytail: vague quantities ("a few", "some") guess 3 — the DM gave no number. Ask the model
  // for one if players notice the amounts feel off.
  const amount = m[1] ? parseInt(m[1], 10) : m[2] ? 1 : 3;
  return amount > 0 ? { denom, amount } : null;
}

const HEAL_DICE_RE = /^\d+d\d+(?:[+-]\d+)?$/;

/** The model's healing-item answer → a real consumable. It may name it anything and pick its own dice,
 * but the dice must be XdY+Z or the tier's are used — the engine heals from healDice, never the name. */
export function healingItem(raw: AcquiredItem & { tier?: string; healDice?: string }): Consumable {
  const { tier, healDice, ...rest } = raw;
  const custom = healDice?.replace(/\s+/g, '');
  const dice = custom && HEAL_DICE_RE.test(custom)
    ? custom
    : HEALING_POTION_TIERS[tier as HealingPotionTier] ?? HEALING_POTION_TIERS.healing;
  return { ...rest, type: 'consumable', effect: `Restores ${dice} HP.`, actionCost: 'bonusAction', healDice: dice } as Consumable;
}

export async function structureItems(
  tagType: string,
  itemNames: string[],
  adapter: StoryProviderAdapter,
): Promise<AcquiredItem[]> {
  const template = TEMPLATES[tagType];
  if (!template || !itemNames.length) return [];

  const itemList = itemNames.map(n => `- ${n.trim()}`).join('\n');
  const prompt = `You are a D&D 5e item formatter. Convert item names into structured JSON following the schema exactly.
Return ONLY valid JSON, no markdown fences, no explanation, in the form: { "items": [ ...each item matching the schema... ] }
Schema for one item:\n${template}

Items to structure:\n${itemList}`;

  try {
    const raw = await adapter.complete(prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { items?: AcquiredItem[] };
    // "3 candles" is the DM's count — the formatter sometimes leaves quantity at its template's 1 (veyr 2026-11-20).
    const counts = itemNames.map(n => Number(n.trim().match(/^(\d+)\s+\D/)?.[1] ?? 0));
    const items = (parsed.items ?? []).map((item, i) => parsed.items!.length === itemNames.length && counts[i]! > 1 ? { ...item, quantity: counts[i]! } : item);
    if (tagType === 'PICKED_UP_HEALING') return items.map(healingItem);
    // A healing potion tagged as a plain item still has to heal (Castle Black test 2: a "Potion of Healing"
    // came back as type "item" — unusable, since only consumables are ever used).
    return items.map(item => {
      const { heals, ...rest } = item as AcquiredItem & { heals?: string };
      return heals && heals !== 'none' && heals in HEALING_POTION_TIERS ? healingItem({ ...rest, tier: heals }) : rest;
    });
  } catch (err) {
    logError('tag-processor:structureItems', err);
    return [];
  }
}

/**
 * Self-healing backstop for a missed PICKED_UP_* tag: the prompt makes the tag mandatory
 * alongside pickup narration, but that's an instruction, not a guarantee. Called only when
 * session.ts's own heuristic already flagged the response as pickup-shaped with no tag — this
 * does a second, narrow, single-purpose extraction pass (does this text actually describe a
 * definitive pickup, and of what) rather than trusting the first pass's compliance a second time.
 * A "no" here (any player is null) means the heuristic false-positived — a common, harmless case
 * (past tense reference to already-owned gear, "you could take X" hypotheticals, etc).
 */
export async function repairMissedPickup(
  text: string,
  adapter: StoryProviderAdapter,
): Promise<TagEffect | null> {
  const prompt = `A D&D game's narration text may or may not describe a player definitively receiving/picking up one or more physical items (not coins/currency — that's handled separately).
Return ONLY valid JSON, no markdown fences, no explanation: { "player": "exact player name, or null if no definitive pickup happened", "items": ["item name", ...] }
Only report a pickup that DEFINITELY happened in the text — not an item merely seen, described, or mentioned in passing. If unsure, return player: null.

Text: ${text}`;

  try {
    const raw = await adapter.complete(prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { player?: string | null; items?: string[] };
    if (!parsed.player || !parsed.items?.length) return null;
    const items = await structureItems('PICKED_UP_ITEM', parsed.items, adapter);
    if (!items.length) return null;
    console.log(`[tag-repair] recovered missed pickup for ${parsed.player}: ${parsed.items.join(', ')}`);
    return { type: 'inventory_add', player: parsed.player, items };
  } catch (err) {
    logError('tag-processor:repairMissedPickup', err);
    return null;
  }
}

/** Words that fix a time in a reply — a clock time, or a time of day tied to "at/by/until/after/before/tonight". */
export const FIXES_TIME = /\b(?:at|by|until|till|after|before|around|come)\s+(?:(?:about|around|roughly|(?:half|quarter)[\s\-‐-―](?:past|to))[\s\-‐-―]+)?(?:noon|midnight|dawn|dusk|sunset|sunrise|nightfall|first light|(?:\d{1,2}(?::\d{2})?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:o['’]?clock|am|pm|bells?|tonight|tomorrow)?)\b|\b(?:tonight|tomorrow) at\b/i;

/** Backup for EVENT_ADD: a reply where someone fixes a time ("I'll be free at dusk — meet me by the gate") with no event
 * tag (autoplay 2026-11-24). One narrow pass: the time, the day, where or who, and what happens — or nothing. A time
 * only mentioned ("the shops shut at dusk") is not an arrangement and comes back as nothing. */
export async function repairMissedEvent(text: string, playerLine: string, adapter: StoryProviderAdapter): Promise<TagEffect | null> {
  const prompt = `In a tabletop RPG, read the player's line and the game master's reply. Did someone in the story agree or set a definite time for something to happen later — a meeting, an arrival, a deadline the party must meet?
Return ONLY JSON: {"time": "HH:MM" (24-hour; dusk 19:00, dawn 06:00, noon 12:00, midnight 00:00), "day": 0 for today or tonight, 1 for tomorrow, "where": "the place or person it happens at or with", "what": "one sentence: what will be true there then"} — or {"time": null} when no time was set for anything (a time only mentioned in passing is not one).

Player: ${playerLine}
Game master: ${text}`;
  try {
    const got = parseLlmJson<{ time?: string | null; day?: number; where?: string; what?: string }>(await adapter.complete(prompt));
    if (!got.time || !/^\d{1,2}:\d{2}$/.test(got.time) || !got.where?.trim() || !got.what?.trim()) return null;
    console.log(`[tag-repair] recovered missed event: ${got.time} +${got.day ?? 0}d — ${got.where}`);
    return { type: 'event_add', time: got.time, days: Number(got.day) || 0, entity: got.where.trim(), note: got.what.trim() };
  } catch (err) {
    logError('tag-processor:repairMissedEvent', err);
    return null;
  }
}

export async function processVdmResponse(
  text: string,
  adapter: StoryProviderAdapter,
): Promise<ProcessResult> {
  const effects: TagEffect[] = [];
  const tagMatches = [...text.matchAll(TAG_RE)];

  // An ally parting ways — they stay in the party until this (Max, 2026-10-09).
  for (const [, allyName] of text.matchAll(/\[\[PARTY_LEAVE:([^\]]+)\]\]/g)) if (allyName?.trim()) effects.push({ type: 'party_leave', allyName: allyName.trim() });

  const SCENE_BUILD_RE = /\[\[SCENE_BUILD:([^:[\]]+):([^\]]+)\]\]/g;
  const sceneBuildMatches = [...text.matchAll(SCENE_BUILD_RE)];

  const NPC_BUILD_RE = /\[\[NPC_BUILD:([^:[\]]+):([^\]]+)\]\]/g;
  const npcBuildMatches = [...text.matchAll(NPC_BUILD_RE)];

  // Live state — who's here, lights, where an NPC is now. Replaces the entity's ## Current State.
  for (const [, kind, name, state] of text.matchAll(/\[\[(SCENE|NPC)_STATE:([^:[\]]+):([^\]]+)\]\]/g)) {
    console.log(`[tag] ${kind}_STATE: ${name!.trim()}`);
    effects.push(kind === 'SCENE'
      ? { type: 'scene_state', locationName: name!.trim(), state: state!.trim() }
      : { type: 'npc_state', npcName: name!.trim(), state: state!.trim() });
  }

  // A conversation beat ended / a relationship moved. NPC_MET only signals — session-processor/npcDigest.ts
  // writes the memory from the chat log. NPC_REL deltas are clamped where they're applied.
  for (const [, name, who] of text.matchAll(/\[\[NPC_MET:([^|[\]]+)\|([^\]]+)\]\]/g)) {
    const participants = who!.split(',').map(w => w.trim()).filter(Boolean);
    console.log(`[tag] NPC_MET: ${name!.trim()} with ${participants.join(', ')}`);
    effects.push({ type: 'npc_met', npcName: name!.trim(), participants });
  }
  for (const [, name, character, delta, note] of text.matchAll(/\[\[NPC_REL:([^|[\]]+)\|([^|[\]]+)\|([+-]?\d+)\|([^\]]+)\]\]/g)) {
    console.log(`[tag] NPC_REL: ${name!.trim()} → ${character!.trim()} ${delta}`);
    effects.push({ type: 'npc_rel', npcName: name!.trim(), character: character!.trim(), delta: parseInt(delta!, 10), note: note!.trim() });
  }

  // The group starts or ends a conversation — picks the DM's conversation prompt (effects.ts). LEAVE
  // first, so a reply that ends one talk and starts another leaves the new one standing.
  if (/\[\[CONVERSATION:LEAVE\]\]/.test(text)) {
    console.log('[tag] CONVERSATION:LEAVE');
    effects.push({ type: 'conversation_leave' });
  }
  // `|` is the documented form; a colon slips out too (test-campaign 2026-11-04 wrote ENTER:the old fruit seller, and
  // the talk never opened).
  const enter = text.match(/\[\[CONVERSATION:ENTER[|:]([^\]]+)\]\]/)?.[1]?.trim();
  if (enter) {
    console.log(`[tag] CONVERSATION:ENTER: ${enter}`);
    effects.push({ type: 'conversation_enter', npcName: enter });
  }

  // The name only: anything a model puts after a "|" is dropped, never read as part of it.
  const SPEAKING_AS_RE = /\[\[SPEAKING_AS:([^\]|]+)(?:\|[^\]]*)?\]\]/;
  const speakingAsMatch = text.match(SPEAKING_AS_RE);
  const speakingAs = speakingAsMatch?.[1]?.trim();
  if (speakingAs) console.log(`[tag] SPEAKING_AS: ${speakingAs}`);

  const CHECK_RE = /\[\[REQUEST_CHECK:([^|[\]]+)\|([^\]]+)\]\]/g;
  const SAVE_RE  = /\[\[REQUEST_SAVE:([^|[\]]+)\|([^\]]+)\]\]/g;
  const checkMatches = [...text.matchAll(CHECK_RE)].map(m => ({ player: m[1]!.trim(), ...skillAndDcs(m[2]!), type: 'check' as const }));
  const saveMatches  = [...text.matchAll(SAVE_RE)].map(m =>  ({ player: m[1]!.trim(), ...skillAndDcs(m[2]!), type: 'save'  as const }));
  for (const c of checkMatches) console.log(`[tag] REQUEST_CHECK: ${c.player} — ${c.skill}${c.dcs ? ` DC ${c.dcs.join('/')}` : ''}`);
  for (const s of saveMatches) console.log(`[tag] REQUEST_SAVE: ${s.player} — ${s.skill}`);
  const checkRequests: CheckRequest[] = [...checkMatches, ...saveMatches];

  // Third segment is optional and only ever "reopen": the model saying this location is one the
  // party has already visited, so its stored map should be re-opened rather than a new one built.
  // Anything else (including the older two-segment form every existing save used) means "new".
  const DUNGEON_GEN_RE = /\[\[DUNGEON_GEN:([^:[\]]+):([^:[\]]+)(?::([^\]]+))?\]\]/g;
  const dungeonGenMatches = [...text.matchAll(DUNGEON_GEN_RE)];
  for (const match of dungeonGenMatches) {
    const name = match[1]?.trim();
    const dungeonType = match[2]?.trim();
    const reopen = match[3]?.trim().toLowerCase() === 'reopen';
    if (name && dungeonType) {
      console.log(`[tag] DUNGEON_GEN: ${name} (${dungeonType})${reopen ? ' [reopen]' : ''}`);
      effects.push({ type: 'dungeon_gen', name, dungeonType, ...(reopen ? { reopen } : {}) });
    }
  }

  // The model sometimes joins name and description with a dash instead of a second pipe ("Name — what to do",
  // veyr-c2 2026-11-22) — the strict three-field form dropped that quest without a word.
  for (const match of [...text.matchAll(/\[\[QUEST_ADD:([^|[\]]+)\|([^\]]+)\]\]/g)]) {
    const id = match[1]?.trim();
    const rest = match[2]!;
    const [name, description] = (rest.includes('|') ? rest.split(/\|(.*)/s) : rest.split(/\s+[—–-]\s+(.*)/s)).map(s => s?.trim());
    if (!description) console.warn(`[tag] QUEST_ADD ${id}: no description found in "${rest.slice(0, 80)}" — dropped`);
    if (id && name && description) {
      // If the DM tagged who it's speaking as this turn, that's a free, deterministic link to the
      // NPC who's actually giving this hook right now — no need to make the model name it twice.
      const relatedNpc = speakingAs ? toSlug(speakingAs) : undefined;
      console.log(`[tag] QUEST_ADD: ${id} "${name}"${relatedNpc ? ` (npc: ${relatedNpc})` : ''}`);
      effects.push({ type: 'quest_add', id, name, description, ...(relatedNpc ? { relatedNpc } : {}) });
    }
  }

  const QUEST_UPDATE_RE = /\[\[QUEST_UPDATE:([^|[\]]+)\|([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(QUEST_UPDATE_RE)]) {
    const id = match[1]?.trim();
    const entry = match[2]?.trim();
    if (id && entry) {
      console.log(`[tag] QUEST_UPDATE: ${id}`);
      effects.push({ type: 'quest_update', id, entry });
    }
  }

  const QUEST_RESOLVE_RE = /\[\[QUEST_RESOLVE:([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(QUEST_RESOLVE_RE)]) {
    const id = match[1]?.trim();
    if (id) {
      console.log(`[tag] QUEST_RESOLVE: ${id}`);
      effects.push({ type: 'quest_resolve', id });
    }
  }

  for (const [, id, why] of text.matchAll(/\[\[QUEST_FAIL:([^|[\]]+)\|([^\]]+)\]\]/g)) {
    console.log(`[tag] QUEST_FAIL: ${id!.trim()} — ${why!.trim()}`);
    effects.push({ type: 'quest_fail', id: id!.trim(), why: why!.trim() });
  }
  // The party found out when and where a world event is (storyEvents/context.ts gives the id).
  for (const [, id] of text.matchAll(/\[\[EVENT_LEARNED:([^\]]+)\]\]/g)) {
    console.log(`[tag] EVENT_LEARNED: ${id!.trim()}`);
    effects.push({ type: 'event_learned', id: id!.trim() });
  }
  // World events (storyEvents/): the DM schedules a note for a time, or cancels one the party stopped.
  for (const [, time, days, entity, note] of text.matchAll(/\[\[EVENT_ADD:([^|[\]]+)\|([^|[\]]+)\|([^|[\]]+)\|([^\]]+)\]\]/g)) {
    console.log(`[tag] EVENT_ADD: ${time!.trim()} +${days!.trim()}d — ${entity!.trim()}`);
    effects.push({ type: 'event_add', time: time!.trim(), days: Number(days!.trim()) || 0, entity: entity!.trim(), note: note!.trim() });
  }
  for (const [, id] of text.matchAll(/\[\[EVENT_CANCEL:([^\]]+)\]\]/g)) {
    console.log(`[tag] EVENT_CANCEL: ${id!.trim()}`);
    effects.push({ type: 'event_cancel', id: id!.trim() });
  }
  for (const [, id] of text.matchAll(/\[\[QUEST_REVEAL:([^\]]+)\]\]/g)) {
    console.log(`[tag] QUEST_REVEAL: ${id!.trim()}`);
    effects.push({ type: 'quest_reveal', id: id!.trim() });
  }
  for (const [, id] of text.matchAll(/\[\[QUEST_HANDIN:([^\]]+)\]\]/g)) {
    console.log(`[tag] QUEST_HANDIN: ${id!.trim()}`);
    effects.push({ type: 'quest_handin', id: id!.trim() });
  }

  for (const [, id, reward] of text.matchAll(/\[\[QUEST_REWARD:([^|[\]]+)\|([^\]]+)\]\]/g)) {
    console.log(`[tag] QUEST_REWARD: ${id!.trim()} → ${reward!.trim()}`);
    effects.push({ type: 'quest_reward', id: id!.trim(), reward: reward!.trim() });
  }

  // Missive board: MISSIVE_TAKE when the party takes an interest in a notice (missives.ts makes its quest, poster
  // and address). The notices themselves are the game's (missives.ts readBoard).
  for (const [, poster, id, name] of text.matchAll(/\[\[MISSIVE_TAKE:([^|[\]]+)\|([^|[\]]+)\|([^\]]+)\]\]/g)) {
    console.log(`[tag] MISSIVE_TAKE: ${poster!.trim()} → ${id!.trim()}`);
    effects.push({ type: 'missive_take', poster: poster!.trim(), id: id!.trim(), name: name!.trim() });
  }

  // [[DOOR_UNLOCK:PlayerName]] opens the locked door beside them; [[DOOR_UNLOCK:PlayerName|Door name]] opens that door
  // wherever it is, sealed ones too — a story's way through (the winch raised, someone on the far side).
  const DOOR_UNLOCK_RE = /\[\[DOOR_UNLOCK:([^|\]]+)(?:\|([^\]]+))?\]\]/g;
  for (const match of [...text.matchAll(DOOR_UNLOCK_RE)]) {
    const characterName = match[1]?.trim();
    const doorName = match[2]?.trim();
    if (characterName) {
      console.log(`[tag] DOOR_UNLOCK: ${characterName}${doorName ? ` | ${doorName}` : ''}`);
      effects.push({ type: 'door_unlock', characterName, ...(doorName ? { doorName } : {}) });
    }
  }

  const ROOM_DETAIL_RE = /\[\[ROOM_DETAIL:([^|[\]]+)\|([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(ROOM_DETAIL_RE)]) {
    const characterName = match[1]?.trim();
    const detail = match[2]?.trim();
    if (characterName && detail) {
      console.log(`[tag] ROOM_DETAIL: ${characterName}'s room gets "${detail}"`);
      effects.push({ type: 'room_detail', characterName, detail });
    }
  }

  // An item leaves someone's hands — given away (with a PICKED_UP_* for whoever receives it), sold, dropped
  // or lost. The holder is a party member or an NPC; quantity defaults to 1.
  for (const [, holder, itemName, qty] of text.matchAll(/\[\[ITEM_REMOVE:([^|[\]]+)\|([^|[\]]+)(?:\|(\d+))?\]\]/g)) {
    console.log(`[tag] ITEM_REMOVE: ${holder!.trim()} loses ${itemName!.trim()}${qty ? ` ×${qty}` : ''}`);
    effects.push({ type: 'item_remove', holder: holder!.trim(), itemName: itemName!.trim(), quantity: Math.max(1, Number(qty ?? 1)) });
  }

  const ITEM_USED_RE = /\[\[ITEM_USED:([^|[\]]+)\|([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(ITEM_USED_RE)]) {
    const characterName = match[1]?.trim();
    const itemName = match[2]?.trim();
    if (characterName && itemName) {
      console.log(`[tag] ITEM_USED: ${characterName} uses ${itemName}`);
      effects.push({ type: 'item_used', characterName, itemName });
    }
  }

  const REVIVIFY_RE = /\[\[REVIVIFY:([^|[\]]+)\|([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(REVIVIFY_RE)]) {
    const caster = match[1]?.trim();
    const target = match[2]?.trim();
    if (caster && target) {
      console.log(`[tag] REVIVIFY: ${caster} → ${target}`);
      effects.push({ type: 'revivify', caster, target });
    }
  }

  // World map: a place heard of (lit on the map), and narration moving the group somewhere known.
  for (const [, name, hint] of text.matchAll(/\[\[RUMOR:([^:[\]]+)(?::([^\]]*))?\]\]/g)) {
    console.log(`[tag] RUMOR: ${name!.trim()}`);
    effects.push({ type: 'rumor', locationName: name!.trim(), ...(hint?.trim() ? { hint: hint.trim() } : {}) });
  }
  for (const [, name] of text.matchAll(/\[\[TRAVEL:([^:[\]]+)\]\]/g)) {
    console.log(`[tag] TRAVEL: ${name!.trim()}`);
    effects.push({ type: 'travel', locationName: name!.trim() });
  }
  // An establishment rolled without a name (establishments/place.ts) takes the one the DM gives it.
  for (const [, name] of text.matchAll(/\[\[PLACE_NAME:([^:[\]]+)\]\]/g)) if (name?.trim()) effects.push({ type: 'place_name', name: name.trim() });
  for (const [, name] of text.matchAll(/\[\[LEAVE:([^:[\]]+)\]\]/g)) {
    console.log(`[tag] LEAVE: ${name!.trim()}`);
    effects.push({ type: 'leave', locationName: name!.trim() });
  }

  const CLOCK_RE = /\[\[CLOCK:(\d+)\]\]/g;
  for (const match of [...text.matchAll(CLOCK_RE)]) {
    const secs = parseInt(match[1]!, 10);
    if (!isNaN(secs) && secs > 0) {
      console.log(`[tag] CLOCK: +${secs}s`);
      effects.push({ type: 'clock', secs });
    }
  }

  const COMBAT_INIT_RE = /\[\[COMBAT_INIT(?::([^\]]*))?\]\]/g;
  const combatInitMatch = COMBAT_INIT_RE.exec(text);
  if (combatInitMatch) {
    const combatants = (combatInitMatch[1] ?? '').split(',').map(s => s.trim()).filter(Boolean);
    console.log('[tag] COMBAT_INIT detected', combatants);
    effects.push({ type: 'combat_init', combatants });
  }

  if (text.includes('[[DUNGEON_EXIT]]')) {
    console.log('[tag] DUNGEON_EXIT detected');
    effects.push({ type: 'dungeon_exit' });
  }

  const NEMESIS_RETIRE_RE = /\[\[NEMESIS_RETIRE:([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(NEMESIS_RETIRE_RE)]) {
    const name = match[1]?.trim();
    if (name) {
      console.log(`[tag] NEMESIS_RETIRE: ${name}`);
      effects.push({ type: 'nemesis_retire', name });
    }
  }

  const CURRENCY_DENOMS = new Set(['platinum', 'gold', 'electrum', 'silver', 'bronze']);
  // A non-fantasy setting narrates "dollars" or "credits" even though the prompt tells the model
  // to still tag with one of the five fixed denominations (see prompts.ts's Currency tags section)
  // — that's an instruction, not a guarantee. Falling back to 'gold' (the general-purpose bucket)
  // for anything unrecognized beats silently dropping the pickup the player was just told they got.
  // Case-insensitive too: a capitalized "Dollars"/"Gold" used to fail the match entirely and leak
  // the raw [[CURRENCY_ADD:...]] tag straight into the chat.
  const CURRENCY_ADD_RE = /\[\[CURRENCY_ADD:([^:[\]]+):(\d+):([a-z]+)\]\]/gi;
  for (const match of [...text.matchAll(CURRENCY_ADD_RE)]) {
    const player = match[1]?.trim();
    const amount = parseInt(match[2] ?? '', 10);
    const rawDenom = match[3]?.trim().toLowerCase();
    const denom = rawDenom && CURRENCY_DENOMS.has(rawDenom) ? rawDenom : 'gold';
    if (player && !isNaN(amount) && amount > 0) {
      console.log(`[tag] CURRENCY_ADD: ${player} +${amount} ${denom}${rawDenom !== denom ? ` (unrecognized denomination "${rawDenom}", defaulted)` : ''}`);
      effects.push({ type: 'currency_add', player, denom: denom as CurrencyDenomination, amount });
    }
  }

  const CURRENCY_REMOVE_RE = /\[\[CURRENCY_REMOVE:([^:[\]]+):(\d+):([a-z]+)\]\]/gi;
  for (const match of [...text.matchAll(CURRENCY_REMOVE_RE)]) {
    const player = match[1]?.trim();
    const amount = parseInt(match[2] ?? '', 10);
    const rawDenom = match[3]?.trim().toLowerCase();
    const denom = rawDenom && CURRENCY_DENOMS.has(rawDenom) ? rawDenom : 'gold';
    if (player && !isNaN(amount) && amount > 0) {
      console.log(`[tag] CURRENCY_REMOVE: ${player} -${amount} ${denom}${rawDenom !== denom ? ` (unrecognized denomination "${rawDenom}", defaulted)` : ''}`);
      effects.push({ type: 'currency_remove', player, denom: denom as CurrencyDenomination, amount });
    }
  }

  const CAST_SPELL_RE = /\[\[CAST_SPELL:([^:[\]]+):([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(CAST_SPELL_RE)]) {
    const player = match[1]?.trim();
    const spellName = match[2]?.trim();
    if (player && spellName) {
      console.log(`[tag] CAST_SPELL: ${player} casts ${spellName}`);
      effects.push({ type: 'spell_cast', player, spellName });
    }
  }

  const ALLY_XP_RE = /\[\[ALLY_XP:([^:[\]]+):(\d+)\]\]/g;
  for (const match of [...text.matchAll(ALLY_XP_RE)]) {
    const allyName = match[1]?.trim();
    const amount = parseInt(match[2] ?? '', 10);
    if (allyName && !isNaN(amount) && amount > 0) {
      console.log(`[tag] ALLY_XP: ${allyName} +${amount}`);
      effects.push({ type: 'ally_xp', allyName, amount });
    }
  }

  const ALLY_LEARN_RE = /\[\[ALLY_LEARN:([^|[\]]+)\|([^|[\]]+)\|([^|[\]]+)\|([^\]]+)\]\]/g;
  for (const match of [...text.matchAll(ALLY_LEARN_RE)]) {
    const allyName = match[1]?.trim();
    const attackName = match[2]?.trim();
    const bonus = parseInt(match[3] ?? '', 10);
    const damageFormula = match[4]?.trim();
    if (allyName && attackName && !isNaN(bonus) && damageFormula) {
      console.log(`[tag] ALLY_LEARN: ${allyName} learned ${attackName}`);
      effects.push({ type: 'ally_learn', allyName, attackName, bonus, damageFormula });
    }
  }

  await Promise.all([
    ...tagMatches.map(async match => {
      const tagType = match[1];
      const player = match[2];
      const rawItems = match[3];
      if (!tagType || !player || !rawItems || !TEMPLATES[tagType]) return;
      const allNames = rawItems.split(',').map(s => s.trim()).filter(Boolean);
      // The prompt says coins are never an item tag; the model sometimes tags them anyway
      // ("a few silver coins" became a Silver Coins inventory item). Route those to currency.
      const itemNames = allNames.filter(name => {
        const coins = coinPickup(name);
        if (!coins) return true;
        console.warn(`[tag] ${tagType} "${name}" is coinage — rerouted to CURRENCY_ADD ${coins.amount} ${coins.denom}`);
        effects.push({ type: 'currency_add', player: player.trim(), ...coins });
        return false;
      });
      if (!itemNames.length) return;
      console.log(`[tag] ${tagType} for ${player}: ${itemNames.join(', ')}`);
      const items = await structureItems(tagType, itemNames, adapter);
      if (items.length) effects.push({ type: 'inventory_add', player: player.trim(), items });
      else console.warn(`[tag] ${tagType} structuring returned no items`);
    }),
    ...sceneBuildMatches.map(async match => {
      const locationName = match[1]?.trim();
      const detail = match[2]?.trim();
      if (!locationName || !detail) return;
      console.log(`[tag] SCENE_BUILD: ${locationName}`);
      effects.push({ type: 'scene_build', locationName, detail });
    }),
    ...npcBuildMatches.map(async match => {
      // [[NPC_BUILD:Name:detail]] or [[NPC_BUILD:Name|Female:detail]] — the gender rides with the name.
      const [rawName, rawGender] = (match[1] ?? '').split('|');
      const npcName = rawName?.trim();
      const detail = match[2]?.trim();
      if (!npcName || !detail) return;
      const gender = asGender(rawGender);
      console.log(`[tag] NPC_BUILD: ${npcName}${gender ? ` (${gender})` : ''}`);
      effects.push({ type: 'npc_build', npcName, detail, ...(gender ? { gender } : {}) });
    }),
  ]);

  // Full audit trail of exactly what the DM said, tags and all — logged once per turn. Gated on
  // there being anything to audit so a plain narration turn with zero tags doesn't spam this.
  if (effects.length || checkRequests.length) {
    const summary = `full DM response (${effects.length} effect(s), ${checkRequests.length} check request(s)):\n${text}`;
    console.log(`[tag-processor] ${summary}`);
    logTagDebug(summary);
  }

  // Tags aren't stripped here — the text is stored and sent as-is so later DM prompts see what they
  // triggered; the client strips them for display (stripDmTags).
  return { effects, checkRequests, ...(speakingAs !== undefined ? { speakingAs } : {}) };
}

/** A roll tag's "Skill|medium" or "Skill|easy,hard": the skill, and each difficulty as its base DC (DC_TIERS, ascending).
 * A number the model wrote anyway reads as its nearest tier. No difficulty → no DC here; the roll infers one (inferDc). */
export function skillAndDcs(body: string): { skill: string; dcs?: number[] } {
  const [skill, dcText] = body.split('|');
  const dcs = [...new Set((dcText ?? '').split(/[,\s]+/).filter(Boolean).map(tierDc).filter((n): n is number => n !== undefined))].sort((a, b) => a - b);
  return { skill: realSkill(skill!.trim()), ...(dcs.length ? { dcs } : {}) };
}

const ABILITIES = /^(?:str|dex|con|int|wis|cha)(?:ength|terity|stitution|elligence|dom|risma)?$/i;
/** A named activity the narrator gave as the skill → the skill it is (the roll button reads its ability off the skill;
 * "Lockpick" rolled NaN — autoplay 2026-11-25). */
const ACTIVITY_SKILL: [RegExp, string][] = [
  [/lock|pick|disarm|thieves|palm/i, 'Sleight of Hand'], [/climb|jump|swim|lift|forc|break|push|wrestl|grappl|strength/i, 'Athletics'],
  [/search|spot|notice|listen|look/i, 'Perception'], [/sneak|hide|stealth/i, 'Stealth'], [/track|forag|navigat/i, 'Survival'],
  [/persua|charm|barter|haggl|negotiat/i, 'Persuasion'], [/threat|menac|intimidat/i, 'Intimidation'], [/lie|bluff|disguis/i, 'Deception'],
];
export function realSkill(skill: string): string {
  const known = Object.keys(SKILL_ABILITY).find(k => k.toLowerCase() === skill.toLowerCase());
  if (known) return known;
  if (ABILITIES.test(skill)) return skill;
  return ACTIVITY_SKILL.find(([re]) => re.test(skill))?.[1] ?? skill;
}
