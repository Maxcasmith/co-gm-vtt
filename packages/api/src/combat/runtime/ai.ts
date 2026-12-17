import type { AttackResult, Character, DamageContext, Weapon } from 'shared';
import { feetApart, heightApart } from '@/combat/runtime/proximity.ts';
import { critsFromClose } from '@/combat/conditions/restrictions.ts';
import { attackRollStages } from './rollPipeline.ts';
import { COVER_BONUS, attackDamageType, gapFt, calcAC, grappleAttackSources, grapplerOf, featurePick, hasFightingStyle, hasOriginFeat, isWeapon, equippedShield, trySpendResource, resourceCurrent, unarmedStrikeFor } from 'shared';
import { getCharacter, updateCharacter, listCharacters, getConfig, getHouseRules } from '../../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../../providers/index.ts';
import { generateCombatFlavour, postFlavourInOrder } from '../../session-processor/imagePrompts.ts';
import { Participant } from '../../domain/encounter.ts';
import type { Creature } from '../../domain/creature.ts';
import { io, campaignRoom, fightOf, toFight, positionsOf, getStateEngine } from '../../state.ts';
import { rollD20, dis, keptDie, withModifiers, reconcile, sumModifiers, rollDice, fmtMod, resolveHit, rollCritDamage } from '../dice.ts';
import { conditionModeSources, elusive, targetModeSources } from '../conditions/rollModeFor.ts';
import { tryEscapeGrapple } from './grapple.ts';
import { hitDamage, rollExtra } from '../stateEngine/damageLines.ts';
import { offerReaction } from '../stateEngine/reactionPrompt.ts';
import type { TacticalContext } from '../ai/types.ts';
import { runManoeuvres, runTurn } from '../tactics/executionLoop.ts';
import { creatureKit } from '../tactics/creatureKit.ts';
import { endBossTurn, startBossTurn } from '../battlefield.ts';
import { applyDamageToCreature, applyDamageToPlayer, bladeWardPenalty } from './damage.ts';
import { attackRollMods } from '../stateEngine/hooks/RollModifierHook.ts';
import { SILVERED_WEAPONS } from '../stateEngine/hooks/WerewolfHooks.ts';
import { advanceTurn } from './lifecycle.ts';
import { walkParticipant } from './movement.ts';
import { refreshLegendary } from '../legendary.ts';
import { delay, emitResources } from './shared.ts';
import { hookAttackModeSources } from '../stateEngine/attackModeSources.ts';
import { coverFrom } from './cover.ts';
import { sizeOf, tokenKey } from '../ai/planEvaluator.ts';
import { isLineObscured, windWallBlocks } from './hazards.ts';
import { checkSanctuary } from './statusEffects.ts';
import { postChat } from '../../partyGroups.ts';
import { auraCover } from '@/combat/runtime/auras.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { creditHit } from '@/weaponLegend.ts';

/**
 * Protection Fighting Style: before an attack roll against targetKeyId is made, offers the
 * reaction to any player-controlled ally within 5ft of the target who has the style, a shield
 * equipped, and a reaction available. Has to run pre-roll — the same reason "Protection from Evil
 * and Good"'s disadvantage check runs pre-roll in runEnemyAI below — but the source here is a
 * reaction someone chooses rather than a standing hook, so it can't reuse ReactionOfferHook's
 * afterAttackRoll timing (that one only reacts to seeing the outcome, too late for this).
 * Only the first eligible protector is offered; declining or timing out means the attack rolls normally.
 */
async function offerProtectionReaction(
  cid: string,
  participants: Participant[],
  positions: Record<string, { gx: number; gy: number }>,
  targetKeyId: string,
  targetPos: { gx: number; gy: number } | undefined,
  targetName: string,
  attackerName: string,
): Promise<boolean> {
  if (!targetPos) return false;
  for (const p of participants) {
    if (!p.isPlayer || p.id === targetKeyId || !p.hasResource('reaction')) continue;
    const ppos = positions[p.name];
    if (!ppos) continue;
    if (Math.max(Math.abs(ppos.gx - targetPos.gx), Math.abs(ppos.gy - targetPos.gy)) > 1 || heightApart(cid, p.id, targetKeyId) > 5) continue; // 5ft, height too
    const char = await getCharacter(cid, p.id);
    if (!char || !hasFightingStyle(char, 'Protection')) continue;
    if (!equippedShield(char)) continue;

    const picked = await offerReaction(cid, p.id, [{
      spellName: 'Protection', kind: 'protect',
      attackerName, sourceName: 'Fighting Style: Protection', targetName,
    }]);
    if (!picked) continue;
    if (!fightOf(cid, p.id) || !p.hasResource('reaction')) continue; // re-check after await
    p.trySpend('reaction');
    emitResources(cid, p);
    console.log(`[protection] ${p.name} imposes Disadvantage on ${attackerName}'s attack against ${targetName}`);
    return true;
  }
  return false;
}

/**
 * Origin feat Lucky, defensive half: offers the target a Luck Point spend to impose Disadvantage
 * on an incoming attack, pre-roll — same timing as offerProtectionReaction above, just
 * self-targeted and spending a Luck Point instead of a reaction.
 */
export async function offerLuckDisadvantage(cid: string, targetId: string, targetName: string, attackerName: string): Promise<boolean> {
  const char = await getCharacter(cid, targetId);
  if (!char || !hasOriginFeat(char, 'Lucky') || resourceCurrent(char, 'luckPoints') <= 0) return false;

  const picked = await offerReaction(cid, targetId, [{
    spellName: 'Lucky', kind: 'luck', attackerName, sourceName: 'Feat: Lucky',
  }]);
  if (!picked) return false;

  // Re-check after the await — the point may already be gone (another attack spent it).
  const fresh = await getCharacter(cid, targetId);
  if (!fightOf(cid, targetId) || !fresh) return false;
  const nextResourceUses = trySpendResource(fresh, 'luckPoints');
  if (!nextResourceUses) return false;
  await updateCharacter(cid, targetId, c => ({ ...c, resourceUses: nextResourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: targetId, resourceUses: nextResourceUses });
  console.log(`[lucky] ${targetName} spends a Luck Point to impose Disadvantage on ${attackerName}'s attack`);
  return true;
}

export async function runEnemyAI(cid: string, actor: Participant): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;

  const creature = encounter.findCreature(actor.id);
  if (!creature) return advanceTurn(cid, encounter);

  const positions = positionsOf(cid, actor.id);
  if (!positions[actor.id]) {
    console.log(`[ai] ${actor.name} has no position, skipping turn`);
    await delay(400);
    return advanceTurn(cid, encounter);
  }

  // Same turn loop as an aiControlled party member (combat/tactics/executionLoop.ts): the creature's
  // Manoeuvre trees — its role template's unless the stat block carries its own — gate and the
  // creature kit scores/executes. See combat/ai/roleTemplates.json. Recharge rolls come first: start of its turn.
  creature.rechargeActions();
  refreshLegendary(creature); // its legendary action points back for the round (combat/legendary.ts)
  // A boss's readied battlefield action lands first, then it takes its turn, then readies the next (combat/battlefield.ts).
  await startBossTurn(cid, actor, creature);
  if (encounter.ended) return;
  const round = encounter.currentRound?.number ?? 1;
  const tacticalCtx: TacticalContext = { cid, actor, positions, allParticipants: encounter.turnOrder, round };
  await runTurn(cid, actor, creatureKit(cid, actor, creature, tacticalCtx), tacticalCtx);
  if (encounter.ended) return;
  if (!actor.isDown()) await endBossTurn(cid, actor, creature, tacticalCtx);
  if (encounter.ended) return;
  // Cut down mid-walk (an Opportunity Attack, a trap) — nothing ends a creature's turn for it.
  if (actor.isDown()) return advanceTurn(cid, encounter);

  await delay(600);
  advanceTurn(cid, encounter);
}

/** The character's equipped main-hand weapon, or the universal unarmed strike — same shape client's CombatDock builds for the attack picker. */
export function weaponFor(char: Character): Weapon {
  const mainHandId = char.equipment?.mainHand;
  const item = mainHandId ? char.inventory?.find(i => i.id === mainHandId) : undefined;
  if (item && isWeapon(item)) return item;
  return unarmedStrikeFor(char);
}

/**
 * Offline-party-member counterpart to runEnemyAI: a player-controlled character marked
 * `aiControlled` plays its own turn via its authored `tactics` (competing manoeuvre chains,
 * scored step-by-step — see combat/tactics/executionLoop.ts) instead of waiting on its client.
 * Reuses the exact same attack/spell-attack/item resolution the client normally triggers, so the
 * outcome is indistinguishable from a human playing that turn.
 */
export async function runPlayerTactics(cid: string, actor: Participant): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;

  const char = await getCharacter(cid, actor.id);
  if (!char) return advanceTurn(cid, encounter);

  const positions = positionsOf(cid, actor.id);
  const round = encounter.currentRound?.number ?? 1;
  const tacticalCtx: TacticalContext = { cid, actor, positions, allParticipants: encounter.turnOrder, round };

  await runManoeuvres(cid, actor, char, tacticalCtx);
  // Dropped mid-turn (an Opportunity Attack on the walk) — applyDamageToPlayer already ended the turn.
  if (actor.isDown()) return;

  await delay(600);
  advanceTurn(cid, encounter);
}

/**
 * One creature attack roll against `targetParticipant`, start to finish: reactions, hit, damage,
 * result broadcast and flavour. Shared by a creature's own AI turn and a Pact of the Chain
 * familiar's Reaction attack (combat:familiar:attack).
 */
export async function resolveCreatureAttack(
  cid: string, actor: Participant, creature: Creature, atk: Creature['attacks'][number],
  targetParticipant: Participant, positions: Record<string, { gx: number; gy: number }>, targetPos: { gx: number; gy: number } | undefined,
): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;
  if (isVanished(cid, targetParticipant.id)) { console.log(`[ai] ${actor.name} can't reach ${targetParticipant.name} — it has vanished`); return; }
  // A flyer above its reach (height counts — proximity.ts): the swing never lands. Flat reach is the tactics' (they only
  // offer a swing in reach — gapBetween); a creature's attack never comes from a client, so this is only the height floor.
  if (heightApart(cid, actor.id, targetParticipant.id) > (atk.range ?? 5)) { console.log(`[ai] ${actor.name} can't reach ${targetParticipant.name} — too high`); return; }
  let targetAc: number;
  let targetCharForAttack: Awaited<ReturnType<typeof listCharacters>>[number] | undefined;

  if (targetParticipant.isPlayer) {
    const chars = await listCharacters(cid, { includeDead: true });
    targetCharForAttack = chars.find(c => c.name === targetParticipant.name);
    targetAc = targetCharForAttack ? calcAC(targetCharForAttack) : 10;
  } else {
    targetAc = encounter.findCreature(targetParticipant.id)?.ac ?? 10;
  }
  // Cover between the swing and its target (2024 PHB): Half/Three-Quarters raise AC, Total can't be attacked directly.
  const cover = await auraCover(cid, targetParticipant.id, coverFrom(cid, tokenKey(actor), tokenKey(targetParticipant))); // Nature's Sanctuary's Half Cover
  if (cover === 'total') { console.log(`[ai] ${actor.name} can't attack ${targetParticipant.name} — total cover`); return; }
  targetAc += COVER_BONUS[cover];

  const engine = getStateEngine(cid);
  const targetKeyId = targetParticipant.isPlayer
    ? (targetCharForAttack?.id ?? targetParticipant.id)
    : targetParticipant.id;
  const targetHolder = targetParticipant.isPlayer ? targetCharForAttack : encounter.findCreature(targetParticipant.id);
  // Protection from Evil and Good / Blur — the target's attackerDisadvantage — come in with hookAttackModeSources below.
  // Protection Fighting Style — offered only when the target is a player (protectors are
  // always player-controlled too); suspends here while the protector decides.
  const protectedAgainst = targetParticipant.isPlayer && await offerProtectionReaction(
    cid, encounter.turnOrder, positions, targetKeyId, targetPos, targetParticipant.name, actor.name,
  );
  if (encounter.ended) return;
  // Lucky — offered after Protection, so a player doesn't burn a Luck Point on an attack an
  // ally already turned to Disadvantage for free.
  const luckDisadvantage = targetParticipant.isPlayer && !protectedAgainst && await offerLuckDisadvantage(
    cid, targetKeyId, targetParticipant.name, actor.name,
  );
  if (encounter.ended) return;
  const toHitLines = [{ label: 'Attack bonus', value: atk.bonus }, ...attackRollMods(engine, actor.id), ...bladeWardPenalty(cid, targetKeyId, actor.id)];
  const attackBonus = sumModifiers(toHitLines);
  const from = positions[tokenKey(actor)];
  const obscured = !!(from && targetPos && isLineObscured(cid, tokenKey(actor), from.gx, from.gy, targetPos.gx, targetPos.gy));
  // Hunter 7 Defensive Tactics — Multiattack Defense: a creature that hit the ranger this turn attacks them with Disadvantage.
  const hitKey = `${encounter.currentRound?.number ?? 0}:${encounter.currentActor?.id ?? ''}:${actor.id}`;
  const multiattackDefense = !!targetCharForAttack && featurePick(targetCharForAttack, 'Defensive Tactics', 'Multiattack Defense');
  // Rogue 18 Elusive drops every Advantage on it.
  let breakdown = withModifiers(rollD20(elusive(targetCharForAttack, [
    ...conditionModeSources(creature, 'attack'), ...targetModeSources(targetHolder ?? {}, targetParticipant, positions[tokenKey(actor)] && targetPos ? feetApart(cid, actor.id, targetParticipant.id) ?? gapFt(positions[tokenKey(actor)]!, sizeOf(actor), targetPos, sizeOf(targetParticipant)) : undefined),
    ...grappleAttackSources({ id: actor.id, conditions: creature.conditions }, { id: targetKeyId, conditions: targetHolder?.conditions }),
    protectedAgainst && dis('Protection Fighting Style'),
    luckDisadvantage && dis('Luck Point'), ...hookAttackModeSources(engine, actor.id, targetKeyId, 'weapon'),
    // Fog Cloud: it can't see through the cloud any better than a player can.
    obscured && dis('Obscured'),
    multiattackDefense && targetParticipant.hitThisTurnBy.has(hitKey) && dis('Multiattack Defense'),
  ])), toHitLines);
  const roll = keptDie(breakdown);

  // Two-phase resolution: roll, let the afterAttackRoll chain run (which may suspend here for
  // several seconds while the defender decides whether to spend a reaction), then re-derive
  // the outcome from the possibly-modified context. Nothing is broadcast until after this, so
  // the client never renders a hit that a reaction later turns into a miss.
  const atkCtx = await engine.trigger('afterAttackRoll', await engine.trigger('beforeAttackRoll', {
    attackerId: actor.id,
    attackerName: actor.name,
    targetId: targetKeyId,
    targetName: targetParticipant.name,
    targetIsPlayer: targetParticipant.isPlayer,
    attackKind: 'weapon',
    sourceName: atk.name,
    d20: roll,
    attackBonus,
    ac: targetAc,
    total: roll + attackBonus,
    hit: resolveHit(roll, attackBonus, targetAc),
  }));
  if (encounter.ended) return;
  await attackRollStages(cid, atkCtx); // the generic roll stages, after the attack's own
  if ((atk.range ?? 5) > 10 && from && targetPos && windWallBlocks(cid, tokenKey(actor), from.gx, from.gy, targetPos.gx, targetPos.gy)) atkCtx.negatedBy ??= 'Wind Wall'; // a shot, not a boulder: ponytail treats every ranged creature attack as one

  atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
  atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac) && !atkCtx.negatedBy; // Mirror Image
  breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);
  let isCrit = atkCtx.d20 === 20;
  const houseRules = await getHouseRules(cid);

  // Sanctuary — only worth checking on a roll that would otherwise land; a miss doesn't
  // need the save. ponytail: no retargeting (RAW lets the attacker pick a new target
  // instead) — a failed save just wastes the attack, same as if nothing else were in range.
  if (atkCtx.hit && !(await checkSanctuary(cid, actor.id, targetKeyId, targetParticipant.name))) {
    atkCtx.hit = false;
    console.log(`[ai] ${actor.name}'s attack on ${targetParticipant.name} fails — Sanctuary`);
  }

  if (atkCtx.hit && multiattackDefense) targetParticipant.hitThisTurnBy.add(hitKey);

  // Paralyzed, Unconscious: a hit from within 5 ft is a Critical Hit.
  if (atkCtx.hit && critsFromClose(targetHolder?.conditions, feetApart(cid, actor.id, targetParticipant.id))) isCrit = true;
  const total = atkCtx.total;
  const hit = atkCtx.hit;
  targetAc = atkCtx.ac;
  let damage: number | undefined;
  let damageRoll: number | undefined;
  let critRolls: number[] | undefined;
  let resistances: DamageContext['resistances'];
  let extraDamage: AttackResult['extraDamage'];
  let dealt: AttackResult['dealt'];
  let remainingHp: number | undefined;
  let targetDead = false;
  const damageType = attackDamageType(atk);
  // Armor Legend: a hit on a hero is +1 on every piece worn, whatever its damage (shared/rules/armorLegend.ts).
  if (hit && targetCharForAttack) void creditHit(cid, targetCharForAttack.id);

  if (hit) {
    if (isCrit) ({ total: damageRoll, critRolls } = rollCritDamage(atk.damage, !!houseRules.perkinsCrit));
    else damageRoll = rollDice(atk.damage);
    const extra = rollExtra(atk.extra, isCrit, !!houseRules.perkinsCrit);
    const silverSetback = engine.hasHookOwnedBy(actor.id, SILVERED_WEAPONS); // a boss setback's "silvered"
    const dmgCtx = await engine.trigger('beforeDamage', {
      sourceId: actor.id,
      targetId: targetKeyId,
      targetName: targetParticipant.name,
      ...hitDamage(damageRoll, damageType, extra),
      damageType,
      sourceName: atk.name,
      isMelee: (atk.range ?? 5) <= 10, // a reach (10 ft) attack is melee too — Armor of Agathys, Deflect Attacks' redirect read it
      nonmagical: !atk.magic && !silverSetback, silvered: !!atk.silvered || silverSetback,
    });
    damage = Math.max(0, dmgCtx.amount);
    resistances = dmgCtx.resistances;
    if (extra.length) { extraDamage = extra; dealt = dmgCtx.lines?.map(l => ({ ...l })); }

    if (targetParticipant.isPlayer && targetCharForAttack) {
      const playerParticipant = encounter.players.find(p => p.id === targetCharForAttack!.id);
      if (playerParticipant) {
        await applyDamageToPlayer(cid, playerParticipant, damage, {
          charId: targetCharForAttack.id,
          sourceId: actor.id,
          isCrit,
          damageType,
        });
        remainingHp = playerParticipant.currentHp;
        targetDead = playerParticipant.currentHp <= 0;
        console.log(`[ai] ${actor.name} attacks ${targetParticipant.name} with ${atk.name}: ${roll}${fmtMod(atk.bonus)} = ${total} vs AC ${targetAc} — HIT ${damage} (${playerParticipant.currentHp}/${playerParticipant.maxHp} HP)`);
      }
    } else {
      // Ally or other non-player target — use creature damage path
      await applyDamageToCreature(cid, targetParticipant.id, damage, { sourceId: actor.id, isCrit, damageType });
      remainingHp = encounter.findCreature(targetParticipant.id)?.currentHp;
      targetDead = encounter.findCreature(targetParticipant.id)?.isDead() ?? false;
    }

    await engine.trigger('afterDamage', dmgCtx);
  } else {
    console.log(`[ai] ${actor.name} attacks ${targetParticipant.name} with ${atk.name}: ${roll}${fmtMod(atk.bonus)} = ${total} vs AC ${targetAc} — MISS`);
  }

  const targetId = targetParticipant.isPlayer ? (targetCharForAttack?.id ?? targetParticipant.name) : targetParticipant.id;
  const atkResult: AttackResult = {
    ...(cover !== 'none' ? { cover } : {}),
    attackerName: actor.name, attackerId: actor.id, targetName: targetParticipant.name, targetId,
    // The client picks the swing streak from this when the attack has no damage type (a miss).
    weaponName: atk.name, isMelee: (atk.range ?? 5) <= 10, d20: atkCtx.d20, breakdown, attackBonus: atkCtx.attackBonus, statName: 'Attack', total, ac: targetAc,
    hit, isCrit, damage, damageRoll, damageType: hit ? damageType : undefined, damageFormula: hit ? atk.damage : undefined, critRolls, extraDamage, dealt, resistances, remainingHp, targetDead,
  };
  toFight(encounter).emit('combat:attack:result', atkResult);

  const cfg = await getConfig();
  if (!hasFeatureProvider(cfg, 'combatNarration')) return;
  const cfgAdapter = getFeatureProvider(cfg, 'combatNarration');
  // Behind any hero's line still coming, so the log reads in the order the blows landed.
  await postFlavourInOrder(cid, generateCombatFlavour(atkResult, cfgAdapter),
    flavour => postChat(cid, { text: flavour, senderName: 'Combat', timestamp: Date.now() }, [actor.id])); // per-hit flavour stays unvoiced — only the aftermath is narrated
}
