// A shield's own combat actions (shared/rules/shields.ts): Block (an Action — the shield's AC again until the start of your
// next turn), and Cover — plant it in an adjacent cell as a Three-Quarters Cover prop (a Bonus Action; Speed 0 while it's
// planted) and pick it up again (a Bonus Action). The planted shield is an ordinary prop, so coverOnMap gives its cover to
// anyone whose line it blocks — attacker on either side, nothing shield-specific in the cover maths. Bash is an attack
// (combatAttack.ts, SHIELD_BASH_ID).
import { armorLegend, armorLegendTier, effectiveArmorTraining, equippedShield, plantedShieldId, shieldHas, shieldSpec } from 'shared';
import { getCharacter, saveDungeon } from '@/storage.ts';
import { dungeonOf, fightOf, getStateEngine, positionsOf } from '@/state.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { emitResources } from './shared.ts';
import { trySpendAction } from '@/socketHandlers/combat.ts';
import { takenCells } from './movement.ts';

export type ShieldUse = 'block' | 'plant' | 'pickUp';

const PLANTED = 'Planted Shield';
const plantedId = plantedShieldId;

const hookCtx = (cid: string, ownerId: string, level: number | undefined) =>
  ({ ownerId, casterId: ownerId, casterLevel: level ?? 1, slotLevel: 0, currentRound: fightOf(cid, ownerId)?.currentRound?.number ?? 1 });

/** Uses one of the equipped shield's actions. Returns why it can't, or undefined once done. */
export async function useShield(cid: string, actorId: string, use: ShieldUse, at?: { gx: number; gy: number }): Promise<string | undefined> {
  const char = await getCharacter(cid, actorId);
  const shield = char && equippedShield(char);
  if (!char || !shield) return "You don't have a shield equipped";
  const participant = fightOf(cid, actorId)?.findParticipant(actorId);
  if (!participant) return 'Only in combat';
  const dungeon = dungeonOf(cid, char.name);
  const planted = dungeon?.entities.find(e => e.id === plantedId(actorId));

  if (use === 'block') {
    // The shield's AC as armorAC counts it: nothing untrained, its Legend tier on top.
    if (!effectiveArmorTraining(char).includes('shield')) return `You need Shield training to Block with ${shield.name}`;
    if (!trySpendAction(cid, actorId, 'action')) return undefined;
    const value = shield.acBonus + armorLegendTier(armorLegend(shield)) + (shieldSpec(shield).blockBonus ?? 0);
    await registerSpellHooks(getStateEngine(cid), [{ type: 'acModifier', value, duration: { until: 'startOfOwnerTurn' } }], 'Block', hookCtx(cid, actorId, char.level));
    if (!participant.activeEffects.includes('Blocking')) participant.activeEffects.push('Blocking');
    emitResources(cid, participant);
    return undefined;
  }

  if (!shieldHas(shield, 'Cover')) return `${shield.name} can't be planted`;
  if (use === 'pickUp') {
    if (!planted) return `${shield.name} isn't planted`;
    if (!trySpendAction(cid, actorId, 'bonusAction')) return undefined;
    await pickUpPlantedShield(cid, actorId);
    return undefined;
  }

  if (planted) return `${shield.name} is already planted`;
  const from = positionsOf(cid, char.name)[char.name];
  if (!dungeon || !from || !at) return 'Pick a square next to you';
  if (Math.max(Math.abs(at.gx - from.gx), Math.abs(at.gy - from.gy)) !== 1) return 'Plant it in a square next to you';
  const occupied = takenCells(fightOf(cid, actorId), dungeon.positions ?? {}, actorId);
  const propThere = dungeon.entities.some(e => e.type === 'object' && e.x === at.gx && e.y === at.gy);
  if (dungeon.cells[at.gy]?.[at.gx] !== 1 || occupied.has(`${at.gx},${at.gy}`) || propThere) return "There's no room to plant it there";
  if (!trySpendAction(cid, actorId, 'bonusAction')) return undefined;
  dungeon.entities.push({ id: plantedId(actorId), type: 'object', x: at.gx, y: at.gy, name: `${shield.name} (planted)`, discovered: true, cover: 'threeQuarters' });
  await registerSpellHooks(getStateEngine(cid), [{ type: 'speedModifier', multiplier: 0, duration: { until: 'endOfCombat' } }], PLANTED, hookCtx(cid, actorId, char.level));
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  return undefined;
}

/**
 * The planted shield back in hand — its prop gone, Speed back. Also run when the shield is unequipped and when the fight
 * ends, so a planted shield never outlives either.
 * shortcut: a bearer moved by force (a shove, Thunderwave) keeps it planted where it stood; pick it up there if that bites.
 */
export async function pickUpPlantedShield(cid: string, ownerId: string, name?: string): Promise<void> {
  const char = name ? undefined : await getCharacter(cid, ownerId);
  const dungeon = dungeonOf(cid, name ?? char?.name ?? ownerId);
  getStateEngine(cid).unregisterBySource(ownerId, PLANTED);
  const at = dungeon?.entities.findIndex(e => e.id === plantedId(ownerId)) ?? -1;
  if (!dungeon || at < 0) return;
  dungeon.entities.splice(at, 1);
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}
