import type { Character, Condition } from 'shared';
import { ConditionImmunityHook } from '../stateEngine/hooks/ConditionImmunityHook.ts';
import { registerSpellDamageBonuses } from '@/combat/stateEngine/hooks/SpellDamageBonusHook.ts';
import { SuperiorHuntersPreyHook } from '@/combat/stateEngine/hooks/SuperiorHuntersPreyHook.ts';
import { HurlThroughHellHook } from '@/combat/stateEngine/hooks/HurlThroughHellHook.ts';
import { registerMagicItemHooks } from '../stateEngine/hooks/MagicItemHooks.ts';
import { registerActivePotions } from './potions.ts';
import { hasFeature, hasOriginFeat, itemInitiativeLines, wandCoreInitiativeLines, trackOf, characterDamageResistances, characterSenses, itemImmunities, speedFt, statMod, requiresConcentration } from 'shared';
import { endBrokenGrapples } from './grapple.ts';
import { getCharacter, updateCharacter, readChatLog, saveEncounter, clearEncounter, saveDungeon, listCharacters, loadPartyAllies, readNemeses, getConfig, getHouseRules, getWorldMeta, writeEnding } from '../../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../../providers/index.ts';
import { evaluateNemesisCandidates } from '../../session-processor/imagePrompts.ts';
import { toClientDungeon, chainClosure, broadcastDungeon, roomAt } from '../../dungeon/index.ts';
import { Participant, PLAYERS_TEAM_ID, type Encounter } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { logError } from '../../logger.ts';
import { campaignRoom, io, positionsOf, dungeonOf, dungeonsIn, fightDungeon, occupantsOf, campaignPlayers, pendingWeaponBonuses, connected, getStateEngine, COMBAT_CHAIN_RADIUS, fightsIn, fightOf, unregisterFight, toFight, toSockets, playerSocketIds, toDungeonOf } from '../../state.ts';
import { rollInitiative, dexLine, calcMaxHp, exhaustionLine, adv, dis } from '@/combat/dice.ts';
import { ReactionOfferHook } from '../stateEngine/hooks/ReactionOfferHook.ts';
import { RoundExpiryHook } from '../stateEngine/hooks/ExpiryHook.ts';
import { WandCoreDamageHook, WandCoreDrainHook } from '@/combat/stateEngine/hooks/WandCoreHook.ts';
import { RuneDamageHook } from '@/combat/stateEngine/hooks/RuneDamageHook.ts';
import { WardHook } from '@/combat/stateEngine/hooks/WardHook.ts';
import { canSee, cellOfId } from '@/combat/runtime/proximity.ts';
import { initiativeRollMods } from '../stateEngine/hooks/RollModifierHook.ts';
import { trackSightCondition } from './invisibility.ts';
import { RerollOfferHook } from '../stateEngine/hooks/RerollOfferHook.ts';
import { DeflectAttacksHook } from '@/combat/stateEngine/monkTechniques.ts';
import { UncannyDodgeHook } from '@/combat/stateEngine/uncannyDodge.ts';
import { SuperiorHuntersDefenseHook } from '@/combat/stateEngine/superiorHuntersDefense.ts';
import { RetaliationOfferHook } from '../stateEngine/hooks/RetaliationOfferHook.ts';
import { DamageResistanceHook } from '../stateEngine/hooks/DamageResistanceHook.ts';
import { registerPassiveClassHooks, registerPassiveFightingStyleHooks } from '../stateEngine/passiveClassHooks.ts';
import type { SpeedModifierHook } from '../stateEngine/hooks/SpeedModifierHook.ts';
import type { ActionUnlockHook } from '../stateEngine/hooks/ActionUnlockHook.ts';
import { findSpell } from '../../routes/spells.ts';
import { applyEffects, advanceClock } from '../../effects.ts';
import { endSession } from '../../session.ts';
import { findOpenAdjacent } from '../ai/executor.ts';
import { runEnemyAI, runPlayerTactics } from './ai.ts';
import { gmRunsCreature, offerGmTurn } from '../../coGm/creatureTurn.ts';
import { pickUpPlantedShield } from './shields.ts';
import { enforceActionLocks, restrictionsFor, effectiveSpeedFor, revealHidden, clearCondition } from './statusEffects.ts';
import { leaveWerewolf, werewolfHpCheck } from './werewolf.ts';
import { runFeralTurn } from './feralTurn.ts';
import { endTethersAtTurnEnd } from './tether.ts';
import { endBondsApart } from '@/combat/runtime/bond.ts';
import { endSummonsOfDead } from '@/combat/runtime/summons.ts';
import { breakConcentration, isConcentratingOn } from './concentration.ts';
import { applyDamageToCreature, bumpScore } from './damage.ts';
import { initiativeFeatures } from './resources.ts';
import { registerNightSpirit } from '@/combat/runtime/nightSpirit.ts';
import { EnergyRedirectionHook } from '@/combat/stateEngine/hooks/EnergyRedirectionHook.ts';
import { HolyNimbusHook } from '@/combat/stateEngine/hooks/HolyNimbusHook.ts';
import { registerLegendary } from '../legendary.ts';
import { markPlayerDead, runDeathSave } from './deathSaves.ts';
import { recomputeLightSources } from './environment.ts';
import { tickBurningObjects } from './objects.ts';
import { autoStandUp } from './prone.ts';
import { autoEscape } from './escape.ts';
import { resetCommands, summonOf } from './summons.ts';
import { triggerHazardsAtTurnEnd, triggerHazardsAtTurnStart } from './hazards.ts';
import { clearBattlefield } from '../battlefield.ts';
import { delay, emitResources } from './shared.ts';
import { getPartyGroups, postChat } from '../../partyGroups.ts';
import { reappear } from '@/combat/runtime/vanish.ts';
import { chargeFightEndResolve } from '@/combat/stateEngine/hooks/ResolveHook.ts';

/**
 * Refills the incoming actor's action economy and fires `beforeTurn`. Shared by the combat-start
 * path and every turn advance, so the very first actor of a fight gets the same treatment as
 * everyone after them.
 */
async function runTurnStart(cid: string, encounter: Encounter): Promise<void> {
  const actor = encounter.currentActor;
  if (!actor) return;
  // Whoever just moved last turn (a creature especially — its AI walk doesn't go through token:move)
  // may have closed the chain on a bystander, or on another fight.
  void resolveFightChains(cid);
  actor.refillResources();
  resetCommands(cid, actor.id);
  emitResources(cid, actor);
  // Incapacitated-family conditions take the refilled budget straight back (Sleep, Hold Person).
  await enforceActionLocks(cid, actor.id);
  // A grappler knocked out, Incapacitated or separated since the last turn has let go.
  await endBrokenGrapples(cid, encounter);
  if (actor.isPlayer) {
    // A turn for their Average Damage per Round — not one spent down on death saves.
    if (!actor.isDown()) bumpScore(cid, actor.id, 'turnsTaken', 1);
    const char = await getCharacter(cid, actor.id);
    // An AI-run party member stands up by itself (a human chooses, with the Stand up button).
    if (char?.aiControlled && !connected.has(actor.name)) { await autoStandUp(cid, actor, speedFt(char)); await autoEscape(cid, actor); }
    if (char) {
      // Every class and subclass feature they have, at its own class's level (a Fighter 4 / Rogue 1 rolls 1d6 Sneak Attack).
      registerPassiveClassHooks(getStateEngine(cid), actor.id, char);
      registerPassiveFightingStyleHooks(getStateEngine(cid), actor.id, char);
    }
  }
  if (!actor.isPlayer && actor.creature) { await autoStandUp(cid, actor, actor.creature.speed); await autoEscape(cid, actor); }
  await getStateEngine(cid).trigger('beforeTurn', {
    participantId: actor.id,
    participantName: actor.name,
    isPlayer: actor.isPlayer,
    round: encounter.currentRound?.number ?? 1,
  });
  await triggerHazardsAtTurnStart(cid, actor); // starting a turn in webs (Web) is a save
  await recomputeLightSources(cid, fightDungeon(cid, encounter));
}

/**
 * Starts the fight once every expected participant has rolled initiative. Previously this guard
 * plus beginCombat/emitTurn was copy-pasted into both the initiative paths (addToTurnOrder's
 * callback and the combat:initiative:roll handler); they now share this one function so the
 * beforeCombat stage cannot fire on one path and not the other.
 */
/** Ids of everyone in the fight — the scope for fight-wide hook stages, so one fight's rounds never tick another's hooks. */
export function fightScope(encounter: Encounter): Set<string> {
  return new Set(encounter.teams.flatMap(t => t.participants.map(p => p.id)));
}

export function tryBeginCombat(cid: string, encounter: Encounter): void {
  const expected = encounter.expectedParticipantCount;
  if (encounter.ended || expected <= 0 || encounter.turnOrder.length < expected || encounter.currentRound || !encounter.enemiesReady) return;
  if (encounter.alertPauseState === 'none') { void beginAlertPause(cid, encounter); return; }
  if (encounter.alertPauseState === 'active') return;

  encounter.beginCombat();
  void (async () => {
    await getStateEngine(cid).trigger('beforeCombat', { round: encounter.currentRound?.number ?? 1 }, fightScope(encounter));
    if (encounter.ended) return;
    await runTurnStart(cid, encounter);
    if (encounter.ended) return;
    emitTurn(cid, encounter);
  })();
}

/** The combat:turn payload for `actor` — shared by the live turn broadcast and the rejoin replay. */
export function turnPayload(cid: string, actor: Participant) {
  // Wardaway's halved speed (multiplier) / Longstrider's +10ft (bonusFt) — the client applies
  // both to its own known base speed rather than the server tracking base speed itself
  // (players/creatures store it differently): bonuses sum first, then the multiplier applies to
  // that total, so a halved-and-lengthened stride still halves the boosted number. Multiple
  // stacked modifiers of the same kind combine the same way (multiply / sum).
  const speedHooks = (getStateEngine(cid).getHooksOwnedBy(actor.id, 'speedModifier') as SpeedModifierHook[])
    .filter(m => !getStateEngine(cid).hasHookOwnedBy(actor.id, 'unhindered') || (m.multiplier >= 1 && m.bonusFt >= 0)); // Freedom of Movement
  const speedMultiplier = speedHooks.reduce((mult, h) => mult * h.multiplier, 1);
  const speedBonusFt = speedHooks.reduce((sum, h) => sum + h.bonusFt, 0);
  const speedCapFt = Math.min(...speedHooks.map(h => h.capFt ?? Infinity));
  // Extra HUD actions unlocked this turn (Expeditious Retreat's Dash-as-Bonus-Action, Jump) —
  // CombatDock's ACTION_UNLOCKS table turns each string into a button. Generic on purpose: a
  // future feat adds an `action` string and a table entry, nothing here changes.
  const buffs = (getStateEngine(cid).getHooksOwnedBy(actor.id, 'actionUnlock') as ActionUnlockHook[]).map(h => h.action);
  return {
    actorId: actor.id,
    actorName: actor.name,
    ...(speedMultiplier !== 1 ? { speedMultiplier } : {}),
    ...(speedBonusFt !== 0 ? { speedBonusFt } : {}),
    ...(Number.isFinite(speedCapFt) ? { speedCapFt } : {}),
    ...(buffs.length ? { buffs } : {}),
  };
}

export function emitTurn(cid: string, encounter: Encounter) {
  if (encounter.ended) return;

  if (encounter.allPlayersDown()) {
    endCombatDefeated(cid, encounter);
    return;
  }

  const actor = encounter.currentActor;
  if (!actor) return;
  // A commanded summon (Unseen Servant) takes no turn of its own — it moves when its owner says so.
  if (actor.summon?.commanded) { setTimeout(() => advanceTurn(cid, encounter), 0); return; }
  console.log(`[turn] emitTurn: actor=${actor.name} idx=${encounter.turnOrder.indexOf(actor)} order=[${encounter.turnOrder.map(p => p.name).join(',')}]`);
  toFight(encounter).emit('combat:turn', turnPayload(cid, actor));

  // A co-GM game's creatures are the GM's to run (coGm/creatureTurn.ts), unless the VDM is tagged in.
  if (gmRunsCreature(cid, actor)) {
    void offerGmTurn(cid, encounter, actor).catch(err => {
      logError('lifecycle:gmTurn', err);
      if (!encounter.ended && encounter.currentActor === actor) advanceTurn(cid, encounter);
    });
    return;
  }
  if (!actor.isPlayer) {
    // A throw here used to leave the fight frozen on this creature with nothing logged: log it, then pass the turn.
    setTimeout(() => void runEnemyAI(cid, actor).catch(err => {
      console.error(`[ai] ${actor.name}'s turn threw — passing it`, err);
      if (!encounter.ended && encounter.currentActor === actor) advanceTurn(cid, encounter);
    }), 800);
  } else if (actor.isDown()) {
    setTimeout(() => void runDeathSave(cid, actor), 800);
  } else {
    void (async () => {
      // Nothing left to do on this turn (Sleep'd, paralysed, ...): pass it rather than wait on a client that can't act.
      const r = await restrictionsFor(cid, actor.id);
      if (r.noActions && await effectiveSpeedFor(cid, actor.id, 30) === 0) { setTimeout(() => advanceTurn(cid, encounter), 800); return; }
      // Cursed Blood below half HP: the curse plays this turn (after any change its turn-start regeneration queued).
      await werewolfHpCheck(cid, actor.id);
      const char = await getCharacter(cid, actor.id);
      if (char?.werewolf?.forced) {
        actor.feral = true;
        toFight(encounter).emit('combat:werewolf', { targetId: actor.id, targetName: actor.name, active: true, feral: true });
        setTimeout(() => void runFeralTurn(cid, actor).finally(() => { actor.feral = false; }).catch(err => {
          console.error(`[werewolf] ${actor.name}'s feral turn threw — passing it`, err);
          if (!encounter.ended && encounter.currentActor === actor) advanceTurn(cid, encounter);
        }), 800);
        return;
      }
      if (char?.aiControlled && !connected.has(actor.name)) setTimeout(() => void runPlayerTactics(cid, actor), 800);
    })();
  }
}

/** Drops any Dungeon.hazardCells (Difficult Terrain) whose expiresOnRound has passed — called every time a new round starts (see advanceTurn). */
export function pruneExpiredHazardCells(cid: string, encounter: Encounter, round: number): void {
  const dungeon = fightDungeon(cid, encounter);
  if (!dungeon?.hazardCells?.length) return;
  // Only this fight's hazards — another fight's round numbers mean nothing to them.
  const kept = dungeon.hazardCells.filter(h => h.expiresOnRound === undefined || (h.fightId !== undefined && h.fightId !== encounter.id) || h.expiresOnRound > round);
  if (kept.length === dungeon.hazardCells.length) return;
  dungeon.hazardCells = kept;
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

export async function evaluateNemesisAfterCombat(cid: string, encounter: Encounter): Promise<void> {
  try {
    // Captured synchronously, before any await — endCombat() calls encounter.teardown()
    // right after this function's first await suspends it, which wipes encounter.teams.
    const enemyParticipants = encounter.enemies.filter(p => p.creature);
    const roster = enemyParticipants.map(p => p.creature!.toStatBlock());
    if (!roster.length) return;
    const statusLines = enemyParticipants.map(p =>
      `${p.name}: ${p.creature!.isDead() ? 'dead' : `${p.creature!.currentHp}/${p.creature!.hp} HP, alive`}`
    );

    const startedAt = encounter.startedAt;
    // Dungeon crawls are self-contained, one or two sessions — no later arc for a recurring enemy to return in.
    if ((await getWorldMeta(cid))?.type === 'dungeon-crawl') return;
    const fullLog = await readChatLog(cid);
    const transcript = fullLog.filter(m => m.timestamp >= startedAt);
    if (!transcript.length) return;

    const config = await getConfig();
    if (!hasFeatureProvider(config, 'nemesisGeneration')) return;
    const adapter = getFeatureProvider(config, 'nemesisGeneration');

    const [nemeses, characters] = await Promise.all([readNemeses(cid), listCharacters(cid)]);

    const { candidates } = await evaluateNemesisCandidates(transcript, roster, statusLines, nemeses, characters.map(c => c.name), adapter);
    if (!candidates.length) return;

    // Applied one at a time (not batched) — each does a read-modify-write of the
    // shared nemeses.json, and concurrent candidates would clobber each other's writes.
    for (const c of candidates) {
      const baseline = roster.find(e => e.name.toLowerCase() === c.name.toLowerCase());
      await applyEffects(cid, [{
        type: 'nemesis_create',
        boundTo: c.boundTo,
        name: c.name,
        detail: c.detail,
        ...(baseline ? { statBlock: baseline } : {}),
      }], 'all');
    }
  } catch (err) {
    logError('index:evaluateNemesisAfterCombat', err);
  }
}

export async function endCombat(cid: string, encounter: Encounter): Promise<void> {
  // Whoever vanished comes back to the map — the fight that held them is over.
  for (const p of encounter.turnOrder) if (p.vanished) await reappear(cid, p.id);
  encounter.ended = true;
  const scope = fightScope(encounter);
  // Awaited before teardown so afterCombat hooks still see a live encounter.
  const engine = getStateEngine(cid);
  // The round the fight ended in never reached its end-of-round tick, so count it here.
  if (encounter.currentRound) await advanceClock(cid, 6);
  await engine.trigger('afterCombat', { round: encounter.currentRound?.number ?? 0 }, scope);

  void evaluateNemesisAfterCombat(cid, encounter);
  for (const p of encounter.players) void revealHidden(cid, p.id); // a Hide doesn't outlast the fight
  for (const p of encounter.players) if (p.isPlayer) await pickUpPlantedShield(cid, p.id, p.name); // nor a planted shield

  // One process: every kill/damage tallied during the fight lands on each character sheet
  // in a single read-modify-write, rather than a write per hit. The client's Scores tab is
  // fed from that same character record, so it stays stale until this write actually lands —
  // tell each owner to refetch once it has (see damage.ts's matching xp push).
  void Promise.all([...encounter.scores].map(([charId, s]) =>
    updateCharacter(cid, charId, c => ({
      ...c,
      enemiesKilled: (c.enemiesKilled ?? 0) + s.enemiesKilled,
      damageDealt: (c.damageDealt ?? 0) + s.damageDealt,
      damageReceived: (c.damageReceived ?? 0) + s.damageReceived,
      // Average Damage per Round counts only fights since turns were counted — older damage has no turns to divide by.
      turnsTaken: (c.turnsTaken ?? 0) + s.turnsTaken,
      turnDamage: (c.turnDamage ?? 0) + s.damageDealt,
    }))
  )).then(() => {
    for (const [charId] of encounter.scores) {
      const sid = playerSocketIds.get(charId);
      if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
    }
  });

  // Death saves are a per-fight concern — clear them for every player regardless of whether
  // they were ever downed this fight, so a stale count can't carry into the next one.
  void Promise.all(
    encounter.players.filter(p => p.isPlayer).map(p =>
      updateCharacter(cid, p.id, c => ({ ...c, deathSaves: { successes: 0, failures: 0, stable: false } }))
    )
  ).then(() => {
    for (const p of encounter.players) {
      if (!p.isPlayer) continue;
      const sid = playerSocketIds.get(p.id);
      if (sid) io.to(sid).emit('character:reward:update', { characterId: p.id });
    }
  });

  // Offline-AI-spawned party members (see rollPlayerInitiatives) only existed for this fight —
  // any player-participant whose name isn't currently connected was necessarily one of them,
  // since only connected names get added the normal way. Drop their token before teardown.
  const positions = fightDungeon(cid, encounter)?.positions;
  if (positions) {
    for (const p of encounter.players) {
      if (p.isPlayer && !connected.has(p.name)) delete positions[p.name];
    }
    // Recruited allies step back out of sight with the fight over — only summons keep a token while exploring.
    for (const p of encounter.players) if (!p.isPlayer && p.ownerId && !p.summon) delete positions[p.id];
  }

  // Wet dries with the fight: its round timer has no rounds to run against after it.
  for (const p of encounter.players) if (p.isPlayer) await clearCondition(cid, p.id, 'Wet');
  // Cursed Blood's werewolf form is combat only (for now): back to their own shape with the fight.
  for (const p of encounter.players) if (p.isPlayer) await leaveWerewolf(cid, p.id);

  // A creature's Concentrating (an ally's, an enemy's) lives on the fight's own copy of it and ends with the fight —
  // its icon goes too. A character's outlasts the fight (concentration.ts), so the client keeps those.
  const audience = toFight(encounter, cid);
  for (const p of [...encounter.turnOrder, ...encounter.players]) {
    if (p.creature?.conditions?.some(c => c.name === 'Concentrating')) audience.emit('combat:concentration', { targetId: p.id, targetName: p.name, spellName: null });
  }

  // A character's concentration outlasts the fight (concentration.ts), so the spell's hooks on characters stay with it:
  // Blade Ward cast in one fight wards the next (Castle Black 2026-10-19: the icon stayed, its -1d4 didn't). Not their
  // round timers — rounds don't run between fights; the world clock ends the spell (expireConcentration).
  const held = new Map<string, string[]>();
  for (const c of await listCharacters(cid)) {
    const link = c.conditions?.find(x => x.name === 'Concentrating')?.concentration;
    for (const t of link?.targetIds ?? []) held.set(t, [...held.get(t) ?? [], link!.spellName]);
  }

  // The campaign's hook registry is shared by every fight (and exploration) — drop only this
  // fight's combatants' hooks, never the whole engine, or ending one fight would strip another's.
  // A spell on the world clock (gameTime: Mage Armor's 8 hours) outlasts the fight too — its own expiry ends it. Dropped
  // here, Mage Armor fell off at the end of every fight (Night of the Risen 2026-10-31: AC 17 to 13).
  for (const id of scope) {
    const timed = engine.getHooksOwnedBy(id, 'gameTimeExpiry').map(h => h.source);
    const kept = [...new Set([...held.get(id) ?? [], ...timed])].flatMap(spell => engine.hooksFrom(id, spell)).filter(h => !(h instanceof RoundExpiryHook));
    engine.unregisterByOwner(id);
    for (const h of kept) engine.register(h);
    delete pendingWeaponBonuses.get(cid)?.[id];
    clearBattlefield(cid, id); // a surviving boss's readied area leaves the map with the fight
  }
  encounter.teardown();
  unregisterFight(cid, encounter);
  void clearEncounter(cid, encounter);
}

function makePermadead(cid: string, charId: string, name: string): void {
  void updateCharacter(cid, charId, c => ({ ...c, currentHp: 0, deathState: 'permadead' }));
  io.to(campaignRoom(cid)).emit('combat:player:dead', { characterId: charId, characterName: name, permanent: true });
  void endSummonsOfDead(cid, charId);
}

/** At a round's turn: every standing player is out of every standing enemy's room and line of sight — the party got
 * away. Never without a map to say so (an overworld fight ends some other way). */
export function partyFled(cid: string, encounter: Encounter): boolean {
  const dungeon = fightDungeon(cid, encounter);
  const standing = encounter.players.filter(p => p.isPlayer && !p.isDown());
  const foes = encounter.enemies.filter(e => !e.isDead());
  if (!dungeon?.cells || !standing.length || !foes.length) return false;
  const roomOf = (id: string) => { const c = cellOfId(cid, id); return c && roomAt(dungeon, c.gx, c.gy)?.id; };
  return standing.every(p => {
    if (p.vanished?.refuge) return true; // hidden away by choice (Rope Trick) — banished isn't away
    const room = roomOf(p.id);
    return foes.every(e => (!room || room !== roomOf(e.id)) && !canSee(cid, e.id, p.id));
  });
}

/** The party fled (partyFled): the fight ends with its enemies still standing where they are — no XP, no win. */
export function endCombatFled(cid: string, encounter: Encounter): void {
  const fighters = encounter.players.filter(p => p.isPlayer);
  const audience = toFight(encounter);
  void postChat(cid, { text: 'The party gets away. The fight is over, for now.', senderName: 'System', timestamp: Date.now() }, fighters.map(p => p.name));
  console.log(`[combat] party fled — ${fighters.map(p => p.name).join(', ')}`);
  void chargeFightEndResolve(cid, encounter, 'fled').catch(err => logError('resolve:fled', err));
  void endCombat(cid, encounter);
  audience.emit('combat:state', false);
}

// Guards endCombatDefeated against firing twice for the same wipe — `ended` can't serve that
// purpose here since this also fires with no active combat (an exploration death).
const defeatedFights = new Set<string>();

/** A fight's players all went down. Their fight ends; the session only ends if that was everyone
 * (no other group still standing somewhere else). */
export function endCombatDefeated(cid: string, encounter?: Encounter): void {
  const key = encounter?.id ?? cid;
  if (defeatedFights.has(key)) return;
  defeatedFights.add(key);
  if (encounter) encounter.ended = true;
  const audience = encounter ? toFight(encounter) : io.to(campaignRoom(cid));
  // The session only ends when that was everyone (no other group still standing somewhere else).
  const online = (campaignPlayers.get(cid) ?? []).filter(name => connected.has(name));
  const wholeParty = !encounter || online.every(name => encounter.findParticipant(name));
  // Any wipe — one split group or the whole party — is permanent for everyone in it: no death saves
  // left to roll, no Revivify, back to the lobby (CLAUDE-README "Character death").
  const fighters = new Set<string>();
  if (encounter) {
    for (const p of encounter.players) {
      if (!p.isPlayer) continue;
      fighters.add(p.name);
      if (!p.isDead()) void markPlayerDead(cid, p, p.id, undefined, true);
      else makePermadead(cid, p.id, p.name); // already dead — no second "has perished"
    }
  }
  // The rest of the fallen group: members who died in an earlier fight (and so sat this one out)
  // have nobody left to revive them. No fight = a wipe outside combat (a trap): everyone who's left.
  void Promise.all([getPartyGroups(cid), listCharacters(cid, { includeDead: true })]).then(([groups, chars]) => {
    const tracks = new Set([...fighters].map(n => trackOf(groups, n)));
    for (const c of chars) {
      if (fighters.has(c.name) || c.deathState === 'permadead') continue;
      if (!encounter || (c.deathState === 'dead' && tracks.has(trackOf(groups, c.name)))) makePermadead(cid, c.id, c.name);
    }
  });
  audience.emit('combat:defeat');
  if (wholeParty) void emitFailedEnding(cid).catch(err => logError('combat:failedEnding', err));
  setTimeout(() => {
    if (encounter) void endCombat(cid, encounter);
    audience.emit('combat:state', false);
    if (wholeParty) endSession(cid);
    defeatedFights.delete(key);
  }, 8000);
}

/** A dungeon crawl's whole party fell: its story ends unfinished. Everyone gets the Congrats screen's failure face
 * behind the defeat screen — sent now, while the fallen are still dead and not yet buried, so the scores can list them.
 * Kept as a failed ending: the crawl is finished, and its Hall of Fame shows only how the threads were left. */
async function emitFailedEnding(cid: string): Promise<void> {
  if ((await getWorldMeta(cid))?.type !== 'dungeon-crawl') return;
  const dungeon = dungeonsIn(cid).find(d => d.questlines?.length) ?? dungeonsIn(cid)[0];
  if (!dungeon) return;
  const ending = {
    dungeonName: dungeon.name,
    ...(dungeon.theme ? { theme: dungeon.theme } : {}),
    questlines: (dungeon.questlines ?? []).map(t => ({ name: t.name, outcome: t.outcome ?? '' })),
    failed: true as const,
  };
  io.to(campaignRoom(cid)).emit('game:complete', ending);
  await writeEnding(cid, { ...ending, epilogue: '', endedAt: new Date().toISOString() });
}

/**
 * A weapon bonus armed by a spell (Divine/Thunderous Smite, Hail of Thorns, Ensnaring Strike) that never landed is gone when its owner's
 * turn ends — and so is the concentration it was holding, since the spell had nothing to act on.
 */
async function dropArmedBonus(cid: string, outgoing: Participant): Promise<void> {
  const bonuses = pendingWeaponBonuses.get(cid);
  const pending = bonuses?.[outgoing.id];
  if (!bonuses || !pending) return;
  delete bonuses[outgoing.id];
  const fight = fightOf(cid, outgoing.id);
  if (fight) toFight(fight).emit('combat:effect:aura:end', { casterId: outgoing.id, casterName: outgoing.name });
  const spell = findSpell(pending.spellName);
  if (spell && requiresConcentration(spell) && await isConcentratingOn(cid, outgoing.id, pending.spellName)) await breakConcentration(cid, outgoing.id);
}

// Advancing a turn is asynchronous now that hook stages are awaited, which opens a window the old
// synchronous version did not have: a second advanceTurn arriving mid-flight (a client's
// combat:turn:end racing the enemy AI's own end-of-turn call) would fire afterTurn twice for the
// same actor and skip a participant. One advance in flight per fight (encounter.advancing).
export function advanceTurn(cid: string, encounter: Encounter) {
  if (encounter.ended || !encounter.turnOrder.length) return;
  // Frozen for a boss finale: the turn moves on once it closes.
  if (encounter.cinematic) { encounter.cinematic.advancePending = true; return; }
  if (encounter.advancing) {
    console.log('[turn] advanceTurn ignored — an advance is already in flight');
    return;
  }
  encounter.advancing = true;

  void (async () => {
    try {
      const engine = getStateEngine(cid);
      const round = encounter.currentRound?.number ?? 1;

      const outgoing = encounter.currentActor;
      if (outgoing) {
        await engine.trigger('afterTurn', {
          participantId: outgoing.id, participantName: outgoing.name, isPlayer: outgoing.isPlayer, round,
        });
        // Hook chains are awaited, so combat may have ended (or been merged away) while suspended —
        // same re-guard the delay()-based paths in runEnemyAI already use.
        if (encounter.ended) return;
        // A tether (Compelled Duel) ends if its caster finishes the turn too far from the creature.
        await endTethersAtTurnEnd(cid, outgoing.id);
        await endBondsApart(cid); // and a bond (Warding Bond) if the pair ended up too far apart
        await dropArmedBonus(cid, outgoing);
        // Ending a turn on damaging ground (Create Bonfire) means a save against it.
        await triggerHazardsAtTurnEnd(cid, outgoing);
        if (encounter.ended) return;
      }

      // If afterTurn killed the outgoing actor (a DoT ticking on their own turn), applyDamageTo*
      // already spliced them out of turnOrder — which, per removeFromTurnOrder, leaves _turnIndex
      // pointing at whoever shifted into their old slot (the correct next actor). Advancing again
      // here would double-increment and skip that participant entirely.
      const outgoingGone = !!outgoing && !encounter.turnOrder.some(p => p.id === outgoing.id);
      const before = encounter.currentActor?.name ?? '?';
      const { roundStarted } = outgoingGone ? { roundStarted: false } : encounter.advanceTurn();
      const after = encounter.currentActor?.name ?? '?';
      console.log(`[turn] advanceTurn: ${before} → ${after} (order=[${encounter.turnOrder.map(p => p.name).join(',')}])`);

      if (roundStarted) {
        // Every round is 6 in-world seconds, counted as it ends.
        await advanceClock(cid, 6);
        const scope = fightScope(encounter);
        await engine.trigger('afterRound', { round }, scope);
        await engine.trigger('beforeRound', { round: encounter.currentRound?.number ?? round + 1 }, scope);
        if (encounter.ended) return;
        if (partyFled(cid, encounter)) { endCombatFled(cid, encounter); return; }
        pruneExpiredHazardCells(cid, encounter, encounter.currentRound?.number ?? round + 1);
        await tickBurningObjects(cid, fightDungeon(cid, encounter), encounter.players[0]?.id ?? '');
      }

      // beforeTurn hooks can damage the incoming actor (a lingering acid/poison effect ticking at
      // the start of its turn). A creature killed here is spliced out of the turn order by
      // applyDamageToCreature, which leaves currentActor pointing at the next live participant —
      // so emitTurn below still lands correctly without needing to re-advance.
      await runTurnStart(cid, encounter);
      if (encounter.ended) return;

      emitTurn(cid, encounter);
      // A hero who's vanished (Banishment) has no turn here; a creature's AI already skips one with no place on the map.
      const gone = encounter.currentActor;
      if (gone?.isPlayer && gone.vanished) {
        void postChat(cid, { text: `${gone.name} is gone to the ${gone.vanished.plane} — no turn.`, senderName: 'System', timestamp: Date.now() }, [gone.id]);
        setTimeout(() => advanceTurn(cid, encounter), 400);
      }
      void saveEncounter(cid, encounter);
    } finally {
      encounter.advancing = false;
    }
  })();
}

/**
 * Registers a ReactionOfferHook for each reaction-cast spell this character knows, so the offer
 * exists before anything attacks them. Spells are stored on the character as bare names, so they
 * are resolved against the compendium here.
 */
/** Registers a participant's innate damage-type modifiers as endOfCombat DamageResistanceHooks. */
function registerStaticDamageModifiers(
  cid: string,
  ownerId: string,
  mods: { damageResistances?: string[]; damageVulnerabilities?: string[]; damageImmunities?: string[] },
): void {
  const engine = getStateEngine(cid);
  const entries: [string[] | undefined, 'resistance' | 'vulnerability' | 'immunity'][] = [
    [mods.damageResistances, 'resistance'],
    [mods.damageVulnerabilities, 'vulnerability'],
    [mods.damageImmunities, 'immunity'],
  ];
  for (const [types, mode] of entries) {
    for (const damageType of types ?? []) {
      // Deterministic id, same reasoning as registerReactionOffers — combat can be (re)entered
      // from more than one path, and re-registering must replace rather than duplicate.
      const id = `innate-resist:${ownerId}:${damageType}:${mode}`;
      engine.register(new DamageResistanceHook({ id, ownerId, source: `innate:${damageType}`, kind: 'damageResistance', damageType, mode }));
    }
  }
}

export function registerReactionOffers(cid: string, char: Character): void {
  const engine = getStateEngine(cid);
  const triggers = (char.spells ?? []).map(n => findSpell(n)?.combat?.reactionTrigger?.on);
  // One broker per kind per player — not one hook per spell — so multiple eligible reaction
  // spells surface together as a single combined offer instead of one prompt after another.
  // Deterministic ids so the two paths that roll player initiative (dungeon entry and the
  // combat_init effect) cannot register the same broker twice.
  // The hit broker also carries Silvery Barbs when the owner is the one hit (one sidebar for Shield and Barbs).
  // Cutting Words (College of Lore) answers an enemy's hit on the bard or anyone they can see — both hit brokers.
  const cuttingWords = hasFeature(char, 'Cutting Words');
  if (triggers.includes('beingHit') || triggers.includes('d20Success') || cuttingWords) {
    engine.register(new ReactionOfferHook({ id: `reaction-broker:defend:${char.id}`, ownerId: char.id, source: 'Reaction (defend)' }));
  }
  // Deflect Attacks (Monk 3): cut an attack's damage before it lands.
  if (hasFeature(char, 'Deflect Attacks')) engine.register(new DeflectAttacksHook({ id: `reaction-broker:deflect:${char.id}`, ownerId: char.id, source: 'Reaction (deflect)' }));
  // Uncanny Dodge (Rogue 5): halve an attack's damage.
  if (hasFeature(char, 'Uncanny Dodge')) engine.register(new UncannyDodgeHook({ id: `reaction-broker:uncanny:${char.id}`, ownerId: char.id, source: 'Reaction (uncanny dodge)' }));
  // Superior Hunter's Defense (Hunter 15): Resistance to a damage type for the rest of the turn.
  if (hasFeature(char, "Superior Hunter's Defense")) engine.register(new SuperiorHuntersDefenseHook({ id: `reaction-broker:hunters-defense:${char.id}`, ownerId: char.id, source: "Reaction (hunter's defense)" }));
  // Retaliation (Berserker 10) rides the same after-damage broker as Hellish Rebuke.
  if (triggers.includes('takingDamage') || hasFeature(char, 'Retaliation')) {
    engine.register(new RetaliationOfferHook({ id: `reaction-broker:retaliate:${char.id}`, ownerId: char.id, source: 'Reaction (retaliate)' }));
  }
  // Silvery Barbs: an enemy's hit or made save (the two stages a d20 test can be answered at in a fight).
  if (triggers.includes('d20Success') || cuttingWords) {
    engine.register(new RerollOfferHook({ id: `reaction-broker:reroll-attack:${char.id}`, ownerId: char.id, source: 'Reaction (reroll)', stage: 'afterAttackRoll' }));
    engine.register(new RerollOfferHook({ id: `reaction-broker:reroll-save:${char.id}`, ownerId: char.id, source: 'Reaction (reroll)', stage: 'afterSave' }));
  }
  // Countercharm (Bard 7): an own side's failed save against Charmed or Frightened — the same after-save broker.
  if (hasFeature(char, 'Countercharm')) engine.register(new RerollOfferHook({ id: `reaction-broker:reroll-save:${char.id}`, ownerId: char.id, source: 'Reaction (reroll)', stage: 'afterSave' }));
}

export function buildPlayerParticipant(cid: string, name: string, char: Character | undefined, surprised: boolean): Participant {
  const initiativeLines = char ? [
    dexLine(char.stats),
    ...(char.initiativeBonus ? [{ label: 'Initiative bonus', value: char.initiativeBonus }] : []),
    ...(hasOriginFeat(char, 'Alert') ? [{ label: 'Alert', value: char.proficiencyBonus ?? 2 }] : []),
    ...wandCoreInitiativeLines(char),
    ...itemInitiativeLines(char),
    ...exhaustionLine(char),
    ...initiativeRollMods(getStateEngine(cid), char.id),
  ] : [];
  if (char) for (const name of ['Invisible', 'Blinded']) trackSightCondition(cid, char.id, name, !!char.conditions?.some(x => x.name === name));
  const maxHp = char ? calcMaxHp(char) : 0;
  const participant = new Participant({
    id: char?.id ?? name,
    name,
    // Remarkable Athlete (Champion 3) and Feral Instinct (Barbarian 7): Advantage on Initiative rolls.
    initiativeRoll: rollInitiative(char ?? {}, initiativeLines, [...(surprised ? [dis('Surprised')] : []), ...(char ? ['Remarkable Athlete', 'Feral Instinct'].filter(f => hasFeature(char, f)).map(f => adv(f)) : [])]),
    isPlayer: true,
    teamId: 'players',
    currentHp: char?.currentHp ?? maxHp,
    maxHp,
    tempHp: char?.tempHp ?? 0,
  });
  if (char) {
    participant.fleetStep = hasFeature(char, 'Fleet Step');
    participant.senses = characterSenses(char); // Feral Senses' Blindsight sees the Invisible (invisibility.ts)
    participant.fortitudeHeal = hasFeature(char, 'Boon of Fortitude') ? Math.max(0, statMod(char.stats.con)) : 0;
    participant.ignoresPhysicalResistance = hasFeature(char, 'Boon of Irresistible Offense');
    participant.hasFate = hasFeature(char, 'Boon of Fate');
    registerReactionOffers(cid, char);
    // Always on, deterministic ids like the brokers above: each reads the wand held at the moment, so a swap mid-fight counts.
    getStateEngine(cid).register(new WandCoreDamageHook({ id: `wand-core:damage:${char.id}`, ownerId: char.id, source: 'Wand core' }));
    getStateEngine(cid).register(new WandCoreDrainHook({ id: `wand-core:drain:${char.id}`, ownerId: char.id, source: 'Wand core' }));
    getStateEngine(cid).register(new RuneDamageHook({ id: `runes:${char.id}`, ownerId: char.id, source: 'Runes' }));
    registerSpellDamageBonuses(getStateEngine(cid), char); // Elemental Affinity, Potent Spellcasting
    if (hasFeature(char, 'Boon of the Night Spirit')) registerNightSpirit(getStateEngine(cid), char.id);
    if (hasFeature(char, 'Holy Nimbus')) getStateEngine(cid).register(new HolyNimbusHook({ id: `holy-nimbus:${char.id}`, ownerId: char.id, source: 'Holy Nimbus (aura)' }));
    if (hasFeature(char, 'Boon of Energy Resistance')) getStateEngine(cid).register(new EnergyRedirectionHook({ id: `energy-redirection:${char.id}`, ownerId: char.id, source: 'Energy Redirection' }));
    if (hasFeature(char, 'Hurl Through Hell')) getStateEngine(cid).register(new HurlThroughHellHook({ id: `hurl-through-hell:${char.id}`, ownerId: char.id, source: 'Hurl Through Hell' }));
    if (hasFeature(char, "Superior Hunter's Prey")) getStateEngine(cid).register(new SuperiorHuntersPreyHook({ id: `superior-prey:${char.id}`, ownerId: char.id, source: "Superior Hunter's Prey" }));
    registerMagicItemHooks(getStateEngine(cid), char.id);
    registerActivePotions(cid, char); // their hooks don't outlive a server restart; the potions themselves do
    getStateEngine(cid).register(new WardHook({ id: `wards:${char.id}`, ownerId: char.id, source: 'Wards' }));
    // Potions are left out: their resistances and immunities are hooks of their own that end with them (runtime/potions.ts).
    const kept = { ...char, activePotions: undefined };
    registerStaticDamageModifiers(cid, char.id, { ...char, damageResistances: characterDamageResistances(kept) });
    // Magic items' condition immunities (rules/magicItemEffects.ts) — attunement can't change mid-fight.
    const immune = itemImmunities(kept) as Condition[];
    if (immune.length) getStateEngine(cid).register(new ConditionImmunityHook({ id: `item-immunity:${char.id}`, ownerId: char.id, source: 'Magic items', kind: 'conditionImmunity', immuneConditions: immune }));
    void initiativeFeatures(cid, char, participant); // "when you roll Initiative": Uncanny Metabolism, Perfect Focus, Persistent Rage, Superior Inspiration
  }
  return participant;
}

/** Thief's Reflexes (Thief 17): a second turn in the first round, at Initiative − 10 (Encounter.advanceTurn). */
function thiefsReflexes(encounter: Encounter, char: Character | undefined, participant: Participant): void {
  if (char && hasFeature(char, "Thief's Reflexes") && (encounter.currentRound?.number ?? 1) === 1) encounter.reflexes.push(participant.id);
}

/** Rolls initiative for `names` and queues them into `encounter` — at combat start, or mid-fight
 * when the chain rule pulls someone in. Skips anyone already in a fight (two moves racing to pull
 * in the same player, or someone who got pulled into another fight first). Returns who was added. */
export function addPlayersToFight(cid: string, encounter: Encounter, chars: Character[], names: string[], baseDelay = 0): Participant[] {
  const team = encounter.team(PLAYERS_TEAM_ID, 'Players');
  // Not already in this fight, and not claimed by a different one (this fight's own pending claims are fine).
  // `chars` is the living party (listCharacters' default), so a dead character never joins a fight.
  const entries = [...new Set(names)].filter(name => chars.some(c => c.name === name) && !encounter.findParticipant(name) && (fightOf(cid, name) ?? encounter) === encounter).map(name => {
    const char = chars.find(c => c.name === name);
    const participant = buildPlayerParticipant(cid, name, char, encounter.surprised);
    team.addParticipant(participant);
    thiefsReflexes(encounter, char, participant);
    return participant;
  });
  encounter.expectedParticipantCount += entries.length;
  addToTurnOrder(cid, encounter, entries, baseDelay);
  return entries;
}

/** Combat start: `names` are the connected players in this fight (the chain rule's pick in a
 * dungeon, the acting group in the open world) — not everyone online. Their allies and their
 * group's AI-controlled offline members come with them; anyone else's stay out. */
export async function rollPlayerInitiatives(cid: string, encounter: Encounter, chars: Character[], names: string[]): Promise<void> {
  const team = encounter.team(PLAYERS_TEAM_ID, 'Players');
  const entries = addPlayersToFight(cid, encounter, chars, names);
  const inFight = new Set(names);

  // Persistent party allies follow their owner — one whose owner is off elsewhere stays out of this fight.
  const allies = (await loadPartyAllies(cid)).filter(sb => !sb.ownerId || chars.some(c => c.id === sb.ownerId && inFight.has(c.name)));
  if (allies.length) {
    const allyEntries = allies.map(sb => {
      const creature = Creature.from(sb);
      const p = new Participant({
        id: creature.id,
        name: creature.name,
        initiativeRoll: rollInitiative(creature, [dexLine(creature.stats), ...initiativeRollMods(getStateEngine(cid), creature.id)]),
        isPlayer: false,
        teamId: PLAYERS_TEAM_ID,
        creature,
        ownerId: sb.ownerId,
        summon: summonOf(sb),
      });
      team.addParticipant(p);
      registerStaticDamageModifiers(cid, creature.id, creature);
      // A recruited ally has no token while exploring: it steps in beside its owner (a summon already has one).
      const map = fightDungeon(cid, encounter);
      const positions = map?.positions;
      const owner = chars.find(c => c.id === sb.ownerId)?.name;
      const anchor = owner ? positions?.[owner] : undefined;
      if (positions && anchor && !positions[creature.id]) {
        const pos = findOpenAdjacent(positions, anchor.gx, anchor.gy, map!.cells);
        positions[creature.id] = pos;
        toDungeonOf(cid, owner!).emit('token:moved', { tokenId: creature.id, gx: pos.gx, gy: pos.gy });
      }
      return p;
    });
    encounter.expectedParticipantCount += allyEntries.length;
    addToTurnOrder(cid, encounter, allyEntries, entries.length * 500);
  }

  // Offline party members who opted into AI control (see the AI tab) spawn in for this fight
  // only, adjacent to someone from their own Party Groups track who's in it (with the party
  // together, that's simply the first fighter) — same "adjacent, or stack if boxed in" rule
  // combat/ai/executor.ts's findOpenAdjacent already gives summons. A member whose track has
  // nobody in the fight, or no token to anchor on, stays out; despawned again in endCombat.
  const groups = await getPartyGroups(cid);
  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  const aiEntries: Participant[] = [];
  for (const char of chars.filter(c => !connected.has(c.name) && c.aiControlled && !fightOf(cid, c.id))) {
    const anchorName = names.find(n => trackOf(groups, n) === trackOf(groups, char.name));
    const anchorPos = anchorName ? positions[anchorName] : undefined;
    if (!anchorPos) continue;
    const pos = findOpenAdjacent(positions, anchorPos.gx, anchorPos.gy, fightDungeon(cid, encounter)?.cells);
    positions[char.name] = pos;
    toDungeonOf(cid, char.name).emit('token:moved', { tokenId: char.name, gx: pos.gx, gy: pos.gy });
    const participant = buildPlayerParticipant(cid, char.name, char, encounter.surprised);
    team.addParticipant(participant);
    thiefsReflexes(encounter, char, participant);
    aiEntries.push(participant);
  }
  if (aiEntries.length) {
    encounter.expectedParticipantCount += aiEntries.length;
    addToTurnOrder(cid, encounter, aiEntries, entries.length * 500);
  }
}

/** Full combat snapshot, for players whose client saw none of this fight happen — pulled in
 * mid-fight by the chain rule, or merged in from another fight. */
export function syncFight(encounter: Encounter, audience = toFight(encounter)): void {
  audience.emit('combat:state', true);
  // Only with a roster to send. An open-world fight is synced the moment it opens (effects.ts),
  // before its enemies have been generated at all — and encounter:ready is what the client's
  // loading screen comes down on, so an empty one here dismissed it seconds before the enemies it
  // was covering for even started generating. The real one follows from
  // generateAndBroadcastEnemies; a reconnect mid-generation is covered by connection.ts's
  // isFightGenerating branch.
  const roster = encounter.enemies.filter(p => p.creature).map(p => p.creature!.toStatBlock());
  if (roster.length) audience.emit('encounter:ready', roster);
  if (!encounter.turnOrder.length) return;
  audience.emit('combat:turn:order', encounter.turnOrder.map(p => p.toTurnOrderEntry()));
  const actor = encounter.currentRound ? encounter.currentActor : undefined;
  // A resync, not a new turn: the actor keeps what they've spent (a kill that sets off morale or a truce lands here mid-turn).
  if (actor) audience.emit('combat:turn', { ...turnPayload(encounter.campaignId, actor), resync: true, ...(actor.movementRemainingFt !== undefined ? { movementRemainingFt: actor.movementRemainingFt } : {}) });
}

function livePositionsOf(cid: string, encounter: Encounter): { gx: number; gy: number }[] {
  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  return encounter.turnOrder
    .filter(p => !p.isDead())
    .map(p => positions[p.isPlayer ? p.name : p.id])
    .filter((pos): pos is { gx: number; gy: number } => !!pos);
}

/** Oldest fight absorbs the newer one — its round count and current actor carry on. */
function mergeFights(cid: string, keep: Encounter, gone: Encounter): void {
  console.log(`[combat] fights merge: ${gone.id} → ${keep.id}`);
  keep.absorb(gone);
  unregisterFight(cid, gone);
  void clearEncounter(cid, gone);
  void saveEncounter(cid, keep);
  syncFight(keep);
  void postChat(cid, { text: 'The fights converge into one battle!', senderName: 'Combat', timestamp: Date.now() }, keep.turnOrder.map(p => p.id));
}

/** The chain rule (dungeon only — the open world has no positions): two fights whose combatants
 * come within COMBAT_CHAIN_RADIUS cells and sight of each other merge; then every connected
 * player outside any fight who is within range and sight of anyone in one (directly, or through
 * someone who just joined) is pulled into it. Runs on every player move and every turn start, so
 * a creature walking up to a bystander catches them too. */
export async function resolveFightChains(cid: string): Promise<void> {
  let chars: Character[] | undefined;
  // Per map: fights in different dungeons can never reach each other. An open-world combat arena
  // isn't a place anyone else is standing in — its grid shares coordinates with every other arena,
  // so chaining there would drag in bystanders who are nowhere near. Open-world fights don't chain.
  for (const dungeon of dungeonsIn(cid)) {
    if (dungeon.arena) continue;
    const here = (fight: Encounter) => fightDungeon(cid, fight)?.id === dungeon.id;

    const byAge = fightsIn(cid).filter(here).sort((a, b) => a.startedAt - b.startedAt);
    for (const [i, keep] of byAge.entries()) {
      for (const other of byAge.slice(i + 1)) {
        if (keep.ended || other.ended) continue;
        const otherCells = Object.fromEntries(livePositionsOf(cid, other).map((pos, k) => [String(k), pos]));
        if (chainClosure(dungeon, livePositionsOf(cid, keep), otherCells, COMBAT_CHAIN_RADIUS).length) mergeFights(cid, keep, other);
      }
    }

    const positions = dungeon.positions ?? {};
    for (const fight of fightsIn(cid).filter(here)) {
      // Only players standing in this dungeon — someone in another dungeon (or out in the world)
      // shares its coordinates but none of its space.
      const candidates = Object.fromEntries(occupantsOf(cid, dungeon.id).flatMap(name => {
        const pos = positions[name];
        return pos && connected.has(name) && !fightOf(cid, name) ? [[name, pos] as const] : [];
      }));
      const names = chainClosure(dungeon, livePositionsOf(cid, fight), candidates, COMBAT_CHAIN_RADIUS);
      if (!names.length) continue;
      chars ??= await listCharacters(cid);
      const added = addPlayersToFight(cid, fight, chars, names);
      syncFight(fight, toSockets(added.map(p => playerSocketIds.get(p.id)).filter((sid): sid is string => !!sid)));
      for (const p of added) {
        void postChat(cid, { text: `${p.name} joins the fight!`, senderName: 'Combat', timestamp: Date.now(), voiceAs: 'combatVoice' }, [p.id]);
      }
    }
  }
}

export function rollEnemyInitiatives(cid: string, encounter: Encounter): void {
  encounter.enemiesReady = true;
  const existing = encounter.turnOrder.length;
  const entries = encounter.enemies.map(p => {
    p.initiativeRoll = rollInitiative(p.creature ?? {}, p.creature ? [dexLine(p.creature.stats)] : []);
    p.initiative = p.initiativeRoll.total;
    if (p.creature) registerStaticDamageModifiers(cid, p.id, p.creature);
    if (p.creature?.isBoss) registerLegendary(cid, p);
    return p;
  });
  addToTurnOrder(cid, encounter, entries, existing * 500);
}

export function addToTurnOrder(cid: string, encounter: Encounter, entries: Participant[], baseDelay = 0): void {
  entries.forEach((entry, i) => {
    setTimeout(() => {
      if (encounter.ended) return;
      encounter.addToTurnOrder(entry);
      toFight(encounter).emit('combat:initiative', entry.toTurnOrderEntry());
      tryBeginCombat(cid, encounter);
      void saveEncounter(cid, encounter);
    }, baseDelay + i * 500);
  });
}

/** Everyone on the players' side who rolled — connected players, AI-controlled party members, and party allies. The Alert swap's possible targets. */
function alertRoster(encounter: Encounter): Participant[] {
  return encounter.players.filter(p => encounter.turnOrder.includes(p));
}

/** Only a connected human can sit in the sidebar and decide — an AI-controlled Alert player never pauses the fight. */
function isConnectedPlayer(p: Participant): boolean {
  return p.isPlayer && connected.has(p.name);
}

function alertPendingNames(encounter: Encounter): string[] {
  return [...encounter.alertPauseIds].map(id => encounter.findParticipant(id)?.name).filter((n): n is string => !!n);
}

/**
 * Origin feat Alert's swap clause, run once when a fight's initiative is all in: holds round 1
 * while every connected Alert player who hasn't swapped decides (client: AlertSwapSidebar). No
 * consent step from the ally — the whole party watches the pause. Each Alert player gets the
 * alertSwapTimeoutSecs house-rule window (unless alertSwapTimerEnabled is off); running out counts as Cancel. State goes 'active'
 * synchronously so the staggered addToTurnOrder callbacks can't start it twice.
 */
async function beginAlertPause(cid: string, encounter: Encounter): Promise<void> {
  encounter.alertPauseState = 'active';
  const roster = alertRoster(encounter);
  const eligible: Participant[] = [];
  // A lone player has nobody to swap with.
  if (roster.length > 1) {
    for (const p of roster) {
      if (p.alertSwapUsed || !isConnectedPlayer(p)) continue;
      const char = await getCharacter(cid, p.id);
      if (char && hasOriginFeat(char, 'Alert')) eligible.push(p);
    }
  }
  const rules = eligible.length ? await getHouseRules(cid) : undefined;
  if (!rules || encounter.ended) {
    encounter.alertPauseState = 'done';
    tryBeginCombat(cid, encounter);
    return;
  }

  // ponytail: timer off + an Alert player who disconnects mid-pause holds round 1 until they rejoin and answer; add a disconnect auto-cancel if that bites.
  const timeoutMs = rules.alertSwapTimerEnabled ? rules.alertSwapTimeoutSecs * 1000 : undefined;
  for (const p of eligible) {
    encounter.alertPauseIds.add(p.id);
    if (timeoutMs) encounter.alertPauseTimers.set(p.id, setTimeout(() => resolveAlertPause(cid, encounter, p.id, null), timeoutMs));
  }
  toFight(encounter).emit('combat:alert:pause', {
    pendingNames: eligible.map(p => p.name),
    roster: alertRoster(encounter).map(p => ({
      id: p.id,
      name: p.name,
      initiative: p.initiative,
      ai: !isConnectedPlayer(p),
      ...(p.creature?.portraitSrc ? { portraitSrc: p.creature.portraitSrc } : {}),
    })),
    ...(timeoutMs ? { expiresInMs: timeoutMs } : {}),
  });
}

/** Relays an Alert player's unconfirmed pick so every other Alert player sees it live. No game effect. */
export function updateAlertSelection(encounter: Encounter, characterId: string, targetId: string | null): void {
  if (encounter.alertPauseIds.has(characterId)) toFight(encounter).emit('combat:alert:preview', { characterId, targetId });
}

/** Confirm (targetId: swap) or Cancel / empty Confirm / timeout (null: no change). Last one out starts round 1. */
export function resolveAlertPause(cid: string, encounter: Encounter, characterId: string, targetId: string | null): void {
  if (!encounter.alertPauseIds.delete(characterId)) return;
  clearTimeout(encounter.alertPauseTimers.get(characterId));
  encounter.alertPauseTimers.delete(characterId);

  const requester = encounter.findParticipant(characterId);
  const target = targetId ? alertRoster(encounter).find(p => p.id === targetId) : undefined;
  if (requester) requester.alertSwapUsed = true;
  if (requester && target && target.id !== requester.id && !encounter.ended) {
    const requesterInit = requester.initiative;
    requester.initiative = target.initiative;
    target.initiative = requesterInit;
    // Neither number is the roller's own roll any more — drop the breakdowns rather than show a tooltip that doesn't add up.
    requester.initiativeRoll = undefined;
    target.initiativeRoll = undefined;
    encounter.addToTurnOrder(requester);
    encounter.addToTurnOrder(target);
    toFight(encounter).emit('combat:initiative', requester.toTurnOrderEntry());
    toFight(encounter).emit('combat:initiative', target.toTurnOrderEntry());
    console.log(`[alert] ${requester.name} swaps Initiative with ${target.name}`);
  }

  toFight(encounter).emit('combat:alert:resolved', { pendingNames: alertPendingNames(encounter) });
  if (encounter.alertPauseIds.size) return;
  encounter.alertPauseState = 'done';
  toFight(encounter).emit('combat:alert:pause:end');
  tryBeginCombat(cid, encounter);
}

