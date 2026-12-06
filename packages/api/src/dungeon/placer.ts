import { randomUUID } from 'crypto';
import type { CreatureSize, Dungeon, DungeonRoom, DungeonEntity, EnemyStatBlock, PendingSpawn, PropSpec, PropZone, RoomProp, TrapEffect } from 'shared';
import { RUNE_CHEST_CHANCE, SIZE_CELLS, STRAPPED_CHEST_CHANCE, footprint, inRoom, pickRune, pickStrappedShield, propCover, runeItem } from 'shared';
import type { DungeonManifest, ManifestFact, ManifestTrap } from './manifest.ts';

// Every AI-authored dungeon trap not otherwise given one gets this Thieves' Tools disarm DC — a
// hard guarantee, not something the model can skip by omission (same pattern as manifest.ts's
// DEFAULT_LOCKPICK_DC for doors).
const DEFAULT_DISARM_DC = 13;

function clampDisarmDC(dc: unknown): number {
  return typeof dc === 'number' && Number.isFinite(dc) ? Math.max(1, Math.min(30, Math.round(dc))) : DEFAULT_DISARM_DC;
}

// Builds the mechanical TrapEffect from the manifest's flavor+mechanics split. 'seal' carries no
// save/damage at all — it's an environmental consequence, not something to roll against. 'damage'
// (and anything else the model might emit for kind) rolls a save if the model gave one; missing
// save/damage data falls through to checkTrapAt's alert-only branch rather than guessing a formula.
// Either kind always gets a disarmDC — see clampDisarmDC.
export function trapEffectFor(hint: ManifestTrap): TrapEffect {
  const disarmDC = clampDisarmDC(hint.disarmDC);
  if (hint.kind === 'seal') {
    return {
      kind: 'seal', effects: [], disarmDC,
      ...(hint.escapeSkill ? { escapeSkill: hint.escapeSkill } : {}),
      ...(hint.escapeDC ? { escapeDC: hint.escapeDC } : {}),
    };
  }
  return {
    kind: 'damage', disarmDC,
    ...(hint.saveAbility && hint.dc ? { save: { ability: hint.saveAbility, dc: hint.dc, halfOnSave: true } } : {}),
    effects: hint.damageFormula
      ? [{ type: 'damage' as const, ...(hint.damageType ? { damageType: hint.damageType } : {}), scaling: { mode: 'spell-slot' as const, base: hint.damageFormula, tiers: [] } }]
      : [],
  };
}

function area(room: DungeonRoom): number {
  return room.width * room.height;
}

/** A loot line that describes the container itself, not something in it — "a silk-lined coffin filled with valley
 * soil" in The Count's Coffin went into Ginny's pack with the pendant (Castle Black, 2026-10-10). Its first noun
 * phrase (before "filled", "with", a comma…) ends in the container's own last word. */
export function isTheContainer(container: string, line: string): boolean {
  const noun = container.toLowerCase().replace(/'s\b/g, '').trim().split(/\s+/).at(-1);
  const head = line.toLowerCase().split(/,|\b(?:filled|full|with|containing|holding|of|in|on|that|which)\b/)[0]!.trim();
  return !!noun && new RegExp(`\\b${noun}s?$`).test(head);
}

function key(x: number, y: number): string {
  return `${x},${y}`;
}

// Nearest free FLOOR cell to (targetX, targetY), searched outward ring by ring, never leaving the
// room's bounding box. Floor check matters because a room's bounding box can include wall cells
// once rooms are irregular shapes, not solid rectangles — the geometric center isn't always floor.
// Returns null only if the room has no free floor cell at all (won't happen at realistic sizes).
/** The free spot nearest (targetX, targetY) in the room — for a creature of `size`, a free square of its size, all inside the room. */
export function findFreeCell(room: DungeonRoom, targetX: number, targetY: number, occupied: Set<string>, cells: number[][], size: CreatureSize = 'Medium'): { x: number; y: number } | null {
  const n = SIZE_CELLS[size];
  const isFree = (x: number, y: number) =>
    footprint({ gx: x, gy: y }, size).every(c => inRoom(room, c.gx, c.gy) && cells[c.gy]?.[c.gx] === 1 && !occupied.has(key(c.gx, c.gy)));
  if (isFree(targetX, targetY)) return { x: targetX, y: targetY };
  const maxRadius = Math.max(room.width, room.height);
  for (let r = 1; r <= maxRadius; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; // ring only, skip interior already checked
        const x = targetX + dx, y = targetY + dy;
        if (!inRoom(room, x, y)) continue;
        if (isFree(x, y)) return { x, y };
      }
    }
  }
  return null;
}

/** Every cell of an anchor's footprint is floor and unoccupied. Unlike the pre-density placer —
 * which tracked only the single anchor cell and let footprints overlap — this checks the whole
 * rect, because at 20-30 props per room overlapping furniture is the common case, not the edge. */
function footprintFree(room: DungeonRoom, x: number, y: number, w: number, h: number, occupied: Set<string>, cells: number[][]): boolean {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      if (!inRoom(room, x + dx, y + dy) || cells[y + dy]?.[x + dx] !== 1 || occupied.has(key(x + dx, y + dy))) return false;
    }
  }
  return true;
}

function occupyFootprint(x: number, y: number, w: number, h: number, occupied: Set<string>): void {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) occupied.add(key(x + dx, y + dy));
}

/** How many of a cell's four orthogonal neighbours are wall/void — 1+ means it's against a wall,
 * 2+ (on perpendicular sides) means a corner. Cells outside the grid count as wall, so a room
 * flush with the map edge still reads as walled. */
function wallSides(x: number, y: number, cells: number[][]): number {
  let n = 0;
  if (cells[y]?.[x - 1] !== 1) n++;
  if (cells[y]?.[x + 1] !== 1) n++;
  if (cells[y - 1]?.[x] !== 1) n++;
  if (cells[y + 1]?.[x] !== 1) n++;
  return n;
}

/**
 * Anchor cells for a zone, best first. This is the half of prop placement the model used to do
 * badly with relX/relY: it has no idea where the walls are, and a bed floating mid-floor is what
 * made rooms read as abstract. Here the geometry is decided against the real carved cells.
 *
 * 'floor' is deliberately scattered by a cheap deterministic hash rather than scanned in row order,
 * which would stack every loose prop along the room's top edge. Deterministic so the same dungeon
 * always lays out the same way.
 */
function zoneCandidates(room: DungeonRoom, cells: number[][], zone: PropZone): { x: number; y: number }[] {
  const cx = room.x + (room.width - 1) / 2;
  const cy = room.y + (room.height - 1) / 2;
  const candidates: { x: number; y: number; score: number }[] = [];

  for (let y = room.y; y < room.y + room.height; y++) {
    for (let x = room.x; x < room.x + room.width; x++) {
      if (cells[y]?.[x] !== 1 || !inRoom(room, x, y)) continue;
      const sides = wallSides(x, y, cells);
      const distance = Math.abs(x - cx) + Math.abs(y - cy);
      let score: number;
      switch (zone) {
        // Against a wall but not wedged in a corner — a bed's headboard, a counter, a row of lockers.
        case 'wall': score = sides >= 1 ? sides : 99; break;
        case 'corner': score = sides >= 2 ? -sides : 99; break;
        case 'centre': score = distance; break;
        default: score = (x * 7919 + y * 104729) % 97; break;
      }
      candidates.push({ x, y, score });
    }
  }

  // Distance is the tiebreak for wall/corner so props run along a wall outward from the middle of
  // it rather than always piling into whichever corner the scan reached first.
  return candidates
    .sort((a, b) => a.score - b.score || (Math.abs(a.x - cx) + Math.abs(a.y - cy)) - (Math.abs(b.x - cx) + Math.abs(b.y - cy)) || a.y - b.y || a.x - b.x)
    .map(({ x, y }) => ({ x, y }));
}

/**
 * Places one room's prop requests. Exported and pure so the zone/footprint/collision behaviour —
 * the part that decides whether a furnished room reads as a real place — is checkable without an
 * LLM or an image call (see placer.zones.selfcheck.ts).
 *
 * A request whose footprint no longer fits anywhere is dropped rather than shrunk or overlapped: a
 * room that ran out of floor is already full, which is the outcome we wanted.
 */
export function placeRoomProps(
  room: DungeonRoom,
  requests: RoomProp[],
  specs: Map<string, PropSpec>,
  occupied: Set<string>,
  cells: number[][],
): DungeonEntity[] {
  const placed: DungeonEntity[] = [];
  // Largest first: a 2x3 counter placed after thirty 1x1 stools would find no contiguous rect left.
  const ordered = [...requests].sort((a, b) => {
    const sa = specs.get(a.noun), sb = specs.get(b.noun);
    return (sb ? sb.sizeXY[0] * sb.sizeXY[1] : 0) - (sa ? sa.sizeXY[0] * sa.sizeXY[1] : 0);
  });

  for (const request of ordered) {
    const spec = specs.get(request.noun);
    if (!spec) continue;
    const [w, h] = spec.sizeXY;
    const candidates = zoneCandidates(room, cells, request.zone);
    let remaining = request.count;
    for (const { x, y } of candidates) {
      if (remaining <= 0) break;
      if (!footprintFree(room, x, y, w, h, occupied, cells)) continue;
      occupyFootprint(x, y, w, h, occupied);
      placed.push({ id: randomUUID(), type: 'object', x, y, width: w, height: h, name: spec.noun, discovered: true, ...(spec.cover ? { cover: spec.cover } : {}), ...(spec.emission ? { emission: spec.emission } : {}) });
      remaining--;
    }
  }
  return placed;
}

/**
 * The creatures placeEntities skipped because the story brings them in (`appears`) — stored on the dungeon and placed in
 * their room when the fact they wait on is recorded (facts.ts recordFact), or when the Director brings them. Same
 * entrance/stairwell exclusion as placeEntities, so a held creature can't land somewhere a placed one never could.
 * `whenFact` is the manifest's fact, by name — dungeon/index.ts resolves it to ids once everything is placed.
 */
export function collectPendingSpawns(rooms: DungeonRoom[], manifest: DungeonManifest): Array<PendingSpawn & { whenFact?: ManifestFact }> {
  const startRoom = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  return rooms.flatMap(room => {
    if (room.id === startRoom?.id || room.isStairwell) return [];
    const creatures = manifest.rooms.find(mr => mr.name === room.name)?.creatures ?? [];
    return creatures.flatMap(({ appears, when, ...creature }) => appears ? [{ roomId: room.id, statBlock: { ...creature, id: randomUUID() }, ...(when ? { whenFact: when } : {}) }] : []);
  });
}

/** A held creature as the entity it becomes — also how generation hands held creatures to the
 * portrait pipeline before they exist on the map (the statBlock is shared, so portraitSrc sticks). */
export function pendingSpawnEntity(spawn: PendingSpawn, x = 0, y = 0): DungeonEntity {
  return { id: spawn.statBlock.id, type: 'creature', x, y, name: spawn.statBlock.name, discovered: false, statBlock: spawn.statBlock };
}

/** Every cell an entity footprint or a standing token covers — what a newly placed thing must avoid. */
export function occupiedCells(dungeon: Dungeon, except?: DungeonEntity): Set<string> {
  const occupied = new Set<string>();
  for (const e of dungeon.entities) {
    if (e === except) continue;
    // A creature's whole square (its statBlock size); anything else its own width x height.
    const side = e.type === 'creature' && e.statBlock ? SIZE_CELLS[e.statBlock.size ?? 'Medium'] : undefined;
    for (let dy = 0; dy < (side ?? e.height ?? 1); dy++) for (let dx = 0; dx < (side ?? e.width ?? 1); dx++) occupied.add(key(e.x + dx, e.y + dy));
  }
  for (const [k, pos] of Object.entries(dungeon.positions ?? {})) {
    const size = dungeon.entities.find(e => e.id === k)?.statBlock?.size;
    for (const c of footprint(pos, size)) occupied.add(key(c.gx, c.gy));
  }
  return occupied;
}

/** Brings every held creature whose fact `met` says has come onto the map, each on the free floor cell nearest its
 * room's centre — clear of every entity footprint and every token standing there. `holdBack` keeps one waiting anyway
 * (a boss is the climax's). Mutates the dungeon (entities in, pendingSpawns out) and returns what it placed; a room with
 * no free cell keeps its creature pending rather than dropping it. */
export function spawnPending(dungeon: Dungeon, met: (when: NonNullable<PendingSpawn['when']>) => boolean, holdBack: (spawn: PendingSpawn) => boolean = () => false): DungeonEntity[] {
  const occupied = occupiedCells(dungeon);

  const spawned: DungeonEntity[] = [];
  const kept: PendingSpawn[] = [];
  for (const spawn of dungeon.pendingSpawns ?? []) {
    const room = spawn.when && met(spawn.when) && !holdBack(spawn) ? dungeon.rooms.find(r => r.id === spawn.roomId) : undefined;
    const cell = room && findFreeCell(room, room.x + Math.floor(room.width / 2), room.y + Math.floor(room.height / 2), occupied, dungeon.cells, spawn.statBlock.size);
    if (!cell) { kept.push(spawn); continue; }
    for (const c of footprint({ gx: cell.x, gy: cell.y }, spawn.statBlock.size)) occupied.add(key(c.gx, c.gy));
    spawned.push(pendingSpawnEntity(spawn, cell.x, cell.y));
  }
  dungeon.entities.push(...spawned);
  if (kept.length) dungeon.pendingSpawns = kept;
  else delete dungeon.pendingSpawns;
  return spawned;
}

export function placeEntities(rooms: DungeonRoom[], manifest: DungeonManifest, cells: number[][]): DungeonEntity[] {
  if (rooms.length === 0) return [];

  const entities: DungeonEntity[] = [];
  const manifestRooms = manifest.rooms;
  const occupied = new Set<string>();

  // Smallest third = loot caches. Everything else is empty unless the manifest itself put
  // something there — no invented filler creature/boss for a room the manifest left alone.
  const byArea = [...rooms].sort((a, b) => area(b) - area(a));
  const lootRooms = new Set(byArea.slice(Math.floor(byArea.length * 0.65)).map(r => r.id));

  const startRoom = rooms.find(r => r.role === 'entrance') ?? rooms[0]!;

  for (const room of rooms) {
    const hints = manifestRooms.find(mr => mr.name === room.name);
    // Aim for room center; loot/trap offset so they don't overlap the creature marker — findFreeCell
    // nudges any of these off each other or off an already-placed entity in the same room.
    const cx = room.x + Math.floor(room.width / 2);
    const cy = room.y + Math.floor(room.height / 2);

    // Safe zone is the entrance room itself, nothing wider — a raw-distance buffer used to also
    // swallow whichever rooms happened to sit nearby, discarding manifest-authored content (see
    // fetchManifest's opening quest) along with it, which silently broke quests the
    // dungeon was built to serve. checkDungeonProximity (runtime.ts) backs this up: aggro itself
    // is suppressed while a player is standing in the entrance room, so a creature placed right
    // outside it still can't ambush someone who hasn't stepped out yet.
    const isEntranceRoom = room.id === startRoom.id;
    // A stairwell is a fixed 2x2 (see buildingLayout.ts's footprint()) with its own 'stairs' entity
    // taking the whole footprint, added later in dungeon/index.ts — placer.ts runs first and has no
    // idea that entity is coming, so nothing here can avoid colliding with it. Treat it as excluded
    // the same way the entrance room already is, rather than risk a creature/chest/prop sharing a
    // cell with the stairs icon in a room barely big enough for one. Also skips the area-based
    // auto-chest fallback below — a 2x2 room is almost always the smallest in the dungeon, so
    // without this every stairwell would otherwise get one.
    const isStairwellRoom = room.isStairwell === true;
    const skipContent = isEntranceRoom || isStairwellRoom;

    const isLoot = !skipContent && lootRooms.has(room.id);

    // Creatures that arrive with a later quest stage aren't placed — collectPendingSpawns holds them.
    for (const creatureHint of skipContent ? [] : (hints?.creatures ?? []).filter(c => !c.appears)) {
      const cell = findFreeCell(room, cx, cy, occupied, cells, creatureHint.size);
      if (cell) {
        for (const c of footprint({ gx: cell.x, gy: cell.y }, creatureHint.size)) occupied.add(key(c.gx, c.gy));
        const statBlock = { ...creatureHint, id: randomUUID() };
        entities.push({ id: statBlock.id, type: 'creature', x: cell.x, y: cell.y, name: statBlock.name, discovered: false, statBlock });
      }
    }

    // No manifest loot hints but this room's in the smallest-area third: fall back to one auto chest.
    const lootHints = skipContent ? [] : hints?.loot?.length ? hints.loot : isLoot ? [{ name: 'Chest', hideDC: 10, contents: ['5 silver pieces (sp)'] }] : [];
    for (const lootHint of lootHints) {
      const cell = findFreeCell(room, cx + 1, cy, occupied, cells);
      if (cell) {
        occupied.add(key(cell.x, cell.y));
        // Now and then a rune among it, built by the engine (shared/types/runes.ts) so it's picked up as a real rune.
        const rune = Math.random() < RUNE_CHEST_CHANCE ? runeItem(pickRune(Math.random()), randomUUID()) : undefined;
        // Rarer still, a Strapped shield (shared/rules/shields.ts) — only ever found, never sold.
        const strapped = Math.random() < STRAPPED_CHEST_CHANCE ? pickStrappedShield(Math.random(), randomUUID()) : undefined;
        const prepared = [...(rune ? [rune] : []), ...(strapped ? [{ ...strapped }] : [])];
        const contents = [...(lootHint.contents?.filter(line => !isTheContainer(lootHint.name, line)) ?? []), ...prepared.map(p => p.name)];
        entities.push({ id: randomUUID(), type: 'loot', x: cell.x, y: cell.y, name: lootHint.name, discovered: false, hideDC: lootHint.hideDC, ...(contents.length ? { contents } : {}), ...(prepared.length ? { prepared } : {}) });
      }
    }

    for (const trapHint of skipContent ? [] : hints?.traps ?? []) {
      const cell = findFreeCell(room, cx - 1, cy, occupied, cells);
      if (cell) {
        occupied.add(key(cell.x, cell.y));
        entities.push({ id: randomUUID(), type: 'trap', x: cell.x, y: cell.y, name: trapHint.name, discovered: false, hideDC: trapHint.hideDC, trap: trapEffectFor(trapHint) });
      }
    }
  }

  return entities;
}

// Scatters a fixed set of stat blocks (already generated for this encounter) around one room —
// used for combat-arena dungeons, where WHO spawns is decided upstream and this only decides WHERE.
// Entity id = stat block id, so the combat participant and the dungeon entity stay the same row.
// Kept strictly left-of-center: the party's own spawn (GamePage.tsx) starts at-and-right-of-center
// in the same room, so the two groups never land on the same cell.
/** Whether a token can stand on a cell: floor, and no solid prop (one that blocks movement) on it. */
export function standable(dungeon: Dungeon): (gx: number, gy: number) => boolean {
  const solid = new Set<string>();
  for (const e of dungeon.entities) {
    const cover = e.type === 'object' ? propCover(e) : 'none';
    if (cover !== 'threeQuarters' && cover !== 'total') continue;
    for (let dy = 0; dy < (e.height ?? 1); dy++) for (let dx = 0; dx < (e.width ?? 1); dx++) solid.add(key(e.x + dx, e.y + dy));
  }
  return (gx, gy) => dungeon.cells[gy]?.[gx] === 1 && !solid.has(key(gx, gy));
}

/** `open`: where a creature may stand (standable) — an open room, everywhere. */
export function placeEncounterEntities(room: DungeonRoom, statBlocks: EnemyStatBlock[], open: (gx: number, gy: number) => boolean = () => true): DungeonEntity[] {
  const cx = room.x + Math.floor(room.width / 2);
  const taken = new Set<string>();
  const fits = (x: number, y: number, size: CreatureSize) => footprint({ gx: x, gy: y }, size).every(c => !taken.has(key(c.gx, c.gy)) && open(c.gx, c.gy));
  // Row by row from the top, right to left across the room's left half — each creature the first spot its whole square fits.
  const spot = (size: CreatureSize): { x: number; y: number } => {
    const n = SIZE_CELLS[size];
    for (let y = room.y + 1; y + n <= room.y + room.height; y++) {
      for (let x = cx - n; x >= room.x; x--) {
        if (fits(x, y, size)) return { x, y };
      }
    }
    // A left half with no room (an arena with walls in it): anywhere in the room it fits.
    for (let y = room.y; y + n <= room.y + room.height; y++) for (let x = room.x; x + n <= room.x + room.width; x++) if (fits(x, y, size)) return { x, y };
    return { x: Math.max(room.x, cx - n), y: room.y }; // ponytail: a full left half stacks the rest at its corner; widen to the whole room if fights get that big
  };
  return statBlocks.map(statBlock => {
    const at = spot(statBlock.size);
    for (const c of footprint({ gx: at.x, gy: at.y }, statBlock.size)) taken.add(key(c.gx, c.gy));
    return { id: statBlock.id, type: 'creature' as const, x: at.x, y: at.y, name: statBlock.name, discovered: true, statBlock };
  });
}
