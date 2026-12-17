import { randomUUID } from 'crypto';
import type { AiArea, AppConfig, Dungeon, DungeonEntity, DungeonMaterialSpec, DungeonRoom, DungeonQuestline, EnemyStatBlock, PendingSpawn, CampaignGenre, ClientToServerEvents, FactCondition, ServerToClientEvents, CrawlCombat, PuzzleDifficulty } from 'shared';
import type { Socket } from 'socket.io';
import { toDungeon, occupantsOf, PLAYER_SIGHT_RADIUS, gmRoom, io, type Audience } from '../state.ts';
import { slugifyTheme, hasLineOfSight, closedDoorCells, daylightAt, findRoomAt, inRoom } from 'shared';
import { getFeatureProviderOr, type StoryProviderAdapter } from '../providers/index.ts';
import type { ArenaTerrain } from '../session-processor/imagePrompts.ts';
import { fetchManifest, type ManifestEarly, type ManifestFact, type ManifestRoom, type ManifestThread, type OpeningQuest } from './manifest.ts';
import { generateGrid, type DoorRect } from './generator.ts';
import { generateBuildingLayout } from './buildingLayout.ts';
import { collectPendingSpawns, pendingSpawnEntity, placeEntities, placeEncounterEntities, standable } from './placer.ts';
import { ensureTilesetSupport, type TilesetResolution } from './tilesets.ts';
import { generateCreaturePortraits } from './creaturePortraits.ts';
import { assignPropSpriteSrcs, generatePropSprites } from './props.ts';
import { readPropBucket } from './propCatalogue.ts';
import { logDebug, logError, timed } from '../logger.ts';
import { EMPTY_PROP_PLAN, generatePropDressing } from './propDressing.ts';
import { furnishRooms } from './roomLayout.ts';
import { compassHeading } from '../worldMap.ts';
import { creatureStance } from './narrateEvents.ts';
import { writeDungeonStory } from './story.ts';
import { resolvePuzzle } from './puzzlePlace.ts';

export async function generateDungeon(
  name: string,
  dungeonType: string,
  adapter: StoryProviderAdapter,
  storyContext = '',
  opts?: {
    width?: number; height?: number; roomRange?: [number, number]; partyLevel?: number;
    /** Dungeon crawls: the share of rooms holding a fight (manifestStages.ts fitCombat). Unset: the model's own mix. */
    combat?: CrawlCombat;
    /** How hard its puzzle is (PUZZLE_DIFFICULTY) — a crawl's choice. Unset: medium. */
    puzzleDifficulty?: PuzzleDifficulty;
    /** Use this id instead of generating a fresh one — lets a caller (dungeon_gen) generate quests
     * tagged with the dungeon's id before the dungeon itself exists. */
    id?: string;
    /** Decided before this call — a campaign quest for this place (generateDungeonQuests) or a crawl's goal. It
     * becomes the opening beat of one revealed thread, verbatim; the manifest call decides what completes it and
     * every thread around it, since only it knows the real room and thing names to reference. */
    opening?: OpeningQuest[];
    /** The campaign's persisted, fixed-set genre (see WorldMeta.genre) — undefined for campaigns
     * predating the field. Threaded through to fetchManifest (narrows the room-material prompt to
     * what's already reusable) and ensureTilesetSupport (records new materials against it). */
    genre?: CampaignGenre;
    /** The campaign clock at generation (WorldManifest.worldTimeSecs) — so light and sound from
     * outside (a grate, a window) match the hour. Omitted by a dungeon crawl, which has no clock. */
    worldTimeSecs?: number;
    /** The lore written before it (dungeon/lore.ts) — the manifest and the story pass build from it. */
    lore?: string;
    /** The campaign it's for: the boss's kit files go in its creatures folder (dungeon/bossKit.ts). */
    campaignId?: string;
    /** Surfaced to whoever is watching the loading screen. Generation is several minutes of
     * sequential model and image calls, and a single "Generating dungeon…" for all of them leaves
     * both the player and us unable to tell a slow stage from a hung one. */
    onProgress?: (message: string) => void;
    /** Wraps each provider the generation calls, so its calls show where `onProgress` does (crawlGen: the lobby's
     * Progress tab). `kind` is the call's kind for its learned timings; `label` what it is shown as. The main adapter
     * the caller wraps itself. */
    show?: (kind: string, label: string, provider: StoryProviderAdapter) => StoryProviderAdapter;
  },
  onToken: (t: string) => void = () => {},
  config?: AppConfig,
): Promise<Dungeon> {
  // Per-stage elapsed, logged to storage/logs (console.log only reaches the dev terminal). Paired
  // with the progress messages so a slow run can be attributed to a specific call afterwards
  // instead of inferred from file mtimes.
  let mark = Date.now();
  const since = (): string => {
    const seconds = (Date.now() - mark) / 1000;
    mark = Date.now();
    return `${seconds.toFixed(1)}s`;
  };
  const progress = (message: string): void => opts?.onProgress?.(message);
  const provider = (feature: Parameters<typeof getFeatureProviderOr>[1], label: string): StoryProviderAdapter => {
    const p = config ? getFeatureProviderOr(config, feature, adapter) : adapter;
    return opts?.show ? opts.show(feature, label, p) : p;
  };

  // The images start as soon as what they're drawn from is settled, beside the text still being written: the floors
  // once the look is, the portraits once the creatures are resolved (never awaited — creatures never gate the dungeon).
  let floors: { key: string; art: Promise<TilesetResolution> } | undefined;
  let portraits = false;
  const floorKey = (theme: string, materials: DungeonMaterialSpec[]) => `${theme}|${materials.map(m => m.key).join(',')}`;
  const drawFloors = (theme: string, materials: DungeonMaterialSpec[]): Promise<TilesetResolution> => config
    // Caught here: started early, it may fail before anything awaits it. A failed draw leaves the plain theme.
    ? ensureTilesetSupport(theme, materials, config, opts?.genre).catch(err => { logError('dungeon:tilesets', err); return { tilesetSlug: slugifyTheme(theme) }; })
    : Promise.resolve({ tilesetSlug: slugifyTheme(theme) });
  const early: ManifestEarly | undefined = config ? {
    look: (theme, materials) => { floors = { key: floorKey(theme, materials), art: drawFloors(theme, materials) }; },
    creatures: blocks => { portraits = true; void generateCreaturePortraits(blocks.map(statBlock => ({ id: statBlock.id, type: 'creature', x: 0, y: 0, name: statBlock.name, discovered: false, statBlock })), config, opts?.genre); },
  } : undefined;

  const manifest = await fetchManifest(name, dungeonType, adapter, storyContext, opts?.roomRange, opts?.partyLevel, onToken, opts?.opening, opts?.genre, opts?.worldTimeSecs, opts?.lore, opts?.campaignId, progress, early, opts?.combat, opts?.puzzleDifficulty);
  logDebug(`dungeon "${name}": manifest (${manifest.rooms.length} rooms) ${since()}`);
  // Man-made structures get a deterministic floor-plan layout driven by the manifest's adjacency
  // graph; natural/carved spaces (cave, crypt, tomb) go straight to the procedural row-packer —
  // no LLM geometry call, and no attempt to force building-shaped rooms onto a cave.
  const { cells, rooms, doors, stairs } = manifest.structureType === 'building'
    ? generateBuildingLayout(manifest, opts)
    : generateGrid(manifest, opts);
  logDebug(`dungeon "${name}": layout (${rooms.length} rooms, ${manifest.structureType}) ${since()}`);

  // Everything except props. Props go last (pass 3, below), because the layout call has to be shown
  // which cells creatures, loot, traps, stairs and doors already hold.
  const entities = placeEntities(rooms, manifest, cells);
  const held = collectPendingSpawns(rooms, manifest);
  // Held creatures get their portraits now, with everyone else's — by the time they spawn mid-play
  // there is no generation step left to draw them.
  const withHeld = [...entities, ...held.map(p => pendingSpawnEntity(p))];
  // What each waits on, by id now that everything is placed.
  const pendingSpawns: PendingSpawn[] = held.map(({ whenFact, ...p }) => { const when = whenFact && toCondition(whenFact, withHeld, rooms); return { ...p, ...(when ? { when } : {}) }; });
  // Multi-floor building layouts only — already fully resolved (id + reciprocal linkTo) by
  // generateBuildingLayout's stitching step, nothing left to look up here (unlike doors' keyName,
  // stairs pairing never depends on placeEntities' output).
  entities.push(...(stairs ?? []));
  // Name -> id for every placed loot entity, to resolve a locked door's keyName (still just a
  // name at this point — manifest.ts validated it refers to *some* loot item, but nothing gets a
  // real id until placeEntities runs above) into the real DungeonEntity.requiresKeyId points at.
  const lootIdByName = new Map(entities.filter(e => e.type === 'loot').map(e => [e.name, e.id]));
  // Every carved doorway (building layouts only — organic spaces carve plain gaps, no literal
  // door fits the genre) becomes its own Door entity, state/key resolved by resolveDoorState.
  for (const door of doors ?? []) {
    const { doorState, requiresKeyId, lockpickDC } = resolveDoorState(door, lootIdByName);
    entities.push({
      id: randomUUID(), type: 'door', x: door.x, y: door.y, width: door.width, height: door.height,
      name: door.label ?? 'Door', discovered: true, doorState, transparency: door.barred ? 1 : 0,
      ...(requiresKeyId ? { requiresKeyId } : {}),
      ...(lockpickDC ? { lockpickDC } : {}),
    });
  }
  // The puzzle, once its containers and seal have ids (puzzleStage.ts). One that lost its footing is left out, whole.
  const puzzle = manifest.puzzle ? resolvePuzzle(manifest.puzzle, entities, rooms) : undefined;
  if (manifest.puzzle && !puzzle) logDebug(`dungeon "${name}": puzzle "${manifest.puzzle.title}" dropped — what it stands on wasn't placed`);
  // Fired earlier, once they were resolved — unless the manifest never got that far (its fallback).
  if (config && !portraits) void generateCreaturePortraits([...withHeld, ...(manifest.roster ?? []).map(v => pendingSpawnEntity({ roomId: '', statBlock: v.block }))], config, opts?.genre);
  // Each room's fight as placement planned it, bought for the party at session start (encounterBuild.ts).
  const plans = new Map(manifest.rooms.map(r => [r.name, r.encounter]));
  for (const room of rooms) { const plan = plans.get(room.name); if (plan) room.encounter = structuredClone(plan); }
  // The floors drawing since the look was settled — unless the manifest ended on another (its fallback).
  const tiles = floors?.key === floorKey(manifest.theme, manifest.materials) ? floors.art : drawFloors(manifest.theme, manifest.materials);

  const dungeon: Dungeon = {
    id: opts?.id ?? randomUUID(),
    name,
    // Actual carved dimensions, not the per-floor opts — a multi-floor building's stitched canvas
    // is wider than any single floor block (see buildingLayout.ts's generateBuildingLayout).
    width: cells[0]?.length ?? opts?.width ?? 50,
    height: cells.length || (opts?.height ?? 50),
    cells,
    rooms,
    entities,
    questlines: resolveQuestlines(manifest.threads, withHeld, rooms),
    facts: [],
    ...(pendingSpawns.length ? { pendingSpawns } : {}),
    ...(manifest.roster?.length ? { roster: manifest.roster } : {}),
    ...(puzzle ? { puzzle, documents: manifest.puzzle!.documents } : {}),
    theme: manifest.theme,
    tilesetSlug: slugifyTheme(manifest.theme),
    structureType: manifest.structureType,
    illumination: manifest.illumination,
    baseIllumination: manifest.illumination,
    ...(opts?.worldTimeSecs !== undefined ? { daylight: daylightAt(opts.worldTimeSecs) } : {}),
  };

  // The story beneath the strands (Planning VDM) — what lets the dungeon bend to whatever the party does. It needs
  // only what is placed (doors included), not the props, so it is written while the rooms are furnished. Text only,
  // so it runs without a config too (the local probes); every real caller passes one.
  const storyStart = Date.now();
  const story = dungeon.questlines?.length
    ? writeDungeonStory(dungeon, `${storyContext || name}${manifest.phases ?? ''}`, provider('dungeonStory', 'Writing the story beneath it'), onToken, opts?.lore)
      .then(() => logDebug(`dungeon "${name}": story ${((Date.now() - storyStart) / 1000).toFixed(1)}s`))
    : Promise.resolve();

  // Pass 2: what furnishes each room, and how much of it. It needs the manifest's per-room categories AND the carved
  // layout (density is derived from each room's real floor area, not its 'small|medium|large' label).
  // Awaited, not backgrounded: the client draws props synchronously, so they must exist before the
  // dungeon ships — same contract tilesets and prop sprites have below.
  progress('Furnishing the rooms…');
  const propCatalogue = await readPropBucket(opts?.genre);
  const propPlan = config
    ? await generatePropDressing(rooms, manifest.rooms, cells, manifest.theme, provider('propSelection', 'Choosing the furniture'), propCatalogue, opts?.genre, onToken)
    : EMPTY_PROP_PLAN;
  logDebug(`dungeon "${name}": prop dressing (${propPlan.props.length} types) ${since()}`);

  // Tilesets, prop sprites and pass 3 (room layout) must all exist before the dungeon ships — the
  // client draws them synchronously, no background fill like creature portraits get. None of the
  // three depends on another (layout needs only the prop plan, which already exists), so they run
  // together and the dungeon waits for the slowest rather than the sum.
  progress('Arranging furniture, drawing floor textures and props…');
  const descriptions = new Map(manifest.rooms.map(r => [r.name, r.description ?? '']));
  const [tileset, props] = await Promise.all([
    tiles,
    config && propPlan.props.length ? furnishRooms(rooms, propPlan, cells, entities, provider('roomLayout', 'Arranging the furniture'), descriptions, opts?.genre) : Promise.resolve([]),
    config ? generatePropSprites(propPlan.props, config, opts?.genre) : Promise.resolve(),
  ]);
  entities.push(...props);
  // Same contract as creature portraits: spriteSrc set synchronously whether or not the file
  // exists yet. Genre-scoped, because a sprite lives under its setting/tone bucket — without a genre
  // there is no bucket to point at, so props render as plain markers rather than at a dead URL.
  assignPropSpriteSrcs(entities, opts?.genre);
  dungeon.tilesetSlug = tileset.tilesetSlug;
  if (tileset.materialSources) dungeon.materialSources = tileset.materialSources;
  // Last place props can silently vanish (after the manifest's categories and the dressing plan):
  // a layout that couldn't fit them. Logged so a propless dungeon names the stage that dropped them.
  logDebug(`dungeon "${name}": tilesets + prop sprites + room layout — ${props.length} props from ${propPlan.props.length} types across ${rooms.length} rooms ${since()}`);

  progress('Writing the story beneath it…');
  await story;
  return dungeon;
}

/** A manifest fact's names → the ids of what was placed (held creatures included). A name several things share
 * (two Grave Sentinels) is met by any of them; a name nothing carries leaves the goal judged. */
function toCondition(f: ManifestFact, entities: DungeonEntity[], rooms: DungeonRoom[]): FactCondition | undefined {
  if (f.fact === 'party_exit') return { fact: 'party_exit' };
  if (f.fact === 'goal_met') return f.name ? { fact: 'goal_met', goalId: f.name } : undefined;
  if (f.fact === 'item_held' || f.fact === 'item_gone') return f.item ? { fact: f.fact, item: f.item } : undefined;
  if (f.fact === 'room_entered') { const room = rooms.find(r => r.name === f.name); return room && { fact: 'room_entered', roomId: room.id }; }
  const ids = entities.filter(e => e.name === f.name).map(e => e.id);
  const one = (id: string): FactCondition => f.fact === 'loot_taken' ? { fact: 'loot_taken', lootId: id }
    : f.fact === 'trap_sprung' ? { fact: 'trap_sprung', trapId: id }
    : { fact: f.fact, entityId: id };
  return ids.length > 1 ? { any: ids.map(one) } : ids.length ? one(ids[0]!) : undefined;
}

/** The manifest's strands as questlines with real ids, ready to play: active, nothing met yet (docs/QUESTLINES.md). */
export function resolveQuestlines(threads: ManifestThread[], entities: DungeonEntity[], rooms: DungeonRoom[]): DungeonQuestline[] {
  return threads.map(t => {
    const opening = t.opening && toCondition(t.opening.when, entities, rooms);
    return {
      id: t.id, name: t.name, premise: t.premise, stakes: t.stakes, status: 'active', source: 'dungeon', questIds: [],
      revealed: t.revealed && !!opening,
      goals: t.goals.map(g => { const condition = g.when && toCondition(g.when, entities, rooms); return { id: g.id, text: g.description, ...(g.task !== g.description ? { task: g.task } : {}), status: 'open' as const, ...(condition ? { condition } : {}) }; }),
      ...(t.opening && opening ? { opening: { id: t.opening.id, name: t.opening.name, description: t.opening.description, condition: opening } } : {}),
      // A lead a room shows is read when someone searches it, not the moment they walk in (Castle Black: the hall's
      // scratched names were in the quest log before anyone looked at the table).
      ...(t.leads?.length ? { leads: t.leads.flatMap(l => {
        const condition = toCondition(l.when, entities, rooms);
        if (!condition) return [];
        return [{ id: l.id, note: l.note, condition: 'fact' in condition && condition.fact === 'room_entered' ? { ...condition, fact: 'room_searched' as const } : condition }];
      }) } : {}),
    };
  });
}

// Resolves a carved doorway's lock into what actually ships on the Door entity. `door.keyName`
// (see buildingLayout.ts's lockFor) is still just a name — manifest.ts's resolveDoorLocks already
// checked it matches *some* loot item in the manifest, but nothing gets a real id until
// placeEntities runs, so this is the point that turns it into a real requiresKeyId. A 'locked'
// door whose key doesn't resolve in `lootIdByName` — should never happen given manifest.ts's own
// validation, but never trusted blind twice — downgrades to 'closed' rather than shipping
// unopenable. Exported/pure so this one small but safety-critical branch is unit-testable without
// spinning up a full generateDungeon call (see doorLocks.selfcheck.ts).
// Same fallback manifest.ts's resolveDoorLocks already applies — repeated here as a second,
// independent guarantee that a 'locked' door can never ship without one, not a config to tune.
const DEFAULT_LOCKPICK_DC = 15;

export function resolveDoorState(
  door: DoorRect, lootIdByName: Map<string, string>,
): { doorState: 'open' | 'closed' | 'locked'; requiresKeyId?: string; lockpickDC?: number } {
  if (door.doorState === 'locked') {
    const requiresKeyId = lootIdByName.get(door.keyName ?? '');
    return requiresKeyId ? { doorState: 'locked', requiresKeyId, lockpickDC: door.lockpickDC ?? DEFAULT_LOCKPICK_DC } : { doorState: 'closed' };
  }
  return { doorState: door.doorState ?? 'closed' };
}

// Combat-arena dungeon: one bare room sized for the encounter, no LLM calls — who spawns is
// already decided (the stat blocks), this only needs geometry to drop them into.
/** The bare combat arena an open-world fight is played on. Built with no enemies at combat start
 * (so the map is on screen immediately, not after the enemy-generation model call), then filled in
 * by placeArenaEnemies once the stat blocks arrive. */
export function generateEncounterDungeon(statBlocks: EnemyStatBlock[] = []): Dungeon {
  const { cells, rooms } = generateGrid({ rooms: [{ name: 'Battle', size: 'large' }], structureType: 'organic', theme: 'high_fantasy', threads: [], illumination: 1, materials: [] });
  const room = rooms[0]!;
  const entities = placeEncounterEntities(room, statBlocks);

  return {
    id: randomUUID(),
    name: 'Battle',
    width: 50,
    height: 50,
    cells,
    rooms,
    entities,
    theme: 'high_fantasy',
    structureType: 'organic',
    illumination: 1,
    baseIllumination: 1,
  };
}

// Debug/compare artifact: same wall/corridor/room-letter rendering convention used across the
// layout generators, so a saved map reads consistently regardless of which one produced it.
export function renderDungeonAscii(dungeon: Dungeon): string {
  const ownerOf: number[][] = Array.from({ length: dungeon.height }, () => new Array<number>(dungeon.width).fill(-1));
  dungeon.rooms.forEach((room, i) => {
    for (let y = room.y; y < room.y + room.height; y++) {
      for (let x = room.x; x < room.x + room.width; x++) {
        if (dungeon.cells[y]?.[x] === 1 && inRoom(room, x, y)) ownerOf[y]![x] = i;
      }
    }
  });

  // '#' for connector corridors (raw floor cells carved between rooms — see resolveRoom's doc —
  // that never got their own DungeonRoom entry), keyed in the legend like every room letter
  // instead of a bare, unexplained '.'. Never a letter itself, so it can't collide with a room's
  // A-Z key the way picking the "next" letter after the room count could once rooms wrap past Z.
  const legend = [
    ...dungeon.rooms.map((r, i) => `${String.fromCharCode(65 + (i % 26))} = ${r.name}`),
    '# = Corridor',
  ].join('\n');
  const rows = dungeon.cells.map((row, y) =>
    row.map((cell, x) => {
      if (cell !== 1) return '-';
      const owner = ownerOf[y]![x]!;
      return owner === -1 ? '#' : String.fromCharCode(65 + (owner % 26));
    }).join('')
  );

  return `${legend}\n\n${rows.join('\n')}\n`;
}

// Server keeps the full dungeon (hidden entities included) in storage/memory —
// this strips anything not yet discovered before it goes out over the wire.
/** Sends `dungeon` to the players standing in it (or to `audience` — one reconnecting socket),
 * with its occupant list, so each client's entrance placement only places this dungeon's group. */
export function broadcastDungeon(cid: string, dungeon: Dungeon, audience: Audience | Socket<ClientToServerEvents, ServerToClientEvents> = toDungeon(cid, dungeon.id)): void {
  const occupants = occupantsOf(cid, dungeon.id);
  // A co-GM game's GM seat sees everything on the map, hidden traps included (docs/CO-GM.md); players see what they've
  // found. The GM sits in every player's room, so a broadcast skips it and it gets its own. No GM seat: no change.
  const gm = gmRoom(cid);
  if ('handshake' in audience) {
    audience.emit('dungeon:loaded', { ...toClientDungeon(dungeon, audience.rooms.has(gm)), occupants });
    return;
  }
  audience.except(gm).emit('dungeon:loaded', { ...toClientDungeon(dungeon), occupants });
  io.to(gm).emit('dungeon:loaded', { ...toClientDungeon(dungeon, true), occupants });
}

/** An NPC's token as players get it: no slug (it spells the name), and their name only once it's known. */
function npcAsSeen({ npc: _npc, known, ...e }: DungeonEntity): DungeonEntity {
  return { ...e, name: known ? e.name : 'Someone' };
}

/** `everything`: the GM's seat — hidden entities too, still without the spoiler data the client never uses. */
export function toClientDungeon(dungeon: Dungeon, everything = false): Dungeon {
  // Party-placed traps skip the discovered gate — you always know where your own trap is.
  // pendingSpawns, questlines, facts, the story, the phase and climax, the pacing, the roster, the documents' text, the puzzle and each room's fight and
  // phase are spoiler data (who's coming, what the story is) — never sent.
  const { pendingSpawns: _pendingSpawns, questlines: _questlines, facts: _facts, story: _story, phase: _phase, climax: _climax, pacing: _pacing, roster: _roster, documents: _documents, puzzle: _puzzle, ...visible } = dungeon;
  const rooms = dungeon.rooms.map(({ encounter: _encounter, phase: _roomPhase, place, ...room }) => (everything && place ? { ...room, place } : room));
  // An illusion's DC is the caster's secret — only who has seen through it (and whether it can be moved) goes out.
  const entities = dungeon.entities.filter(e => everything || e.discovered || e.placedBy).map(e => (e.type === 'npc' && !everything ? npcAsSeen(e) : e)).map(e => e.illusion ? { ...e, illusion: { seenBy: e.illusion.seenBy, moveRangeFt: e.illusion.moveRangeFt } } : e);
  return { ...visible, rooms, entities };
}

/**
 * Applies the ground the encounter model authored for an open-world fight (see ArenaTerrain), so
 * an arena renders real floor art instead of the flat fallback colour a materialless room paints.
 * Runs after the arena is already on screen, not before — the map ships first by design (see
 * openArena), so this is a fill-in followed by a rebroadcast. Reuses existing genre art rather than
 * drawing new whenever the model said to, exactly like a dungeon's rooms.
 */
export async function applyArenaTerrain(arena: Dungeon, terrain: ArenaTerrain, config: AppConfig, genre?: CampaignGenre): Promise<void> {
  arena.theme = terrain.theme;
  // One bare room, but written as a loop so it stays correct if arenas ever get more than one.
  for (const room of arena.rooms) {
    room.material = terrain.material.key;
    // 'enclosed' is the omitted default (shared lights.ts illuminationAt).
    if (terrain.exposure && terrain.exposure !== 'enclosed') room.exposure = terrain.exposure;
  }
  if (terrain.illumination !== undefined) arena.illumination = arena.baseIllumination = terrain.illumination;
  const { tilesetSlug, materialSources } = await ensureTilesetSupport(terrain.theme, [terrain.material], config, genre);
  arena.tilesetSlug = tilesetSlug;
  if (materialSources) arena.materialSources = materialSources;
}

/**
 * Furnishes an open-world fight's arena with the exact dungeon prop pipeline — pass 2 dressing, pass
 * 3 layout and sprite art — so a change to how dungeons are furnished changes arenas too. The arena
 * is one room, described by the encounter call's terrain. Awaited in full: the fight's loading
 * screen stays up until the props exist, same contract generateDungeon has.
 *
 * `partySize` keeps the room centre clear, because that is where the client spreads the party
 * (GamePage's entrance placement) — props there would sit under the players' tokens.
 *
 * `area` is the GM's switch it runs under: a scene the GM builds, or a fight's own ground.
 */
export async function furnishArena(arena: Dungeon, terrain: ArenaTerrain, partySize: number, config: AppConfig, adapter: StoryProviderAdapter, area: AiArea, genre?: CampaignGenre): Promise<void> {
  const room = arena.rooms[0];
  if (!room) return;
  if (!terrain.description) logDebug(`arena: encounter call gave no scene description — furnishing from the floor alone`);
  const description = terrain.description ?? `A fight on ${terrain.material.description}.`;
  const manifestRoom: ManifestRoom = { name: room.name, size: 'large', description };
  const plan = await timed('encounter: furnishing — prop picker', generatePropDressing(arena.rooms, [manifestRoom], arena.cells, terrain.theme, getFeatureProviderOr(config, 'propSelection', adapter, area), await readPropBucket(genre), genre));
  if (!plan.props.length) return;

  // A stand-in footprint over the party's spawn area, only so furnishRooms counts those cells as
  // taken. Never stored on the arena.
  const side = Math.ceil(Math.sqrt(Math.max(1, partySize))) + 2;
  const partyArea: DungeonEntity = {
    id: 'party-spawn', type: 'object', name: 'party-spawn', discovered: false, width: side, height: side,
    x: room.x + Math.floor(room.width / 2) - Math.floor(side / 2),
    y: room.y + Math.floor(room.height / 2) - Math.floor(side / 2),
  };
  const [props] = await Promise.all([
    timed('encounter: furnishing — layout', furnishRooms(arena.rooms, plan, arena.cells, [...arena.entities, partyArea], getFeatureProviderOr(config, 'roomLayout', adapter, area), new Map([[room.name, description]]), genre)),
    timed('encounter: furnishing — prop art', generatePropSprites(plan.props, config, genre)),
  ]);
  arena.entities.push(...props);
  assignPropSpriteSrcs(arena.entities, genre);
  logDebug(`arena: ${props.length} props from ${plan.props.length} types`);
}

/** Drops freshly generated enemies into an existing arena (keeping a reopened arena's props), returning the entities placed. */
export function placeArenaEnemies(arena: Dungeon, statBlocks: EnemyStatBlock[]): DungeonEntity[] {
  const room = arena.rooms[0];
  if (!room) return [];
  const placed = placeEncounterEntities(room, statBlocks, standable(arena));
  arena.entities = [...arena.entities.filter(e => e.type !== 'creature'), ...placed];
  const positions = arena.positions ??= {};
  for (const entity of placed) positions[entity.id] = { gx: entity.x, gy: entity.y };
  return placed;
}

export function roomAt(dungeon: Dungeon, gx: number, gy: number): DungeonRoom | undefined {
  return findRoomAt(dungeon.rooms, gx, gy);
}

type Cell = { gx: number; gy: number };

/** Chained aggro for joining a fight: starting from `seeds` (everyone already in it, enemies
 * included), a candidate joins once within `radius` cells (Chebyshev) AND in line of sight of
 * anyone already in — and from then on extends the chain itself. Returns the joined candidates'
 * names in join order. */
export function chainClosure(dungeon: Dungeon, seeds: Cell[], candidates: Record<string, Cell>, radius: number): string[] {
  const blocked = closedDoorCells(dungeon);
  const chain = [...seeds];
  const joined: string[] = [];
  let pending = Object.entries(candidates);
  for (let grew = true; grew;) {
    grew = false;
    pending = pending.filter(([name, pos]) => {
      const reached = chain.some(c =>
        Math.max(Math.abs(c.gx - pos.gx), Math.abs(c.gy - pos.gy)) <= radius
        && hasLineOfSight(dungeon.cells, c.gx, c.gy, pos.gx, pos.gy, blocked));
      if (!reached) return true;
      joined.push(name);
      chain.push(pos);
      grew = true;
      return false;
    });
  }
  return joined;
}

// Decorative props (type 'object', no followsId — a followed object like Mage Hand's disk isn't
// a real scene fixture) within radiusFt of a point, same Chebyshev/5ft-per-cell distance rule as
// combat's participantsNearPoint. Named improvised targets (e.g. "the barrels") resolve through
// this rather than asking an LLM to invent coordinates for something that's already placed.
export function nearbyObjects(
  dungeon: Dungeon, gx: number, gy: number, radiusFt: number,
): { id: string; name: string; gx: number; gy: number }[] {
  return dungeon.entities
    .filter(e => e.type === 'object' && !e.followsId && e.discovered)
    .filter(e => Math.max(Math.abs(e.x - gx), Math.abs(e.y - gy)) * 5 <= radiusFt)
    .map(e => ({ id: e.id, name: e.name, gx: e.x, gy: e.y }));
}

/**
 * A room as a short explicit list for a prompt — what it's built of, how open it is, its visible dressing and every
 * discovered thing standing in it, counted, no positions ("The Crypt: stone, enclosed; in it: wooden crate ×2, brazier,
 * door; also: cobwebs thick in the corners"). For a model that must use the room and invent nothing else.
 */
export function roomKey(dungeon: Dungeon, room: DungeonRoom): string {
  const counts = new Map<string, number>();
  for (const e of dungeon.entities) {
    if (!e.discovered || e.followsId || !['object', 'loot', 'door', 'stairs'].includes(e.type) || roomAt(dungeon, e.x, e.y)?.id !== room.id) continue;
    const name = e.name.replace(/[-_]+/g, ' ').toLowerCase().trim();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const things = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n));
  const open = room.exposure === 'open' ? 'open air' : room.exposure === 'windowed' ? 'windowed' : 'enclosed';
  // A light set on the room itself (a setback's) is news the model must use: the lights are out.
  const lit = room.light === undefined ? '' : room.light <= 0.5 ? ', dark' : room.light < 1 ? ', dim' : ', brightly lit';
  return `${room.name}: ${room.material ? `${room.material.replace(/[-_]+/g, ' ')}, ` : ''}${open}${lit}${things.length ? `; in it: ${things.join(', ')}` : '; nothing standing in it'}${room.dressing?.length ? `; also: ${room.dressing.join('; ')}` : ''}`;
}

// Connector corridors between rooms are carved as raw floor cells (buildingLayout's corridorTo
// repair) and never get their own DungeonRoom entry, so a position mid-corridor has no exact room
// owner. Snap it to the nearest room by center distance instead of surfacing "an unmapped area".
export function resolveRoom(dungeon: Dungeon, gx: number, gy: number): { room?: DungeonRoom; label: string } {
  const room = roomAt(dungeon, gx, gy);
  if (room) return { room, label: room.name };
  if (!dungeon.rooms.length) return { label: 'an unmapped area' };

  let nearest = dungeon.rooms[0]!;
  let bestDist = Infinity;
  for (const r of dungeon.rooms) {
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const dist = (cx - gx) ** 2 + (cy - gy) ** 2;
    if (dist < bestDist) { bestDist = dist; nearest = r; }
  }
  return { room: nearest, label: `the passage toward ${nearest.name}` };
}

/**
 * Ground-truth line anchoring a post-combat aftermath to where the fight actually happened (the
 * defeated creatures' own positions — see combat/runtime/damage.ts's victory handler), not wherever the
 * player's token happens to be sitting. Dungeon-crawl combat triggers on aggro radius, so a
 * ranged fight can end with the player never having walked into the room the kill happened in —
 * without this, the aftermath narration falls back on whatever room the player's token resolves
 * to, which can be a neighboring room entirely. Returns '' when there's nothing to anchor to.
 */
export function describeCombatLocation(dungeon: Dungeon, defeatedAt: { gx: number; gy: number }[]): string {
  if (!defeatedAt.length) return '';
  const rooms = [...new Set(defeatedAt.map(p => resolveRoom(dungeon, p.gx, p.gy).label))];
  return `The fight that just ended happened in ${rooms.join(' / ')} — anchor the aftermath there, not wherever a player's token currently sits.`;
}

function entityStatus(e: DungeonEntity): string {
  if (!e.discovered) return `undiscovered, hideDC ${e.hideDC ?? '?'}`;
  if (e.type === 'door' && e.doorState === 'locked') {
    return `discovered — locked (DM eyes only, NEVER state the DC ${e.lockpickDC ?? '?'}: a player picking it with a Lockpick from their inventory → [[ITEM_USED:PlayerName|Lockpick]], the system rolls and unlocks; using the key — only the player carrying it in their inventory — or a spell that opens it → [[DOOR_UNLOCK:PlayerName]]; forcing or any improvised bypass → a [[REQUEST_CHECK]] the game settles and posts; within 5ft either way)${e.obstacleEffects?.length ? ` — damage done to it so far: ${e.obstacleEffects.map(x => x.label).join('; ')}` : ''}`;
  }
  if (e.type === 'door' && e.doorState === 'sealed') return `discovered — sealed shut by what happened here: no key or pick opens it; forcing is a [[REQUEST_CHECK]] the game settles; a way through the story allows (a winch, someone on the far side) → [[DOOR_UNLOCK:PlayerName|${e.name}]]`;
  if (e.type === 'door') return `discovered — ${e.doorState ?? 'closed'}`;
  if (e.type === 'stairs') return 'discovered — stairs to another floor, always usable, no lock';
  if (e.type === 'loot' && e.contents?.length) return `discovered — contains: ${e.contents.join(', ')}`;
  if (e.type === 'trap') {
    // Once sprung, getting past it is the game's roll (dungeon/obstacle.ts) — on the door it locked, if it locked one.
    const seal = e.trap?.kind !== 'seal' ? ''
      : e.trap.sprung && e.trap.locksDoorId ? ' — sprung: it locked a door, and getting past is that door\'s'
      : e.trap.sprung ? ` — sprung, blocking the way (DM eyes only, NEVER state this: getting past is a [[REQUEST_CHECK:PlayerName|${e.trap.escapeSkill ?? 'Athletics'}]] the game settles against a DC ${e.trap.escapeDC ?? 15} and posts — never judge it yourself)`
      : '';
    const disarm = e.trap?.disarmDC ? ` (DM eyes only, NEVER state the DC — DC ${e.trap.disarmDC}: a player narrating using a Trap Disarm Kit on this trap removes it entirely if their roll beats it. Requires the kit — tag [[ITEM_USED:PlayerName|Trap Disarm Kit]], the roll and result happen automatically.)` : '';
    return `discovered${seal}${disarm}`;
  }
  return 'discovered';
}

// Ambient grounding for the DM's narrative context — which room each player is in, and what's
// already discovered there. Never mentions undiscovered entities: that's the hideDC reveal gate's
// job, not this one, so a roll like Athletics can't accidentally spoil what a Perception check hasn't found yet.
export function describeDungeonState(dungeon: Dungeon, positions: Record<string, { gx: number; gy: number }>): string {
  const byRoom = new Map<string, string[]>();
  for (const [name, pos] of Object.entries(positions)) {
    const room = roomAt(dungeon, pos.gx, pos.gy);
    const label = room ? room.name : 'an unmapped area';
    const names = byRoom.get(label) ?? [];
    names.push(name);
    byRoom.set(label, names);
  }
  if (!byRoom.size) return `Currently exploring: ${dungeon.name}\nNo live player position is tracked — do not name a specific current room.`;

  const lines = [`Currently exploring: ${dungeon.name}`];
  for (const [roomName, players] of byRoom) {
    lines.push(`- ${players.join(', ')} in ${roomName}`);
    const room = dungeon.rooms.find(r => r.name === roomName);
    if (!room) continue;
    const here = dungeon.entities.filter(e => e.discovered && inRoom(room, e.x, e.y));
    for (const e of here) lines.push(`  - already discovered here: ${e.name}${e.type === 'door' ? ` (${e.doorState ?? 'closed'})` : ''}`);
    for (const d of room.dressing ?? []) lines.push(`  - ${d}`);
    for (const hd of room.hiddenDressing ?? []) if (hd.discovered) lines.push(`  - already discovered here: ${hd.text}`);
  }
  return lines.join('\n');
}

// Full ground-truth dump for the dedicated dungeon-exploration pathway: complete room graph
// (including undiscovered entities and hideDC) so the DM can reason accurately about spatial
// questions ("is X near Y", "what's through that door") — the caller's prompt is responsible for
// instructing the model never to reveal what a character couldn't perceive. Unlike
// describeDungeonState, this is never sent to a pathway where under-informed narration is the goal.
// Everything here is pre-resolved to room names — no raw (x,y) coordinates — so the model never has
// to do its own spatial math to answer "where am I" or "what's next door".
export function describeDungeonGroundTruth(dungeon: Dungeon, positions: Record<string, { gx: number; gy: number }>): string {
  const entitiesByLabel = new Map<string, DungeonEntity[]>();
  for (const e of dungeon.entities) {
    const { label } = resolveRoom(dungeon, e.x, e.y);
    const list = entitiesByLabel.get(label) ?? [];
    list.push(e);
    entitiesByLabel.set(label, list);
  }

  // A creature isn't found by a search roll like loot or a trap — whether anyone can see it right
  // now is what decides if the DM may describe it, and an unseen one can still be heard or smelt,
  // so a player asking "anything to the east?" gets warned rather than told only about the rubble.
  const blocked = closedDoorCells(dungeon);
  const status = (e: DungeonEntity): string => {
    if (e.type !== 'creature') return entityStatus(e);
    const seers = Object.entries(positions)
      .filter(([, p]) => Math.max(Math.abs(p.gx - e.x), Math.abs(p.gy - e.y)) <= PLAYER_SIGHT_RADIUS && hasLineOfSight(dungeon.cells, p.gx, p.gy, e.x, e.y, blocked))
      .map(([name]) => name);
    return `${creatureStance(e)}, ` + (seers.length
      ? `in plain sight of ${seers.join(', ')} — describe it when they look its way`
      : 'out of sight of everyone right now — never name or describe it unprompted; when a player looks or listens that way, hint at it (a shuffle, a groan, a smell, a shadow moving) so they are warned, and when they look right into its room (peek round the corner, crack the door, look through), say plainly what they see');
  };

  const lines = [`Full floor plan — ${dungeon.name} (ground truth, not what players have necessarily perceived):`];

  if (Object.keys(positions).length) {
    lines.push('Right now:');
    for (const [name, pos] of Object.entries(positions)) {
      const { room, label } = resolveRoom(dungeon, pos.gx, pos.gy);
      lines.push(`- ${name} is in ${label}`);
      for (const e of entitiesByLabel.get(label) ?? []) lines.push(`  - ${e.name} (${e.type}) — ${status(e)}`);
      for (const connected of room?.connectsTo ?? []) {
        const next = dungeon.rooms.find(r => r.name === connected);
        const heading = next ? ` (to the ${compassHeading(next.x + next.width / 2 - pos.gx, next.y + next.height / 2 - pos.gy)})` : '';
        lines.push(`  - through to ${connected}${heading}:`);
        const there = entitiesByLabel.get(connected) ?? [];
        if (!there.length) lines.push('    - nothing of note');
        for (const e of there) lines.push(`    - ${e.name} (${e.type}) — ${status(e)}`);
      }
    }
  } else {
    // No live token position for anyone — do not let the model fall back to inferring
    // location from chat history (that's how a stale room name survives a narrated move).
    lines.push('Right now: no live player position is tracked. Do not name a specific current room — ask, or describe only what was just narrated.');
  }

  lines.push('Rooms:');
  for (const room of dungeon.rooms) {
    const kind = room.isStairwell ? ' (stairwell)' : room.isHallway ? ' (hallway)' : '';
    const floor = room.floor ? ` (floor ${room.floor})` : '';
    const role = room.role ? ` (${room.role})` : '';
    const connects = room.connectsTo?.length ? ` — connects to: ${room.connectsTo.join(', ')}` : '';
    lines.push(`- ${room.name}${kind}${floor}${role}${connects}`);
    for (const d of room.dressing ?? []) lines.push(`  - dressing: ${d}`);
    for (const hd of room.hiddenDressing ?? []) {
      const state = hd.discovered ? 'discovered' : 'undiscovered — never state outright in narration';
      lines.push(`  - hidden dressing (hideDC ${hd.hideDC}, ${state}): ${hd.text}`);
    }
  }

  if (dungeon.entities.length) {
    lines.push('Entities (includes undiscovered — hideDC is the Perception/Investigation DC to spot it; never state an undiscovered entity outright in narration):');
    for (const e of dungeon.entities) {
      const { label } = resolveRoom(dungeon, e.x, e.y);
      lines.push(`- ${e.name} (${e.type}) in ${label} — ${status(e)}`);
    }
  }

  return lines.join('\n');
}
