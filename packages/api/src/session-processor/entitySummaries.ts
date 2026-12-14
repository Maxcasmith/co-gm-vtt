import path from 'path';
import { readPlan } from '@/quests/plan.ts';
import { handInBlock, onSitesRevealed, planBlock, resolverHere } from '@/quests/progress.ts';
import { listEntitySlugs, readEntity, writeEntityPart, resolveLocationSlug, readWorldMap, getCharacter, CAMPAIGNS_DIR, readManifest, skyOf, readQuests, readQuestsById, listQuestIds, readEntityQuestIds, readQuestlines, readQuestlinesById } from '../storage.ts';
import { getTextStore } from '../storage/index.ts';
import { type StoryProviderAdapter } from '../providers/index.ts';
import { sceneFor, audienceTracks, groupTrack, type ChatAudience } from '../partyGroups.ts';
import { buildPoiContent, poisHere } from '@/poiContent.ts';
import { eventBrief, insideSettlement, mapContext, voyageContext, nearbyPlaceSlugs, placeAt, playerDescription, settlementOf, trackHex } from '../worldMap.ts';
import { vibeLine } from '@/establishments/place.ts';
import { ensureBoard, expireBoard, stockBoard } from '../missives.ts';
import { readEvents } from '@/storyEvents/store.ts';
import { eventsBlock } from '@/storyEvents/context.ts';
import { townStreetsContext } from '../townStreets.ts';
import { factionsDigest } from '../worldGen.ts';
import { looksLines } from '../prompts.ts';
import { buildResolvePrompt, type EntityType } from './prompts.ts';
import { formatWorldTime, hasFeature, heatAt, potionSummary, regionAt, skyLine, timeOfDay, trackTown } from 'shared';
import type { ChatPayload, EventEffect, Hex, WorldMapState, Character, CurrencyDenomination, Quest } from 'shared';
import { logError } from '../logger.ts';
import { planningStream } from '../planningProgress.ts';
import { narrate } from './index.ts';

export const ENTITY_TYPES: EntityType[] = ['npc', 'faction', 'location', 'character', 'nemesis'];

// ── YAML parsing ─────────────────────────────────────────────────────────────
// ponytail: hand-rolled parser for the simple list-of-objects shape the AI returns

export interface TriageEntity { slug: string; type: EntityType; reason: string }

export function parseTriageYaml(raw: string): { touched: TriageEntity[]; new: TriageEntity[] } {
  const result: { touched: TriageEntity[]; new: TriageEntity[] } = { touched: [], new: [] };
  let current: TriageEntity[] | null = null;
  let item: Partial<TriageEntity> = {};

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === 'touched:') { current = result.touched; continue; }
    if (trimmed === 'new:') { current = result.new; continue; }
    if (!current) continue;
    if (trimmed.startsWith('- slug:')) {
      if (item.slug) current.push(item as TriageEntity);
      item = { slug: trimmed.replace('- slug:', '').trim() };
    } else if (trimmed.startsWith('type:')) {
      item.type = trimmed.replace('type:', '').trim() as EntityType;
    } else if (trimmed.startsWith('reason:')) {
      item.reason = trimmed.replace('reason:', '').trim().replace(/^"|"$/g, '');
    }
  }
  if (item.slug && current) current.push(item as TriageEntity);
  return result;
}

export function parseSessionNotesYaml(raw: string): string[] {
  const notes: string[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('- ')) continue;
    const text = trimmed.slice(2).trim().replace(/^"|"$/g, '');
    if (text) notes.push(text);
  }
  return notes;
}

function parseCascadeYaml(raw: string): TriageEntity[] {
  const items: TriageEntity[] = [];
  let item: Partial<TriageEntity> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === 'cascade: []' || trimmed === 'cascade:') continue;
    if (trimmed.startsWith('- slug:')) {
      if (item.slug) items.push(item as TriageEntity);
      item = { slug: trimmed.replace('- slug:', '').trim() };
    } else if (trimmed.startsWith('type:')) {
      item.type = trimmed.replace('type:', '').trim() as EntityType;
    } else if (trimmed.startsWith('reason:')) {
      item.reason = trimmed.replace('reason:', '').trim().replace(/^"|"$/g, '');
    }
  }
  if (item.slug) items.push(item as TriageEntity);
  return items;
}

// ── helpers ───────────────────────────────────────────────────────────────────

export async function getPartyCharacters(campaignSlug: string): Promise<Character[]> {
  const partyPath = path.join(CAMPAIGNS_DIR, campaignSlug, 'party');
  const ids = await getTextStore().list(partyPath);
  const chars = await Promise.all(ids.map(id => getCharacter(campaignSlug, id)));
  return chars.filter((c): c is Character => c !== null);
}

export async function getCharacterNames(campaignSlug: string): Promise<string[]> {
  return (await getPartyCharacters(campaignSlug)).map(c => c.name);
}

const CURRENCY_DENOMS: CurrencyDenomination[] = ['platinum', 'gold', 'electrum', 'silver', 'bronze'];

// So MANAGER MODE ("what's in my inventory") answers from what the character actually has,
// not whatever the model improvises — the prompt used to receive only bare names.
/** Class/subclass features the narrator plays, by feature name — what each lets the hero do. */
const NARRATED_FEATURES: Record<string, string> = {
  'Second-Story Work': 'climbs at their full Speed (a Climb Speed) and jumps using Dexterity instead of Strength',
  Roving: 'has a Climb Speed and a Swim Speed equal to their Speed',
  'Acrobatic Movement': 'can move along vertical surfaces and across liquids on their turn without falling, while unarmored and without a Shield',
};

function formatCharacterSummary(char: Character): string {
  const items = (char.inventory ?? []).map(i => i.quantity && i.quantity > 1 ? `${i.name} (x${i.quantity})` : i.name);
  const coins = CURRENCY_DENOMS
    .map(d => [d, char[d] ?? 0] as const)
    .filter(([, amount]) => amount > 0)
    .map(([d, amount]) => `${amount} ${d}`);
  const exhaustion = char.exhaustion ? `; Exhaustion level ${char.exhaustion} (−${char.exhaustion * 2} to d20 tests, applied automatically)` : '';
  // What the story gave them (the Director's MARK) — every narrator plays it.
  const marks = char.marks?.length ? `; bears ${char.marks.map(m => `${m.name} (${m.effect})`).join('; ')}` : '';
  // Potions they're under (combat/runtime/potions.ts) — some parts (flying, darkvision) only the narrator plays.
  const potions = char.activePotions?.length ? `; under ${potionSummary(char.activePotions)}` : '';
  // Features with no engine of their own, which the narrator plays (climbing and jumping aren't modelled).
  const narrated = Object.entries(NARRATED_FEATURES).filter(([f]) => hasFeature(char, f)).map(([, text]) => text);
  const traits = narrated.length ? `; ${narrated.join('; ')}` : '';
  // Gender and the player's appearance text so narration gets pronouns and looks right.
  const looks = looksLines(char).trim().split('\n').filter(Boolean).join('; ');
  return `- ${char.name}${looks ? ` (${looks})` : ''}: inventory — ${items.length ? items.join(', ') : 'nothing'}; currency — ${coins.length ? coins.join(', ') : 'none'}${exhaustion}${marks}${potions}${traits}`;
}

export const summarizeParty = (chars: Character[]) => chars.length ? chars.map(formatCharacterSummary).join('\n') : '(no party members yet)';

export async function getCharacterSummaries(campaignSlug: string): Promise<string> {
  return summarizeParty(await getPartyCharacters(campaignSlug));
}

// Gives the triage prompt enough to recognize "Widdershins Lane" as the same place as an
// existing entities/location/the-lane-behind-the-sooted-swan.md stub filed under a generic
// name — a bare slug list has no content for the "match by description" rule to work from.
export function summarizeEntity(content: string): string {
  const frontmatterName = content.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const body = content.replace(/^---[\s\S]*?---\n?/, '');
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
  const heading = lines.find(l => l.startsWith('#'))?.replace(/^#+\s*/, '');
  const firstDetail = lines.find(l => !l.startsWith('#'));
  return [frontmatterName ?? heading, firstDetail].filter(Boolean).join(' — ').slice(0, 150);
}

/** A session log up to this long goes whole to an entity triage picked out under a name the log never says. */
const WHOLE_LOG_LINES = 300;
const PAD = 4;

const asLines = (log: ChatPayload[]) => log.map(m => `[${m.senderName}]: ${m.text}`).join('\n');

/** The session lines an entity's write-up reads. `sessionWide`: its name never comes up word for word, so it reads the
 * session instead (only for an entity triage picked out, `reason` being why) — whole when short, else the lines around
 * the words of its name and the reason. Without a reason (a cascade entity) it gets no lines, as before. */
function excerpts(log: ChatPayload[], entitySlug: string, reason?: string): { text: string; sessionWide: boolean } {
  const terms = [entitySlug, entitySlug.replace(/^the-/, '')].map(s => s.replace(/-/g, ' ').toLowerCase());
  const relevant = log.filter(m => terms.some(t => m.text.toLowerCase().includes(t) || m.senderName.toLowerCase().includes(t)));
  if (relevant.length || !reason) return { text: asLines(relevant), sessionWide: false };
  if (log.length <= WHOLE_LOG_LINES) return { text: asLines(log), sessionWide: true };
  const words = new Set(`${entitySlug.replace(/-/g, ' ')} ${reason}`.toLowerCase().match(/[a-z']{5,}/g) ?? []);
  const near = new Set<number>();
  log.forEach((m, i) => {
    if (!(m.text.toLowerCase().match(/[a-z']{5,}/g) ?? []).some(w => words.has(w))) return;
    for (let j = Math.max(0, i - PAD); j <= Math.min(log.length - 1, i + PAD); j++) near.add(j);
  });
  const picked = [...near].sort((a, b) => a - b).slice(-WHOLE_LOG_LINES).map(i => log[i]!);
  return { text: asLines(picked.length ? picked : log.slice(-WHOLE_LOG_LINES)), sessionWide: true };
}

/** A location the triage/cascade model named by a variant slug is rewritten into the existing
 * file, not forked into a new one (resolveLocationSlug). Mutates `entity`. */
export async function canonicalizeLocation(campaignSlug: string, entity: TriageEntity): Promise<void> {
  if (entity.type === 'location') entity.slug = await resolveLocationSlug(campaignSlug, entity.slug);
}

export async function resolveEntity(
  campaignSlug: string,
  type: EntityType,
  slug: string,
  log: ChatPayload[],
  characters: string[],
  today: string,
  provider: StoryProviderAdapter,
  /** Why triage picked this entity out of the session (absent for a cascade entity). */
  reason?: string,
): Promise<{ cascade: TriageEntity[] }> {
  const [context, notes] = await Promise.all([
    readEntity(campaignSlug, type, slug, ['profile', 'background', 'current-state', 'interactions', 'relationships']),
    readEntity(campaignSlug, type, slug, ['notes']),
  ]);
  const { text: chatExcerpts, sessionWide } = excerpts(log, slug, reason);
  const prompt = buildResolvePrompt(type, slug, context, notes, chatExcerpts, characters, today, sessionWide ? reason : undefined);
  const response = await planningStream(campaignSlug, 'resolveEntity', `Writing up ${slug}`, provider, prompt);

  const [fileContent, cascadeSection] = response.split('===CASCADE===');
  if (fileContent?.trim()) {
    const clean = fileContent.trim()
      .replace(/^```(?:yaml|markdown|md)?\n?/i, '')
      .replace(/\n?```\s*$/, '');
    // A trailing ## Current State is the live-state part's, not the notes'.
    const at = clean.search(/^## Current State\s*$/m);
    await writeEntityPart(campaignSlug, type, slug, 'notes', (at === -1 ? clean : clean.slice(0, at)).trim() + '\n');
    if (at !== -1) await writeEntityPart(campaignSlug, type, slug, 'current-state', clean.slice(at).trim() + '\n');
  }
  const cascade = cascadeSection ? parseCascadeYaml(cascadeSection) : [];
  return { cascade };
}

async function readWorldFile(campaignSlug: string, filename: string): Promise<string | null> {
  try {
    return await getTextStore().get(path.join(CAMPAIGNS_DIR, campaignSlug, filename));
  } catch (err) {
    logError('session-processor/index:readWorldFile', err);
    return null;
  }
}

const slugToName = (slug: string) => slug.split('-').map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ');

/** Places the party knows of, outside the town they're in, that the last few lines of chat name —
 * what ordinary people could say about each (its opening description and "Of note" line, never DM
 * Notes), so asking "what's Tarnhold like?" isn't answered from the name alone. */
export async function mentionedPlaces(campaignSlug: string, audience: ChatAudience, recent: string): Promise<string | null> {
  const map = await readWorldMap(campaignSlug);
  if (!map) return null;
  const town = trackTown(map, await groupTrack(campaignSlug, await audienceTracks(campaignSlug, audience)));
  const norm = (t: string) => ` ${t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '')} `;
  const text = norm(recent);
  const hits = Object.entries(map.locations)
    .filter(([slug, l]) => l.kind !== 'region' && (l.revealed || l.known) && (!town || settlementOf(map, slug) !== town) && text.includes(norm(l.name)))
    .slice(0, 3);
  const blocks = await Promise.all(hits.map(async ([slug, l]) => {
    const md = await readEntity(campaignSlug, 'location', slug, ['profile']);
    const known = [md && playerDescription(md), md?.match(/^Of note:.*$/m)?.[0]].filter(Boolean).join('\n');
    return known ? `### Common knowledge — ${l.name}${insideSettlement(map, slug) ? ` (in ${map.locations[settlementOf(map, slug)!]?.name})` : ''}\n${known}` : null;
  }));
  const out = blocks.filter(Boolean);
  return out.length ? `${out.join('\n\n')}\n\n(Only what's written above is known about these places from here — anyone asked about them says no more, and says "I couldn't say" rather than inventing.)` : null;
}

/** An open quest's text for the DM. A cover notice: what the party read, and the real job its giver has yet to tell
 * them, with the tag for the reply where they do — named here, beside the quest, as hand-ins are (progress.ts). */
export function questWhat(q: Pick<Quest, 'id' | 'description' | 'posted'>): string {
  return q.posted ? `Posted as: "${q.posted}" The real job, which the party doesn't know yet: ${q.description} Only its giver tells it; the reply where they do carries [[QUEST_REVEAL:${q.id}]].` : q.description;
}

/** `audience` picks whose scene (location, NPCs, factions) this describes — a split group's own, or the manifest's. */

export async function buildEntitySummaries(campaignSlug: string, audience: ChatAudience = 'all'): Promise<string> {
  const lines: string[] = [];

  // World bible — generated campaigns use world.md (factions are entities, below); modules use dm-brief.md
  for (const filename of ['world.md', 'dm-brief.md']) {
    const content = await readWorldFile(campaignSlug, filename);
    const cap = filename === 'dm-brief.md' ? 4000 : 1000;
    if (content) lines.push(`### ${filename}\n${content.slice(0, cap)}`);
  }

  // Characters — always load (the active party)
  const charSlugs = await listEntitySlugs(campaignSlug, 'character');
  for (const slug of charSlugs) {
    const content = await readEntity(campaignSlug, 'character', slug);
    if (content) lines.push(`### character/${slug}\n${content.slice(0, 500)}`);
  }

  const manifest = await readManifest(campaignSlug);
  const tracks = await audienceTracks(campaignSlug, audience);
  const scene = manifest ? await sceneFor(campaignSlug, manifest, tracks) : null;

  // Quests — pending shown as story beats to trigger, active shown as ongoing goals
  // Only hooks tied to where the party is (or to an NPC standing there) — a quest based across
  // town isn't the DM's to push mid-scene. Found through the ids hooked on those entities, so the
  // world's pile of undiscovered quests is never read. No location yet (cold start) = any three.
  const here = scene ?? manifest;
  const localIds = here?.currentLocation
    ? (await Promise.all([
      readEntityQuestIds(campaignSlug, 'location', here.currentLocation),
      ...here.npcs.map(n => readEntityQuestIds(campaignSlug, 'npc', n)),
    ])).flat()
    : (await listQuestIds(campaignSlug, 'undiscovered')).slice(0, 3);
  const pendingQuests = (await readQuestsById(campaignSlug, localIds)).filter(q => q.status === 'undiscovered').slice(0, 3);
  const activeQuests = await readQuests(campaignSlug, ['open']);
  if (pendingQuests.length) {
    const section = pendingQuests.map(q => {
      // A quest's relatedNpc is a concrete cross-reference to an entity file — spell it out when
      // that NPC is actually in the current scene instead of leaving the match to inference (the
      // gap that let "an old lamplighter" and NPC Obed Marsh sit unlinked in the same session).
      const inScene = q.relatedNpc && here?.npcs.includes(q.relatedNpc);
      // Only its giver offers it: anyone else raising the same trouble is a quest of their own (quests/effects.ts).
      const flag = inScene ? ` [${q.relatedNpc} is in the current scene — this is their hook]` : q.relatedNpc ? ` [${q.relatedNpc}'s to offer — nobody else's]` : '';
      return `- ${q.id}: ${q.name} — ${q.description}${flag}`;
    }).join('\n');
    lines.push(`### Undiscovered quests (hooks at the party's current location — introduce at a natural seam, never forced)\n${section}`);
  }
  if (activeQuests.length) {
    // A planned quest shows the stage it's in (quests/progress.ts planBlock) — a site found since last turn moves it on first.
    await onSitesRevealed(campaignSlug);
    const [plans, questlines] = await Promise.all([Promise.all(activeQuests.map(q => readPlan(campaignSlug, q.id))), readQuestlinesById(campaignSlug, activeQuests.map(q => q.questlineId))]);
    const section = activeQuests.map((q, i) => {
      const log = q.log.length ? `\n  - ${q.log.map(e => `${e.date}: ${e.text}`).join('\n  - ')}` : '';
      return `- ${q.id}: ${q.name} — ${questWhat(q)}${log}${plans[i] ? `\n${planBlock(plans[i]!, q, questlines.find(l => l.id === q.questlineId) ?? null)}` : ''}`;
    }).join('\n');
    lines.push(`### Open quests (player is tracking these — push toward resolution)\n${section}`);
  }
  // Pending world events (storyEvents/context.ts): the open quests' and any whose notes land on this scene.
  const [events, eventMap] = await Promise.all([readEvents(campaignSlug), readWorldMap(campaignSlug)]);
  const open = new Set(activeQuests.map(q => q.id));
  const inScene = (fx: EventEffect) => (fx.type === 'notes:add' || fx.type === 'notes:strike') && (fx.entity.slug === here?.currentLocation || !!here?.npcs.includes(fx.entity.slug));
  const due = eventsBlock(events.filter(e => (e.linkedQuest && open.has(e.linkedQuest)) || e.effects.some(inScene)), eventMap);
  if (due) lines.push(due);
  // Questlines whose every goal is met, waiting for the party to go back to whoever settles up (docs/QUESTLINES.md).
  const complete = await readQuestlines(campaignSlug, ['complete']);
  if (complete.length) lines.push(`### Ready to hand in\n${complete.map(l => handInBlock(l, resolverHere(l, here))).join('\n')}`);

  if (!manifest || !here) return lines.join('\n\n') || '(no entity notes yet)';

  lines.push(`### World Time\n${formatWorldTime(manifest.worldTimeSecs ?? 43200)}`);
  // Before the cold-start branch — a group out in open country has no current location but is
  // still somewhere on the map.
  const worldMap = await readWorldMap(campaignSlug);
  const track = await groupTrack(campaignSlug, tracks);
  const heat = worldMap ? heatAt(worldMap, trackHex(worldMap, track)) : undefined;
  lines.push(`### Weather outdoors — what anyone under the open sky sees and feels\n${skyLine(skyOf(campaignSlug, manifest, heat), timeOfDay(manifest.worldTimeSecs ?? 43200) === 'night')}`);
  // Places near the group — every place-name list below is scoped to these, never the whole world.
  const nearby = worldMap ? new Set(nearbyPlaceSlugs(worldMap, trackHex(worldMap, track))) : null;
  const voyage = worldMap && voyageContext(worldMap);
  if (worldMap && voyage) {
    // At sea or in the air: no hex, no places nearby — just the voyage.
    lines.push(`### Where the party is now — on a voyage. This is ground truth\n${voyage}`);
  } else if (worldMap) {
    lines.push(`### Where the group is now — world map (hex = 1 league). This is ground truth: if the chat last showed them somewhere else, they've since moved\n${mapContext(worldMap, track)}`);
    // An inn, a smithy, a home: how it is inside right now, rolled for this band of the day (establishments/).
    const vibe = here.currentLocation && await vibeLine(campaignSlug, worldMap, here.currentLocation, manifest.worldTimeSecs ?? 43200);
    if (vibe) lines.push(`### The mood inside — play the scene to it\n${vibe}`);
    const brief = eventBrief(worldMap, track);
    if (brief) lines.push(`### Travel event — DM EYES ONLY (play this now)\n${brief}`);
    lines.push(...await regionContext(campaignSlug, worldMap, trackHex(worldMap, track), here.currentLocation));
  } else {
    // No map (one-shots, modules): no regions to scope by — the world's powers, in brief.
    const factions = await factionsDigest(campaignSlug);
    if (factions) lines.push(`### Factions\n${factions.slice(0, 1000)}`);
  }

  // Out in open country on a map there's no place to describe — the map section above says where
  // they are. Only a map-less campaign gets the cold-start index: on a map it invited the DM to
  // "place the players", and a group 6 leagues out was put back at the last town it narrated.
  if (!here.currentLocation && !worldMap) {
    // Cold start, no map — no scene established yet. Build a compact world index so the DM
    // knows the geography and can place the players correctly from turn one.
    const locationSlugs = (await listEntitySlugs(campaignSlug, 'location')).filter(s => !nearby || nearby.has(s));
    // ponytail: NPCs aren't placed on the map, so this can't be scoped by region — capped instead.
    // Cold start is rare (world gen sets a starting location); scope by the NPC's location if it bites.
    const npcSlugs = (await listEntitySlugs(campaignSlug, 'npc')).slice(0, 40);
    const factionSlugs = await listEntitySlugs(campaignSlug, 'faction');
    if (locationSlugs.length) lines.push(`### World Locations\n${locationSlugs.map(slugToName).join('\n')}`);
    if (npcSlugs.length) lines.push(`### Key NPCs\n${npcSlugs.map(slugToName).join('\n')}`);
    if (factionSlugs.length) lines.push(`### Factions\n${factionSlugs.map(slugToName).join('\n')}`);
    return lines.join('\n\n') || '(no entity notes yet)';
  }

  // The town's missive board: where it hangs (a town without one gets one now), and a bare or stale one stocked in
  // the background (missives.ts stockBoard) so a read finds its notices ready.
  const town = worldMap ? trackTown(worldMap, track) : undefined;
  const board = worldMap && town ? await ensureBoard(campaignSlug, worldMap, town) : null;
  if (board) {
    // Cleared first, awaited: the place read below mustn't show the DM yesterday's notices.
    await expireBoard(campaignSlug, board, manifest.worldTimeSecs ?? 43200);
    void stockBoard(campaignSlug, worldMap!, town!, board, manifest.worldTimeSecs ?? 43200).catch(err => logError('entitySummaries:stockBoard', err));
    lines.push(`### Missive board
In ${worldMap!.locations[town!]?.name ?? town}: at ${worldMap!.locations[board]?.name ?? slugToName(board)}.`);
  }
  // Only while in the town itself (trackTown is the explicit "in town", not just its hex).
  const streets = worldMap && town ? await townStreetsContext(campaignSlug, worldMap, town, here.currentLocation ?? null) : null;
  if (streets) lines.push(streets);

  // Points of interest here (poiContent.ts): the place the group is at, and any out in the world on or beside its hex —
  // each one's hook and reward written now if no rumor wrote them first. The current place's shows with it below.
  const pois = worldMap ? await poisHere(campaignSlug, audience) : [];
  await Promise.all(pois.map(slug => buildPoiContent(campaignSlug, slug, audience)));
  const aside = (await Promise.all(pois.filter(s => s !== here.currentLocation).map(s => readEntity(campaignSlug, 'location', s, ['profile', 'poi'])))).filter(Boolean);
  if (aside.length) lines.push(`### Points of interest beside the group (they see it from here)\n${aside.join('\n\n')}`);

  // Current location — full content (scene text + DM notes)
  const locContent = here.currentLocation && await readEntity(campaignSlug, 'location', here.currentLocation);
  if (locContent) lines.push(`### location/${here.currentLocation} [CURRENT]\n${locContent}`);

  // NPCs and factions in current scene — full content, not truncated. A blind character-count
  // slice here used to silently drop whatever fell past the cutoff, including the DM Notes
  // section (an NPC's actual secret/true identity) on any entity that had grown past ~800 chars
  // after a single session. See ADD-IT-TO-THE-LATERBASE.md for the cost/latency tradeoff this
  // reintroduces once an entity file grows large over a long campaign.
  for (const slug of here.npcs) {
    const content = await readEntity(campaignSlug, 'npc', slug);
    if (content) lines.push(`### npc/${slug}\n${content}`);
  }
  for (const slug of here.factions) {
    const content = await readEntity(campaignSlug, 'faction', slug);
    if (content) lines.push(`### faction/${slug}\n${content}`);
  }

  // Adjacent zones — names only so DM can narrate transitions
  if (here.connectedZones.length) {
    lines.push(`### Connected zones\n${here.connectedZones.join(', ')}`);
  }

  // Every place already on file, so the DM reuses an existing name instead of inventing a variant
  // that forks a second file for the same place. resolveLocationSlug catches loose variants anyway;
  // this stops the ones it can't ("the Swan" for "The Sooted Swan").
  // Not while outside a town: its interior stays unnamed until the party walks in.
  const inTown = !!worldMap && !!trackTown(worldMap, track);
  const knownPlaces = (await listEntitySlugs(campaignSlug, 'location')).filter(s => (!nearby || nearby.has(s)) && (inTown || !worldMap || !insideSettlement(worldMap, s)));
  if (knownPlaces.length) {
    // A place inside a different town than the group's is tagged "(in Town)" so the DM can't treat it as local.
    const inOtherTown = (s: string) => {
      const home = worldMap && settlementOf(worldMap, s);
      return home && home !== town && insideSettlement(worldMap, s) ? ` (in ${worldMap.locations[home]?.name ?? slugToName(home)})` : '';
    };
    lines.push(`### Known places (reuse these exact names in tags — never a variant of one)\n${knownPlaces.map(s => slugToName(s) + inOtherTown(s)).join(', ')}`);
  }

  return lines.join('\n\n') || '(no entity notes yet)';
}

/** The region, its faction, and the settlement the group is in — how the world works right here
 * (world generation's profile and background parts). Same size wherever the group is, however big
 * the world. A place inside a town counts as the town. */
export async function regionContext(campaignSlug: string, map: WorldMapState, hex: Hex, currentLocation: string | null): Promise<string[]> {
  const lines: string[] = [];
  const region = regionAt(map, hex);
  const current = currentLocation ? map.locations[currentLocation] : undefined;
  const settlement = current?.kind === 'settlement' ? currentLocation : current?.parent && map.locations[current.parent]?.kind === 'settlement' ? current.parent : placeAt(map, hex);
  if (region) {
    const md = await readEntity(campaignSlug, 'location', region, ['profile', 'background']);
    if (md) lines.push(`### Region — ${map.locations[region]!.name}\n${md}`);
    const faction = md?.match(/\*\*Faction:\*\* \[\[([^\]]+)\]\]/)?.[1];
    const factionMd = faction ? await readEntity(campaignSlug, 'faction', faction, ['profile', 'background', 'current-state']) : null;
    if (factionMd) lines.push(`### Region's faction\n${factionMd}`);
  }
  if (settlement && settlement !== currentLocation && settlement !== region) {
    const md = await readEntity(campaignSlug, 'location', settlement, ['profile', 'background', 'current-state', 'seal']);
    if (md) lines.push(`### Settlement — ${map.locations[settlement]!.name}\n${md}`);
  }
  return lines;
}

// ── DM brief generation ───────────────────────────────────────────────────────
