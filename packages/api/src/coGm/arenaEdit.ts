import { randomUUID } from 'node:crypto';
import { BASE_LAYER, compileArena, MAX_ARENA_SIDE, propCover, tileKey, type ArenaCell, type ArenaLayer, type ArenaOp, type Dungeon, type DungeonEntity } from 'shared';
import { dungeonById, fightDungeon, fightsIn } from '../state.ts';
import { fitArena } from './arenaFit.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { saveDungeon } from '../storage.ts';
import { deleteLibraryArena, readLibraryArena, saveLibraryArena } from '../storageArenas.ts';
import { GmRefusal } from './refusal.ts';
import { freshNpcs, npcLook, takeFromMaps, wearLook, type NpcLook } from './npcTokens.ts';
import { homeOnScene, renamePlace, sceneTurn, undoHomes, type HomeMove } from './npcHomes.ts';

// The GM's arena editor (docs/CO-GM.md, chunk 2b). An edit is a batch of ops applied to a copy, compiled
// (arenaCompile.ts), checked, and only then put in place — refused whole or applied whole. A live map (one in the
// dungeon registry: the table is on it) is saved and broadcast at once, mid-fight too; a library arena is the GM's alone.

const PLACEABLE = new Set<DungeonEntity['type']>(['object', 'door', 'trap', 'loot', 'stairs']);
/** Fields an `update` may change. Everything else (id, type, a creature's stat block) is the engine's — and a stairs'
 * pair, which only linkStairs makes, so both sides always agree. */
const EDITABLE: readonly (keyof DungeonEntity)[] = ['name', 'x', 'y', 'width', 'height', 'transform', 'rotation', 'layerId', 'cover', 'hp', 'emission',
  'spriteSrc', 'discovered', 'hideDC', 'locked', 'contents', 'trap'];
/** What an `update` may change on an NPC's token: its name and face are the person's. */
const NPC_EDITABLE: readonly (keyof DungeonEntity)[] = ['x', 'y', 'layerId', 'discovered'];
/** Cells one op may touch: a whole map at the largest size. */
const MAX_CELLS = MAX_ARENA_SIDE * MAX_ARENA_SIDE;
const MAX_NAME = 80;
const SOLID = new Set(['threeQuarters', 'total']);

/** A map with no layers yet (generated, or the quick battle room) gets one holding its floor as it's drawn now, under
 * a fixed id so the editor can paint on it before it has heard of it. */
function ensureLayers(d: Dungeon): ArenaLayer[] {
  if (d.layers?.length) return d.layers;
  const tiles: ArenaLayer['tiles'] = {};
  const theme = d.tilesetSlug ?? '';
  for (let gy = 0; gy < d.height; gy++) for (let gx = 0; gx < d.width; gx++) {
    if (d.cells[gy]?.[gx] !== 1) continue;
    const room = d.rooms.find(r => gx >= r.x && gx < r.x + r.width && gy >= r.y && gy < r.y + r.height) ?? d.rooms[0];
    tiles[tileKey(gx, gy)] = { theme, material: room?.material ?? '' };
  }
  d.layers = [{ id: BASE_LAYER, name: 'Base', tiles }];
  return d.layers;
}

const finite = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
const text = (s: unknown, what: string): string => {
  if (typeof s !== 'string' || !s.trim() || s.length > MAX_NAME) throw new GmRefusal(`${what} needs a name up to ${MAX_NAME} characters`);
  return s.trim();
};

/** Art comes from the prop catalogue or this game's own uploads — never an outside address players' machines would fetch. */
function checkArt(cid: string, src: unknown): void {
  if (src === undefined) return;
  if (typeof src !== 'string' || !(src.startsWith('/api/props/') || src.startsWith(`/api/campaigns/${cid}/gm/uploads/`)) || src.includes('..')) {
    throw new GmRefusal('That art is not from the props or this game\'s uploads');
  }
}

function checkTransform(t: unknown): void {
  if (t === undefined) return;
  const o = t as Record<string, unknown>;
  if (!o || !finite(o.x, -MAX_ARENA_SIDE, MAX_ARENA_SIDE) || !finite(o.y, -MAX_ARENA_SIDE, MAX_ARENA_SIDE) || !finite(o.w, 0.05, MAX_ARENA_SIDE)
    || !finite(o.h, 0.05, MAX_ARENA_SIDE) || !finite(o.rot, -3600, 3600)) throw new GmRefusal('That placement is off the map');
}

function layerOf(d: Dungeon, id: string, editing = true): ArenaLayer {
  const layer = ensureLayers(d).find(l => l.id === id);
  if (!layer) throw new GmRefusal('No such layer');
  if (editing && layer.locked) throw new GmRefusal(`The ${layer.name} layer is locked`);
  return layer;
}

function cellsOf(d: Dungeon, cells: unknown): ArenaCell[] {
  if (!Array.isArray(cells) || cells.length > MAX_CELLS) throw new GmRefusal('Too many cells at once');
  for (const c of cells as ArenaCell[]) {
    // Past an edge is fine: the scene grows to reach it (arenaFit.ts), up to its largest.
    if (!c || !Number.isInteger(c.gx) || !Number.isInteger(c.gy) || c.gx < -MAX_ARENA_SIDE || c.gy < -MAX_ARENA_SIDE || c.gx >= d.width + MAX_ARENA_SIDE || c.gy >= d.height + MAX_ARENA_SIDE) throw new GmRefusal('That cell is off the map');
  }
  return cells as ArenaCell[];
}

function entityOf(d: Dungeon, id: string): DungeonEntity {
  const e = d.entities.find(x => x.id === id);
  if (!e) throw new GmRefusal('Nothing like that on the map');
  if (e.type === 'creature') throw new GmRefusal('Creatures are moved in the fight, not the editor');
  layerOf(d, e.layerId ?? ensureLayers(d)[0]!.id); // a locked layer's items stay put
  return e;
}

/** Every map a batch may touch by id: the one edited, and the others its stairs pair with (loadPartners). */
type Maps = Map<string, Dungeon>;

function stairsOf(m: Dungeon, id: unknown): DungeonEntity {
  const e = m.entities.find(x => x.id === id && x.type === 'stairs');
  if (!e) throw new GmRefusal('No such stairs');
  return e;
}

/** Unpairs `s` (on map `m`) and the stairs it led to — that side only if it still leads back. */
function unpair(maps: Maps, m: Dungeon, s: DungeonEntity): void {
  const far = s.linkTo ? maps.get(s.linkScene ?? m.id) : undefined;
  const p = far?.entities.find(e => e.id === s.linkTo && e.type === 'stairs');
  if (far && p && p.linkTo === s.id && (p.linkScene ?? far.id) === m.id) { delete p.linkTo; delete p.linkScene; }
  delete s.linkTo; delete s.linkScene;
}

/** Stands a person on the map, or moves them there if they're on it already. */
function placeNpc(d: Dungeon, e: DungeonEntity, npcs: Looks): void {
  const look = npcs.get(e.npc ?? '');
  if (!look) throw new GmRefusal('No such person');
  if (!Number.isInteger(e.x) || !Number.isInteger(e.y)) throw new GmRefusal('That placement is off the map');
  const was = d.entities.find(x => x.type === 'npc' && x.npc === e.npc);
  d.entities = d.entities.filter(x => x !== was);
  const token: DungeonEntity = { id: typeof e.id === 'string' && /^[\w-]{1,64}$/.test(e.id) && !d.entities.some(x => x.id === e.id) ? e.id : randomUUID(),
    type: 'npc', npc: e.npc!, name: look.name, x: e.x, y: e.y, discovered: was ? was.discovered : e.discovered !== false, layerId: layerOf(d, e.layerId ?? ensureLayers(d).at(-1)!.id).id };
  wearLook(token, look);
  d.entities.push(token);
}

function applyOp(cid: string, d: Dungeon, op: ArenaOp, maps: Maps, npcs: Looks): void {
  switch (op?.op) {
    case 'paint': {
      const layer = layerOf(d, op.layerId);
      if (typeof op.tile?.theme !== 'string' || typeof op.tile?.material !== 'string' || /[/\\]|\.\./.test(op.tile.theme + op.tile.material)) throw new GmRefusal('Pick a tile to paint');
      for (const c of cellsOf(d, op.cells)) layer.tiles[tileKey(c.gx, c.gy)] = { theme: op.tile.theme, material: op.tile.material };
      return;
    }
    case 'erase': {
      const layer = layerOf(d, op.layerId);
      for (const c of cellsOf(d, op.cells)) delete layer.tiles[tileKey(c.gx, c.gy)];
      return;
    }
    case 'place': {
      const e = { ...op.entity } as DungeonEntity;
      if (!e || typeof e !== 'object') throw new GmRefusal('Nothing to place');
      if (e.type === 'npc') { placeNpc(d, e, npcs); return; }
      if (!PLACEABLE.has(e.type)) throw new GmRefusal(e.type === 'creature' ? 'Creatures join through a fight, not the editor' : 'That can\'t be placed');
      e.id = typeof e.id === 'string' && /^[\w-]{1,64}$/.test(e.id) ? e.id : randomUUID();
      if (d.entities.some(x => x.id === e.id)) throw new GmRefusal('Something with that id is already on the map');
      e.name = text(e.name, 'It');
      e.layerId = layerOf(d, e.layerId ?? ensureLayers(d).at(-1)!.id).id;
      checkArt(cid, e.spriteSrc);
      checkTransform(e.transform);
      if (!e.transform && !(Number.isInteger(e.x) && Number.isInteger(e.y))) throw new GmRefusal('That placement is off the map');
      e.discovered = e.discovered !== false;
      d.entities.push(e);
      return;
    }
    case 'update': {
      const e = entityOf(d, op.id);
      const patch = (op.patch ?? {}) as Record<string, unknown>;
      checkArt(cid, patch.spriteSrc);
      checkTransform(patch.transform);
      if (patch.name !== undefined) patch.name = text(patch.name, 'It');
      if (typeof patch.layerId === 'string') layerOf(d, patch.layerId);
      if (e.type === 'npc' && (['x', 'y'] as const).some(k => k in patch && !Number.isInteger(patch[k]))) throw new GmRefusal('That placement is off the map');
      for (const key of e.type === 'npc' ? NPC_EDITABLE : EDITABLE) if (key in patch) (e as unknown as Record<string, unknown>)[key] = patch[key];
      return;
    }
    case 'remove': {
      const gone = entityOf(d, op.id);
      if (gone.type === 'stairs') unpair(maps, d, gone);
      d.entities = d.entities.filter(x => x.id !== op.id);
      return;
    }
    case 'layer:add': {
      const id = typeof op.id === 'string' && /^[\w-]{1,64}$/.test(op.id) ? op.id : randomUUID();
      if (ensureLayers(d).some(l => l.id === id)) throw new GmRefusal('That layer is already there');
      d.layers!.push({ id, name: text(op.name, 'A layer'), tiles: {} });
      return;
    }
    case 'layer:update': {
      const layer = layerOf(d, op.id, false);
      if (op.name !== undefined) layer.name = text(op.name, 'A layer');
      if (op.hidden !== undefined) { if (op.hidden) layer.hidden = true; else delete layer.hidden; }
      if (op.locked !== undefined) { if (op.locked) layer.locked = true; else delete layer.locked; }
      return;
    }
    case 'layer:move': {
      const layers = ensureLayers(d);
      const layer = layerOf(d, op.id, false);
      if (!Number.isInteger(op.to) || op.to < 0 || op.to >= layers.length) throw new GmRefusal('No such place in the layers');
      layers.splice(layers.indexOf(layer), 1);
      layers.splice(op.to, 0, layer);
      return;
    }
    case 'layer:remove': {
      const layer = layerOf(d, op.id);
      if (d.layers!.length === 1) throw new GmRefusal('The last layer stays');
      d.layers = d.layers!.filter(l => l !== layer);
      d.entities = d.entities.filter(e => e.type === 'creature' || e.layerId !== layer.id);
      return;
    }
    case 'light:add': {
      const l = op.light;
      if (!l || !Number.isInteger(l.gx) || !Number.isInteger(l.gy) || l.gx < 0 || l.gy < 0 || l.gx >= d.width || l.gy >= d.height) throw new GmRefusal('That light is off the map');
      if (!finite(l.rangeFt, 5, 600)) throw new GmRefusal('A light reaches 5 to 600 ft');
      (d.pointLights ??= []).push({ gx: l.gx, gy: l.gy, rangeFt: l.rangeFt });
      return;
    }
    case 'light:remove': {
      if (!Number.isInteger(op.index) || !d.pointLights?.[op.index]) throw new GmRefusal('No such light');
      d.pointLights.splice(op.index, 1);
      return;
    }
    case 'illumination': {
      if (!finite(op.value, 0, 1)) throw new GmRefusal('Light is from 0 (dark) to 1 (bright)');
      d.illumination = op.value;
      return;
    }
    case 'resize': {
      checkArenaSize(op.width, op.height);
      ensureLayers(d);
      d.width = op.width; d.height = op.height;
      for (const layer of d.layers!) for (const key of Object.keys(layer.tiles)) {
        const [gx, gy] = key.split(',').map(Number) as [number, number];
        if (gx >= d.width || gy >= d.height) delete layer.tiles[key];
      }
      return;
    }
    case 'rename': d.name = text(op.name, 'The arena'); return;
    // Stairs pairs (chunk 4c): both sides know it, on one scene or across two.
    case 'linkStairs': {
      const from = stairsOf(d, op.id);
      const far = typeof op.toScene === 'string' ? maps.get(op.toScene) : undefined;
      if (!far) throw new GmRefusal('No such scene');
      const to = stairsOf(far, op.toId);
      if (to === from) throw new GmRefusal("Stairs can't lead to themselves");
      unpair(maps, d, from);
      unpair(maps, far, to);
      from.linkTo = to.id; to.linkTo = from.id;
      if (far !== d) { from.linkScene = far.id; to.linkScene = d.id; }
      return;
    }
    case 'unlinkStairs': unpair(maps, d, stairsOf(d, op.id)); return;
    default: throw new GmRefusal('The editor sent something it doesn\'t know');
  }
}

/** Nobody may end up inside a wall or a solid prop, nor an NPC just put down (`moved`: token ids and people) on top of someone. */
function checkStanding(d: Dungeon, moved: Set<string>): void {
  const solid = new Set<string>();
  for (const e of d.entities) {
    if (e.type !== 'object' || !SOLID.has(propCover(e))) continue;
    for (let y = e.y; y < e.y + (e.height ?? 1); y++) for (let x = e.x; x < e.x + (e.width ?? 1); x++) solid.add(tileKey(x, y));
  }
  for (const pos of Object.values(d.positions ?? {})) {
    if (d.cells[pos.gy]?.[pos.gx] !== 1 || solid.has(tileKey(pos.gx, pos.gy))) throw new GmRefusal('Someone is standing there');
  }
  for (const e of d.entities) {
    if (e.type !== 'npc') continue;
    if (d.cells[e.y]?.[e.x] !== 1 || solid.has(tileKey(e.x, e.y))) throw new GmRefusal(`${e.name} can't stand there`);
    if (!moved.has(e.id) && !moved.has(e.npc ?? '')) continue;
    if (Object.values(d.positions ?? {}).some(p => p.gx === e.x && p.gy === e.y) || d.entities.some(o => o !== e && (o.type === 'npc' || o.type === 'creature') && o.x === e.x && o.y === e.y)) throw new GmRefusal('Someone is standing there');
  }
}

/** Applies `ops` to the copy `d`, compiles and checks it. Throws a GmRefusal for the GM to read. */
function applyAll(cid: string, d: Dungeon, ops: unknown, others: Maps, npcs: Looks): Dungeon {
  if (!Array.isArray(ops) || !ops.length || ops.length > 500) throw new GmRefusal('Nothing to change');
  ensureLayers(d);
  const maps: Maps = new Map([...others, [d.id, d]]);
  for (const op of ops as ArenaOp[]) applyOp(cid, d, op, maps, npcs);
  // Painting and erasing size the scene to its tiles; other edits leave a map's size as it is.
  if ((ops as ArenaOp[]).some(op => op.op === 'paint' || op.op === 'erase')) {
    fitArena(d, fightsIn(cid).some(f => !f.ended && fightDungeon(cid, f)?.id === d.id));
  }
  compileArena(d);
  checkStanding(d, new Set((ops as ArenaOp[]).flatMap(op => (op.op === 'place' && op.entity.npc ? [op.entity.npc] : op.op === 'update' && (op.patch?.x !== undefined || op.patch?.y !== undefined) ? [op.id] : []))));
  return d;
}

/** The people a batch puts on the map, read before it runs, since an op can't wait on storage. */
type Looks = Map<string, NpcLook>;
async function loadNpcs(cid: string, ops: unknown): Promise<Looks> {
  const out: Looks = new Map();
  for (const op of Array.isArray(ops) ? ops as ArenaOp[] : []) {
    const slug = op?.op === 'place' && op.entity?.type === 'npc' ? op.entity.npc : undefined;
    const look = slug && !out.has(slug) ? await npcLook(cid, slug) : null;
    if (slug && look) out.set(slug, look);
  }
  return out;
}

/** Copies of the other maps a batch's stairs reach — the scene paired to, and whatever either side was paired with
 * before — read before the batch runs, since an op can't wait on storage. */
async function loadPartners(cid: string, d: Dungeon, ops: unknown): Promise<Maps> {
  const others: Maps = new Map();
  const load = async (id: unknown) => {
    if (typeof id !== 'string' || id === d.id || others.has(id)) return;
    const m = dungeonById(cid, id) ?? await readLibraryArena(cid, id);
    if (m) others.set(id, structuredClone(m));
  };
  const pairedScene = (m: Dungeon | undefined, id: unknown) => m?.entities.find(e => e.id === id && e.type === 'stairs')?.linkScene;
  for (const op of Array.isArray(ops) ? ops as ArenaOp[] : []) {
    if (op?.op !== 'linkStairs' && op?.op !== 'unlinkStairs' && op?.op !== 'remove') continue;
    await load(pairedScene(d, op.id));
    if (op.op !== 'linkStairs') continue;
    await load(op.toScene);
    await load(pairedScene(op.toScene === d.id ? d : others.get(op.toScene), op.toId));
  }
  return others;
}

/** The stairs pairs a batch changed on the other maps, put on them as they stand now (live: saved and shown to the
 * table; else the library copy). Only the pairs: everything else on those maps may have moved on meanwhile. */
async function savePartners(cid: string, others: Maps): Promise<void> {
  for (const [id, m] of others) {
    const live = dungeonById(cid, id);
    const target = live ?? await readLibraryArena(cid, id);
    if (!target) continue;
    for (const e of m.entities) {
      const t = e.type === 'stairs' ? target.entities.find(x => x.id === e.id) : undefined;
      if (!t) continue;
      if (e.linkTo) t.linkTo = e.linkTo; else delete t.linkTo;
      if (e.linkScene) t.linkScene = e.linkScene; else delete t.linkScene;
    }
    if (live) { await saveDungeon(cid, live); broadcastDungeon(cid, live); } else await saveLibraryArena(cid, target);
  }
}

/** The GM's edit. A live map changes in place (the registry holds it) and goes to the table; a library arena is
 * saved and sent back to the GM. Stairs paired across scenes change on the far scene too. */
/** The GM's Ctrl+Z: each map's last edits, newest last, as the map stood before each. Only that map comes back — stairs
 * paired onto another map stay paired there. shortcut: in memory, and a live map's play since the edit (a door opened,
 * loot taken) is undone with it; keep editor-only fields apart if that bites mid-session. */
const UNDO_DEPTH = 50;
/** `homes`: whose Found at the edit changed. */
interface UndoStep { map: Dungeon; homes: HomeMove[] }
const undoStack = new Map<string, UndoStep[]>();
const remember = (cid: string, map: Dungeon): UndoStep => {
  const key = `${cid}/${map.id}`;
  const step: UndoStep = { map: structuredClone(map), homes: [] };
  undoStack.set(key, [...undoStack.get(key) ?? [], step].slice(-UNDO_DEPTH));
  return step;
};

/** These people stood somewhere else (npcTokens.ts): no undo but `keep`'s brings their tokens back. */
export function forgetArenaNpcs(cid: string, people: Set<string>, keep?: string): void {
  for (const [key, stack] of undoStack) {
    if (!key.startsWith(`${cid}/`) || key === `${cid}/${keep}`) continue;
    for (const step of stack) {
      step.map.entities = step.map.entities.filter(e => !(e.type === 'npc' && people.has(e.npc ?? '')));
      step.homes = step.homes.filter(h => !people.has(h.npc));
    }
  }
}

/** Puts `next` in as the map: the live one in place (every player sees it), else the library copy. */
async function put(cid: string, live: Dungeon | undefined, next: Dungeon, toGm: (arena: Dungeon) => void): Promise<void> {
  if (live) {
    for (const key of Object.keys(live) as (keyof Dungeon)[]) if (!(key in next)) delete live[key];
    Object.assign(live, next);
    await saveDungeon(cid, live);
    broadcastDungeon(cid, live);
  } else {
    await saveLibraryArena(cid, next);
    toGm(next);
  }
}

/** The people this batch put down or moved on the map. */
function movedNpcs(d: Dungeon, ops: ArenaOp[]): Set<string> {
  return new Set(ops.flatMap(op => {
    if (op.op === 'place') return op.entity.npc ? [op.entity.npc] : [];
    if (op.op !== 'update' || (op.patch?.x === undefined && op.patch?.y === undefined)) return [];
    const npc = d.entities.find(e => e.id === op.id)?.npc;
    return npc ? [npc] : [];
  }));
}

export const editArena = (cid: string, mapId: unknown, ops: unknown, toGm: (arena: Dungeon) => void): Promise<void> => sceneTurn(cid, async () => {
  if (typeof mapId !== 'string') throw new GmRefusal('No such map');
  const live = dungeonById(cid, mapId);
  const base = live ?? await readLibraryArena(cid, mapId);
  if (!base) throw new GmRefusal('No such map');
  const others = await loadPartners(cid, base, ops);
  const npcs = await loadNpcs(cid, ops);
  // Kept only once the whole batch applied: a refused edit leaves nothing to undo.
  const next = applyAll(cid, structuredClone(base), ops, others, npcs);
  const step = remember(cid, base);
  await put(cid, live, next, toGm);
  await savePartners(cid, others);
  // In one spot at a time — but a fight's throwaway copy of a scene isn't one to move to for good.
  if (live?.arena) return;
  await takeFromMaps(cid, [...npcs.keys()], { map: mapId });
  const map = live ?? next;
  await renamePlace(cid, map, step.map.name);
  step.homes = await homeOnScene(cid, map, movedNpcs(map, ops as ArenaOp[]));
});

/** Undoes the map's last edit (the GM's Ctrl+Z). */
export const undoArena = (cid: string, mapId: unknown, toGm: (arena: Dungeon) => void): Promise<void> => sceneTurn(cid, async () => {
  if (typeof mapId !== 'string') throw new GmRefusal('No such map');
  const step = undoStack.get(`${cid}/${mapId}`)?.pop();
  if (!step) throw new GmRefusal('Nothing to undo');
  const back = step.map, live = dungeonById(cid, mapId);
  const now = live ?? await readLibraryArena(cid, mapId);
  if (!now) throw new GmRefusal('No such map');
  const was = now.name;
  // The places its rooms are stay: one made since is on file, and undo doesn't unmake it.
  for (const r of back.rooms) {
    const place = now.rooms.find(o => o.id === r.id)?.place;
    if (place) r.place = place; else delete r.place;
  }
  await freshNpcs(cid, back); // renamed, revealed or given a face since
  await put(cid, live, back, toGm);
  if (live?.arena) return;
  await renamePlace(cid, back, was);
  await undoHomes(cid, step.homes);
});

export function checkArenaSize(width: unknown, height: unknown): asserts width is number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 1 || (height as number) < 1 || (width as number) > MAX_ARENA_SIDE || (height as number) > MAX_ARENA_SIDE) {
    throw new GmRefusal(`An arena is 1 to ${MAX_ARENA_SIDE} cells a side`);
  }
}

/** An empty arena, not yet saved: one layer, no floor. */
const emptyArena = (name: unknown, width: number, height: number): Dungeon => compileArena({ id: randomUUID(), name: text(name, 'The arena'),
  width, height, cells: [], rooms: [], entities: [], layers: [{ id: BASE_LAYER, name: 'Base', tiles: {} }], arena: true } as Dungeon);

/** An empty arena of a set size (the AI builder draws into it). */
export function blankArena(name: unknown, width: unknown, height: unknown): Dungeon {
  checkArenaSize(width, height);
  return emptyArena(name, width, height as number);
}

/** A new, empty library scene: 0×0, it grows as the GM paints (arenaFit.ts). */
export async function newArena(cid: string, name: unknown): Promise<Dungeon> {
  const arena = emptyArena(name, 0, 0);
  await saveLibraryArena(cid, arena);
  return arena;
}

export async function openLibraryArena(cid: string, arenaId: unknown): Promise<Dungeon> {
  const arena = typeof arenaId === 'string' ? await readLibraryArena(cid, arenaId) : null;
  if (!arena) throw new GmRefusal('No such arena');
  return arena;
}

/** Copies a map (live or library) into the library under a new id. */
export async function saveArenaCopy(cid: string, mapId: unknown, name: unknown): Promise<Dungeon> {
  const from = typeof mapId === 'string' ? (dungeonById(cid, mapId) ?? await readLibraryArena(cid, mapId)) : null;
  if (!from) throw new GmRefusal('No such map');
  const copy = structuredClone(from);
  ensureLayers(copy);
  copy.id = randomUUID();
  copy.arena = true;
  for (const r of copy.rooms) delete r.place; // a scene of its own, so a place of its own
  if (name !== undefined) copy.name = text(name, 'The arena');
  await saveLibraryArena(cid, compileArena(copy));
  return copy;
}

export async function deleteArena(cid: string, arenaId: unknown): Promise<void> {
  if (typeof arenaId !== 'string' || !(await readLibraryArena(cid, arenaId))) throw new GmRefusal('No such arena');
  await deleteLibraryArena(cid, arenaId);
}
