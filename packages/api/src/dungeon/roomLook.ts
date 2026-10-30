// A room's look changed in play — its light, tint and air. A boss setback does it to the boss's room for a while
// (combat/setbackCommands.ts), the Director's ROOM for good (toolkit.ts).
import type { Dungeon, DungeonRoom, RoomAirKind, SetbackLight } from 'shared';
import { ENV_VFX_DEFAULTS, ROOM_AIR_KINDS } from 'shared';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon, roomAt } from './index.ts';

/** How bright each light leaves its room: dark is at or below the darkvision threshold (combat/runtime/environment.ts
 * DARKVISION_THRESHOLD — Disadvantage on attacks without darkvision or a light), dim is above it. */
const LIGHT_LEVEL: Record<SetbackLight, number> = { dark: 0.1, dim: 0.6, bright: 1 };

export interface RoomLook { light?: SetbackLight; tint?: string; air?: { kind: RoomAirKind; color?: string } | 'clear' }

/**
 * Changes a room's light, tint and air, and returns how to put it back. "dark" also puts out whatever in the room
 * glows (a lit brazier, a lamp), so its own light isn't left lighting the dark; a hero's torch or a spell still lights
 * it, which is how the party answers it. "clear" air lifts every fog, ember and mote the room has.
 */
export function setRoomLook(cid: string, dungeon: Dungeon, room: DungeonRoom, e: RoomLook): () => void {
  const was = { light: room.light, tint: room.tint, air: room.environmentVfx };
  const doused = e.light === 'dark'
    ? dungeon.entities.filter(x => !x.statBlock && (x.emission ?? 0) > 0 && roomAt(dungeon, x.x, x.y)?.id === room.id).map(x => [x, x.emission] as const)
    : [];
  const send = () => { broadcastDungeon(cid, dungeon); void saveDungeon(cid, dungeon); };
  if (e.light) room.light = LIGHT_LEVEL[e.light];
  for (const [x] of doused) x.emission = 0;
  if (e.tint) room.tint = e.tint;
  const air = e.air;
  if (air === 'clear') room.environmentVfx = (room.environmentVfx ?? []).filter(v => !(ROOM_AIR_KINDS as readonly string[]).includes(v.kind));
  else if (air) room.environmentVfx = [...(room.environmentVfx ?? []).filter(v => v.kind !== air.kind), { kind: air.kind, ...ENV_VFX_DEFAULTS[air.kind], ...(air.color ? { color: air.color } : {}) }];
  send();
  const put = <K extends 'light' | 'tint' | 'environmentVfx'>(k: K, v: DungeonRoom[K]) => { if (v === undefined) delete room[k]; else room[k] = v; };
  return () => {
    if (e.light) put('light', was.light);
    for (const [x, emission] of doused) x.emission = emission!;
    if (e.tint) put('tint', was.tint);
    if (e.air) put('environmentVfx', was.air);
    send();
  };
}
