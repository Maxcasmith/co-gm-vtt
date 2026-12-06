// A GM-built arena (docs/CO-GM.md, chunk 2b): a normal Dungeon with layers of painted tiles and items placed freely.
// The layers and transforms are the editor's; arenaCompile.ts turns them into what every rule already reads.
import type { GroupColor } from "./partyGroups.ts";

/** One painted tile: a material from a tileset folder (storage/tilesets/<theme>/<material>). */
export interface ArenaTile {
  theme: string;
  material: string;
}

/** One layer of the arena. Layers draw bottom (first) to top (last): a cell shows, and the rules read, the top
 * layer's tile there. A cell with no tile on any layer is a wall. */
export interface ArenaLayer {
  id: string;
  name: string;
  /** Keyed by `tileKey(gx, gy)`. */
  tiles: Record<string, ArenaTile>;
  /** Hidden in the GM's editor only: players and the rules still see it. */
  hidden?: boolean;
  /** Locked: the editor won't paint, erase or move anything on it. */
  locked?: boolean;
}

/** An item placed freely, in cells (fractions allowed): the box's top-left before turning, its size, and clockwise
 * degrees turned about its centre. */
export interface PropTransform {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
}

export const tileKey = (gx: number, gy: number): string => `${gx},${gy}`;

export interface ArenaCell { gx: number; gy: number }
export interface ArenaLight { gx: number; gy: number; rangeFt: number }

/** One change the GM's arena editor sends (`gm:arena:edit`). A batch is applied whole or refused whole. */
export type ArenaOp =
  | { op: 'paint'; layerId: string; cells: ArenaCell[]; tile: ArenaTile }
  | { op: 'erase'; layerId: string; cells: ArenaCell[] }
  /** Doors, traps, loot, stairs and objects (props, images). `layerId` omitted: the top layer. */
  | { op: 'place'; entity: import('./dungeon.ts').DungeonEntity }
  | { op: 'update'; id: string; patch: Partial<import('./dungeon.ts').DungeonEntity> }
  | { op: 'remove'; id: string }
  | { op: 'layer:add'; id?: string; name: string }
  | { op: 'layer:update'; id: string; name?: string; hidden?: boolean; locked?: boolean }
  /** `to`: the new index, 0 the bottom. */
  | { op: 'layer:move'; id: string; to: number }
  | { op: 'layer:remove'; id: string }
  | { op: 'light:add'; light: ArenaLight }
  | { op: 'light:remove'; index: number }
  /** How lit the whole map is, 0 (dark) to 1 (bright). */
  | { op: 'illumination'; value: number }
  | { op: 'resize'; width: number; height: number }
  | { op: 'rename'; name: string }
  /** Pairs stairs `id` on this map with stairs `toId` on scene `toScene` (this map's own id for the same map), both
   * ways; whatever either was paired with before is unpaired (chunk 4c). */
  | { op: 'linkStairs'; id: string; toScene: string; toId: string }
  | { op: 'unlinkStairs'; id: string };

/** The layer a map with none gets at its first edit, and a new arena's first layer. */
export const BASE_LAYER = 'base';

/** Largest arena side, in cells. */
export const MAX_ARENA_SIDE = 100;

/** One prop in the GM's palette (`GET /gm/palette`): where it sits in the catalogue, its art and what it is. */
export interface GmPaletteProp {
  setting: string;
  tone: string;
  category: string;
  noun: string;
  url: string;
  sizeXY: [number, number];
  cover?: import('./dungeon.ts').PropCover;
  emission?: number;
}

/** One image in the game's upload folder (`GET /gm/uploads`). */
export interface GmUpload {
  file: string;
  url: string;
  width?: number;
  height?: number;
}

/** The scene waiting at the place a group is at (chunk 4c): `arrived` when the group just got there. */
export interface SceneOffer { sceneId: string; name: string; arrived: boolean }

/** Where a group is among the GM's scenes (chunk 4c): the scene it's on (null: off the table), and the scenes connected
 * to it — paired by stairs to that scene, and the scene of the place the group is at. */
export interface GmSceneGroup { at: string | null; connected: string[] }
/** The GM's scene picker: every scene, and each group's. */
export interface GmScenes { scenes: { id: string; name: string }[]; groups: Partial<Record<GroupColor, GmSceneGroup>> }
