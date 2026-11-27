import { randomUUID } from 'node:crypto';
import type { Character, Hex, Quest, WorldMapState } from 'shared';
import {
  addEntityQuestId, appendEntityNotes, getConfig, getWorldMeta, listCharacters, listEntitySlugs, readCampaignFile, readEntity,
  readGoals, readManifest, readQuestsById, readWorldMap, updateCharacter, updateWorldMap, newQuest, upsertQuests, writeEntityPart, writeGoals,
} from './storage.ts';
import { addPlacesInside, hintedHex, insideSettlement, settlementOf } from './worldMap.ts';
import { buildBackstoryExtractPrompt } from './prompts.ts';
import { getFeatureProvider } from './providers/index.ts';
import { planningStream } from './planningProgress.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { logError } from './logger.ts';
import { npcPortrait } from './npcPortrait.ts';

// A finished character's backstory, turned into world content. Every NPC ends up at a real place on
// the world map (an existing one, or a new one the backstory implied), and every quest hangs off an
// NPC and a place the DM loads — plus the starting location, so it is seen from turn one. Runs only
// once world generation is done: pass 1.5 rebuilds the map and would wipe anything added before it.

export interface ExtractedNpc {
  name?: string; role?: string; race?: string; gender?: string; occupation?: string; personality?: string; motivation?: string; secret?: string;
  factionAffiliation?: string | null; place?: string; holdOnCharacter?: string;
}
export interface Extracted {
  npcs?: ExtractedNpc[];
  locations?: Array<{ name?: string; description?: string; inTown?: string | null }>;
  quests?: Array<{ id?: string; name?: string; description?: string; npc?: string }>;
  goal?: { description?: string; milestones?: string[] };
}
export interface Plan {
  places: Array<{ slug: string; name: string; description: string; inTown: string | null }>;
  npcs: Array<{ npc: ExtractedNpc & { name: string }; slug: string; place: string }>;
  quests: Array<{ id: string; name: string; description: string; relatedNpc?: string; relatedLocation: string }>;
}

const toSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const slugToName = (slug: string) => slug.split('-').map(w => w[0]?.toUpperCase() + w.slice(1)).join(' ');

/** The places the LLM may anchor an NPC to, one per line. */
export function anchorList(map: WorldMapState): string {
  return Object.entries(map.locations)
    .filter(([, l]) => l.kind !== 'region')
    .map(([slug, l]) => {
      const town = insideSettlement(map, slug) ? map.locations[settlementOf(map, slug)!]?.name : undefined;
      return `${slug} — ${l.name}${town ? ` (in ${town})` : ''}`;
    })
    .join('\n') || '(none)';
}

/** Resolves what the LLM returned against the map: every NPC gets a place (its own, a new one, or
 * `fallback`), and every quest an NPC and a place. Pure. */
export function planBackstory(x: Extracted, map: WorldMapState, fallback: string): Plan {
  const places: Plan['places'] = [];
  for (const l of x.locations ?? []) {
    const slug = l.name ? toSlug(l.name) : '';
    if (!slug || map.locations[slug] || places.some(p => p.slug === slug)) continue;
    const inTown = l.inTown && map.locations[l.inTown]?.kind === 'settlement' ? l.inTown : null;
    places.push({ slug, name: l.name!, description: l.description ?? '', inTown });
  }
  const placeFor = (ref: string | undefined): string => {
    const slug = ref ? toSlug(ref) : '';
    return slug && (map.locations[slug] || places.some(p => p.slug === slug)) ? slug : fallback;
  };
  const npcs: Plan['npcs'] = [];
  for (const n of x.npcs ?? []) {
    if (!n.name || npcs.some(p => p.slug === toSlug(n.name!))) continue;
    npcs.push({ npc: { ...n, name: n.name }, slug: toSlug(n.name), place: placeFor(n.place) });
  }
  const quests: Plan['quests'] = [];
  for (const q of x.quests ?? []) {
    if (!q.id || !q.name || !q.description) continue;
    const host = npcs.find(n => n.slug === toSlug(q.npc ?? ''));
    quests.push({ id: q.id, name: q.name, description: q.description, ...(host ? { relatedNpc: host.slug } : {}), relatedLocation: host?.place ?? fallback });
  }
  return { places, npcs, quests };
}

/** Adds an NPC to a place's "People here" line, starting the file if the place has none. */
export async function addPersonHere(slug: string, place: string, npc: string): Promise<void> {
  const md = await readEntity(slug, 'location', place, ['profile']);
  if (md === null) return void await writeEntityPart(slug, 'location', place, 'profile', `# ${slugToName(place)}\n\n## DM Notes\n**People here:** [[${npc}]]\n`);
  if (md.includes(`[[${npc}]]`)) return;
  await writeEntityPart(slug, 'location', place, 'profile', /^\*\*People here:\*\*.*$/m.test(md)
    ? md.replace(/^\*\*People here:\*\*.*$/m, line => `${line}, [[${npc}]]`)
    : `${md.trimEnd()}\n**People here:** [[${npc}]]\n`);
}

async function applyPlan(slug: string, character: Character, plan: Plan, fallback: string): Promise<void> {
  // New places go on the map first: inside a town, or out in the wilds hidden until someone says where it is.
  await updateWorldMap(slug, map => {
    const from: Hex = map.locations[fallback]?.hex ?? { q: 0, r: 0 };
    for (const p of plan.places) {
      if (p.inTown) addPlacesInside(map, p.inTown, [p]);
      else map.locations[p.slug] = { name: p.name, hex: hintedHex(map, from, undefined, p.slug), kind: 'site', known: false, revealed: false, addedInPlay: true, aliases: [] };
    }
  });
  await Promise.all(plan.places.map(async p => {
    if (await readEntity(slug, 'location', p.slug, ['profile'])) return;
    await writeEntityPart(slug, 'location', p.slug, 'profile', `# ${p.name}\n\n${p.description}\n\n## DM Notes\n**Kind:** place${p.inTown ? ` | **In:** [[${p.inTown}]]` : ''}\n`);
  }));

  const existingNpcs = await listEntitySlugs(slug, 'npc');
  for (const { npc, slug: npcSlug, place } of plan.npcs) {
    const hold = npc.holdOnCharacter?.trim() ? `**Hold on ${character.name}:** ${npc.holdOnCharacter.trim()}\n` : '';
    if (!existingNpcs.includes(npcSlug)) {
      await writeEntityPart(slug, 'npc', npcSlug, 'profile',
        `# ${npc.name}\n\n**Role:** ${npc.role ?? ''} | **Race:** ${npc.race ?? ''} | **Gender:** ${npc.gender ?? ''} | **Occupation:** ${npc.occupation ?? ''}\n**Found at:** [[${place}]]\n\n**Personality:** ${npc.personality ?? ''}\n**Motivation:** ${npc.motivation ?? ''}\n**Secret:** ${npc.secret ?? ''}\n**Faction:** ${npc.factionAffiliation ?? 'Independent'}\n${hold}`);
      await appendEntityNotes(slug, 'npc', npcSlug, `Connected to ${character.name} (${character.class})`, '## Observed');
      await npcPortrait(slug, npcSlug);
    } else {
      // Already on file (an earlier run, or an established NPC): only wire it up if nothing placed it yet.
      const md = await readEntity(slug, 'npc', npcSlug, ['profile']);
      if (md === null || /\*\*Found at:\*\*/.test(md)) continue;
      await writeEntityPart(slug, 'npc', npcSlug, 'profile', `${md.trimEnd()}\n**Found at:** [[${place}]]\n${hold}`);
    }
    await addPersonHere(slug, place, npcSlug);
  }

  const known = new Set((await readQuestsById(slug, plan.quests.map(q => q.id))).map(q => q.id));
  const today = new Date().toISOString().slice(0, 10);
  const fresh: Quest[] = plan.quests.filter(q => !known.has(q.id))
    .map(q => newQuest({ id: q.id, name: q.name, description: q.description, status: 'undiscovered', log: [], addedAt: today, ...(q.relatedNpc ? { relatedNpc: q.relatedNpc } : {}), relatedLocation: q.relatedLocation }));
  await upsertQuests(slug, fresh);
  for (const q of plan.quests) {
    if (known.has(q.id)) {
      if (q.relatedNpc) await addEntityQuestId(slug, 'npc', q.relatedNpc, q.id);
      await addEntityQuestId(slug, 'location', q.relatedLocation, q.id);
    }
    await addEntityQuestId(slug, 'location', fallback, q.id); // the DM sees it from the starting scene
  }
}

/** The aim the backstory sets up, as the character's long-term goal — locked from the start (Max, 2026-11-26: a
 * backstory's goal is long term and unchangeable; the world was just built from it). One per character. */
async function addBackstoryGoal(slug: string, characterId: string, goal: Extracted['goal']): Promise<void> {
  const text = goal?.description?.trim();
  if (!text) return;
  const goals = await readGoals(slug);
  if (goals.some(g => g.ownerType === 'player' && g.ownerId === characterId && g.tier === 'long' && g.builtIntoWorld)) return;
  const milestones = (goal!.milestones ?? []).map(m => m?.trim()).filter((m): m is string => !!m).map(description => ({ id: randomUUID(), description, completed: false }));
  goals.push({ id: randomUUID(), ownerType: 'player', ownerId: characterId, tier: 'long', description: text, status: 'active', milestones, builtIntoWorld: true, createdAt: new Date().toISOString() });
  await writeGoals(slug, goals);
}

/** Whether world generation has finished — its passes rebuild and prune the map until then. */
async function worldReady(slug: string): Promise<boolean> {
  if ((await getWorldMeta(slug))?.generating) return false;
  const raw = await readCampaignFile(slug, 'worldgen.json');
  if (!raw) return true;
  try { return !!(JSON.parse(raw) as { done?: boolean }).done; } catch { return true; }
}

const inFlight = new Set<string>();

/** One character's backstory into the world. Does nothing (the character stays unsynced, to be
 * picked up by syncPendingBackstories) while the world is still generating. Never throws. */
export async function syncCharacterToWorldLore(slug: string, character: Character): Promise<void> {
  const key = `${slug}/${character.id}`;
  if (inFlight.has(key)) return;
  inFlight.add(key);
  try {
    if ((await getWorldMeta(slug))?.type !== 'campaign' || !(await worldReady(slug))) return;
    const config = await getConfig();
    if (process.env.NODE_ENV === 'development' && config.devSkipBackstoryIntegration) return;
    const map = await readWorldMap(slug);
    if (character.backstory?.trim() && map) {
      const manifest = await readManifest(slug);
      const fallback = manifest?.currentLocation && map.locations[manifest.currentLocation] ? manifest.currentLocation
        : Object.entries(map.locations).find(([, l]) => l.kind === 'settlement')?.[0];
      if (!fallback) return;
      const raw = await planningStream(slug, 'loreSync', `${character.name}'s backstory into the world`, getFeatureProvider(config, 'worldLoreSync'),
        buildBackstoryExtractPrompt(await readCampaignFile(slug, 'world.md') ?? '', character, anchorList(map)));
      const extracted = parseLlmJson<Extracted>(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim());
      const plan = planBackstory(extracted, map, fallback);
      await applyPlan(slug, character, plan, fallback);
      await addBackstoryGoal(slug, character.id, extracted.goal);
      console.log(`[lore-sync] ${character.name}: +${plan.npcs.length} npcs, +${plan.places.length} places, +${plan.quests.length} quests`);
    }
    await updateCharacter(slug, character.id, c => ({ ...c, loreSyncedAt: new Date().toISOString() }));
  } catch (err) {
    logError('backstorySync:syncCharacterToWorldLore', err);
  } finally {
    inFlight.delete(key);
  }
}

/** Every character not yet synced, one at a time — called once world generation completes, and
 * covers a server restart in between. */
export async function syncPendingBackstories(slug: string): Promise<void> {
  for (const c of await listCharacters(slug)) if (!c.loreSyncedAt) await syncCharacterToWorldLore(slug, c);
}
