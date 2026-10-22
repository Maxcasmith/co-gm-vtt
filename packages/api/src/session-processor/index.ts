import path from 'path';
import { randomUUID } from 'crypto';
import {
  readChatLog, listEntitySlugs, readEntity, writeEntityPart, appendEntityNotes, archiveChatLog, resolveLocationSlug, readWorldMap,
  getCharacter, getWorldMeta, writeWorldMeta, CAMPAIGNS_DIR, readManifest, writeManifest, skyOf,
  readQuests, readQuestsById, listQuestIds, upsertQuests, readEntityQuestIds, QUEST_STATUSES, VISIBLE_QUEST_STATUSES, readCampaignFile, readGoals, writeGoals,
  readPlotHooks, readPlotArcs, writePlotArcs, markPlotHookUsed, listVisitedDungeons, loadPartyAllies, readNemeses,
} from '../storage.ts';
import { withUsageTags } from '../usage.ts';
import { getTextStore } from '../storage/index.ts';
import { getConfig } from '../storage.ts';
import { getFeatureProvider, type ChatMessage, type StoryProviderAdapter } from '../providers/index.ts';
import { toSlug } from '../combat/dice.ts';
import { feelingsOf } from './npcMemory.ts';
import { holdingTalker, hostilityOf } from '../dungeon/hostility.ts';
import { readDungeonLore } from '../dungeon/lore.ts';
import { readChatContext, sceneFor, audienceTracks, groupTrack, describeOtherGroups, type ChatAudience } from '../partyGroups.ts';
import { eventBrief, insideSettlement, mapContext, nearbyPlaceSlugs, placeAt, playerDescription, settlementOf, trackHex } from '../worldMap.ts';
import { vibeLine } from '@/establishments/place.ts';
import { ensureBoard, expireBoard } from '../missives.ts';
import { factionsDigest } from '../worldGen.ts';
import { looksLines } from '../prompts.ts';
import { buildTriagePrompt, buildResolvePrompt, buildDMSystemPrompt, buildDungeonNarrationPrompt, buildDmBriefPrompt, buildSessionQuestsPrompt, buildPlotHookCandidatePrompt, buildDungeonQuestPrompt, buildStoryTagsPrompt, buildSessionNotesPrompt, buildGoalReviewPrompt, withGameResults, withTurnNote, withWorldChanges, type DmMode, type EntityType, type ExistingEntitySummary } from './prompts.ts';
import { PLOT_HOOK_TAGS, formatWorldTime, regionAt, skyLine, stripDmTags, timeOfDay, trackTown } from 'shared';
import type { AppConfig, ChatPayload, Hex, WorldMapState, Character, CurrencyDenomination, Dungeon, Quest, Goal, PlotHook, ActivePlotArc, PlotHookTag, DungeonStory } from 'shared';
import { logError } from '../logger.ts';
import { planningStream } from '../planningProgress.ts';

const ENTITY_TYPES: EntityType[] = ['npc', 'faction', 'location', 'character', 'nemesis'];

// ── YAML parsing ─────────────────────────────────────────────────────────────
// ponytail: hand-rolled parser for the simple list-of-objects shape the AI returns

interface TriageEntity { slug: string; type: EntityType; reason: string }

function parseTriageYaml(raw: string): { touched: TriageEntity[]; new: TriageEntity[] } {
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

function parseSessionNotesYaml(raw: string): string[] {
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

async function getPartyCharacters(campaignSlug: string): Promise<Character[]> {
  const partyPath = path.join(CAMPAIGNS_DIR, campaignSlug, 'party');
  const ids = await getTextStore().list(partyPath);
  const chars = await Promise.all(ids.map(id => getCharacter(campaignSlug, id)));
  return chars.filter((c): c is Character => c !== null);
}

async function getCharacterNames(campaignSlug: string): Promise<string[]> {
  return (await getPartyCharacters(campaignSlug)).map(c => c.name);
}

const CURRENCY_DENOMS: CurrencyDenomination[] = ['platinum', 'gold', 'electrum', 'silver', 'bronze'];

// So MANAGER MODE ("what's in my inventory") answers from what the character actually has,
// not whatever the model improvises — the prompt used to receive only bare names.
function formatCharacterSummary(char: Character): string {
  const items = (char.inventory ?? []).map(i => i.quantity && i.quantity > 1 ? `${i.name} (x${i.quantity})` : i.name);
  const coins = CURRENCY_DENOMS
    .map(d => [d, char[d] ?? 0] as const)
    .filter(([, amount]) => amount > 0)
    .map(([d, amount]) => `${amount} ${d}`);
  const exhaustion = char.exhaustion ? `; Exhaustion level ${char.exhaustion} (−${char.exhaustion * 2} to d20 tests, applied automatically)` : '';
  // What the story gave them (the Director's MARK) — every narrator plays it.
  const marks = char.marks?.length ? `; bears ${char.marks.map(m => `${m.name} (${m.effect})`).join('; ')}` : '';
  // Gender and the player's appearance text so narration gets pronouns and looks right.
  const looks = looksLines(char).trim().split('\n').filter(Boolean).join('; ');
  return `- ${char.name}${looks ? ` (${looks})` : ''}: inventory — ${items.length ? items.join(', ') : 'nothing'}; currency — ${coins.length ? coins.join(', ') : 'none'}${exhaustion}${marks}`;
}

const summarizeParty = (chars: Character[]) => chars.length ? chars.map(formatCharacterSummary).join('\n') : '(no party members yet)';

async function getCharacterSummaries(campaignSlug: string): Promise<string> {
  return summarizeParty(await getPartyCharacters(campaignSlug));
}

// Gives the triage prompt enough to recognize "Widdershins Lane" as the same place as an
// existing entities/location/the-lane-behind-the-sooted-swan.md stub filed under a generic
// name — a bare slug list has no content for the "match by description" rule to work from.
function summarizeEntity(content: string): string {
  const frontmatterName = content.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const body = content.replace(/^---[\s\S]*?---\n?/, '');
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
  const heading = lines.find(l => l.startsWith('#'))?.replace(/^#+\s*/, '');
  const firstDetail = lines.find(l => !l.startsWith('#'));
  return [frontmatterName ?? heading, firstDetail].filter(Boolean).join(' — ').slice(0, 150);
}

function excerpts(log: ChatPayload[], entitySlug: string): string {
  const term = entitySlug.replace(/-/g, ' ').toLowerCase();
  const relevant = log.filter(m =>
    m.text.toLowerCase().includes(term) ||
    m.senderName.toLowerCase().includes(term),
  );
  return relevant
    .map(m => `[${m.senderName}]: ${m.text}`)
    .join('\n') || '';
}

/** A location the triage/cascade model named by a variant slug is rewritten into the existing
 * file, not forked into a new one (resolveLocationSlug). Mutates `entity`. */
async function canonicalizeLocation(campaignSlug: string, entity: TriageEntity): Promise<void> {
  if (entity.type === 'location') entity.slug = await resolveLocationSlug(campaignSlug, entity.slug);
}

async function resolveEntity(
  campaignSlug: string,
  type: EntityType,
  slug: string,
  log: ChatPayload[],
  characters: string[],
  today: string,
  provider: StoryProviderAdapter,
): Promise<{ cascade: TriageEntity[] }> {
  const [context, notes] = await Promise.all([
    readEntity(campaignSlug, type, slug, ['profile', 'background', 'current-state', 'interactions', 'relationships']),
    readEntity(campaignSlug, type, slug, ['notes']),
  ]);
  const chatExcerpts = excerpts(log, slug);
  const prompt = buildResolvePrompt(type, slug, context, notes, chatExcerpts, characters, today);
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
      const flag = inScene ? ` [${q.relatedNpc} is in the current scene — this is their hook]` : '';
      return `- ${q.id}: ${q.name} — ${q.description}${flag}`;
    }).join('\n');
    lines.push(`### Undiscovered quests (hooks at the party's current location — introduce at a natural seam, never forced)\n${section}`);
  }
  if (activeQuests.length) {
    const section = activeQuests.map(q => {
      const log = q.log.length ? `\n  - ${q.log.map(e => `${e.date}: ${e.text}`).join('\n  - ')}` : '';
      return `- ${q.id}: ${q.name} — ${q.description}${log}`;
    }).join('\n');
    lines.push(`### Open quests (player is tracking these — push toward resolution)\n${section}`);
  }

  if (!manifest || !here) return lines.join('\n\n') || '(no entity notes yet)';

  lines.push(`### World Time\n${formatWorldTime(manifest.worldTimeSecs ?? 43200)}`);
  lines.push(`### Weather outdoors — what anyone under the open sky sees and feels\n${skyLine(skyOf(campaignSlug, manifest), timeOfDay(manifest.worldTimeSecs ?? 43200) === 'night')}`);

  // Before the cold-start branch — a group out in open country has no current location but is
  // still somewhere on the map.
  const worldMap = await readWorldMap(campaignSlug);
  const track = await groupTrack(campaignSlug, tracks);
  // Places near the group — every place-name list below is scoped to these, never the whole world.
  const nearby = worldMap ? new Set(nearbyPlaceSlugs(worldMap, trackHex(worldMap, track))) : null;
  if (worldMap) {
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

  // The town's missive board: where it hangs (a town without one gets one now), and a stale one
  // cleared before the current place is read so the next read improvises fresh notices.
  const town = worldMap ? trackTown(worldMap, track) : undefined;
  const board = worldMap && town ? await ensureBoard(campaignSlug, worldMap, town) : null;
  if (board) {
    await expireBoard(campaignSlug, board, manifest.worldTimeSecs ?? 43200);
    lines.push(`### Missive board
In ${worldMap!.locations[town!]?.name ?? town}: at ${worldMap!.locations[board]?.name ?? slugToName(board)}.`);
  }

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

export interface DmBriefResult {
  startingLocationSlug: string;
  dmBrief: string;
  initialQuests?: Array<{ id: string; name: string; description: string }>;
  acts?: Array<{ act: number; conditions: string[] }>;
}

export async function generateDmBrief(
  moduleName: string,
  locationSlugs: string[],
  npcSlugs: string[],
  factionSlugs: string[],
): Promise<DmBriefResult> {
  const config = await getConfig();
  const provider = getFeatureProvider(config, 'dmBrief');
  const prompt = buildDmBriefPrompt(moduleName, locationSlugs, npcSlugs, factionSlugs);
  const raw = await provider.complete(prompt);
  console.log('[dm-brief] raw response:\n', raw);
  const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
  const parsed = JSON.parse(cleaned) as DmBriefResult;
  // Guard: ensure the slug is actually in the provided list
  if (!locationSlugs.includes(parsed.startingLocationSlug)) {
    parsed.startingLocationSlug = locationSlugs[0] ?? '';
  }
  return parsed;
}

// ── Session quest generation ──────────────────────────────────────────────────

// Grounds a quest's invented cast as real entity files from the moment it's seeded, instead of
// leaving them as names that only exist inside quest description text — mirrors
// routes/campaigns.ts's syncCharacterToWorldLore (same "skip anything that collides with an
// existing slug" rule: a same-named entity is almost certainly the established one, and this
// pass must never clobber hand-authored lore). Returns the resolved slug for every entity passed
// in (whether newly created here or already on disk) so the caller can link a Quest record to it
// — see relatedNpc/relatedLocation on Quest.
async function seedNamedEntities(
  campaignSlug: string, originLabel: string, entities: Array<{ name: string; type: 'npc' | 'faction' | 'location'; description: string }>,
): Promise<Array<{ name: string; type: 'npc' | 'faction' | 'location'; slug: string }>> {
  return Promise.all(entities.filter(e => e.name?.trim()).map(async e => {
    const slug = e.type === 'location' ? await resolveLocationSlug(campaignSlug, e.name) : toSlug(e.name);
    const existingSlugs = await listEntitySlugs(campaignSlug, e.type);
    if (!existingSlugs.includes(slug)) {
      await writeEntityPart(campaignSlug, e.type, slug, 'profile', `# ${e.name}\n\n${e.description}\n`);
      await appendEntityNotes(campaignSlug, e.type, slug, `Introduced by "${originLabel}".`, e.type === 'location' ? '## Scene Notes' : '## Observed');
    }
    return { name: e.name, type: e.type, slug };
  }));
}

const UNDISCOVERED_THRESHOLD = 2;

// Deterministic pre-filter — the only judgment call left to the LLM is Task 3 in
// buildPlotHookCandidatePrompt (does this one fit well enough to beat an invented alternative).
// Empty storyTags means "not yet known" (see WorldMeta.storyTags), not "nothing fits" — every
// not-yet-used hook stays eligible until play has actually proven a theme, at which point overlap
// starts breaking ties toward what this campaign has shown itself to be about.
function pickEligiblePlotHook(hooks: PlotHook[], campaignSlug: string, storyTags: string[]): PlotHook | undefined {
  const eligible = hooks.filter(h =>
    !h.usedIn.some(u => u.campaignId === campaignSlug) &&
    (storyTags.length === 0 || h.tags.some(t => storyTags.includes(t))),
  );
  if (!eligible.length) return undefined;
  return eligible
    .map(h => ({ hook: h, overlap: h.tags.filter(t => storyTags.includes(t)).length }))
    .sort((a, b) => b.overlap - a.overlap)[0]!.hook;
}

export async function ensureSessionQuests(campaignSlug: string): Promise<void> {
  // Dungeon-crawl worlds are closed-world: quests come only from the dungeon's own seeded goals
  // (generateDungeonQuests), never invented mid-session. A campaign-wide invented quest here would be
  // untagged (no sourceDungeonId), so the dungeon narrator would never surface it — permanently
  // orphaned since there's no open-world narration path left to discover it through either.
  const meta = await getWorldMeta(campaignSlug);
  if (meta?.type === 'dungeon-crawl') return;

  const undiscoveredIds = await listQuestIds(campaignSlug, 'undiscovered');
  if (undiscoveredIds.length >= UNDISCOVERED_THRESHOLD) return;
  const quests = await readQuests(campaignSlug, VISIBLE_QUEST_STATUSES);

  try {
    const [manifest, actsRaw] = await Promise.all([
      readManifest(campaignSlug),
      readCampaignFile(campaignSlug, 'acts.json'),
    ]);

    const acts = actsRaw ? JSON.parse(actsRaw) as Array<{ act: number; conditions: string[] }> : [];
    const currentAct = manifest?.act ?? 1;
    const actConditions = acts.find(a => a.act === currentAct)?.conditions ?? [];

    const existingIds = [...undiscoveredIds, ...quests.map(q => q.id)];
    const openNames = quests.filter(q => q.status === 'open').map(q => q.name);
    const resolvedNames = quests.filter(q => q.status === 'resolved').map(q => q.name);

    const config = await getConfig();
    const provider = getFeatureProvider(config, 'questGeneration');
    const today = new Date().toISOString().slice(0, 10);

    // Pool contributes at most one quest per call — the rest of `needed` (if any) still comes from
    // plain invention below, same as before this feature existed.
    let remainingNeeded = UNDISCOVERED_THRESHOLD - undiscoveredIds.length;
    const newQuests: Quest[] = [];

    const entitySummaries = await buildEntitySummaries(campaignSlug);
    const pool = await readPlotHooks();
    const chosenHook = pickEligiblePlotHook(pool, campaignSlug, meta?.storyTags ?? []);
    if (chosenHook) {
      const candidatePrompt = buildPlotHookCandidatePrompt({
        campaignName: meta?.name ?? campaignSlug,
        entitySummaries,
        currentAct,
        actConditions,
        existingIds,
        openQuestNames: openNames,
        resolvedQuestNames: resolvedNames,
        currentLocation: manifest?.currentLocation ?? null,
        poolHook: { title: chosenHook.title, structuralRequirements: chosenHook.structuralRequirements, beats: chosenHook.beats },
      });

      const raw = await planningStream(campaignSlug, 'sessionQuestCandidates', 'Finding quests for this session', provider, candidatePrompt);
      console.log('[session-quests] plot-hook candidate raw response:\n', raw);
      const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
      const parsed = JSON.parse(cleaned) as {
        poolCandidate: {
          score: number;
          beats: Array<{ order: number; id: string; name: string; description: string }>;
          entities?: Array<{ name: string; type: 'npc' | 'faction' | 'location'; description: string }>;
        };
        inventedCandidate: { score: number; id: string; name: string; description: string };
      };

      const poolWins = parsed.poolCandidate.score > parsed.inventedCandidate.score
        && parsed.poolCandidate.beats.length === chosenHook.beats.length;

      if (poolWins) {
        const arcBeats = parsed.poolCandidate.beats
          .slice().sort((a, b) => a.order - b.order)
          .map(b => ({ order: b.order, questId: b.id, name: b.name, description: b.description }));
        const first = arcBeats[0]!;

        const seeded = await seedNamedEntities(campaignSlug, chosenHook.title, parsed.poolCandidate.entities ?? []);
        const relatedNpc = seeded.find(e => e.type === 'npc')?.slug;
        const relatedLocation = seeded.find(e => e.type === 'location')?.slug;
        newQuests.push({
          id: first.questId, name: first.name, description: first.description, status: 'undiscovered', log: [], addedAt: today,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}),
        });

        const arc: ActivePlotArc = { plotHookId: chosenHook.id, beats: arcBeats, currentBeatIndex: 0, startedAt: new Date().toISOString() };
        await writePlotArcs(campaignSlug, [...await readPlotArcs(campaignSlug), arc]);
        await markPlotHookUsed(chosenHook.id, campaignSlug);
        console.log(`[session-quests] plot hook "${chosenHook.title}" selected (score ${parsed.poolCandidate.score} vs invented ${parsed.inventedCandidate.score}) — started arc with ${arcBeats.length} beat(s)`);
      } else {
        const c = parsed.inventedCandidate;
        newQuests.push({ id: c.id, name: c.name, description: c.description, status: 'undiscovered', log: [], addedAt: today });
      }
      remainingNeeded -= 1;
    }

    if (remainingNeeded > 0) {
      const prompt = buildSessionQuestsPrompt({
        campaignName: meta?.name ?? campaignSlug,
        entitySummaries,
        currentAct,
        actConditions,
        existingIds: [...existingIds, ...newQuests.map(q => q.id)],
        openQuestNames: openNames,
        resolvedQuestNames: resolvedNames,
        currentLocation: manifest?.currentLocation ?? null,
        needed: remainingNeeded,
      });

      const raw = await planningStream(campaignSlug, 'sessionQuests', 'Writing session quests', provider, prompt);
      console.log('[session-quests] raw response:\n', raw);
      const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
      const generated = JSON.parse(cleaned) as Array<{
        id: string; name: string; description: string;
        relatedNpc?: { name: string; description: string } | null;
        relatedLocation?: { name: string; description: string } | null;
      }>;
      const knownIds = new Set([...existingIds, ...newQuests.map(q => q.id)]);
      for (const q of generated) {
        if (!q.id || !q.name || knownIds.has(q.id)) continue;
        knownIds.add(q.id);

        const toSeed: Array<{ name: string; type: 'npc' | 'location'; description: string }> = [];
        if (q.relatedNpc?.name) toSeed.push({ ...q.relatedNpc, type: 'npc' });
        if (q.relatedLocation?.name) toSeed.push({ ...q.relatedLocation, type: 'location' });
        const seeded = toSeed.length ? await seedNamedEntities(campaignSlug, q.name, toSeed) : [];
        const relatedNpc = seeded.find(e => e.type === 'npc')?.slug;
        const relatedLocation = seeded.find(e => e.type === 'location')?.slug;

        newQuests.push({
          id: q.id, name: q.name, description: q.description, status: 'undiscovered', log: [], addedAt: today,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}),
        });
      }
    }

    if (newQuests.length) {
      await upsertQuests(campaignSlug, newQuests);
      console.log(`[session-quests] added ${newQuests.length} undiscovered quest(s): ${newQuests.map(q => q.id).join(', ')}`);
    }
  } catch (err) {
    logError('session-processor/index:ensureSessionQuests', err);
  }
}

// Generated BEFORE the dungeon itself (see effects.ts's dungeon_gen handler) — dungeonId is
// already decided by the caller and stamped onto every quest returned here, so unlike
// ensureSessionQuests these are never orphaned: they're scoped to this dungeon's closed-world
// narration from the moment they exist, whether or not the dungeon has finished generating yet.
export async function generateDungeonQuests(
  cid: string, dungeonId: string, name: string, dungeonType: string, storyContext: string, config: AppConfig,
): Promise<Quest[]> {
  try {
    const existingIds = (await Promise.all(QUEST_STATUSES.map(s => listQuestIds(cid, s)))).flat();
    const provider = getFeatureProvider(config, 'questGeneration');
    const prompt = buildDungeonQuestPrompt({ locationName: name, dungeonType, storyContext, existingIds });
    const raw = await planningStream(cid, 'dungeonQuests', `Quests for ${name}`, provider, prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
    const generated = JSON.parse(cleaned) as Array<{ id: string; name: string; description: string }>;

    const today = new Date().toISOString().slice(0, 10);
    return generated
      .filter(q => q.id && q.name && !existingIds.includes(q.id))
      .map(q => ({ id: q.id, name: q.name, description: q.description, status: 'open' as const, log: [], addedAt: today, sourceDungeonId: dungeonId }));
  } catch (err) {
    logError('session-processor/index:generateDungeonQuests', err);
    return [];
  }
}

/** The dungeon's story as the narrator may use it (DM eyes only): what is true here — hidden truths flagged — and
 * what the things that matter are and where they are now. Never force intents: those are the Director's to act on. */
/** For the narrator in a dungeon conversation: who this one is in the story (their force's wants and current intent) and
 * what the party has done here (the facts' accounts) — without it the Pale Count stood mute through a talk about the
 * daughter the party had just killed. */
export function conversationBrief(dungeon: Dungeon, npcName: string): string {
  const name = npcName.trim().toLowerCase();
  const entity = dungeon.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name);
  const force = dungeon.story?.forces.find(f => (entity && f.entityId === entity.id) || f.name.toLowerCase().replace(/^the /, '') === name.replace(/^the /, ''));
  const done = (dungeon.facts ?? []).filter(f => f.account).slice(-8).map(f => `- ${f.account}`);
  return [
    force ? `${npcName} in this story: wants ${force.wants}; acts ${force.acts}${force.intent ? `; now: ${force.intent}` : ''}.` : '',
    done.length ? `What the party has done here:\n${done.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

/** The narrator's view of a talker's hostility (dungeon/hostility.ts) — only for one who can still turn on the party. */
function talkerHostility(dungeon: Dungeon, npc: string): { conversationHostility?: number } {
  const talker = holdingTalker(dungeon, npc);
  return talker ? { conversationHostility: hostilityOf(dungeon, talker) } : {};
}

export function storyLore(story: DungeonStory): string {
  return [
    ...story.truths.map(t => `- ${t.known ? '' : '[hidden] '}${t.statement}`),
    ...story.assets.map(a => `- ${a.name}: ${a.nature}${a.form || a.holder ? ` Now: ${[a.form, a.holder && `in ${a.holder}`].filter(Boolean).join(', ')}.` : ''}`),
  ].join('\n');
}

// ── DM chat response ──────────────────────────────────────────────────────────

const DM_SENDER = 'Virtual DM';

/** What the game already did for the speaker this turn (two-pass DM), and how the dungeon reacted (the Director). */
export interface GameResults { speaker: string; results?: string[]; note?: string; fallback?: string; world?: string[] }

/** The DM prompt for a two-pass turn: narrating what the game did, or the classifier's note on a line it handed back —
 * then whatever the Director changed. */
const twoPassPrompt = (system: string, game?: GameResults) => {
  const turn = game?.results?.length ? withGameResults(system, game.speaker, game.results) : game?.note ? withTurnNote(system, game.note) : system;
  return game?.world?.length ? withWorldChanges(turn, game.world) : turn;
};
// How many log lines each DM turn gets, by state. A conversation gets the most — what was said and
// promised is the whole point of it, and running short is what makes the narrator re-invent details
// it already established. Exploration and fights carry their facts in the scene, map and combat log.
const HISTORY = { explore: 30, conversation: 100, combat: 20, dungeon: 30 } as const;

/** Someone died in the chat the DM sees (deathSaves.ts posts it) — Revivify is possible. */
const someoneDied = (log: ChatPayload[]) => log.some(m => m.senderName === 'Combat' && m.text.endsWith(' has perished.'));

/** A narrator turn. A reasoning model can spend its whole output on thinking and return no text
 * (crown-faith: an OOC question went unanswered, then the next map event answered it instead) — so
 * an empty reply is asked for once more, then thrown for dispatchToTracks to show as a DM error
 * rather than leaving the player waiting on nothing. */
async function narrate(provider: StoryProviderAdapter, system: string, messages: ChatMessage[], fallback?: string): Promise<string> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await provider.chat(system, messages);
    // Narrating a game action (two-pass `fallback`), a reply that is only tags is as empty as none.
    if ((fallback === undefined ? reply : stripDmTags(reply)).trim()) return reply;
    console.warn(`[dm] empty narrator reply (attempt ${attempt} of 2)`);
  }
  // The game already acted (the roll button is up, the item moved): say so plainly rather than show an error.
  if (fallback) return fallback;
  throw new Error('the DM came back with nothing — say that again');
}

export function isDmSender(senderName: string): boolean {
  return senderName === DM_SENDER || senderName.endsWith(' (Virtual DM)');
}

/** Player text goes to the model inside <player> tags so it can never pass for a system line
 * ("[Roll Result]: ..." typed into chat) or close the tag early — angle brackets are escaped and
 * newlines flattened, so nothing typed can start a line of its own. */
function wrapPlayerText(name: string, text: string): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\s*\n\s*/g, ' ');
  return `<player name="${esc(name)}">${esc(text)}</player>`;
}

// Build alternating user/assistant turns from the recent chat log.
// DM lines (plain or NPC-voiced "X (Virtual DM)") → assistant; System/Combat and the world map's
// trip/search lines → user, labelled as system output; players → user, wrapped in <player> tags (see
// the prompt's Player input section). A map line is never the DM's own words: kept as assistant it
// was dropped off the end below, so a travel event's turn never learned the party had moved.
export function buildChatMessages(log: ChatPayload[], limit: number = HISTORY.explore): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const msg of log.slice(-limit)) {
    const role = isDmSender(msg.senderName) && !msg.mapNote ? 'assistant' : 'user';
    const content = role === 'assistant' ? msg.text
      : msg.mapNote ? `[Map]: ${msg.text}`
      : msg.inventoryNote ? `[Inventory]: ${msg.text}`
      : msg.senderName === 'System' ? `[Roll Result]: ${msg.text}`
      : msg.senderName === 'Combat' ? `[Combat log]: ${msg.text}`
      : wrapPlayerText(msg.senderName, msg.text);
    // Merge consecutive same-role messages (can happen if multiple players speak before DM responds)
    const last = messages[messages.length - 1];
    if (last?.role === role) {
      last.content += `\n${content}`;
    } else {
      messages.push({ role, content });
    }
  }

  // Ensure we end on a user message (the AI can't respond to itself)
  while (messages.length > 0 && messages[messages.length - 1]?.role === 'assistant') {
    messages.pop();
  }
  return messages;
}

// Open-world narration only — anything inside a dungeon goes through
// getDungeonNarrationResponse instead.
/** `turnBack` — the reply before this one tried to take the party out of the sealed starting town
 * and was thrown away (session.ts): this one must keep them inside. */
/** `combatActive` — this audience's own fight is on (session.ts): the combat prompt. `game` — two-pass DM: what the
 * game already did for the speaker's action (actions.ts), narrated rather than decided (prompts.ts withGameResults). */
export async function getDMResponse(campaignSlug: string, audience: ChatAudience, combatActive: boolean, turnBack = false, game?: GameResults): Promise<string> {
  const [config, meta, log, manifest, tracks, allies, nemeses] = await Promise.all([
    getConfig(),
    getWorldMeta(campaignSlug),
    readChatContext(campaignSlug, audience),
    readManifest(campaignSlug),
    audienceTracks(campaignSlug, audience),
    loadPartyAllies(campaignSlug),
    readNemeses(campaignSlug),
  ]);
  const conversation = manifest ? (await sceneFor(campaignSlug, manifest, tracks)).conversation : undefined;
  const mode: DmMode = combatActive ? 'combat' : conversation ? 'conversation' : 'explore';

  const [baseSummaries, elsewhere, mentioned] = await Promise.all([
    buildEntitySummaries(campaignSlug, audience),
    describeOtherGroups(campaignSlug, audience),
    mentionedPlaces(campaignSlug, audience, log.slice(-3).map(m => m.text).join('\n')),
  ]);
  // Whether the starting town is sealed rides in the town's own `seal` part (worldGen.ts), seen only
  // while the party is in it. This is just the retry after a reply that tried to get out anyway.
  const turnedBack = turnBack && meta?.seal && !meta.seal.open
    ? `## Turned back\nThe party just tried to leave, but the town is sealed: ${meta.seal.reason}\nThey did not get out — they are still inside the town. Turn them back in the story, and emit no LEAVE or TRAVEL tag.`
    : '';
  const entitySummaries = [baseSummaries, mentioned, elsewhere, turnedBack].filter(Boolean).join('\n\n');
  const characterSummaries = await getCharacterSummaries(campaignSlug);

  const messages = buildChatMessages(log, HISTORY[mode]);
  if (messages.length === 0) return '';

  const worldType = (meta?.type === 'module' ? 'campaign' : meta?.type) ?? 'campaign';
  // Maps the party explored and left behind. Listing them is what lets the model mark a return
  // visit as a reopen instead of silently asking for a fresh dungeon at the same address.
  const visitedLocations = (await listVisitedDungeons(campaignSlug)).map(d => d.name);
  const system = buildDMSystemPrompt(
    meta?.name ?? 'Unknown World',
    worldType,
    entitySummaries,
    characterSummaries,
    meta?.tags ?? [],
    visitedLocations,
    mode,
    {
      someoneDied: someoneDied(log),
      hasAllies: allies.length > 0,
      activeNemesis: nemeses.some(n => n.status === 'active'),
      // buildEntitySummaries lists the board only while the group is in a town that has one.
      townBoard: baseSummaries.includes('### Missive board'),
      ...(conversation ? { conversationWith: conversation.npc } : {}),
    },
  );

  const prompt = twoPassPrompt(system, game);
  return withUsageTags({ campaign: campaignSlug, kind: `dm-${mode}${game?.results ? '-results' : ''}` }, () => narrate(getFeatureProvider(config, 'dmChatResponse'), prompt, messages, game?.fallback));
}

// Dungeon narration, closed-world — the single entry point for anything happening inside a
// dungeon, combat or not (combatActive covers both). Deliberately does NOT call buildEntitySummaries — no world.md,
// faction entities, dm-brief.md, or campaign-wide quests reach this pathway, only what's seeded on the
// dungeon itself (goals) and quests actually sourced from it (sourceDungeonId match).
export async function getDungeonNarrationResponse(
  campaignSlug: string,
  dungeon: Dungeon,
  groundTruth: string,
  combatActive: boolean,
  audience: ChatAudience,
  game?: GameResults,
): Promise<string> {
  const [config, quests, log, party, elsewhere] = await Promise.all([
    getConfig(),
    readQuests(campaignSlug, VISIBLE_QUEST_STATUSES),
    readChatContext(campaignSlug, audience),
    getPartyCharacters(campaignSlug),
    describeOtherGroups(campaignSlug, audience),
  ]);
  const characterNames = party.map(c => c.name);
  const characterSummaries = summarizeParty(party);
  const tools = new Set(['lockpick', 'trap disarm kit']);

  // A conversation inside a dungeon is the same TrackScene.conversation the open world uses (effects.ts applyConversation).
  const manifest = combatActive ? null : await readManifest(campaignSlug);
  const conversation = manifest ? (await sceneFor(campaignSlug, manifest, await audienceTracks(campaignSlug, audience))).conversation : undefined;
  const messages = buildChatMessages(log, combatActive ? HISTORY.combat : conversation ? HISTORY.conversation : HISTORY.dungeon);
  if (messages.length === 0) return '';

  const dungeonQuests = quests.filter(q => q.sourceDungeonId === dungeon.id);
  const system = buildDungeonNarrationPrompt({
    dungeonName: dungeon.name,
    dungeonQuests,
    characterNames,
    characterSummaries,
    groundTruth: elsewhere ? `${groundTruth}\n\n${elsewhere}` : groundTruth,
    combatActive,
    hasLockedDoor: dungeon.entities.some(e => e.type === 'door' && e.doorState === 'locked'),
    hasPickTools: party.some(c => c.inventory?.some(i => tools.has(i.name.toLowerCase()) && (i.quantity ?? 1) > 0)),
    someoneDied: someoneDied(log),
    ...(conversation ? { conversationWith: conversation.npc, conversationFeelings: await feelingsOf(campaignSlug, toSlug(conversation.npc)), conversationBrief: conversationBrief(dungeon, conversation.npc), ...talkerHostility(dungeon, conversation.npc) } : {}),
    ...(dungeon.story ? { storyLore: storyLore(dungeon.story) } : {}),
    ...await readDungeonLore(campaignSlug, dungeon.id).then(worldLore => worldLore ? { worldLore } : {}),
  });

  const kind = `${combatActive ? 'dm-dungeon-combat' : conversation ? 'dm-dungeon-conversation' : 'dm-dungeon'}${game?.results ? '-results' : ''}${game?.world?.length ? '-world' : ''}`;
  const prompt = twoPassPrompt(system, game);
  return withUsageTags({ campaign: campaignSlug, kind }, () => narrate(getFeatureProvider(config, 'dmChatResponse'), prompt, messages, game?.fallback));
}

// ── main export ───────────────────────────────────────────────────────────────

export interface ProcessResult {
  skipped?: boolean;
  updated: string[];
  created: string[];
  cascaded: string[];
  notes: string[];
}

export interface GoalReviewResult {
  goalUpdates: Array<{ goalId: string; action: 'vague' | 'failed'; feedback?: string; consequence?: string }>;
  quests: Array<{ goalIds: string[]; name: string; description: string; relatedNpc?: string; relatedLocation?: string }>;
}

/**
 * Pure application of a parsed GoalReviewResult onto the campaign's goals — no I/O, no LLM call.
 * Split out from reviewSessionGoals so this branching (vague vs. failed, which quests are
 * well-formed enough to keep) is unit-testable without a network call — see
 * session-processor.goalReview.selfcheck.ts. Mutates `goals` in place and returns it alongside
 * any newly-generated Quest records.
 */
export function applyGoalReview(goals: Goal[], result: GoalReviewResult): { goals: Goal[]; newQuests: Quest[] } {
  const now = new Date().toISOString();
  for (const update of result.goalUpdates) {
    const goal = goals.find(g => g.id === update.goalId && g.ownerType === 'player');
    if (!goal) continue; // AI hallucinated an id, or it's not a player goal — ignore rather than throw
    if (update.action === 'vague') {
      goal.validationFeedback = update.feedback ?? 'This goal needs a clearer, more concrete outcome for the VDM to build on.';
    } else if (update.action === 'failed' && goal.status === 'active') {
      goal.status = 'failed';
      goal.failedAt = now;
      goal.failureConsequence = update.consequence ?? 'This goal has failed — what changed was left undetermined.';
    }
  }

  // A quest naming zero valid player-goal ids is malformed output, not a real hook — drop it
  // rather than write a Quest nothing can ever trace back to.
  const newQuests: Quest[] = result.quests
    .filter(q => q.goalIds.length > 0 && q.goalIds.every(id => goals.some(g => g.id === id && g.ownerType === 'player')))
    .map(q => ({
      id: randomUUID(), name: q.name, description: q.description, status: 'open', log: [], addedAt: now.slice(0, 10),
      ...(q.relatedNpc ? { relatedNpc: q.relatedNpc } : {}),
      ...(q.relatedLocation ? { relatedLocation: q.relatedLocation } : {}),
      relatedGoalId: q.goalIds,
    }));

  // A goal a real quest now depends on is woven into the world — the player can no longer edit
  // or remove it out from under that quest (see isGoalLocked).
  for (const quest of newQuests) {
    for (const goalId of quest.relatedGoalId ?? []) {
      const goal = goals.find(g => g.id === goalId && g.ownerType === 'player');
      if (goal) goal.builtIntoWorld = true;
    }
  }

  return { goals, newQuests };
}

/**
 * Session-end review of active player goals: flags vague ones with feedback, lets the VDM
 * adjudicate failure, and spins up quest hooks from goals that are concrete and still open.
 * Best-effort — a parse/LLM failure here should never block the rest of session-end processing.
 * No-ops (no LLM call) when nobody has an active goal, same lazy-cost pattern as the story-tags pass above.
 */
async function reviewSessionGoals(campaignSlug: string, chatLogText: string, provider: StoryProviderAdapter): Promise<void> {
  const goals = await readGoals(campaignSlug);
  if (!goals.some(g => g.ownerType === 'player' && g.status === 'active')) return;

  const activeGoals = goals.filter(g => g.ownerType === 'player' && g.status === 'active');
  const raw = await planningStream(campaignSlug, 'goalReview', 'Reviewing character goals', provider, buildGoalReviewPrompt(activeGoals, chatLogText));
  console.log('[goal-review] raw response:\n', raw);
  const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
  const result = JSON.parse(cleaned) as GoalReviewResult;

  const { goals: updatedGoals, newQuests } = applyGoalReview(goals, result);
  await writeGoals(campaignSlug, updatedGoals);
  if (newQuests.length) {
    await upsertQuests(campaignSlug, newQuests);
  }

  const vagueCount = result.goalUpdates.filter(u => u.action === 'vague').length;
  const failedCount = result.goalUpdates.filter(u => u.action === 'failed').length;
  console.log(`[goal-review] ${campaignSlug}: ${vagueCount} flagged vague, ${failedCount} failed, ${newQuests.length} quest(s) created${newQuests.length ? ` (${newQuests.map(q => q.id).join(', ')})` : ''}`);
}

export async function processSession(campaignSlug: string): Promise<ProcessResult> {
  const log = await readChatLog(campaignSlug);
  if (log.length === 0) return { skipped: true, updated: [], created: [], cascaded: [], notes: [] };

  const [config, meta] = await Promise.all([getConfig(), getWorldMeta(campaignSlug)]);
  // Dungeon crawls are self-contained, one or two sessions: no entity notes, acts, story tags or
  // goal-seeded quests to grow — the crawl recap reads only the archived log and the dungeon itself.
  // The dev toggle skips the same LLM passes during testing; ignored outside development.
  const devSkip = process.env.NODE_ENV === 'development' && config.devSkipSessionProcessing;
  if (meta?.type === 'dungeon-crawl' || devSkip) {
    await archiveChatLog(campaignSlug);
    return { updated: [], created: [], cascaded: [], notes: [] };
  }

  const provider = getFeatureProvider(config, 'sessionTriage');
  const today = new Date().toISOString().slice(0, 10);
  const characters = await getCharacterNames(campaignSlug);

  // Existing entities the triage model matches against — only the ones this session's chat names
  // (or the scene holds, or the party), so the prompt tracks the session, not the world's size.
  const said = ` ${log.map(m => `${m.senderName} ${m.text}`).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const named = (slug: string) => said.includes(` ${slug.replace(/-/g, ' ')} `) || said.includes(` ${slug.replace(/^the-/, '').replace(/-/g, ' ')} `);
  const sceneManifest = await readManifest(campaignSlug);
  const inScene = new Set([sceneManifest?.currentLocation, ...(sceneManifest?.npcs ?? []), ...(sceneManifest?.factions ?? [])]);
  const existingEntities: Record<EntityType, ExistingEntitySummary[]> = { npc: [], faction: [], location: [], character: [], nemesis: [] };
  for (const type of ENTITY_TYPES) {
    const slugs = (await listEntitySlugs(campaignSlug, type)).filter(s => type === 'character' || inScene.has(s) || named(s));
    existingEntities[type] = await Promise.all(slugs.map(async slug => ({
      slug,
      summary: summarizeEntity((await readEntity(campaignSlug, type, slug)) ?? ''),
    })));
  }

  // Pass 1 — triage
  const chatLogText = log.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const triageRaw = await planningStream(campaignSlug, 'sessionTriage', 'Sorting what happened this session', provider, buildTriagePrompt(chatLogText, existingEntities));
  const triage = parseTriageYaml(triageRaw);

  const existingSlugs = new Set(
    ENTITY_TYPES.flatMap(t => existingEntities[t].map(e => `${t}:${e.slug}`)),
  );
  const updated: string[] = [];
  const created: string[] = [];
  const cascadeQueue: TriageEntity[] = [];
  const processed = new Set<string>();

  // Pass 2 — resolve touched + new entities
  const toResolve = [...triage.touched, ...triage.new];
  for (const entity of toResolve) {
    if (!ENTITY_TYPES.includes(entity.type)) continue;
    await canonicalizeLocation(campaignSlug, entity);
    const key = `${entity.type}:${entity.slug}`;
    if (processed.has(key)) continue;
    processed.add(key);

    const { cascade } = await resolveEntity(campaignSlug, entity.type, entity.slug, log, characters, today, provider);
    (existingSlugs.has(key) ? updated : created).push(`${entity.type}/${entity.slug}`);
    cascadeQueue.push(...cascade);
  }

  // Pass 3 — cascade (depth 1)
  const cascaded: string[] = [];
  for (const entity of cascadeQueue) {
    if (!ENTITY_TYPES.includes(entity.type)) continue;
    await canonicalizeLocation(campaignSlug, entity);
    const key = `${entity.type}:${entity.slug}`;
    if (processed.has(key)) continue;
    processed.add(key);

    await resolveEntity(campaignSlug, entity.type, entity.slug, log, characters, today, provider);
    cascaded.push(`${entity.type}/${entity.slug}`);
  }

  await archiveChatLog(campaignSlug);

  // Act advancement check
  try {
    const [manifest, actsRaw] = await Promise.all([
      readManifest(campaignSlug),
      readCampaignFile(campaignSlug, 'acts.json'),
    ]);
    if (manifest && actsRaw) {
      const acts = JSON.parse(actsRaw) as Array<{ act: number; conditions: string[] }>;
      const currentActDef = acts.find(a => a.act === manifest.act);
      if (currentActDef?.conditions.length) {
        const conditionList = currentActDef.conditions.map((c, i) => `${i + 1}. ${c}`).join('\n');
        const checkPrompt = `You are tracking story progression for a TTRPG campaign.\n\nCurrent act: ${manifest.act}\nConditions to advance to act ${manifest.act + 1}:\n${conditionList}\n\nSession log:\n${chatLogText}\n\nBased on this session log, has at least one of the act ${manifest.act} completion conditions been clearly met? Be strict — partial progress does not count. Return ONLY valid JSON: {"advanceAct": true}  or {"advanceAct": false}`;
        const raw = await planningStream(campaignSlug, 'actCheck', 'Checking story progress', provider, checkPrompt);
        const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
        const result = JSON.parse(cleaned) as { advanceAct: boolean };
        if (result.advanceAct) {
          manifest.act = manifest.act + 1;
          await writeManifest(campaignSlug, manifest);
          console.log(`[act] advanced to act ${manifest.act}`);
        }
      }
    }
  } catch (err) {
    logError('session-processor/index:actAdvancement', err);
  }

  // Story tag growth — see WorldMeta.storyTags: what this campaign's play has actually proven to be
  // about, used by ensureSessionQuests to filter the plot hook pool.
  try {
    if (meta) {
      const existingTags = meta.storyTags ?? [];
      const candidateTags = PLOT_HOOK_TAGS.filter(t => !existingTags.includes(t));
      if (candidateTags.length) {
        const raw = await planningStream(campaignSlug, 'storyTags', 'Tagging story threads', provider, buildStoryTagsPrompt(chatLogText, candidateTags));
        const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
        const result = JSON.parse(cleaned) as { tags: Array<{ tag: string; confidence: number; evidence: string }> };
        const earned = result.tags
          .filter(t => t.confidence >= 70 && (candidateTags as readonly string[]).includes(t.tag))
          .map(t => t.tag as PlotHookTag);
        if (earned.length) {
          await writeWorldMeta(campaignSlug, { ...meta, storyTags: [...existingTags, ...earned] });
          console.log(`[story-tags] +${earned.length} for ${campaignSlug}: ${earned.join(', ')}`);
        }
      }
    }
  } catch (err) {
    logError('session-processor/index:storyTags', err);
  }

  // VDM session notes — best-effort, never blocks session end if the LLM call fails.
  let notes: string[] = [];
  try {
    const notesRaw = await planningStream(campaignSlug, 'sessionNotes', 'Writing session notes', provider, buildSessionNotesPrompt(chatLogText));
    notes = parseSessionNotesYaml(notesRaw);
  } catch (err) {
    logError('session-processor/index:sessionNotes', err);
  }

  // Player goal review — same feature/model as ensureSessionQuests/generateDungeonQuests below,
  // since this is quest generation too, just seeded from player goals instead of plot hooks.
  try {
    await reviewSessionGoals(campaignSlug, chatLogText, getFeatureProvider(config, 'questGeneration'));
  } catch (err) {
    logError('session-processor/index:goalReview', err);
  }

  return { updated, created, cascaded, notes };
}
