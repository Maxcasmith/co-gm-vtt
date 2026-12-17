// The GM draws a town (docs/CO-GM.md, chunk 4b): one batch of changes to a town map, applied whole or refused whole.
// The town starts blank (blankTown) the first time it's drawn or a party walks into it. After every batch the streets
// are named and the buildings numbered again (a street keeps its name), and each token is put back on the same ground
// — on the nearest open cell if something was drawn on top of it.
import { TOWN_LINES, POI_MARKS, pointInPolygon, townCellOf, townGrid, townPointOf, type TownBox, type TownLine, type TownMap, type TownOp, type TownPoint, type WorldMapState } from 'shared';
import { listEntitySlugs, readEntity, readTownMap, readWorldMap, updateTownMap, writeEntityPart } from '../storage.ts';
import { readWorld } from './worldEntities.ts';
import { labelOf, renderProfile } from '../establishments/index.ts';
import { renderPlaceProfile } from '../worldProfiles.ts';
import { rollPremise } from './townPremise.ts';
import { blankTown, POI_SIZE, townGates, townTier } from '../townMap.ts';
import { nameTown } from '../townAddresses.ts';
import { forgetTownGrids, openCellNear } from '../townZones.ts';
import { editWorldMap } from './worldMapEdit.ts';
import { GmRefusal } from './refusal.ts';
import { takeFromMaps } from './npcTokens.ts';
import { setHome, undoHomes, type HomeMove } from './npcHomes.ts';

/** A co-GM town before anything is drawn in it. Off the world map (a settlement the GM made in the Settlements tab and
 * hasn't pinned) it has no roads in, so no gates: the GM draws them. */
export async function newTown(cid: string, map: WorldMapState | null, settlement: string): Promise<TownMap> {
  const pinned = map?.locations[settlement];
  const name = pinned?.name ?? (await readWorld(cid, 'location', settlement))?.form.name ?? settlement;
  const md = await readEntity(cid, 'location', settlement);
  return blankTown({
    slug: settlement, name, seed: `${map?.seed ?? cid}:${settlement}`,
    tier: map ? townTier(map, settlement, md) : townTier({ locations: {} } as unknown as WorldMapState, settlement, md),
    gates: map && pinned ? townGates(map, settlement) : [],
  });
}

/** A settlement: pinned as one on the world map, or (pinned or not) with a town map saved. */
export async function isSettlement(cid: string, map: WorldMapState | null, slug: string): Promise<boolean> {
  const at = map?.locations[slug];
  if (at) return at.kind === 'settlement';
  return typeof slug === 'string' && !!slug && (await readTownMap(cid, slug)) !== null;
}
const notSettlement = (map: WorldMapState | null, slug: string) => new GmRefusal(`${map?.locations[slug]?.name ?? slug} isn't a settlement`);

const MAX_SIDE = 400;
const num = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
const isPoint = (p: unknown): p is TownPoint => !!p && num((p as TownPoint).x) && num((p as TownPoint).y);
const lines = (t: TownMap, kind: TownLine): TownPoint[][] =>
  kind === 'street' ? t.streets : kind === 'lane' ? t.lanes : kind === 'water' ? t.water : (t.walls ??= []);
const ends = (path: TownPoint[]) => [path[0]!, path.at(-1)!].map(p => `${p.x},${p.y}`).sort().join('|');

function building(t: TownMap, at: unknown) {
  const b = typeof at === 'number' ? t.buildings[at] : undefined;
  if (!b) throw new GmRefusal('No such building');
  return b;
}

/** A place the GM puts in a building: one of their places, inside this town — pinned there first if it's on no map. */
/** What a batch leaves to do once the town is saved: places to pin inside it, and premises to write as places. */
interface Pending { pins: string[]; made: Array<{ slug: string; name: string; md: string }> }

async function checkPlace(cid: string, map: WorldMapState, town: string, slug: unknown, { pins }: Pending): Promise<string> {
  if (typeof slug !== 'string' || !(await readEntity(cid, 'location', slug))) throw new GmRefusal(`No such place: ${String(slug)}`);
  const pinned = map.locations[slug];
  if (!pinned) { if (!pins.includes(slug)) pins.push(slug); } else if (pinned.parent !== town) throw new GmRefusal("That place isn't in this town");
  return slug;
}

async function apply(cid: string, map: WorldMapState, t: TownMap, op: TownOp, pending: Pending): Promise<void> {
  switch (op?.op) {
    case 'building': {
      const box = op.box as TownBox;
      if (!box || ![box.x, box.y, box.w, box.h, box.a].every(num) || box.w <= 0 || box.h <= 0 || box.w > MAX_SIDE || box.h > MAX_SIDE) throw new GmRefusal("That isn't a building's size");
      if (t.water.some(w => pointInPolygon(box, w))) throw new GmRefusal("A building can't stand in the water");
      const { x, y, w, h, a } = box;
      if (op.at === undefined) t.buildings.push({ x, y, w, h, a });
      else Object.assign(building(t, op.at), { x, y, w, h, a });
      return;
    }
    case 'unbuild': building(t, op.at); t.buildings.splice(op.at, 1); return;
    case 'line': {
      if (!TOWN_LINES.includes(op.kind)) throw new GmRefusal("That isn't a town change");
      const pts = Array.isArray(op.points) ? op.points.filter(isPoint).map(p => ({ x: p.x, y: p.y })) : [];
      if (op.kind === 'water' && pts.length < 3) throw new GmRefusal('Water needs three points');
      if (pts.length < 2) throw new GmRefusal('A line needs two points');
      lines(t, op.kind).push(pts);
      return;
    }
    case 'unline': {
      const list = TOWN_LINES.includes(op.kind) ? lines(t, op.kind) : [];
      if (typeof op.at !== 'number' || !list[op.at]) throw new GmRefusal('No such line');
      list.splice(op.at, 1);
      return;
    }
    case 'gate': {
      if (!num(op.x) || !num(op.y) || typeof op.toward !== 'string' || !op.toward.trim()) throw new GmRefusal('A gate needs a spot and a way it leads');
      const gate = { x: op.x, y: op.y, toward: op.toward.trim().slice(0, 60) };
      if (op.at === undefined) t.gates.push(gate);
      else if (t.gates[op.at]) t.gates[op.at] = gate;
      else throw new GmRefusal('No such gate');
      return;
    }
    case 'ungate':
      if (typeof op.at !== 'number' || !t.gates[op.at]) throw new GmRefusal('No such gate');
      t.gates.splice(op.at, 1);
      return;
    case 'poi':
      if (!POI_MARKS.includes(op.mark) || !num(op.x) || !num(op.y)) throw new GmRefusal("That isn't a point of interest");
      t.buildings.push({ x: op.x, y: op.y, w: POI_SIZE, h: POI_SIZE, a: 0, poi: op.mark });
      return;
    case 'assign': {
      const b = building(t, op.at);
      if (op.place === null) { delete b.place; return; }
      const slug = await checkPlace(cid, map, t.slug, op.place, pending);
      for (const o of t.buildings) if (o.place === slug) delete o.place;
      b.place = slug;
      return;
    }
    case 'premise': {
      // An accepted premise (townPremise.ts): rolled again from the same seed, so it's the one the GM was shown.
      const b = building(t, op.at);
      if (!Number.isInteger(op.n) || op.n < 0) throw new GmRefusal("That isn't a premise");
      const { type, est } = rollPremise(t, op.at, op.n);
      const taken = new Set([...Object.values(map.locations).map(l => l.name), ...pending.made.map(m => m.name)]);
      const base = `${labelOf(type)[0]!.toUpperCase()}${labelOf(type).slice(1)}`;
      let name = base;
      for (let k = 2; taken.has(name); k++) name = `${base} (${k})`;
      let slug = '';
      // Places written before but never pinned (made in a town off the map) hold their slugs too.
      const files = new Set(await listEntitySlugs(cid, 'location'));
      for (let k = 1; !slug || map.locations[slug] || files.has(slug) || pending.made.some(m => m.slug === slug); k++) slug = `${t.slug}-${type.type}-${k}`;
      pending.made.push({ slug, name, md: renderProfile(est, name, t.slug) });
      pending.pins.push(slug);
      for (const o of t.buildings) if (o.place === slug) delete o.place;
      b.place = slug;
      return;
    }
    case 'house': {
      // A plain house made a place of its own, named by its address, so people can be placed in it (townResidents.ts).
      const b = building(t, op.at);
      if (b.place) return;
      const way = b.way !== undefined ? t.ways?.[b.way] : undefined;
      const base = way && b.no !== undefined ? `${b.no} ${way.name}` : 'House';
      const taken = new Set([...Object.values(map.locations).map(l => l.name), ...pending.made.map(m => m.name)]);
      let name = base;
      for (let k = 2; taken.has(name); k++) name = `${base} (${k})`;
      const files = new Set(await listEntitySlugs(cid, 'location'));
      let slug = '';
      for (let k = 1; !slug || map.locations[slug] || files.has(slug) || pending.made.some(m => m.slug === slug); k++) slug = `${t.slug}-house-${k}`;
      pending.made.push({ slug, name, md: renderPlaceProfile({ name, description: '', kind: 'house', in: t.slug, people: [], dmNotes: '' }) });
      pending.pins.push(slug);
      b.place = slug;
      return;
    }
    case 'npc': {
      if (typeof op.npc !== 'string' || !(await readWorld(cid, 'npc', op.npc))) throw new GmRefusal('No such person');
      if (!isPoint(op)) throw new GmRefusal('That placement is off the map');
      const grid = townGrid(t), cell = townCellOf(grid, op);
      if (grid.cells[cell.gy]?.[cell.gx] !== 1) throw new GmRefusal('No one can stand there');
      const was = t.npcs?.find(n => n.slug === op.npc), others = (t.npcs ?? []).filter(n => n !== was);
      const here = (c: { gx: number; gy: number }) => c.gx === cell.gx && c.gy === cell.gy;
      if (Object.values(t.positions ?? {}).some(here) || others.some(n => here(townCellOf(grid, n)))) throw new GmRefusal('Someone is standing there');
      t.npcs = [...others, { slug: op.npc, ...townPointOf(grid, cell), ...(was?.hidden ? { hidden: true } : {}) }];
      return;
    }
    case 'npc:hide': {
      const n = t.npcs?.find(x => x.slug === op.npc);
      if (!n) throw new GmRefusal("They aren't on this map");
      if (op.hidden === true) n.hidden = true; else delete n.hidden;
      return;
    }
    case 'unnpc':
      t.npcs = (t.npcs ?? []).filter(n => n.slug !== op.npc);
      return;
    case 'clear':
      Object.assign(t, { streets: [], lanes: [], walls: [], water: [], buildings: [] });
      return;
    default:
      throw new GmRefusal("That isn't a town change");
  }
}

/** Streets named and buildings numbered for what's drawn now: a way whose ends haven't moved keeps its name. */
function rename(t: TownMap): void {
  const old = new Map((t.ways ?? []).map(w => [ends(w.path), w.name]));
  delete t.ways;
  for (const b of t.buildings) { delete b.way; delete b.no; }
  if (!t.streets.length && !t.lanes.length) { t.ways = []; return; }
  nameTown(t);
  for (const w of t.ways!) {
    const name = old.get(ends(w.path));
    if (name && !t.ways!.some(o => o !== w && o.name === name)) w.name = name;
  }
}

/** Each token back on the ground it stood on — the grid's cells shift when the drawing grows — or beside it. */
function reseat(t: TownMap, before: TownMap): void {
  if (t.npcs?.length) {
    const grid = townGrid(t);
    for (const n of t.npcs) {
      const at = townCellOf(grid, n);
      if (grid.cells[at.gy]?.[at.gx] !== 1) Object.assign(n, townPointOf(grid, openCellNear(grid, n)));
    }
  }
  if (!t.positions) return;
  const was = townGrid(before), now = townGrid(t);
  for (const [name, cell] of Object.entries(t.positions)) {
    const at = townCellOf(now, townPointOf(was, cell));
    t.positions[name] = now.cells[at.gy]?.[at.gx] === 1 ? at : openCellNear(now, townPointOf(was, cell));
  }
}

/** A settlement's town as the GM sees it: as drawn, or blank (not saved) before anything is. */
export async function gmTown(cid: string, slug: string): Promise<TownMap> {
  const map = await readWorldMap(cid);
  if (!(await isSettlement(cid, map, slug))) throw notSettlement(map, slug);
  return (await readTownMap(cid, slug)) ?? newTown(cid, map, slug);
}

/** Applies a batch of the GM's changes to a settlement's town map; refused whole (GmRefusal) if any one can't be made. */
/** The GM's Ctrl+Z: each town's last edits, newest last, as the town stood before each. Only the town's own file comes
 * back — a place an edit made and pinned stays made. shortcut: in memory, so a restart forgets it; persist it if GMs
 * expect undo across restarts. */
const UNDO_DEPTH = 50;
/** `homes`: whose Found at the edit changed. */
interface UndoStep { town: TownMap; homes: HomeMove[] }
const undoStack = new Map<string, UndoStep[]>();

/** These people stood somewhere else (npcTokens.ts): no undo but `keep`'s brings their tokens back. */
export function forgetTownNpcs(cid: string, people: Set<string>, keep?: string): void {
  for (const [key, stack] of undoStack) {
    if (!key.startsWith(`${cid}/`) || key === `${cid}/${keep}`) continue;
    for (const step of stack) {
      if (step.town.npcs) step.town.npcs = step.town.npcs.filter(n => !people.has(n.slug));
      step.homes = step.homes.filter(h => !people.has(h.npc));
    }
  }
}

export async function editTown(cid: string, slug: string, ops: unknown): Promise<TownMap> {
  if (!Array.isArray(ops) || !ops.length) throw new GmRefusal('Nothing to change');
  const read = await readWorldMap(cid);
  if (!(await isSettlement(cid, read, slug))) throw notSettlement(read, slug);
  // Off the map there's no world map to pin anything on yet: places go in unpinned, and are pinned inside the
  // settlement when it is (worldMapEdit.ts pin).
  const map = read ?? ({ locations: {} } as unknown as WorldMapState);
  const at = map.locations[slug];
  const pending: Pending = { pins: [], made: [] };
  const fresh = (await readTownMap(cid, slug)) === null ? await newTown(cid, map, slug) : null;
  const homes: HomeMove[] = [];
  const town = await updateTownMap(cid, slug, async current => {
    const before = current ?? fresh!;
    const t = structuredClone(before);
    for (const op of ops as TownOp[]) await apply(cid, map, t, op, pending);
    rename(t);
    reseat(t, before);
    t.rev = (t.rev ?? 0) + 1;
    // Kept only once the whole batch applied: a refused edit leaves nothing to undo.
    undoStack.set(`${cid}/${slug}`, [...undoStack.get(`${cid}/${slug}`) ?? [], { town: before, homes }].slice(-UNDO_DEPTH));
    return t;
  });
  forgetTownGrids(cid, slug);
  // A place put in a building that was on no map is pinned inside the town, hidden until the party finds it.
  for (const m of pending.made) await writeEntityPart(cid, 'location', m.slug, 'profile', m.md);
  if (at && pending.pins.length) await editWorldMap(cid, pending.pins.map(p => ({ op: 'pin', slug: p, hex: at.hex, kind: 'site', parent: slug })));
  const stood = (ops as TownOp[]).flatMap(op => (op.op === 'npc' ? [op.npc] : []));
  await takeFromMaps(cid, stood, { town: slug });
  // In its street, they're found in the settlement.
  for (const npc of stood) { const move = await setHome(cid, npc, slug); if (move) homes.push(move); }
  return town!;
}

/** Undoes the town's last edit (the GM's Ctrl+Z): the town as it stood before it, as a new revision. */
export async function undoTown(cid: string, slug: string): Promise<TownMap> {
  const stack = undoStack.get(`${cid}/${slug}`);
  const step = stack?.pop();
  if (!step) throw new GmRefusal('Nothing to undo');
  const town = await updateTownMap(cid, slug, async current => ({ ...structuredClone(step.town), rev: (current?.rev ?? 0) + 1 }));
  forgetTownGrids(cid, slug);
  await undoHomes(cid, step.homes);
  return town!;
}
