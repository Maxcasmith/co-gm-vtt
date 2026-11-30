import type { Condition as ConditionName, ActiveCondition, Character } from 'shared';
import { DAMAGE_TYPES, hasFeature } from 'shared';
import { circleBlocksCondition } from '@/combat/runtime/magicCircle.ts';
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
import { isRaging } from '@/combat/stateEngine/passiveClassHooks.ts';
import { auraImmuneTo } from '@/combat/runtime/auras.ts';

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

/** targetId is a hero with `feature`. */
async function hasFeatureOn(cid: string, targetId: string, feature: string): Promise<boolean> {
  const char = await getCharacter(cid, targetId);
  return !!char && hasFeature(char, feature);
}

/** Berserker 6 Mindless Rage (2024 PHB): Immunity to Charmed and Frightened while raging. */
const MINDLESS_RAGE_BLOCKS: readonly ConditionName[] = ['Charmed', 'Frightened'];
async function mindlessRage(cid: string, targetId: string, name: ConditionName): Promise<boolean> {
  if (!MINDLESS_RAGE_BLOCKS.includes(name) || !isRaging(getStateEngine(cid), targetId)) return false;
  const char = await getCharacter(cid, targetId);
  return !!char && hasFeature(char, 'Mindless Rage');
}

/** Mindless Rage's other half: entering a Rage ends Charmed and Frightened on the berserker. */
export async function mindlessRageStart(cid: string, char: Character): Promise<void> {
  if (!hasFeature(char, 'Mindless Rage')) return;
  for (const name of MINDLESS_RAGE_BLOCKS) if (char.conditions?.some(c => c.name === name)) await clearCondition(cid, char.id, name);
}

/** `sourceId` is whoever put it there — undefined for the story, a trap, the room — and feeds Resolve (Defiance, Cunning). */
export async function applyCondition(cid: string, targetId: string, name: ConditionName, sourceId: string | undefined): Promise<void> {
  const immune = (getStateEngine(cid).getHooksOwnedBy(targetId, 'conditionImmunity') as ConditionImmunityHook[])
    .some(h => h.immuneConditions.includes(name));
  if (immune || await mindlessRage(cid, targetId, name)) return;
  if (circleBlocksCondition(cid, targetId, name, sourceId)) return; // Magic Circle: not from a warded creature
  // ponytail: entering an aura doesn't end a condition it's immune to that's already on.
  if (await auraImmuneTo(cid, targetId, name)) return; // an aura's condition immunity (AURA_DEFS: Aura of Devotion, Aura of Courage)
  // Land 10 Nature's Ward: Immunity to Poisoned.
  if (name === 'Poisoned' && await hasFeatureOn(cid, targetId, "Nature's Ward")) return;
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

/** The casters whose side `actorId` has been made indifferent to (Calm Emotions: a `pacifies` hold) — AI target choice skips that side. */
export function pacifiedBy(cid: string, actorId: string): string[] {
  return getStateEngine(cid).getHooksOwnedBy(actorId, 'recurringDamage').filter((h): h is RecurringDamageHook => h instanceof RecurringDamageHook && h.pacifies).map(h => h.casterId);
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
  const engine = getStateEngine(cid);
  const all = engine.getHooksOwnedBy(targetId, 'speedModifier') as SpeedModifierHook[];
  // Freedom of Movement: nothing magical slows it (a cap it took on itself — Gaseous Form — still holds).
  const mods = engine.hasHookOwnedBy(targetId, 'unhindered') ? all.filter(m => m.multiplier >= 1 && m.bonusFt >= 0) : all;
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

/** The turn (`fight:round:whose turn`) each Hide was ended in — what Supreme Sneak's Stealth Attack takes back. */
const revealedIn = new Map<string, string>();
const turnOf = (cid: string, actorId: string) => { const f = fightOf(cid, actorId); return `${f?.id ?? ''}:${f?.currentRound?.number ?? 0}:${f?.currentActor?.id ?? ''}`; };

/** Ends a Hide (not a spell's Invisible) on actorId — it attacked or cast, or the fight is over. */
export async function revealHidden(cid: string, actorId: string): Promise<void> {
  if (!hiding.delete(`${cid}:${actorId}`)) return;
  revealedIn.set(`${cid}:${actorId}`, turnOf(cid, actorId));
  await clearCondition(cid, actorId, 'Invisible');
}

/** actorId attacked or cast a spell: a Hide ends, and so does a spell's Invisible that ends when its owner acts (Invisibility). */
export async function actedOffensively(cid: string, actorId: string): Promise<void> {
  await revealHidden(cid, actorId);
  const { endSpellEarly } = await import('@/combat/runtime/spellEnd.ts'); // lazy: spellEnd → concentration → here
  for (const h of getStateEngine(cid).getHooksOwnedBy(actorId, 'recurringDamage')) if (h instanceof RecurringDamageHook && h.endsIfOwnerActs) await (h.endsOnlyThis ? h.forceEnd(getStateEngine(cid)) : endSpellEarly(cid, h));
}

/** actorId's Hide was ended this turn (the attack that's landing). */
export const hidRevealedThisTurn = (cid: string, actorId: string): boolean => revealedIn.get(`${cid}:${actorId}`) === turnOf(cid, actorId);

/** Puts back a Hide ended this turn (Supreme Sneak's Stealth Attack); false when there was none to take back. */
export async function restoreHide(cid: string, actorId: string): Promise<boolean> {
  const key = `${cid}:${actorId}`;
  if (revealedIn.get(key) !== turnOf(cid, actorId)) return false;
  revealedIn.delete(key);
  hiding.add(key);
  await applyCondition(cid, actorId, 'Invisible', actorId);
  return true;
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

