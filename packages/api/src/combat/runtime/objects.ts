import type { Character, Dungeon, DungeonEntity, RollModifier, Spell, SpellAttackResult } from 'shared';
import { BURNING_DICE, inArea, isTargetableObject, objectProfile, resolveSpellDamageDice } from 'shared';
import type { SpellArea } from 'shared';
import { broadcastDungeon } from '../../dungeon/index.ts';
import { dungeonsIn, fightDungeon, fightOf, getStateEngine, toFightOf } from '../../state.ts';
import type { Encounter } from '../../domain/encounter.ts';
import { extinguishBurning } from './burning.ts';
import { applyCondition } from './statusEffects.ts';
import { saveDungeon } from '../../storage.ts';
import { postChat } from '../../partyGroups.ts';
import { keptDie, resolveHit, rollApplicableDamage, rollD20, rollDice, sumModifiers, withModifiers } from '../dice.ts';
import { conditionModeSources } from '../conditions/rollModeFor.ts';
import { hookAttackModeSources } from '../stateEngine/attackModeSources.ts';
import { runRoll } from '@/combat/runtime/rollPipeline.ts';

/**
 * Props on the map as spell targets (2024 DMG "Objects"): Armor Class by material, hit points by
 * size, reduced by damage until the object is destroyed and gone. A flammable one (wood, cloth)
 * that a fire spell ignites burns for 1d4 Fire at the start of every round (2024 Burning hazard)
 * until nothing is left. Exploration is narrative: nothing here ticks outside a fight.
 */

export function findObject(cid: string, id: string): { entity: DungeonEntity; dungeon: Dungeon } | undefined {
  for (const dungeon of dungeonsIn(cid)) {
    const entity = dungeon.entities.find(e => e.id === id && isTargetableObject(e));
    if (entity) return { entity, dungeon };
  }
  return undefined;
}

async function persist(cid: string, dungeon: Dungeon): Promise<void> {
  broadcastDungeon(cid, dungeon);
  await saveDungeon(cid, dungeon);
}

/** Applies damage to an object; destroys (removes) it at 0. Returns what's left and whether it's gone. */
export async function damageObject(cid: string, dungeon: Dungeon, entity: DungeonEntity, amount: number): Promise<{ hp: number; destroyed: boolean }> {
  const hp = Math.max(0, (entity.hp ?? objectProfile(entity).maxHp) - amount);
  entity.hp = hp;
  const destroyed = hp <= 0;
  if (destroyed) dungeon.entities = dungeon.entities.filter(e => e.id !== entity.id);
  await persist(cid, dungeon);
  return { hp, destroyed };
}

/** Puts an object down on another cell (a thrown one landing). */
export async function moveObject(cid: string, dungeon: Dungeon, entity: DungeonEntity, gx: number, gy: number): Promise<void> {
  entity.x = gx;
  entity.y = gy;
  await persist(cid, dungeon);
}

/** Sets a flammable object alight. False if it can't burn or already is. */
export async function igniteObject(cid: string, dungeon: Dungeon, entity: DungeonEntity): Promise<boolean> {
  if (!objectProfile(entity).flammable || entity.burning) return false;
  entity.burning = true;
  await persist(cid, dungeon);
  return true;
}

/** Start of a round: every burning object in the fight's dungeon takes 1d4 Fire; ones that burn through are gone. */
export async function tickBurningObjects(cid: string, dungeon: Dungeon | undefined, audienceId: string): Promise<void> {
  if (!dungeon) return;
  for (const entity of dungeon.entities.filter(e => e.burning && isTargetableObject(e))) {
    const { hp, destroyed } = await damageObject(cid, dungeon, entity, rollDice(BURNING_DICE));
    const text = destroyed ? `The ${entity.name} burns to nothing.` : `The ${entity.name} burns (${hp} HP left).`;
    void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [audienceId]);
  }
}

/**
 * One spell attack roll against a prop: d20 vs its material AC, the spell's damage against its HP,
 * and — for a spell that ignites (Fire Bolt) — a flammable object catching fire. No cover, hooks or
 * reactions: nothing on a prop can respond (the caster's own after-roll offers still come). Emits the same result card a creature target gets.
 */
export async function resolveSpellAttackOnObject(args: {
  cid: string; casterId: string; casterName: string; char: Character; spell: Spell; targetId: string;
  toHitLines: RollModifier[]; slotLevel: number; chosenDamageType: string | undefined; abilityMod: number;
}): Promise<boolean> {
  const { cid, casterId, casterName, char, spell, targetId, toHitLines, slotLevel, chosenDamageType, abilityMod } = args;
  const found = findObject(cid, targetId);
  if (!found) return false;
  const { entity, dungeon } = found;
  const profile = objectProfile(entity);

  const attackBonus = sumModifiers(toHitLines);
  // Through the roll stages against its AC: a miss can take a Heroic Inspiration reroll.
  const { breakdown } = await runRoll(cid, { rollerId: casterId, rollerName: casterName, kind: 'attack', label: spell.name, dcs: [profile.ac] },
    () => withModifiers(rollD20([
      ...conditionModeSources(char, 'attack'),
      ...hookAttackModeSources(getStateEngine(cid), casterId, targetId, 'spell'),
    ], char), toHitLines));
  const d20 = keptDie(breakdown);
  const hit = resolveHit(d20, attackBonus, profile.ac);
  const isCrit = d20 === 20;

  const roll = () => rollApplicableDamage(spell.combat?.onHit, 'Construct', char.level ?? 1, slotLevel, chosenDamageType, abilityMod);
  let rolled = hit ? roll() : undefined;
  if (isCrit && rolled) {
    const second = roll();
    if (second) rolled = { ...rolled, total: rolled.total + second.total };
  }

  let remainingHp: number | undefined;
  let destroyed = false;
  if (hit && rolled) {
    ({ hp: remainingHp, destroyed } = await damageObject(cid, dungeon, entity, rolled.total));
    if (!destroyed && spell.combat?.ignitesFlammable && rolled.damageType === 'Fire' && await igniteObject(cid, dungeon, entity)) {
      void postChat(cid, { text: `The ${entity.name} catches fire.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
    }
  }

  const result: SpellAttackResult = {
    attackerName: casterName, targetName: entity.name, targetId, spellName: spell.name, d20, breakdown, attackBonus,
    statName: 'Spellcasting', total: breakdown.total, ac: profile.ac, hit, isCrit,
    damage: hit ? rolled?.total : undefined, damageRoll: hit ? rolled?.total : undefined,
    damageType: rolled?.damageType, damageFormula: rolled?.formula, remainingHp, targetDead: destroyed,
  };
  toFightOf(cid, casterId).emit('combat:spell:attack:result', result);
  return true;
}

/**
 * Control Flames' "instantaneously extinguish the flames within the cube": every burning prop whose
 * footprint touches the cube, and every creature standing in it with the standard Burning hazard, is
 * put out. Magical flame (a spell's own hook, Searing Smite) is not "nonmagical flame" and is left alone.
 */
export async function extinguishArea(cid: string, fight: Encounter, at: { gx: number; gy: number }, sizeFt: number, wets = false): Promise<void> {
  const half = Math.floor(sizeFt / 5 / 2);
  const inCube = (gx: number, gy: number) => Math.abs(gx - at.gx) <= half && Math.abs(gy - at.gy) <= half;
  const dungeon = fightDungeon(cid, fight);
  if (dungeon) {
    let changed = false;
    for (const e of dungeon.entities) {
      if (!e.burning || !isTargetableObject(e)) continue;
      const touches = Array.from({ length: (e.width ?? 1) * (e.height ?? 1) }, (_, i) => [e.x + (i % (e.width ?? 1)), e.y + Math.floor(i / (e.width ?? 1))] as const).some(([x, y]) => inCube(x, y));
      if (touches) { e.burning = false; changed = true; }
    }
    if (changed) await persist(cid, dungeon);
    for (const p of fight.turnOrder) {
      const pos = dungeon.positions?.[p.isPlayer ? p.name : p.id];
      if (pos && inCube(pos.gx, pos.gy)) await (wets ? applyCondition(cid, p.id, 'Wet', undefined) : extinguishBurning(cid, p.id)); // Wet puts it out too
    }
  }
}

/** Every unattended flammable prop with a cell for which `touches` is true catches fire. */
async function igniteObjectsWhere(cid: string, fight: Encounter, touches: (x: number, y: number) => boolean): Promise<void> {
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon) return;
  for (const e of dungeon.entities) {
    if (!isTargetableObject(e)) continue;
    const cells = Array.from({ length: (e.width ?? 1) * (e.height ?? 1) }, (_, i) => [e.x + (i % (e.width ?? 1)), e.y + Math.floor(i / (e.width ?? 1))] as const);
    if (cells.some(([x, y]) => touches(x, y))) await igniteObject(cid, dungeon, e);
  }
}

/** Create Bonfire (and any fire that "ignites flammable objects in its area"): every unattended flammable prop whose footprint touches the cube catches fire. */
export async function igniteObjectsIn(cid: string, fight: Encounter, at: { gx: number; gy: number }, sizeFt: number): Promise<void> {
  const half = Math.floor(sizeFt / 5 / 2);
  await igniteObjectsWhere(cid, fight, (x, y) => Math.abs(x - at.gx) <= half && Math.abs(y - at.gy) <= half);
}

/**
 * A fire spell with an area ("flammable objects in the Cone that aren't being worn or carried start burning" — Burning Hands):
 * every unattended flammable prop with a cell inside the template catches fire. `origin`/`aim` are the template's
 * continuous coordinates, the same ones the client's preview used (see inArea).
 */
export async function igniteObjectsInArea(
  cid: string, fight: Encounter, area: SpellArea, origin: { gx: number; gy: number }, aim: { gx: number; gy: number }, isSelf: boolean,
): Promise<void> {
  await igniteObjectsWhere(cid, fight, (x, y) => inArea(area, origin.gx, origin.gy, aim.gx, aim.gy, x + 0.5, y + 0.5, isSelf));
}

/** A damaging area that hits objects too (Shatter, `damagesObjects`): every unattended prop with a cell in it takes the spell's damage,
 * rolled once for them all. Out of a fight there is nothing to aim at. */
export async function damageObjectsInArea(cid: string, casterId: string, spell: Spell, casterLevel: number, slotLevel: number, origin: { gx: number; gy: number }, aim?: { gx: number; gy: number }): Promise<void> {
  const area = spell.combat?.area;
  const dmg = spell.combat?.onHit?.find(e => e.type === 'damage');
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  if (!area || !dmg || !dungeon) return;
  const dice = resolveSpellDamageDice(dmg.scaling, casterLevel, slotLevel) ?? dmg.scaling?.base;
  if (!dice) return;
  const amount = rollDice(dice);
  const isSelf = area.origin === 'self';
  for (const e of [...dungeon.entities]) {
    if (!isTargetableObject(e)) continue;
    const cells = Array.from({ length: (e.width ?? 1) * (e.height ?? 1) }, (_, i) => [e.x + (i % (e.width ?? 1)), e.y + Math.floor(i / (e.width ?? 1))] as const);
    if (cells.some(([x, y]) => inArea(area, origin.gx, origin.gy, aim?.gx ?? origin.gx, aim?.gy ?? origin.gy, x + 0.5, y + 0.5, isSelf))) await damageObject(cid, dungeon, e, amount);
  }
}
