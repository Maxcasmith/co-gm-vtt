import type { DungeonRoom } from "./types/dungeon.ts";

type RoomBounds = Pick<DungeonRoom, "x" | "y" | "width" | "height" | "notches">;

/** Whether cell x,y is part of the room: inside its box and outside every notch (a shaped room's cut corners, where
 * another room may sit). Every "is this cell in that room" goes through here. */
export function inRoom(room: RoomBounds, x: number, y: number): boolean {
  if (x < room.x || y < room.y || x >= room.x + room.width || y >= room.y + room.height) return false;
  const dx = x - room.x, dy = y - room.y;
  return !room.notches?.some(n => dx >= n.x && dx < n.x + n.w && dy >= n.y && dy < n.y + n.h);
}

/** The room cell x,y lies in, if any. */
export const findRoomAt = <R extends RoomBounds>(rooms: readonly R[], x: number, y: number): R | undefined => rooms.find(r => inRoom(r, x, y));

/** Every cell of the room, row by row. */
export function roomCells(room: RoomBounds): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let y = room.y; y < room.y + room.height; y++) for (let x = room.x; x < room.x + room.width; x++) if (inRoom(room, x, y)) out.push({ x, y });
  return out;
}
