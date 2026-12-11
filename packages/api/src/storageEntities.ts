import path from 'path';
import type { Quest, Temperament } from 'shared';
import { cleanTemperament } from 'shared';
import { logError } from './logger.ts';
import { getTextStore } from './storage/index.ts';
import { campaignWriteQueue } from './storageWorld.ts';
import { CAMPAIGNS_DIR } from './storage.ts';

/** Known parts, in the order readEntity joins them. Any other .md part follows alphabetically. */
/** `interactions` — an NPC's per-conversation memory (session-processor/npcDigest.ts); `relationships` —
 * an NPC's score per party member (`NPC_REL` tags). Each has one writer, and session triage only reads them.
 * `seal` — the starting town's alone: it's sealed, then that it isn't (worldGen.ts). Play, never
 * mirrored into the saved adventure. */
/** `inventory` — what an NPC is carrying, a "## Carrying" list for the DM to read, written from inventory.json (npcInventory.ts). */
/** `poi` — a point of interest's hook, what looking closer finds and its reward, DM eyes only (poiContent.ts). */
export const ENTITY_PARTS = ['profile', 'background', 'current-state', 'notes', 'interactions', 'relationships', 'inventory', 'seal', 'missive-board', 'poi'] as const;
export type EntityPart = typeof ENTITY_PARTS[number];

export const entityDir = (slug: string, type: string, entitySlug: string) => path.join(CAMPAIGNS_DIR, slug, 'entities', type, entitySlug);

export async function listEntitySlugs(slug: string, type: string): Promise<string[]> {
  const names = await getTextStore().list(path.join(CAMPAIGNS_DIR, slug, 'entities', type));
  return names.filter(n => !n.includes('.'));
}

/** The entity's parts joined into one document, or null when it has none. `parts` limits it to those. */
export async function readEntity(slug: string, type: string, entitySlug: string, parts?: string[]): Promise<string | null> {
  try {
    const dir = entityDir(slug, type, entitySlug);
    const onDisk = (await getTextStore().list(dir)).filter(n => n.endsWith('.md')).map(n => n.slice(0, -3));
    const known: string[] = [...ENTITY_PARTS];
    const ordered = [...known.filter(p => onDisk.includes(p)), ...onDisk.filter(p => !known.includes(p)).sort()]
      .filter(p => !parts || parts.includes(p));
    const texts = await Promise.all(ordered.map(p => getTextStore().get(path.join(dir, `${p}.md`))));
    const joined = texts.filter(t => t?.trim()).map(t => t!.trim()).join('\n\n');
    return joined || null;
  } catch (err) {
    logError('storage:readEntity', err);
    return null;
  }
}

export async function writeEntityPart(slug: string, type: string, entitySlug: string, part: EntityPart, content: string): Promise<void> {
  await getTextStore().put(path.join(entityDir(slug, type, entitySlug), `${part}.md`), content);
}

/** Adds one bullet to the entity's notes part, one write at a time per entity. `heading` starts a
 * missing notes part ("## Observed" for people, "## Scene Notes" for places). */
export async function appendEntityNotes(slug: string, type: string, entitySlug: string, line: string, heading: string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'notes.md');
  await campaignWriteQueue(slug, key)(async () => {
    const current = await getTextStore().get(key);
    await getTextStore().put(key, `${(current ?? `${heading}\n`).trimEnd()}\n- ${line.trim()}\n`);
  });
}

/** Read-modify-write one part, one at a time per entity part. `mutate` gets the current text ('' when
 * the part doesn't exist yet) and returns the new text. */
export async function updateEntityPart(slug: string, type: string, entitySlug: string, part: EntityPart, mutate: (current: string) => string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), `${part}.md`);
  await campaignWriteQueue(slug, key)(async () => {
    await getTextStore().put(key, mutate((await getTextStore().get(key)) ?? ''));
  });
}

/** An NPC's temperament (recruit.ts): its own temperament.json, never one of the .md parts readEntity joins into the
 * DM's context — the numbers are the rules', not the narrator's. Null when it has none yet. */
export async function readNpcTemperament(slug: string, npcSlug: string): Promise<Temperament | null> {
  const raw = await getTextStore().get(path.join(entityDir(slug, 'npc', npcSlug), 'temperament.json'));
  return raw ? cleanTemperament(JSON.parse(raw)) ?? null : null;
}

export async function writeNpcTemperament(slug: string, npcSlug: string, t: Temperament): Promise<void> {
  await getTextStore().put(path.join(entityDir(slug, 'npc', npcSlug), 'temperament.json'), JSON.stringify(t, null, 2));
}

/** Bookkeeping about an entity that never joins into its text (like quests.json). */
export interface EntityMeta {
  lastDigestAt?: number;
  /** A co-GM faction's colour on the world map's Factions layer, `#rrggbb` (shared GmFactionForm.colour). */
  colour?: string;
  /** A co-GM settlement the party knows of from the start: pinned on the world map, it shows to players (coGm/settlements.ts). */
  visible?: boolean;
  /** The languages it knows (npcLanguages.ts) — decided once, the first time they matter, and kept. */
  languages?: string[];
  /** The "knows Common" checklist as answered then (shared rules/languages.ts COMMON_CHECKLIST). */
  commonChecklist?: Record<string, boolean>;
  /** Its file was first made in play, while the party was already talking with it in Common: always speaks Common, whatever
   * `languages` says, so it never switches tongue mid-scene (Max, 2026-11-06). NPCs generated before play keep their own. */
  speaksCommon?: boolean;
  /** The TTS voice name it speaks in (npcVoice.ts) — picked at random once, re-picked if it leaves the workflow's list. */
  voice?: string;
  /** Its portrait, a face URL (npcPortrait.ts) — its token on the town map. Picked once its species and gender are known. */
  portrait?: string;
  /** What it trades (shops/npcTrade.ts) — decided once, the first time someone asks to buy from it, and kept; [] for none. */
  trades?: string[];
  /** Its trade's lifestyle (prices, purse), rolled with its town's tier when its trades were decided. */
  lifestyle?: string;
  /** A point of interest's reward (poiContent.ts): rolled once when its content is written; `given` once paid out. */
  poiReward?: { kind: 'coin'; sp: number; given?: true } | { kind: 'item'; name: string; given?: true } | { kind: 'rumor'; target: string; name: string; given?: true };
}

export async function readEntityMeta(slug: string, type: string, entitySlug: string): Promise<EntityMeta> {
  const raw = await getTextStore().get(path.join(entityDir(slug, type, entitySlug), 'meta.json'));
  return raw ? JSON.parse(raw) as EntityMeta : {};
}

export async function updateEntityMeta(slug: string, type: string, entitySlug: string, mutate: (meta: EntityMeta) => void): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'meta.json');
  await campaignWriteQueue(slug, key)(async () => {
    const meta = await readEntityMeta(slug, type, entitySlug);
    mutate(meta);
    await getTextStore().put(key, JSON.stringify(meta));
  });
}

/** Quest ids hooked on this entity (entities/<type>/<slug>/quests.json) — never joined into its text. */
export async function readEntityQuestIds(slug: string, type: string, entitySlug: string): Promise<string[]> {
  const raw = await getTextStore().get(path.join(entityDir(slug, type, entitySlug), 'quests.json'));
  return raw ? JSON.parse(raw) as string[] : [];
}

export async function addEntityQuestId(slug: string, type: string, entitySlug: string, questId: string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'quests.json');
  await campaignWriteQueue(slug, key)(async () => {
    const ids = await readEntityQuestIds(slug, type, entitySlug);
    if (!ids.includes(questId)) await getTextStore().put(key, JSON.stringify([...ids, questId]));
  });
}
