import { randomUUID } from 'node:crypto';
import { CLIMATE_BOUNDS, LAND_TERRAINS, hexDistance, hexKey, type Hex, type LocationKind, type PaintTerrain, type WorldMapState, type WorldOp } from 'shared';
import { campaignWriteQueue, readTownMap, readWorldMap, writeWorldMap } from '../storageWorld.ts';
import { terrainFor } from '../worldMap.ts';
import { readWorld } from './worldEntities.ts';
import { readEntityMeta } from '../storageEntities.ts';
import { GmRefusal } from './refusal.ts';

const PAINTS = new Set<string>([...LAND_TERRAINS, 'beach', 'water']);
const KINDS = new Set<string>(['region', 'settlement', 'site']);
/** How far from its parent pinNear looks for free land, in hexes. */
const NEAR = 6;
/** Most hexes one change may touch — a big brush stroke, not a whole continent at once. */
const MAX_HEXES = 5000;
/** Unpinned places kept for repin (Ctrl+Z). */
const UNPINNED_KEPT = 20;

/** A new game's map: blank (sea everywhere until painted), nobody placed yet. */
const blankMap = (): WorldMapState => ({ seed: randomUUID(), blank: true, painted: {}, locations: {}, groupHexes: {}, roads: [] });

const hexesOf = (hexes: unknown): Hex[] => {
  if (!Array.isArray(hexes) || !hexes.length || hexes.length > MAX_HEXES
    || !hexes.every(h => h && Number.isInteger((h as Hex).q) && Number.isInteger((h as Hex).r))) throw new GmRefusal('Pick some hexes');
  return hexes as Hex[];
};

const liftRoads = (map: WorldMapState, hexes: Hex[]) => {
  const keys = new Set(hexes.map(hexKey));
  map.roads = map.roads.filter(k => !keys.has(k));
};

/** One change, on the copy. Places are checked against the GM's own (chunk 3 location entities). */
async function apply(cid: string, map: WorldMapState, op: WorldOp): Promise<void> {
  const painted = (map.painted ??= {});
  switch (op?.op) {
    case 'paint':
      if (!PAINTS.has(op.terrain)) throw new GmRefusal("That isn't a terrain");
      for (const h of hexesOf(op.hexes)) painted[hexKey(h)] = op.terrain as PaintTerrain;
      // A road draws over paint, so sea painted on one would still read as road: the sea takes it.
      if (op.terrain === 'water') liftRoads(map, op.hexes as Hex[]);
      return;
    case 'erase': {
      // Erase clears the hex back to bare land: its road too, which would otherwise draw over everything.
      const hexes = hexesOf(op.hexes);
      for (const h of hexes) delete painted[hexKey(h)];
      liftRoads(map, hexes);
      return;
    }
    case 'road': {
      const keys = hexesOf(op.hexes).map(hexKey);
      if (op.on) {
        const t = terrainFor(map);
        if (keys.some(k => { const [q, r] = k.split(',').map(Number); return t({ q: q!, r: r! }) === 'water'; })) throw new GmRefusal("A road can't run over water");
        map.roads = [...new Set([...map.roads, ...keys])];
      } else map.roads = map.roads.filter(k => !keys.includes(k));
      return;
    }
    case 'pin': {
      const [h] = hexesOf([op.hex]);
      if (!KINDS.has(op.kind)) throw new GmRefusal('Pick region, settlement or site');
      const place = await readWorld(cid, 'location', op.slug);
      if (!place) throw new GmRefusal(`No such place: ${op.slug}`);
      if (op.parent && !map.locations[op.parent]) throw new GmRefusal(`Put ${op.parent} on the map first`);
      const { [op.slug]: was, ...others } = map.locations;
      // Asked with the place itself off the map: the terrain lookup keeps any place's own hex dry.
      if (terrainFor({ ...map, locations: others })(h!) === 'water') throw new GmRefusal('That hex is sea');
      const { parent: _old, ...kept } = was ?? { known: false, revealed: false, aliases: [] };
      map.locations[op.slug] = {
        ...kept, name: place.form.name, hex: h!, kind: op.kind as LocationKind,
        ...(op.parent ? { parent: op.parent } : {}),
        // A settlement pinned with no say takes what the GM chose for it in the Settlements tab.
        revealed: op.revealed ?? (was ? kept.revealed : op.kind === 'settlement' ? !!(await readEntityMeta(cid, 'location', op.slug)).visible : kept.revealed),
      };
      // A settlement drawn off the map brings its town's places with it: pinned inside it, hidden until found.
      if (op.kind === 'settlement') {
        // Moved: what's inside it goes along.
        for (const l of Object.values(map.locations)) if (l.parent === op.slug) l.hex = h!;
        for (const b of (await readTownMap(cid, op.slug))?.buildings ?? []) {
          if (!b.place || map.locations[b.place]) continue;
          const inside = await readWorld(cid, 'location', b.place);
          if (inside) map.locations[b.place] = { name: inside.form.name, hex: h!, kind: 'site', parent: op.slug, known: false, revealed: false, aliases: [] };
        }
      }
      return;
    }
    case 'pinNear': {
      const near = map.locations[op.near];
      if (!near) throw new GmRefusal(`Put ${op.near} on the map first`);
      if (!Array.isArray(op.slugs) || !op.slugs.length) throw new GmRefusal('Pick places to put on the map');
      const ring: Hex[] = [];
      for (let q = -NEAR; q <= NEAR; q++) for (let r = -NEAR; r <= NEAR; r++) {
        const h = { q: near.hex.q + q, r: near.hex.r + r };
        const d = hexDistance(h, near.hex);
        if (d >= 1 && d <= NEAR) ring.push(h);
      }
      ring.sort((a, b) => hexDistance(a, near.hex) - hexDistance(b, near.hex));
      for (const slug of op.slugs) {
        const t = terrainFor(map);
        const taken = new Set(Object.values(map.locations).map(l => hexKey(l.hex)));
        const spot = ring.find(h => !taken.has(hexKey(h)) && t(h) !== 'water');
        if (!spot) throw new GmRefusal(`No free land near ${near.name} — paint some first`);
        // Round a settlement means beside it on the map, not inside its town: only a region holds what's pinned near it.
        await apply(cid, map, { op: 'pin', slug, hex: spot, kind: op.kind, ...(near.kind === 'region' ? { parent: op.near } : {}) });
      }
      return;
    }
    case 'unpin': {
      const location = map.locations[op.slug];
      if (!location) throw new GmRefusal(`${op.slug} isn't on the map`);
      delete map.locations[op.slug];
      const children = Object.entries(map.locations).filter(([, l]) => l.parent === op.slug).map(([slug]) => slug);
      for (const c of children) delete map.locations[c]!.parent;
      map.unpinned = [...(map.unpinned ?? []).filter(u => u.slug !== op.slug), { slug: op.slug, location, children }].slice(-UNPINNED_KEPT);
      return;
    }
    case 'repin': {
      const kept = map.unpinned?.find(u => u.slug === op.slug);
      if (!kept) throw new GmRefusal(`${op.slug} can't be put back`);
      if (map.locations[op.slug]) throw new GmRefusal(`${op.slug} is already on the map`);
      if (terrainFor(map)(kept.location.hex) === 'water') throw new GmRefusal('That hex is sea now');
      map.locations[op.slug] = kept.location;
      // Back inside it: what was, and still stands on the map on its own.
      for (const c of kept.children) { const l = map.locations[c]; if (l && !l.parent) l.parent = op.slug; }
      map.unpinned = map.unpinned!.filter(u => u !== kept);
      return;
    }
    case 'faction': {
      const hexes = hexesOf(op.hexes);
      if (op.faction !== null && !(typeof op.faction === 'string' && await readWorld(cid, 'faction', op.faction))) throw new GmRefusal(`No such faction: ${op.faction}`);
      const held = (map.factions ??= {});
      for (const h of hexes) if (op.faction) held[hexKey(h)] = op.faction; else delete held[hexKey(h)];
      return;
    }
    case 'climate': {
      const { coldC, hotC } = op.climate ?? {};
      if (typeof coldC !== 'number' || typeof hotC !== 'number' || !Number.isFinite(coldC) || !Number.isFinite(hotC)) throw new GmRefusal('Give a coldest and a warmest');
      if (coldC < CLIMATE_BOUNDS[0] || hotC > CLIMATE_BOUNDS[1]) throw new GmRefusal(`Keep it between ${CLIMATE_BOUNDS[0]}°C and ${CLIMATE_BOUNDS[1]}°C`);
      if (coldC >= hotC) throw new GmRefusal('The coldest must be colder than the warmest');
      map.climate = { coldC, hotC };
      return;
    }
    case 'seed':
      map.seed = randomUUID();
      map.world = { continents: [] };
      delete map.blank;
      return;
    case 'clear':
      map.blank = true;
      map.painted = {};
      map.roads = [];
      delete map.world;
      return;
    default:
      throw new GmRefusal("That isn't a world map change");
  }
}

/** `gm:world:edit` (docs/CO-GM.md, chunk 4a): the batch runs on a copy of map.json (a blank one on the first edit) and
 * is saved only if every change is allowed and no party group is left standing in the sea. Returns the saved map. */
export async function editWorldMap(cid: string, ops: unknown): Promise<WorldMapState> {
  if (!Array.isArray(ops) || !ops.length) throw new GmRefusal('Nothing to change');
  return campaignWriteQueue(cid, 'map')(async () => {
    const map = structuredClone((await readWorldMap(cid)) ?? blankMap());
    for (const op of ops as WorldOp[]) await apply(cid, map, op);
    const t = terrainFor(map);
    if (Object.values(map.groupHexes).some(h => h && t(h) === 'water')) throw new GmRefusal('The party would be standing in the sea');
    await writeWorldMap(cid, map);
    return map;
  });
}
