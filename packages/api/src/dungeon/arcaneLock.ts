// Arcane Lock (2024 PHB): a touched shut door, window, gate, container or hatch is magically locked until dispelled. No
// nonmagical means unlock it — its own key, a lockpick, force (dungeon/obstacle.ts obstacleBase) — but the caster and
// the creatures they designate open and close it freely, and shut it is locked again. The spell declares
// `locksObject`; the lock lives on the entity (DungeonEntity.arcaneLock). The password is the narrator's (not modelled).
import type { Dungeon, DungeonEntity, Spell } from 'shared';
import { listCharacters, saveDungeon } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { dungeonOf } from '@/state.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { feetToEntity } from '@/dungeon/runtime.ts';
import { recordFact } from '@/dungeon/facts.ts';

const lockable = (e: DungeonEntity) => (e.type === 'door' && (e.doorState === 'closed' || e.doorState === 'locked')) || e.type === 'loot';

/** The shut door or container among `targetIds` the caster can touch, or why the cast is refused (before anything is spent). */
function lockTarget(cid: string, casterName: string, spell: Spell, targetIds: string[]): { dungeon: Dungeon; entity: DungeonEntity } | string {
  const dungeon = dungeonOf(cid, casterName);
  const entity = dungeon?.entities.find(e => targetIds.includes(e.id) && (e.type === 'door' || e.type === 'loot'));
  if (!dungeon || !entity) return `${spell.name} needs a door or container to touch.`;
  if (!lockable(entity) || entity.puzzleLock) return `${spell.name} needs it shut — and it can't be one the puzzle here holds.`;
  const pos = dungeon.positions?.[casterName];
  if (!pos || feetToEntity(pos, entity) > 5) return `You need to be touching it to cast ${spell.name}.`;
  return { dungeon, entity };
}

/** Why a `locksObject` spell can't be cast at these targets, or undefined (also undefined for any other spell). */
export function arcaneLockBlocker(cid: string, casterName: string, spell: Spell, targetIds: string[]): string | undefined {
  if (!spell.combat?.locksObject) return undefined;
  const t = lockTarget(cid, casterName, spell, targetIds);
  return typeof t === 'string' ? t : undefined;
}

/** Locks the target (checked by arcaneLockBlocker first). The party members picked with it are the ones designated; none
 * picked (one click on the door) designates the whole party. */
export async function placeArcaneLock(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[]): Promise<void> {
  const t = lockTarget(cid, casterName, spell, targetIds);
  if (typeof t === 'string') return;
  const { dungeon, entity } = t;
  const party = await listCharacters(cid);
  const picked = party.filter(c => targetIds.includes(c.id) || targetIds.includes(c.name));
  const designated = (picked.length ? picked : party).map(c => c.name).filter(n => n !== casterName);
  entity.arcaneLock = { casterId, allowed: [casterName, ...designated] };
  if (entity.type === 'loot') entity.locked = true;
  else {
    entity.doorState = 'locked';
    void recordFact(cid, dungeon, { kind: 'door_state', doorId: entity.id, state: 'locked' });
  }
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Whether an Arcane Lock is holding right now (Knock suppresses it for 10 minutes). */
export const arcaneHolds = (e: DungeonEntity, nowSecs: number) => !!e.arcaneLock && !((e.arcaneLock.suppressedUntilSecs ?? 0) > nowSecs);

const knockable = (e: DungeonEntity) => !e.puzzleLock && ((e.type === 'door' && (e.doorState === 'locked' || e.doorState === 'sealed')) || (e.type === 'loot' && !!e.locked));

function knockTarget(cid: string, casterName: string, spell: Spell, targetIds: string[]): { dungeon: Dungeon; entity: DungeonEntity } | string {
  const reach = spell.combat?.unlocks?.rangeFt ?? 60;
  const dungeon = dungeonOf(cid, casterName);
  const entity = dungeon?.entities.find(e => targetIds.includes(e.id) && (e.type === 'door' || e.type === 'loot'));
  if (!dungeon || !entity) return `${spell.name} needs a door or container to knock on.`;
  if (!knockable(entity)) return `${spell.name}: nothing holds ${entity.type === 'door' ? 'that door' : entity.name} shut.`;
  const pos = dungeon.positions?.[casterName];
  if (!pos || feetToEntity(pos, entity) > reach) return `${spell.name} reaches ${reach} ft.`;
  return { dungeon, entity };
}

/** Why Knock can't be cast at these targets, or undefined. */
export function knockBlocker(cid: string, casterName: string, spell: Spell, targetIds: string[]): string | undefined {
  if (!spell.combat?.unlocks) return undefined;
  const t = knockTarget(cid, casterName, spell, targetIds);
  return typeof t === 'string' ? t : undefined;
}

/** Knock (checked first): an Arcane Lock is suppressed for 10 minutes; otherwise the lock, bar or seal gives (a door stays shut). */
export async function resolveKnock(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[], nowSecs: number): Promise<void> {
  const t = knockTarget(cid, casterName, spell, targetIds);
  if (typeof t === 'string') return;
  const { dungeon, entity } = t;
  if (entity.arcaneLock) entity.arcaneLock.suppressedUntilSecs = nowSecs + 600;
  else if (entity.type === 'loot') entity.locked = false;
  else {
    entity.doorState = 'closed';
    void recordFact(cid, dungeon, { kind: 'door_state', doorId: entity.id, state: 'closed' });
  }
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await postChat(cid, { text: `${casterName} casts ${spell.name}: a loud knock rings out from ${entity.type === 'door' ? 'the door' : entity.name}, heard up to 300 feet away — ${entity.arcaneLock ? 'its Arcane Lock gives for ten minutes' : 'it comes unlocked'}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
