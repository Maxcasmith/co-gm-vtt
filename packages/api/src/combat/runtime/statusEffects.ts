import type { Condition as ConditionName, ActiveCondition } from 'shared';
import { DAMAGE_TYPES } from 'shared';
import { getCharacter, updateCharacter, saveEncounter } from '../../storage.ts';
import { logDebug } from '../../logger.ts';
import { io, campaignRoom, fightOf, getStateEngine } from '../../state.ts';
import { addCondition, removeCondition } from '../conditions/rollModeFor.ts';
import type { SanctuaryWardHook } from '../stateEngine/hooks/SanctuaryWardHook.ts';
import type { SpeedModifierHook } from '../stateEngine/hooks/SpeedModifierHook.ts';
import { ConditionImmunityHook } from '../stateEngine/hooks/ConditionImmunityHook.ts';
import { breakConcentration } from './concentration.ts';
import { applyElevationChange, canMove } from './movement.ts';
import { conditionSourcesOf } from './fear.ts';
import { trackSightCondition } from './invisibility.ts';
import { rollSavingThrow, rollSkillCheck, emitCombatRoll } from './rolls.ts';
import { postChat } from '../../partyGroups.ts';
import { restrictionsOf, effectiveSpeedFt, type TurnRestrictions } from '../conditions/restrictions.ts';
import { endOnCasterIncapacitated } from './spellEnd.ts';
import { endWildShape } from './wildShape.ts';
import { emitResources } from './shared.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { ForcedTurnHook } from '../stateEngine/hooks/ForcedTurnHook.ts';
import { DamageResistanceHook } from '../stateEngine/hooks/DamageResistanceHook.ts';
import { ensureBurningHook } from './burning.ts';
import { dropWetHooks, isWet, onWet } from './wet.ts';
import { chargeConditionResolve } from '@/combat/stateEngine/hooks/ResolveHook.ts';

/**
 * Resolves targetId to whoever holds its live conditions array — a creature or player mid-combat
 * (checked via the live encounter first), or a plain character lookup so conditions still work
 * outside combat — e.g. poisoned by a trap between fights. Every condition mutator (add/remove,
 * concentration) goes through this so there's one place that knows how to find + persist either kind.
 */
export async function conditionsHolder(cid: string, targetId: string): Promise<
  | { label: string; conditions: ActiveCondition[] | undefined; update: (fn: (current: ActiveCondition[] | undefined) => ActiveCondition[]) => Promise<ActiveCondition[]> }
  | undefined
> {
  const encounter = fightOf(cid, targetId);
  const participant = encounter?.findParticipant(targetId);

  if (participant?.creature) {
    const creature = participant.creature;
    return {
      label: participant.name,
      conditions: creature.conditions,
      update: async fn => {
        creature.conditions = fn(creature.conditions);
        if (encounter) void saveEncounter(cid, encounter);
        return creature.conditions;
      },
    };
  }

  const charId = participant?.id ?? targetId;
  const char = await getCharacter(cid, charId);
  if (!char) return undefined;
  return {
    label: char.name,
    conditions: char.conditions,
    // Applied to the character as it is inside the write lock, never to `conditions` above: that
    // snapshot can be stale by write time, and writing it back resurrected a just-broken
    // Concentrating (and with it a free Hunter's Mark recast).
    update: async fn => {
      const updated = await updateCharacter(cid, charId, cur => ({ ...cur, conditions: fn(cur.conditions) }));
      return updated?.conditions ?? [];
    },
  };
}

async function setCondition(
  cid: string, targetId: string, name: ConditionName, fn: typeof addCondition,
): Promise<string | undefined> {
  const holder = await conditionsHolder(cid, targetId);
  if (!holder) return undefined;
  const conditions = await holder.update(c => fn(c, name));
  io.to(campaignRoom(cid)).emit('character:condition:update', { targetId, conditions });
  return holder.label;
}

/** `sourceId` is whoever put it there — undefined for the story, a trap, the room — and feeds Resolve (Defiance, Cunning). */
export async function applyCondition(cid: string, targetId: string, name: ConditionName, sourceId: string | undefined): Promise<void> {
  const immune = (getStateEngine(cid).getHooksOwnedBy(targetId, 'conditionImmunity') as ConditionImmunityHook[])
    .some(h => h.immuneConditions.includes(name));
  if (immune) return;
  if (name === 'Burning' && await isWet(cid, targetId)) return; // a Wet creature won't catch (wet.ts)

  const label = await setCondition(cid, targetId, name, addCondition);
  if (!label) return;
  console.log(`[condition] ${label} gains ${name}`);
  await chargeConditionResolve(cid, targetId, sourceId, name);
  trackSightCondition(cid, targetId, name, true);
  if (name === 'Invisible') io.to(campaignRoom(cid)).emit('combat:invisible', { targetId, targetName: label, active: true });
  const msg = { text: `${label} is now ${name}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [targetId]);
  // 5e: incapacitated ends concentration outright, no save.
  if (name === 'Incapacitated') await breakConcentration(cid, targetId);
  if (restrictionsOf([{ name }]).noActions) await endOnCasterIncapacitated(cid, targetId);
  // 2024 PHB Wild Shape ends on Incapacitated (and at 0 HP, which is Unconscious).
  if (restrictionsOf([{ name }]).noActions) await endWildShape(cid, targetId);
  await enforceActionLocks(cid, targetId);
  if (name === 'Burning') ensureBurningHook(cid, targetId);
  if (name === 'Wet') await onWet(cid, targetId);
  if (name === 'Petrified') onPetrified(cid, targetId);
  if (name === 'Unconscious') await applyCondition(cid, targetId, 'Prone', sourceId); // 2024 PHB: "you have the Prone condition"
}

/** 2024 PHB Petrified: resistance to all damage, immunity to Poison damage and the Poisoned condition — hooks for as long as
 * the condition lasts (clearCondition takes them off). */
const petrifiedIds = (targetId: string) => [...DAMAGE_TYPES.map(t => `petrified:${targetId}:${t}`), `petrified:${targetId}:poisoned`];
function onPetrified(cid: string, targetId: string): void {
  const engine = getStateEngine(cid);
  for (const id of petrifiedIds(targetId)) engine.unregister(id);
  for (const t of DAMAGE_TYPES) {
    engine.register(new DamageResistanceHook({ id: `petrified:${targetId}:${t}`, ownerId: targetId, source: 'Petrified', kind: 'damageResistance', damageType: t, mode: t === 'Poison' ? 'immunity' : 'resistance' }));
  }
  engine.register(new ConditionImmunityHook({ id: `petrified:${targetId}:poisoned`, ownerId: targetId, source: 'Petrified', kind: 'conditionImmunity', immuneConditions: ['Poisoned'] }));
}

/**
 * Whoever has Charmed `actorId` (the casters behind its Charmed hooks). 2024 PHB Charmed: it can't
 * attack the charmer or target them with damaging abilities or magical effects, so attack and
 * target selection both skip these ids.
 */
export function charmerIds(cid: string, actorId: string): string[] {
  return conditionSourcesOf(cid, actorId, 'Charmed');
}

/** Whether an order the target is carrying out (Command) is what's ending its turn right now. */
function turnOrdered(cid: string, targetId: string): boolean {
  const round = fightOf(cid, targetId)?.currentRound?.number;
  return getStateEngine(cid).getHooksOwnedBy(targetId, 'forcedTurn').some(h => h instanceof ForcedTurnHook && h.locksTurn(round));
}

/** What the target's live conditions take from its turn (actions, reactions, speed) — see conditions/restrictions.ts — and an order that ends it (Command). */
export async function restrictionsFor(cid: string, targetId: string): Promise<TurnRestrictions> {
  const r = restrictionsOf((await conditionsHolder(cid, targetId))?.conditions);
  return turnOrdered(cid, targetId) ? { ...r, noActions: true, speedZero: true } : r;
}

/** Speed after the target's conditions and speedModifier hooks (Ray of Frost, Longstrider, Sleep), from a base the caller knows. */
export async function effectiveSpeedFor(cid: string, targetId: string, baseFt: number): Promise<number> {
  if (turnOrdered(cid, targetId)) return 0;
  const conditions = (await conditionsHolder(cid, targetId))?.conditions;
  const mods = getStateEngine(cid).getHooksOwnedBy(targetId, 'speedModifier') as SpeedModifierHook[];
  return effectiveSpeedFt(baseFt, conditions, mods);
}

/**
 * Zeroes whatever action economy the target's conditions forbid, so every spend path
 * (Participant.trySpend, reaction offers, opportunity attacks) refuses it without knowing about
 * conditions. Run when a condition lands (the Sleep'd creature may already be mid-round) and
 * after each turn's refill (runTurnStart), since a refill would otherwise hand the budget back.
 * No-op for anyone not in a fight.
 */
export async function enforceActionLocks(cid: string, targetId: string): Promise<void> {
  const participant = fightOf(cid, targetId)?.findParticipant(targetId);
  if (!participant) return;
  const r = await restrictionsFor(cid, targetId);
  if (!r.noActions && !r.noReactions) return;
  if (r.noActions) { participant.actionsRemaining = 0; participant.bonusActionsRemaining = 0; }
  if (r.noReactions) participant.reactionsRemaining = 0;
  emitResources(cid, participant);
}

export async function clearCondition(cid: string, targetId: string, name: ConditionName): Promise<void> {
  // Concentrating carries linked hooks that need tearing down, not just the marker removed.
  if (name === 'Concentrating') return breakConcentration(cid, targetId);

  // Spells clear every condition they might have left (Sleep's two stages); one that isn't there is nothing to announce.
  if (name === 'Wet') dropWetHooks(cid, targetId);
  if (name === 'Petrified') for (const id of petrifiedIds(targetId)) getStateEngine(cid).unregister(id);
  if (!(await conditionsHolder(cid, targetId))?.conditions?.some(c => c.name === name)) return;
  const label = await setCondition(cid, targetId, name, removeCondition);
  if (!label) return;
  console.log(`[condition] ${label} loses ${name}`);
  trackSightCondition(cid, targetId, name, false);
  if (name === 'Invisible') io.to(campaignRoom(cid)).emit('combat:invisible', { targetId, targetName: label, active: false });
  const msg = { text: `${label} is no longer ${name}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [targetId]);
  // Flight ending in the air is a fall (2024 Fly: "the target falls if it is still aloft") — fall damage and all.
  if (name === 'Flying' && (fightOf(cid, targetId)?.findParticipant(targetId)?.elevationFt ?? 0) > 0) await applyElevationChange(cid, targetId, 0);
}

/**
 * Sanctuary — gate checked directly before an attack roll happens (mirrors canMove), not through
 * the normal Hook trigger chain: RAW cancels the attack outright on a failed save, which has to
 * be decided before the d20 is rolled. No ward on targetId = true (attack proceeds normally).
 */
export async function checkSanctuary(cid: string, attackerId: string, targetId: string, targetName: string): Promise<boolean> {
  const engine = getStateEngine(cid);
  const ward = engine.getHooksOwnedBy(targetId, 'sanctuaryWard')[0] as SanctuaryWardHook | undefined;
  if (!ward) return true;
  const { saved, roll, bonus, total, breakdown } = await rollSavingThrow(cid, attackerId, 'wis', ward.dc);
  const attackerName = fightOf(cid, attackerId)?.findParticipant(attackerId)?.name ?? attackerId;
  emitCombatRoll(cid, attackerId, { actorName: attackerName, label: `WIS save to attack ${targetName} through Sanctuary`, dc: ward.dc, success: saved, breakdown });
  logDebug(`[sanctuary] attack on ${targetName} — attacker save vs DC${ward.dc}: d20=${roll}+${bonus}=${total} — ${saved ? 'SAVE, attack proceeds' : 'FAIL, attack blocked'}`);
  return saved;
}

/** Who is Invisible from the Hide action (not a spell), as `cid:id`: only these are revealed by acting or by the fight's end. */
const hiding = new Set<string>();

/**
 * 2024 PHB Hide: a DC 15 Dexterity (Stealth) check. Success makes the hider Invisible (unseen even from an adjacent token,
 * no Opportunity Attacks against it) until it attacks, casts, or the fight ends — see revealHidden.
 * ponytail: no "found by a Perception check" or noise rule; upgrade if a monster should be able to spot a hider.
 */
export async function hideSelf(cid: string, actorId: string): Promise<void> {
  const participant = fightOf(cid, actorId)?.findParticipant(actorId);
  const name = participant?.name ?? actorId;
  const { succeeded, breakdown } = await rollSkillCheck(cid, actorId, 'Stealth', 15);
  emitCombatRoll(cid, actorId, { actorName: name, label: 'Stealth (Hide)', dc: 15, success: succeeded, breakdown });
  if (!succeeded) {
    void postChat(cid, { text: `${name} tries to hide but is still seen.`, senderName: 'System', timestamp: Date.now() }, [actorId]);
    return;
  }
  hiding.add(`${cid}:${actorId}`);
  await applyCondition(cid, actorId, 'Invisible', actorId);
}

/** Ends a Hide (not a spell's Invisible) on actorId — it attacked or cast, or the fight is over. */
export async function revealHidden(cid: string, actorId: string): Promise<void> {
  if (!hiding.delete(`${cid}:${actorId}`)) return;
  await clearCondition(cid, actorId, 'Invisible');
}

/**
 * Sanctuary "ends if the warded creature makes an attack roll, casts a spell, or deals damage" —
 * called once at the top of the warded creature's own attack/spell-cast, after resource spend
 * succeeds (a blocked action shouldn't cost the ward) but before anything resolves. No ward on
 * actorId = no-op, same as checkSanctuary's "nothing registered" shape.
 */
export async function breakSanctuaryOn(cid: string, actorId: string): Promise<void> {
  const engine = getStateEngine(cid);
  const ward = engine.getHooksOwnedBy(actorId, 'sanctuaryWard')[0];
  if (!ward) return;
  engine.unregister(ward.id);
  const label = fightOf(cid, actorId)?.findParticipant(actorId)?.name ?? actorId;
  console.log(`[sanctuary] ${label}'s Sanctuary ends — they acted`);
  const msg = { text: `${label}'s Sanctuary ends.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [actorId]);
}

