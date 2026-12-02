// A warding circle on the ground (2024 Magic Circle, meta `wardCircle`): a map entity carrying `ward` (its radius, the
// creature types it holds back, and whether it's reversed into a prison), laid where the caster aims out of a fight and
// gone when its time runs out (its `expiresAtSecs`: sweepGameTimeExpiries, as every timed map entity). A creature of a warded type can't willingly walk in (or, in a
// prison, out — walkParticipant asks circleBarsStep), attacks those it protects with Disadvantage (hookAttackModeSources
// asks circleModeSources), and can't Charm or Frighten them (applyCondition asks circleBlocksCondition). The protected are
// whoever is inside a ward, or outside a prison.
import { randomUUID } from 'node:crypto';
import type { Condition, CreatureType, Dungeon, DungeonEntity, Spell } from 'shared';
import { spellDurationSecs } from 'shared';
import { dungeonOf, fightOf } from '@/state.ts';
import { listCharacters, saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { cellOfId } from '@/combat/runtime/proximity.ts';
import type { RollModeSource } from 'shared';
import { dis } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

type Cell = { gx: number; gy: number };
type Ward = NonNullable<DungeonEntity['ward']>;

// A circle is round; a hut is an Emanation (square on the grid).
const inside = (e: DungeonEntity, c: Cell, w: Ward) => (w.hut || w.sanctum || w.shell || w.globe || w.antimagic ? Math.max(Math.abs(c.gx - e.x), Math.abs(c.gy - e.y)) : Math.hypot(c.gx - e.x, c.gy - e.y)) * 5 <= w.radiusFt;
const wardsOf = (d: Dungeon | undefined) => (d?.entities ?? []).filter((e): e is DungeonEntity & { ward: Ward } => !!e.ward);

/** The warded type of creature `id`, if any circle holds it back. */
function typeOf(cid: string, id: string): CreatureType | undefined {
  const p = fightOf(cid, id)?.findParticipant(id);
  return p ? spellTypeOf(cid, p) : undefined;
}

/** Whether `id` is protected from the circle's warded creatures (inside a ward, outside a prison). */
const protects = (e: DungeonEntity, w: Ward, at: Cell | undefined) => !!at && inside(e, at, w) !== !!w.prison;

/** Lays the circle at `at` for the spell's duration (longer with a higher slot). */
export async function drawCircle(cid: string, casterId: string, casterName: string, spell: Spell, slotLevel: number, at: Cell, nowSecs: number, prison: boolean): Promise<void> {
  const meta = spell.combat?.wardCircle;
  const dungeon = dungeonOf(cid, casterName);
  if (!meta || !dungeon) return;
  const forGood = /until dispelled/i.test(spell.duration); // Hallow
  const secs = (spellDurationSecs(spell) ?? 3600) + 3600 * Math.max(0, slotLevel - spell.level);
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'object', name: spell.name, x: Math.round(at.gx), y: Math.round(at.gy), discovered: true,
    ...(forGood ? {} : { expiresAtSecs: nowSecs + secs }), ward: { types: meta.types, radiusFt: meta.radiusFt, casterId, ...(prison ? { prison } : {}), ...(meta.calm ? { calm: true } : {}) },
  } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} draws a ${spell.name}: glowing runes ring the ground, ${prison ? 'holding in' : 'warding off'} ${meta.types.join(', ')}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** A warded creature's willing step from `from` to `to` that the circle forbids. */
export function circleBarsStep(cid: string, moverId: string, from: Cell, to: Cell): boolean {
  const huts = wardsOf(dungeonOf(cid, moverId)).filter(e => e.ward.hut);
  const id = fightOf(cid, moverId)?.findParticipant(moverId)?.id ?? moverId;
  if (huts.some(e => !e.ward.allowed?.includes(id) && !inside(e, from, e.ward) && inside(e, to, e.ward))) return true; // a Tiny Hut keeps others out
  const type = typeOf(cid, moverId);
  if (!type) return false;
  // Antilife Shell: no one but its passing types crosses its edge, either way (its caster carries it).
  if (wardsOf(dungeonOf(cid, moverId)).some(e => e.ward.shell && e.ward.casterId !== id && !e.ward.shell.passes.includes(type) && inside(e, from, e.ward) !== inside(e, to, e.ward))) return true;
  return wardsOf(dungeonOf(cid, moverId)).some(e => !e.ward.hut && !e.ward.shell && e.ward.types.includes(type)
    && (e.ward.prison ? inside(e, from, e.ward) && !inside(e, to, e.ward) : !inside(e, from, e.ward) && inside(e, to, e.ward)));
}

/** Disadvantage on a warded creature's attack against someone the circle protects. */
export function circleModeSources(cid: string, attackerId: string, targetId: string): RollModeSource[] {
  const type = typeOf(cid, attackerId);
  if (!type) return [];
  const ward = wardsOf(dungeonOf(cid, attackerId)).find(e => !e.ward.calm && e.ward.types.includes(type) && protects(e, e.ward, cellOfId(cid, targetId)));
  return ward ? [dis(ward.name)] : [];
}

/** A warded creature can't Charm or Frighten someone the circle protects. */
export function circleBlocksCondition(cid: string, targetId: string, name: Condition, sourceId: string | undefined): boolean {
  if (!sourceId || (name !== 'Charmed' && name !== 'Frightened')) return false;
  const type = typeOf(cid, sourceId);
  if (!type) return false;
  return wardsOf(dungeonOf(cid, sourceId)).some(e => e.ward.types.includes(type) && protects(e, e.ward, cellOfId(cid, targetId)));
}

/** Raises a Tiny Hut on the caster: those standing in it now may pass through it, nobody else. */
export async function raiseHut(cid: string, casterId: string, casterName: string, spell: Spell, nowSecs: number): Promise<void> {
  const meta = spell.combat?.hut;
  const dungeon = dungeonOf(cid, casterName);
  const at = cellOfId(cid, casterId) ?? dungeon?.positions?.[casterName];
  if (!meta || !dungeon || !at) return;
  const ward: Ward = { types: [], radiusFt: meta.radiusFt, casterId, hut: true, allowed: [] };
  const entity = { id: randomUUID(), type: 'object', name: spell.name, x: at.gx, y: at.gy, discovered: true, cover: 'none', expiresAtSecs: nowSecs + (spellDurationSecs(spell) ?? 28800), ward } as DungeonEntity;
  const party = await listCharacters(cid);
  for (const [key, pos] of Object.entries(dungeon.positions ?? {})) {
    if (!inside(entity, pos, ward)) continue;
    ward.allowed!.push(party.find(c => c.name === key)?.id ?? key);
  }
  dungeon.entities = [...dungeon.entities.filter(e => !(e.ward?.hut && e.ward.casterId === casterId)), entity]; // cast again: the old one ends
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a 10-ft dome springs up around them for 8 hours, comfortable and dry inside, opaque from without. (DM: nothing else gets in, and spells of 3rd level or lower can't reach through it; it ends if ${casterName} leaves it.)`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** The hut `id` stands in, if any. */
const hutAround = (cid: string, id: string) => { const at = cellOfId(cid, id); return at ? wardsOf(dungeonOf(cid, id)).find(e => e.ward.hut && inside(e, at, e.ward)) : undefined; };

/** A Tiny Hut is opaque from outside: `viewerId` can't see `subjectId` inside one it isn't in. */
export function hutHides(cid: string, viewerId: string, subjectId: string): boolean {
  const hut = hutAround(cid, subjectId);
  return !!hut && hutAround(cid, viewerId) !== hut;
}

/** A spell of 3rd level or lower can't be cast through a Tiny Hut (caster and a target on opposite sides). */
export function hutBlocksSpell(cid: string, casterId: string, spell: Spell, targetIds: string[]): string | undefined {
  // Globe of Invulnerability: a low enough spell from outside reaches nothing inside.
  const me = cellOfId(cid, casterId);
  // Antimagic Field: no spell from inside it, nor at anything in it.
  const field = wardsOf(dungeonOf(cid, casterId)).find(e => e.ward.antimagic && ((me && inside(e, me, e.ward)) || targetIds.some(id => { const at = cellOfId(cid, id); return !!at && inside(e, at, e.ward); })));
  if (field) return `${spell.name} fizzles in the ${field.name}.`;
  const globe = wardsOf(dungeonOf(cid, casterId)).find(e => e.ward.globe && spell.level <= e.ward.globe.maxLevel && !(me && inside(e, me, e.ward))
    && targetIds.some(id => { const at = cellOfId(cid, id); return !!at && inside(e, at, e.ward); }));
  if (globe) return `${spell.name} can't reach into the ${globe.name}.`;
  if (spell.level > 3) return undefined;
  const mine = hutAround(cid, casterId);
  const across = targetIds.map(id => hutAround(cid, id)).find(h => h !== mine) ?? (mine && targetIds.some(id => hutAround(cid, id) !== mine) ? mine : undefined);
  return across ? `${spell.name} can't reach through the ${across.name}.` : undefined;
}

/** The caster stepped out of their Tiny Hut: it ends. */
export async function leaveHut(cid: string, moverId: string): Promise<void> {
  const dungeon = dungeonOf(cid, moverId);
  const id = fightOf(cid, moverId)?.findParticipant(moverId)?.id ?? moverId;
  const at = cellOfId(cid, id);
  const gone = wardsOf(dungeon).filter(e => e.ward.hut && e.ward.casterId === id && (!at || !inside(e, at, e.ward)));
  if (!dungeon || !gone.length) return;
  dungeon.entities = dungeon.entities.filter(e => !gone.includes(e as never));
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Raises a private sanctum (Mordenkainen's): a cube of `sideFt` at the aimed point for the spell's duration. */
export async function raiseSanctum(cid: string, casterId: string, casterName: string, spell: Spell, at: Cell, nowSecs: number): Promise<void> {
  const meta = spell.combat?.sanctum;
  const dungeon = dungeonOf(cid, casterName);
  if (!meta || !dungeon) return;
  const ward: Ward = { types: [], radiusFt: Math.floor(meta.sideFt / 2), casterId, sanctum: true };
  const entity = { id: randomUUID(), type: 'object', name: spell.name, x: Math.floor(at.gx), y: Math.floor(at.gy), discovered: true, cover: 'none', expiresAtSecs: nowSecs + (spellDurationSecs(spell) ?? 86400), ward } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a ${meta.sideFt}-ft cube is warded for 24 hours. (DM: sound doesn't cross its edge, it looks dark and foggy from outside and can't be seen through, Divination sensors can't appear in it, and planar travel is blocked inside.)`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** A sanctum around `id` (Divination can't target them). */
export const inSanctum = (cid: string, id: string): boolean => { const at = cellOfId(cid, id); return !!at && wardsOf(dungeonOf(cid, id)).some(e => e.ward.sanctum && inside(e, at, e.ward)); };

/** Teleporting across a sanctum's edge (in or out) is refused. */
export function sanctumBlocksTeleport(cid: string, casterId: string, to: Cell): string | undefined {
  const from = cellOfId(cid, casterId);
  const dest = { gx: Math.floor(to.gx), gy: Math.floor(to.gy) };
  const edge = wardsOf(dungeonOf(cid, casterId)).find(e => e.ward.sanctum && (!!from && inside(e, from, e.ward)) !== inside(e, dest, e.ward));
  return edge ? `Nothing can teleport into or out of the ${edge.name}.` : undefined;
}

/** Antilife Shell: the barrier laid round its caster, held by concentration. */
export async function raiseShell(cid: string, casterId: string, casterName: string, spell: Spell): Promise<void> {
  const meta = spell.combat?.shell;
  const dungeon = dungeonOf(cid, casterName);
  const at = cellOfId(cid, casterId) ?? dungeon?.positions?.[casterName];
  if (!meta || !dungeon || !at) return;
  const entity = {
    id: randomUUID(), type: 'object', name: spell.name, x: at.gx, y: at.gy, discovered: true,
    ward: { types: [], radiusFt: meta.radiusFt, casterId, shell: { passes: meta.passes } },
  } as DungeonEntity;
  dungeon.entities = [...dungeon.entities.filter(e => !(e.ward?.shell && e.ward.casterId === casterId)), entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a shimmering barrier closes round them.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** The caster moved: the shell goes with them — and ends if that pushed it over a creature it bars. */
export async function carryShell(cid: string, moverId: string): Promise<void> {
  const dungeon = dungeonOf(cid, moverId);
  const fight = fightOf(cid, moverId);
  const at = cellOfId(cid, moverId);
  const shells = wardsOf(dungeon).filter(e => (e.ward.shell || e.ward.antimagic) && e.ward.casterId === moverId); // and an Antimagic Field
  if (!dungeon || !fight || !at || !shells.length) return;
  for (const e of shells) {
    e.x = at.gx; e.y = at.gy;
    const over = fight.turnOrder.some(p => {
      const c = p.id !== moverId && !p.isDead() ? cellOfId(cid, p.id) : undefined;
      return !!c && !!e.ward.shell && inside(e, c, e.ward) && !e.ward.shell.passes.includes(spellTypeOf(cid, p));
    });
    if (over) {
      const { breakConcentration } = await import('@/combat/runtime/concentration.ts'); // lazy: concentration reaches here
      await breakConcentration(cid, moverId);
      void postChat(cid, { text: `${e.name} collapses — it was pushed onto a creature.`, senderName: 'System', timestamp: Date.now() }, [moverId]);
      return;
    }
  }
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** The spell ended: its shell goes. */
export function clearShellsOf(cid: string, casterId: string, spellName: string): void {
  const dungeon = dungeonOf(cid, casterId);
  const mine = (e: DungeonEntity) => !!(e.ward?.shell || e.ward?.globe || e.ward?.antimagic) && e.ward!.casterId === casterId && e.name === spellName; // and a globe, an antimagic field
  if (!dungeon || !dungeon.entities.some(mine)) return;
  dungeon.entities = dungeon.entities.filter(e => !mine(e));
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Globe of Invulnerability: the barrier laid round its caster where they stand (it doesn't move), held by concentration. */
export async function raiseGlobe(cid: string, casterId: string, casterName: string, spell: Spell, slotLevel: number): Promise<void> {
  const meta = spell.combat?.globe;
  const dungeon = dungeonOf(cid, casterName);
  const at = cellOfId(cid, casterId) ?? dungeon?.positions?.[casterName];
  if (!meta || !dungeon || !at) return;
  const maxLevel = meta.maxLevel + Math.max(0, slotLevel - spell.level);
  const entity = { id: randomUUID(), type: 'object', name: spell.name, x: at.gx, y: at.gy, discovered: true, ward: { types: [], radiusFt: meta.radiusFt, casterId, globe: { maxLevel } } } as DungeonEntity;
  dungeon.entities = [...dungeon.entities.filter(e => !(e.ward?.globe && e.ward.casterId === casterId)), entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a shimmering globe closes round them, turning spells of level ${maxLevel} or lower.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** Antimagic Field: the field laid round its caster, moving with them (carryShell), held by concentration. */
export async function raiseAntimagic(cid: string, casterId: string, casterName: string, spell: Spell): Promise<void> {
  const meta = spell.combat?.antimagic;
  const dungeon = dungeonOf(cid, casterName);
  const at = cellOfId(cid, casterId) ?? dungeon?.positions?.[casterName];
  if (!meta || !dungeon || !at) return;
  const entity = { id: randomUUID(), type: 'object', name: spell.name, x: at.gx, y: at.gy, discovered: true, ward: { types: [], radiusFt: meta.radiusFt, casterId, antimagic: true } } as DungeonEntity;
  dungeon.entities = [...dungeon.entities.filter(e => !(e.ward?.antimagic && e.ward.casterId === casterId)), entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: magic dies within 10 ft of them.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** A boss's antimagic field (a setback's `antimagic`): 10 ft round `ownerId`, moving with it; returns how to take it down. */
export function antimagicAround(cid: string, ownerId: string, name: string): (() => void) | undefined {
  const dungeon = dungeonOf(cid, ownerId);
  const at = cellOfId(cid, ownerId);
  if (!dungeon || !at) return undefined;
  const entity = { id: randomUUID(), type: 'object', name, x: at.gx, y: at.gy, discovered: true, ward: { types: [], radiusFt: 10, casterId: ownerId, antimagic: true } } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  return () => {
    dungeon.entities = dungeon.entities.filter(e => e !== entity);
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  };
}

