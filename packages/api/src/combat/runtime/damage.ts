import type { Condition, DungeonRoom, RollModifier } from 'shared';
import { canSee } from '@/combat/runtime/proximity.ts';
import { RELENTLESS_RAGE_USES, classLevel, hasFeature, resourceMax, trySpendResource } from 'shared';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { isRaging } from '@/combat/stateEngine/passiveClassHooks.ts';
import { darkOnesBlessing } from '@/combat/runtime/darkOnesBlessing.ts';
import { getCharacter, updateCharacter, saveEncounter, clearDungeon, saveDungeon, listCharacters, getConfig, removePartyAlly } from '../../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../../providers/index.ts';
import { generateCombatAftermath } from '../../session-processor/imagePrompts.ts';
import { takeFightRoom } from '../../dungeon/runtime.ts';
import { toClientDungeon, broadcastDungeon, roomAt, resolveRoom } from '../../dungeon/index.ts';
import { addRoomDetail } from '../../dungeon/narrateEvents.ts';
import { recordFact } from '../../dungeon/facts.ts';
import { dungeonEvents } from '../../dungeon/events.ts';
import { Participant, PLAYERS_TEAM_ID, type Encounter } from '../../domain/encounter.ts';
import { checkMorale } from '../parley.ts';
import { io, campaignRoom, positionsOf, dungeonOf, fightDungeon, unregisterDungeon, playerSocketIds, getStateEngine, fightOf, toFight, toFightOf, isRegisteredFight } from '../../state.ts';
import { crToXp, rollDice } from '../dice.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { AcModifierHook } from '../stateEngine/hooks/AcModifierHook.ts';
import { SpeedModifierHook } from '../stateEngine/hooks/SpeedModifierHook.ts';
import { RoundExpiryHook } from '../stateEngine/hooks/ExpiryHook.ts';
import { GrantAdvantageHook } from '../stateEngine/hooks/GrantAdvantageHook.ts';
import { findPart, type BodyPart } from '../bodyParts.ts';
import { PART_KIND_RULES } from 'shared';
import { cancelBattlefieldAction, clearBattlefield } from '../battlefield.ts';
import { checkSetbacks } from '../setback.ts';
import { awardBossLoot, startFinishHim } from '../finishHim.ts';
import type { Creature } from '../../domain/creature.ts';
import { rollModLine, type RollModifierHook } from '../stateEngine/hooks/RollModifierHook.ts';
import { dispatchDMResponse } from '../../session.ts';
import { breakConcentration, checkConcentration } from './concentration.ts';
import { applyCondition } from './statusEffects.ts';
import { endWildShape } from './wildShape.ts';
import { werewolfHpCheck } from './werewolf.ts';
import { endOnCasterIncapacitated } from './spellEnd.ts';
import { endSpellEarly, sameTeam } from './spellEnd.ts';
import { endTethersOnAllyDamage } from './tether.ts';
import { markPlayerDead, runDeathSave, combatantName } from './deathSaves.ts';
import { advanceTurn, emitTurn, endCombat, endCombatDefeated, syncFight } from './lifecycle.ts';
import { postChat, whereIs } from '../../partyGroups.ts';
import { noteDown, noteHit } from '../../dungeon/pacing.ts';
import { getWorldTimeSecs } from './environment.ts';
import { creditKill, creditWin, type KillVia } from '@/weaponLegend.ts';
import { chargeFightEndResolve, chargeHealResolve } from '@/combat/stateEngine/hooks/ResolveHook.ts';
import { logError } from '@/logger.ts';

/** The damage dealer's token key (players by name, the rest by id — see tokenKey), for combat:damage:dealt. */
function sourceKeyOf(encounter: Encounter | undefined, sourceId: string | undefined): string | undefined {
  const source = sourceId ? encounter?.findParticipant(sourceId) : undefined;
  return source ? (source.isPlayer ? source.name : source.id) : undefined;
}

/**
 * Blade Ward's "-1d4 from the attacker's roll" — sums every rollModifierVsAttacker hook the
 * DEFENDER owns and rerolls each fresh, same as Bless/Bane's own-roll query (see
 * RollModifierHook), just read off the target instead of the attacker. Called at every real
 * attack-roll site (weapon, spell, enemy AI, Opportunity Attack) so Blade Ward applies no matter
 * who or what is attacking its owner.
 */
export function bladeWardPenalty(cid: string, targetId: string, attackerId: string): RollModifier[] {
  const engine = getStateEngine(cid);
  const mods = (engine.getHooksOwnedBy(targetId, 'rollModifierVsAttacker') as RollModifierHook[]).filter(h => h.exceptAttackerId !== attackerId);
  for (const h of mods) if (h.consumeOnUse) engine.unregister(h.id); // a one-shot (Sundering Blow's next attack) is used by this one
  return mods.map(h => {
    const line = rollModLine(h);
    return { ...line, label: `Target's ${line.label}` };
  });
}

/**
 * What damage to `targetId` does to the spell effects it holds — checked at the one choke point all damage
 * funnels through (applyDamageToPlayer/applyDamageToCreature). Ends on any damage (Friends, Sleep), on the
 * caster's (Animal Friendship, Charm Person), on a damage from one of the caster's allies (Charm Person,
 * Compelled Duel), or prompts the save again (Tasha's Hideous Laughter, with Advantage).
 */
function checkDamageEndings(cid: string, targetId: string, sourceId: string | undefined): void {
  const engine = getStateEngine(cid);
  const sameSide = (a: string, b: string) => sameTeam(cid, a, b);
  void endTethersOnAllyDamage(cid, targetId, sourceId, sameSide);
  for (const hook of engine.getHooksOwnedBy(targetId, 'recurringDamage')) {
    if (!(hook instanceof RecurringDamageHook)) continue;
    const byCaster = !!sourceId && hook.casterId === sourceId;
    const byAlly = !!sourceId && !byCaster && sameSide(hook.casterId, sourceId);
    if (hook.endsIfDamaged && hook.endsOnlyThis) void hook.forceEnd(getStateEngine(cid)); // Eyebite: that sleeper wakes, the spell goes on
    else if (hook.endsIfDamaged || (hook.endsIfCasterDamages && byCaster) || (hook.endsIfAllyDamages && byAlly)) void endSpellEarly(cid, hook);
    else if (hook.resavesOnDamage) void hook.resaveOnDamage(engine).then(ended => ended ? endSpellEarly(cid, hook) : undefined);
  }
  // Calm Emotions: an ally of the creature that it sees take damage ends its indifference.
  for (const ally of fightOf(cid, targetId)?.turnOrder ?? []) {
    if (ally.id === targetId || !sameSide(ally.id, targetId) || !canSee(cid, ally.id, targetId)) continue;
    for (const hook of engine.getHooksOwnedBy(ally.id, 'recurringDamage')) if (hook instanceof RecurringDamageHook && hook.endsIfAllySeenDamaged) void endSpellEarly(cid, hook);
  }
}

/**
 * Friends (and any charm that ends the moment its caster turns hostile): called when `actorId` makes an
 * attack roll, deals damage or forces a saving throw — every such charm they hold ends.
 */
export async function endHostilityCharms(cid: string, actorId: string): Promise<void> {
  for (const hook of getStateEngine(cid).getHooksByKind('recurringDamage')) {
    if (hook instanceof RecurringDamageHook && hook.endsOnCasterHostility && hook.casterId === actorId) await endSpellEarly(cid, hook);
  }
}

/**
 * Adds to a player's running Scores tally for the current encounter (combatScores) — in-memory
 * only, not persisted per-hit. Flushed onto the character sheet once in endCombat. Gated on the
 * encounter's own participant.isPlayer (campaignPlayers is keyed by player *name*, not charId,
 * so it can't be used here) — skips allies, enemies, and self-inflicted hazards with no attacker.
 */
export function bumpScore(cid: string, charId: string | undefined, field: 'enemiesKilled' | 'damageDealt' | 'damageReceived' | 'turnsTaken', amount: number): void {
  const fight = charId ? fightOf(cid, charId) : undefined;
  if (!charId || !fight?.findParticipant(charId)?.isPlayer) return;
  const entry = fight.scores.get(charId) ?? { enemiesKilled: 0, damageDealt: 0, damageReceived: 0, turnsTaken: 0 };
  entry[field] += amount;
  fight.scores.set(charId, entry);
}

/**
 * Barbarian 11 Relentless Rage (2024 PHB): dropping to 0 Hit Points while raging, a DC 10 Constitution save leaves you at
 * twice your Barbarian level instead. Each use raises the DC by 5 until a Short or Long Rest (the count is
 * `resourceUses.relentlessRageUses`, cleared by applyResourceRestRegain). Taken by itself — declining never helps.
 */
async function relentlessRage(cid: string, participant: Participant, charId: string): Promise<void> {
  const char = await getCharacter(cid, charId);
  if (!char || !hasFeature(char, 'Relentless Rage') || !isRaging(getStateEngine(cid), charId)) return;
  const uses = char.resourceUses?.[RELENTLESS_RAGE_USES] ?? 0;
  const dc = 10 + 5 * uses;
  const { saved, breakdown } = await rollSavingThrow(cid, charId, 'con', dc);
  emitCombatRoll(cid, charId, { actorName: participant.name, label: 'CON save (Relentless Rage)', dc, success: saved, breakdown });
  await updateCharacter(cid, charId, c => ({ ...c, resourceUses: { ...c.resourceUses, [RELENTLESS_RAGE_USES]: uses + 1 } }));
  if (!saved) return;
  participant.currentHp = 2 * classLevel(char, 'Barbarian');
  void postChat(cid, { text: `${participant.name} refuses to fall — Relentless Rage keeps them up at ${participant.currentHp} HP.`, senderName: 'System', timestamp: Date.now() }, [charId]);
}

/**
 * Applies damage to a player participant and runs everything that follows from it — HP persistence,
 * the damage broadcast, death-save failures for damage taken while down, and the onDown/onKill
 * stages. Shared by enemy attacks, save-based spell damage, and start-of-turn recurring damage.
 */
export async function applyDamageToPlayer(
  cid: string,
  participant: Participant,
  damage: number,
  /** `damageType` only drives the client's on-token element hit effect — never mitigation (beforeDamage already applied that). */
  opts?: { charId?: string; sourceId?: string; sourceName?: string; isCrit?: boolean; damageType?: string | undefined },
): Promise<void> {
  const charId = opts?.charId ?? participant.id;
  const wasDown = participant.isDown();

  participant.takeDamage(damage);
  if (!wasDown && participant.isDown()) await relentlessRage(cid, participant, charId);
  // Orc Relentless Endurance (2024 PHB): dropping to 0 HP leaves them at 1 instead, once per Long
  // Rest. Spent automatically — RAW "you can", but there's no case where declining helps.
  // ponytail: massive-damage instant death isn't modeled anywhere, so "not killed outright" always holds.
  if (!wasDown && participant.isDown()) {
    const char = await getCharacter(cid, charId);
    const nextResourceUses = char && resourceMax(char, 'relentlessEndurance') > 0 ? trySpendResource(char, 'relentlessEndurance') : undefined;
    if (nextResourceUses) {
      participant.currentHp = 1;
      await updateCharacter(cid, charId, c => ({ ...c, resourceUses: nextResourceUses }));
      io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses: nextResourceUses });
      void postChat(cid, { text: `${participant.name} refuses to fall — Relentless Endurance leaves them at 1 HP.`, senderName: 'System', timestamp: Date.now() }, [charId]);
    }
  }
  // Epic Boon of Recovery — Last Stand: dropping to 0, drop to 1 instead and regain half the Hit Point maximum, once a Long
  // Rest. After Relentless Endurance (the cheaper save); taken by itself, like it.
  if (!wasDown && participant.isDown()) {
    const char = await getCharacter(cid, charId);
    const nextResourceUses = char && resourceMax(char, 'lastStand') > 0 ? trySpendResource(char, 'lastStand') : undefined;
    if (nextResourceUses) {
      participant.currentHp = Math.min(participant.maxHp, 1 + Math.floor(participant.maxHp / 2));
      await updateCharacter(cid, charId, c => ({ ...c, resourceUses: nextResourceUses }));
      io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses: nextResourceUses });
      void postChat(cid, { text: `${participant.name} makes a Last Stand — back up at ${participant.currentHp} HP.`, senderName: 'System', timestamp: Date.now() }, [charId]);
    }
  }
  // Memorial record: who dropped them and where. Written on every drop to 0 so whichever death finally
  // sticks (failed saves, a wipe) already carries it — markPlayerDead only overrides the killer.
  const death = !wasDown && participant.isDown()
    ? { killedBy: opts?.sourceName ?? combatantName(cid, charId, opts?.sourceId), diedAt: await whereIs(cid, participant.name) }
    : undefined;
  void updateCharacter(cid, charId, c => ({ ...c, currentHp: participant.currentHp, tempHp: participant.tempHp, ...(death && { death }) }));
  // Dropping to 0 HP is Unconscious in all but the condition list: what ends on Incapacitated ends here too (Wild Shape, Turn Undead).
  if (death) { await endWildShape(cid, charId); await endOnCasterIncapacitated(cid, charId); }
  await werewolfHpCheck(cid, charId); // Cursed Blood: below half the curse takes over, at 0 the form drops
  io.to(campaignRoom(cid)).emit('combat:player:damage', {
    characterId: charId,
    characterName: participant.name,
    damage,
    currentHp: participant.currentHp,
    maxHp: participant.maxHp,
    tempHp: participant.tempHp,
  });
  // One event drives the damage float/flash for every source — weapon hit, spell hit, spell-save
  // damage, recurring ticks — since they all funnel through this function to apply HP loss.
  if (damage > 0) toFightOf(cid, charId).emit('combat:damage:dealt', { targetId: charId, targetName: participant.name, damage, isCrit: !!opts?.isCrit, damageType: opts?.damageType, sourceKey: sourceKeyOf(fightOf(cid, charId), opts?.sourceId) });
  if (damage > 0) bumpScore(cid, charId, 'damageReceived', damage);
  if (damage > 0) checkDamageEndings(cid, charId, opts?.sourceId);
  if (damage > 0 && opts?.sourceId) void endHostilityCharms(cid, opts.sourceId);
  // How hard the party is being pushed — the Director's pacing (dungeon/pacing.ts) reads it after the fight.
  const fight = damage > 0 ? fightOf(cid, charId) : undefined;
  const paced = fight && fightDungeon(cid, fight);
  if (paced) {
    const now = await getWorldTimeSecs(cid);
    noteHit(paced, now, damage, participant.maxHp);
    if (death) noteDown(paced, now);
  }

  if (wasDown) {
    // Damage while already at 0 HP burns two death saves (5e: a hit on a downed creature).
    participant.deathSaves.failures = Math.min(3, participant.deathSaves.failures + 2);
    participant.deathSaves.stable = false;
    const nowDead = participant.deathSaves.failures >= 3;
    const socketId = playerSocketIds.get(charId);
    if (socketId) {
      io.to(socketId).emit('combat:death:save', {
        characterName: participant.name, roll: 0, isNatural20: false, isNatural1: false,
        success: false, successes: participant.deathSaves.successes,
        failures: participant.deathSaves.failures, stable: false, dead: nowDead,
      });
    }
    void updateCharacter(cid, charId, c => ({ ...c, deathSaves: participant.deathSaves })).then(() => {
      if (socketId) io.to(socketId).emit('character:reward:update', { characterId: charId });
    });
    if (nowDead) await markPlayerDead(cid, participant, charId, opts?.sourceId);
  } else if (participant.isDown()) {
    // 5e: being incapacitated ends concentration outright, no save.
    await breakConcentration(cid, charId);
    await getStateEngine(cid).trigger('onDown', {
      participantId: charId, participantName: participant.name, isPlayer: true, sourceId: opts?.sourceId,
    });
  } else if (damage > 0) {
    await checkConcentration(cid, charId, damage);
  }

  // Every player-damage source funnels through this one function, so it's the single right place
  // to catch a wipe regardless of what caused it or whose turn it happened on.
  const encounter = fightOf(cid, charId);
  if (encounter) {
    if (encounter.allPlayersDown()) {
      // Any damage that drops this fight's last standing player is a wipe, full stop — don't wait
      // for the turn cycle to notice (emitTurn's own allPlayersDown() check only runs on the
      // *next* turn transition, which may never come: see the mid-turn case below).
      endCombatDefeated(cid, encounter);
    } else if (participant.isDown() && encounter.currentActor?.id === participant.id) {
      // 5e: falling unconscious immediately ends your turn. Matters when the blow lands mid-turn —
      // an Opportunity Attack provoked by their own movement, a reaction, AoE damage mid-cast —
      // rather than at the start of it: CombatDock drops the End Turn button the instant HP hits 0
      // (see its isDown branch), and emitTurn's isDown()→runDeathSave dispatch only fires at
      // turn-start, which already ran earlier this same turn while they were still up. Without
      // this, nothing ever advances the encounter again — it just stalls here (not a TPK, since
      // the branch above already caught that case; just this one player, party otherwise fine).
      advanceTurn(cid, encounter);
    }
  } else if (participant.isDown()) {
    // Exploration has no turn-cycle equivalent of emitTurn's allPlayersDown() check, so this is
    // also the right spot to catch a wipe that happens outside combat entirely (a trap, ...).
    const chars = await listCharacters(cid);
    if (chars.length && chars.every(c => (c.currentHp ?? 0) <= 0)) endCombatDefeated(cid);
  }
}

/** Whether `ownerId` regains the most Hit Points its healing dice could give (Beacon of Hope's `maxHealing` hook). */
export function healingMaxed(cid: string, ownerId: string): boolean {
  return getStateEngine(cid).hasHookOwnedBy(ownerId, 'maxHealing');
}

/** Whether `ownerId` can't regain Hit Points right now (Chill Touch). Every way of healing asks this before it heals. */
export function healingBlocked(cid: string, ownerId: string): boolean {
  return getStateEngine(cid).hasHookOwnedBy(ownerId, 'healingBlock');
}

/** Applies spell/effect healing to a player and persists/broadcasts the result (Cure Wounds, Healing Word). `healerId` is who healed them (Resolve's Mercy). */
export function applyHealingToPlayer(cid: string, participant: Participant, charId: string, amount: number, sourceName: string, healerId: string | undefined): void {
  if (healingBlocked(cid, charId)) {
    void postChat(cid, { text: `${participant.name} can't regain Hit Points right now.`, senderName: 'System', timestamp: Date.now() }, [charId]);
    return;
  }
  const before = participant.currentHp;
  // Boon of Fortitude: once each turn (back at the start of yours), a healing gives the Constitution modifier more.
  if (participant.fortitudeHeal > 0 && !participant.fortitudeUsed && amount > 0) { participant.fortitudeUsed = true; amount += participant.fortitudeHeal; }
  const revived = participant.heal(amount);
  void chargeHealResolve(cid, healerId, charId, participant.currentHp - before).catch(err => logError('resolve:heal', err));
  void updateCharacter(cid, charId, c => ({
    ...c,
    currentHp: participant.currentHp,
    ...(revived ? { deathSaves: participant.deathSaves } : {}),
  })).then(() => {
    if (!revived) return;
    const sid = playerSocketIds.get(charId);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
  });
  io.to(campaignRoom(cid)).emit('combat:player:heal', {
    characterId: charId,
    characterName: participant.name,
    healAmount: amount,
    currentHp: participant.currentHp,
    maxHp: participant.maxHp,
    sourceName,
  });
  void werewolfHpCheck(cid, charId); // Cursed Blood: healed back to half, a forced form drops
}

/** Same as applyHealingToPlayer but for an NPC/ally creature target. */
export function applyHealingToCreature(cid: string, targetId: string, amount: number): void {
  const creature = fightOf(cid, targetId)?.findCreature(targetId);
  if (!creature || healingBlocked(cid, targetId)) return;
  creature.heal(amount);
  toFightOf(cid, targetId).emit('creature:update', {
    id: targetId,
    currentHp: creature.currentHp,
    maxHp: creature.hp,
    effects: creature.effects,
  });
}

/**
 * Grants temp HP to a player and persists/broadcasts the result — the one place spell effects
 * (Armor of Agathys, False Life, ...) and consumables should call rather than writing
 * `participant.tempHp = amount` inline. Set semantics (not additive) live in Participant.grantTempHp.
 */
export function grantTempHpToPlayer(cid: string, participant: Participant, amount: number): void {
  participant.grantTempHp(amount);
  void updateCharacter(cid, participant.id, c => ({ ...c, tempHp: participant.tempHp }));
  io.to(campaignRoom(cid)).emit('combat:player:tempHp', {
    characterId: participant.id,
    characterName: participant.name,
    tempHp: participant.tempHp,
  });
}

const HEAD_BREAK_EFFECTS: { condition?: Condition; rounds: number }[] = [
  { rounds: 0 },
  { condition: 'Blinded', rounds: 3 },
  { condition: 'Deafened', rounds: 3 },
  { condition: 'Stunned', rounds: 1 },
];

/**
 * A part just broke: its kind's effects land on the whole creature for the rest of the fight (the fight's end drops its
 * hooks with everything else it owns), and the table hears about it. What it held is already gone (Creature.damagePart).
 */
async function breakPart(cid: string, creature: Creature, part: BodyPart): Promise<void> {
  const rules = PART_KIND_RULES[part.kind];
  const engine = getStateEngine(cid);
  const source = `Broken ${part.name}`;
  if (rules.acOnBreak) engine.register(new AcModifierHook({ ownerId: creature.id, source, kind: 'acModifier', value: rules.acOnBreak }));
  if (rules.speedOnBreak !== undefined) engine.register(new SpeedModifierHook({ ownerId: creature.id, source, kind: 'speedModifier', multiplier: rules.speedOnBreak }));
  if (rules.disadvantageOnBreak) engine.register(new GrantAdvantageHook({
    ownerId: creature.id, source, self: true,
    kind: rules.disadvantageOnBreak === 'weapon' ? 'grantDisadvantageSelfWeapon' : 'grantDisadvantageSelf',
    ...(rules.disadvantageOnBreak === 'weapon' ? { weaponOnly: true } : {}),
  }));
  // A biped's broken head reels it: nothing, or a condition for its rounds (Max, 2026-10-27).
  if (part.kind === 'head' && creature.isBiped()) {
    const roll = HEAD_BREAK_EFFECTS[Math.floor(Math.random() * HEAD_BREAK_EFFECTS.length)]!;
    if (roll.condition) {
      const round = fightOf(cid, creature.id)?.currentRound?.number ?? 1;
      await applyCondition(cid, creature.id, roll.condition, undefined); // ponytail: breakPart doesn't know who broke it
      engine.register(new RoundExpiryHook({ ownerId: creature.id, source, targetHookIds: [], expiresOnRound: round + roll.rounds, clearCondition: { ownerId: creature.id, name: roll.condition } }));
    }
  }
  // Told only in the hit's own narration (partBroken) — no rules line beside it: the table sees what a break does (Max,
  // 2026-10-22).
  console.log(`[parts] ${creature.name}'s ${part.name} breaks${part.holds.length ? `, losing ${part.holds.join(', ')}` : ''}`);
  const readied = creature.battlefield.pending?.name;
  if (readied && creature.hasLost(readied)) await cancelBattlefieldAction(cid, creature, `its ${part.name} is broken`);
}

/**
 * `part`: a targeted attack's part name (combat/bodyParts.ts) — the same damage runs down that part too; absent = the body.
 * `via`: what dealt it — a weapon or a spell — so a killing blow feeds that weapon's legend (weaponLegend.ts).
 * Returns the headshot's extra die (0 when none) so the caller's result line can itemize it.
 */
export async function applyDamageToCreature(cid: string, targetId: string, damage: number, opts?: { sourceId?: string; isCrit?: boolean; damageType?: string | undefined; part?: string | undefined; via?: KillVia }): Promise<number> {
  const encounter = fightOf(cid, targetId);
  if (!encounter) return 0;

  const creature = encounter.findCreature(targetId);
  if (!creature || creature.isDead()) return 0;

  const part = opts?.part ? findPart(creature.parts, opts.part) : undefined;
  // A hit to a biped's head bites deeper.
  const headshot = damage > 0 && part?.kind === 'head' && creature.isBiped() ? rollDice('1d4') : 0;
  damage += headshot;
  creature.takeDamage(damage);
  const broke = part && !creature.isDead() ? creature.damagePart(part, damage) : undefined;
  if (broke) await breakPart(cid, creature, broke);
  if (damage > 0 && creature.setbacks.length && !creature.isDead()) await checkSetbacks(cid, creature);
  if (damage > 0 && encounter.findParticipant(targetId)?.teamId === PLAYERS_TEAM_ID) { // a summon that any damage ends (Phantom Steed)
    const { loadPartyAllies } = await import('@/storage.ts');
    if ((await loadPartyAllies(cid)).some(a => a.id === targetId && a.endsOnDamage)) await (await import('@/combat/runtime/summons.ts')).endSummon(cid, targetId, `${creature.name} fades — it was struck.`);
  }
  // Its side tests morale after the hit (combat/parley.ts) — never the party's own allies.
  const side = encounter.findParticipant(targetId)?.teamId;
  const sideId = side && side !== PLAYERS_TEAM_ID ? side : undefined;
  // Conjurer's summon action reads this — "unchallenged for N rounds" means rounds since the
  // creature was last actually hit, not since combat started.
  if (damage > 0) creature.lastDamagedRound = encounter.currentRound?.number ?? creature.lastDamagedRound;
  // A boss's skull waits for its finale to close (combat/finishHim.ts) — it's shown dead only once that's told.
  const skull = (effects: string[]) => toFight(encounter).emit('creature:update', { id: targetId, currentHp: creature.currentHp, maxHp: creature.hp, effects });
  skull(creature.isBoss ? creature.effects.filter(e => e !== 'Dead') : creature.effects);
  if (damage > 0) toFight(encounter).emit('combat:damage:dealt', { targetId, targetName: creature.name, damage, isCrit: !!opts?.isCrit, damageType: opts?.damageType, sourceKey: sourceKeyOf(encounter, opts?.sourceId) });
  if (damage > 0) bumpScore(cid, opts?.sourceId, 'damageDealt', damage);
  if (damage > 0) checkDamageEndings(cid, targetId, opts?.sourceId);
  if (damage > 0 && opts?.sourceId) void endHostilityCharms(cid, opts.sourceId);
  void saveEncounter(cid, encounter);

  if (creature.isDead()) {
    // A boss's death waits on its finale (combat/finishHim.ts): it may yet flee or rise for a last stand.
    if (creature.isBoss && startFinishHim(cid, encounter, creature, opts?.sourceId, opts?.via)) return headshot;
    if (creature.isBoss) skull(creature.effects);
    await creatureDied(cid, encounter, targetId, opts?.sourceId, opts?.via);
  } else if (damage > 0) {
    await checkConcentration(cid, targetId, damage);
    if (sideId) await checkMorale(cid, encounter, sideId);
  }
  return headshot;
}

/**
 * Everything a creature's death sets off: off the turn order, its concentration and hooks gone, the dungeon told (the
 * boss down), victory or its side's morale. Right after the killing blow — or, for a boss, once its finale ends it.
 */
export async function creatureDied(cid: string, encounter: Encounter, targetId: string, sourceId: string | undefined, via?: KillVia): Promise<void> {
  const creature = encounter.findCreature(targetId);
  if (!creature) return;
  const side = encounter.findParticipant(targetId)?.teamId;
  const sideId = side && side !== PLAYERS_TEAM_ID ? side : undefined;
  bumpScore(cid, sourceId, 'enemiesKilled', 1);
  if (via && sourceId && encounter.findParticipant(sourceId)?.isPlayer) void creditKill(cid, sourceId, via);
  console.log(`[combat] ${creature.name} is dead`);
  encounter.removeFromTurnOrder(targetId);
  void saveEncounter(cid, encounter);
  // A familiar that drops to 0 Hit Points "disappears", an Unseen Servant's spell "ends": either way it is off the roster until recast.
  if (encounter.findParticipant(targetId)?.summon) await removePartyAlly(cid, targetId);
  // 5e: death ends concentration outright, no save — monsters have no death-save stage to
  // route this through, so it's checked directly rather than via a wasDown-style branch.
  await breakConcentration(cid, targetId);

  await darkOnesBlessing(cid, encounter, targetId, sourceId); // before the corpse leaves the map: "within 10 feet of you"
  const engine = getStateEngine(cid);
  await engine.trigger('onKill', {
    participantId: targetId, participantName: creature.name, isPlayer: false,
  });
  // A dead participant's lingering effects go with it — nothing should tick for a corpse.
  engine.unregisterByOwner(targetId);
  clearBattlefield(cid, targetId);

  // The dungeon entity's flag, not the creature's, marks the boss.
  const targetMap = dungeonOf(cid, targetId);
  const entity = targetMap?.entities.find(e => e.id === targetId);
  if (targetMap && entity) void recordFact(cid, targetMap, { kind: 'creature_dead', entityId: targetId, ...(entity.statBlock?.isBoss ? { boss: true as const } : {}) });

  if (encounter.allEnemiesOut()) claimVictory(cid, encounter);
  else if (sideId) await checkMorale(cid, encounter, sideId);
}

/** Adds `xp` to each character, then tells each owner's sheet to refetch (character:reward:update). Shared by a
 * victory and a co-GM game's GM handing out XP (coGm/fight.ts). */
export async function grantXp(cid: string, characterIds: string[], xp: number): Promise<void> {
  await Promise.all(characterIds.map(id => updateCharacter(cid, id, c => ({ ...c, xp: (c.xp ?? 0) + xp }))));
  for (const id of characterIds) {
    const sid = playerSocketIds.get(id);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: id });
  }
}

/**
 * Every enemy is dead, surrendered or fled. A truce side still beside the party turns back first
 * and the fight goes on; otherwise the party wins — XP for every enemy, alive or not.
 */
export function claimVictory(cid: string, encounter: Encounter): void {
  if (encounter.ended || encounter.cinematic) return; // a boss finale claims it when it closes

  const turned = encounter.endTruces();
  if (turned.length) {
    void postChat(cid, { text: `With no common enemy left, ${turned.map(p => p.name).join(', ')} turn${turned.length === 1 ? 's' : ''} on the party again.`, senderName: 'System', timestamp: Date.now() }, encounter.players.filter(p => p.isPlayer).map(p => p.name));
    syncFight(encounter);
    void saveEncounter(cid, encounter);
    return;
  }
  void awardBossLoot(cid, encounter);
  const dead = encounter.enemies.filter(p => p.creature).map(p => p.creature!.toStatBlock());
  const enemyStatBlocks = [...dead, ...encounter.yielded.map(y => y.statBlock)];
  // Fled creatures leave the map with the dead; the surrendered stay on it, peaceful.
  const goneIds = new Set([...dead, ...encounter.yielded.filter(y => y.how === 'fled').map(y => y.statBlock)].map(e => e.id));
  const surrenderedIds = new Set(encounter.yielded.filter(y => y.how === 'surrendered').map(y => y.statBlock.id));
  // Where the fight actually happened, not wherever the player's own token last sat — for
  // dungeon-crawl aggro combat especially, the player may never have walked fully into the
  // room a ranged fight was triggered in. See startDungeonCombat: this id is the same one
  // the dungeon's positions were seeded with when the creature entered combat.
  const enemyPositions = enemyStatBlocks
    .map(e => positionsOf(cid, e.id)[e.id])
    .filter((p): p is { gx: number; gy: number } => !!p);
  // XP splits among the characters who actually fought — a split group elsewhere earns none of it.
  const fightChars = encounter.players.filter(p => p.isPlayer);
  const totalXp = enemyStatBlocks.reduce((sum, e) => sum + crToXp(e.cr), 0);
  const xpPerPlayer = Math.floor(totalXp / Math.max(1, fightChars.length));
  const outcomes = [...dead.map(e => e.name), ...encounter.yielded.map(y => `${y.statBlock.name} (${y.how})`)];
  toFight(encounter).emit('combat:victory', { xpPerPlayer, totalXp, kills: outcomes });
  console.log(`[combat] victory! ${totalXp} XP total, ${xpPerPlayer} per player`);

  // combat:victory above is only the announcement — xp doesn't land on the character record
  // until this write completes, so the client refetches once it actually has (same pattern as
  // character:currency:update/rest:result), instead of the sheet staying stale until some
  // unrelated event happens to trigger a refetch.
  void grantXp(cid, fightChars.map(p => p.id), xpPerPlayer);
  for (const p of fightChars) void creditWin(cid, p.id);
  void chargeFightEndResolve(cid, encounter, 'won').catch(err => logError('resolve:victory', err));

  // The fight counts as over right away so a player still moving on their last turn can't
  // trigger checkDungeonProximity/joinReinforcements against it mid-teardown — but the
  // client-facing combat:state emit (which VictoryScreen clears itself on) stays on the
  // narrative delay below, so the victory screen still gets its full display window.
  encounter.ended = true;

  // The fight is already over above, so checkDungeonProximity treats any move in the 7s
  // display window below as exploration and re-aggros whatever's still sitting in
  // dungeon.entities — strip the kills now, not in the delayed cleanup, so a corpse can never
  // restart combat. (The delayed block below re-filters the same ids; harmless no-op there.)
  // Captured before teardown — once the fight ends, an arena is no longer anyone's location.
  const fightMap = fightDungeon(cid, encounter);
  const liveDungeon = fightMap;
  // Where the last one fell — the aftermath is told there, whichever room the party is in.
  let fellIn: DungeonRoom | undefined;
  if (liveDungeon) {
    const killedIds = new Set(dead.map(e => e.id));
    // The body stays part of the room's dressing, and it overrides anything the room's brief says the creature was
    // doing while alive. The party saw it fall — the aftermath tells it, a walk back in doesn't again.
    for (const e of liveDungeon.entities) {
      if (e.type !== 'creature' || !killedIds.has(e.id)) continue;
      const pos = liveDungeon.positions?.[e.id] ?? { gx: e.x, gy: e.y };
      const room = roomAt(liveDungeon, pos.gx, pos.gy);
      if (room) addRoomDetail(room, `the body of ${e.name}`, true);
      // A doorway or passage cell is no room's: the nearest one stands in.
      fellIn = resolveRoom(liveDungeon, pos.gx, pos.gy).room ?? fellIn;
    }
    liveDungeon.entities = liveDungeon.entities.filter(e => !(e.type === 'creature' && goneIds.has(e.id)));
    for (const e of liveDungeon.entities) if (surrenderedIds.has(e.id)) e.surrendered = true;
  }

  // Captured so the delayed cleanup below can tell whether this fight was already torn down
  // (a wipe/defeat path got there first) — endCombat must only ever run once per fight.
  const wonEncounter: Encounter = encounter;
  const fightAudience = toFight(encounter);
  // Resolved by name, not participant — by the time the aftermath posts, endCombat has torn the encounter down.
  const fightPlayers = encounter.turnOrder.filter(p => p.isPlayer).map(p => p.name);

  setTimeout(() => {
    const superseded = !isRegisteredFight(cid, wonEncounter);
    if (!superseded) {
      void endCombat(cid, wonEncounter);
      fightAudience.emit('combat:state', false);

    }
    // Clear this fight's dead from the map it was fought on, whichever fight ended first.
    if (fightMap) {
      const arenaHasTraps = fightMap.entities.some(e => e.type === 'trap');
      if (fightMap.arena && !arenaHasTraps) {
        // The combat arena served its purpose — discard it and return its players to the world map.
        unregisterDungeon(cid, fightMap.id);
        void clearDungeon(cid, fightMap.id);
        fightAudience.emit('dungeon:cleared');
      } else {
        // A real dungeon, or an arena with a trap (Snare, ...) still armed on it — keep the map,
        // just strip the corpses.
        fightMap.entities = fightMap.entities.filter(e => !(e.type === 'creature' && goneIds.has(e.id)));
        void saveDungeon(cid, fightMap);
        broadcastDungeon(cid, fightMap, fightMap.arena ? fightAudience : undefined);
      }
    }

    const kills = outcomes;
    // Where the fight ended, so the quiet after it belongs there — "the hush of the chamber" was in the open courtyard.
    // The room it fell in (else the party's), snapped to the nearest from a doorway, with what it's built of: told
    // only the party's doorway, a rat in a wooden hut fell on "the stone floor".
    const here = (d: typeof fightMap, names: string[]) => {
      const at = d && !d.arena ? d.positions?.[names[0] ?? ''] : undefined;
      const room = d && !d.arena ? fellIn ?? (at && resolveRoom(d, at.gx, at.gy).room) : undefined;
      return room ? `${room.name}${room.material ? `, ${room.material.replace(/[-_]+/g, ' ')}` : ''}${room.exposure === 'open' ? ' (open air, under the sky)' : ''}` : undefined;
    };
    void (async () => {
      const config = await getConfig();
      const narrated = hasFeatureProvider(config, 'combatNarration', 'aftermath');
      // The room they fought their way into is told with the fall, not after it as "You step into…".
      const held = narrated && fightMap && !fightMap.arena ? takeFightRoom(cid, fightMap, fightPlayers) : undefined;
      // A boss finale already told its fall: with nothing else to tell, there's no after-fight line at all.
      const untold = kills.filter(k => !encounter.finaleTold.includes(k));
      if (encounter.finaleTold.length && !untold.length && !held) return;
      if (held) void saveDungeon(cid, fightMap!);
      // The aftermath is a model call like any DM turn — show the DM typing while it's written (dispatchDMResponse's
      // fallback below sets its own).
      if (narrated) fightAudience.emit('dm:thinking', true);
      const aftermath = narrated
        ? await generateCombatAftermath(untold, getFeatureProvider(config, 'combatNarration', 'aftermath'), held && {
          name: held.room.name,
          ...(held.room.description ? { brief: held.room.description } : {}),
          // The bodies went into the room's details as already seen — this is the line that tells them.
          told: (held.room.dressing ?? []).filter(d => !held.items.includes(d) && !kills.some(k => d === `the body of ${k}`)),
          details: held.items,
          spotlight: held.room.spotlight ?? [],
          creatures: held.creatures,
          things: held.things,
          firstEntry: held.firstEntry,
        }, here(fightMap, fightPlayers)).finally(() => fightAudience.emit('dm:thinking', false))
        : null;
      if (aftermath) {
        await postChat(cid, { text: aftermath, senderName: 'Virtual DM', timestamp: Date.now(), voiceAs: 'combatVoice' }, fightPlayers,
          (to, tags) => to.emit('session:recap', { text: aftermath, senderName: 'Virtual DM', voiceAs: 'combatVoice', ...tags }));
      } else {
        // No combatNarration provider configured — fall back to the general narrator rather
        // than leaving the aftermath beat silent.
        const summary = `[Combat over — party victorious. Defeated: ${kills.join(', ')}. ${xpPerPlayer} XP awarded per player. Describe the immediate aftermath. Never ask what the party does next.]`;
        // DM-only context line (bracketed — see connection.ts's history filter): logged, never emitted.
        await postChat(cid, { text: summary, senderName: 'System', timestamp: Date.now() }, fightPlayers, () => {});
        dispatchDMResponse(cid, fightPlayers, enemyPositions);
      }
      // Room text walked into during the fight was held back (dungeon/runtime.ts) — it follows the aftermath.
      dungeonEvents.emit('fight_over', { cid, players: fightPlayers });
    })();
  }, 7000);
}
