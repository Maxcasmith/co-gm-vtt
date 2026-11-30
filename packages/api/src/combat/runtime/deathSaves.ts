import { getCharacter, listCharacters, updateCharacter } from '../../storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { endSummonsOfDead } from '@/combat/runtime/summons.ts';
import { Participant } from '../../domain/encounter.ts';
import { io, campaignRoom, fightOf, playerSocketIds, getStateEngine, dungeonOf } from '../../state.ts';
import { hasFeature } from 'shared';
import { rollD20, keptDie, withModifiers, exhaustionLine, adv } from '../dice.ts';
import { deathSaveModeSources } from '@/combat/stateEngine/attackModeSources.ts';
import { advanceTurn, endCombatDefeated } from './lifecycle.ts';
import { delay } from './shared.ts';
import { postChat } from '../../partyGroups.ts';
import { recordFact } from '../../dungeon/facts.ts';
import { auraSaveLines } from '@/combat/runtime/auras.ts';
import { runRoll } from '@/combat/runtime/rollPipeline.ts';

export async function runDeathSave(cid: string, actor: Participant): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;

  const participant = encounter.findParticipant(actor.id);
  if (!participant) return;
  const saves = participant.deathSaves;

  // Dead players keep their slot in the turn order (Revivify can still bring them back mid-fight),
  // but have nothing left to roll — a natural 20 here must not raise them.
  if (saves.stable || participant.isDead()) { advanceTurn(cid, encounter); return; }

  // A death save is a saving throw, so Halfling Luck applies.
  const char = (await getCharacter(cid, actor.id)) ?? undefined;
  // Exhaustion's penalty applies (it's a D20 Test); naturals 1 and 20 still read the raw die. Through the roll stages
  // against its DC 10, so a failed one can take a Heroic Inspiration reroll.
  const aura = await auraSaveLines(cid, actor.id); // a paladin standing over them (Aura of Protection)
  // Champion 18 Survivor — Defy Death: Advantage on Death Saving Throws, and an 18 or 19 counts as rolling a 20.
  const defyDeath = !!char && hasFeature(char, 'Survivor');
  const { breakdown } = await runRoll(cid, { rollerId: actor.id, rollerName: actor.name, kind: 'save', label: 'Death save', dcs: [10] },
    () => withModifiers(rollD20([...(defyDeath ? [adv('Defy Death')] : []), ...deathSaveModeSources(getStateEngine(cid), actor.id)], char), [...exhaustionLine(char), ...aura]));
  const roll = keptDie(breakdown);
  const isNat20 = roll >= (defyDeath ? 18 : 20);
  const isNat1 = roll === 1;
  let stable = false;
  let dead = false;

  if (isNat20) {
    participant.currentHp = 1;
    void updateCharacter(cid, actor.id, c => ({ ...c, currentHp: 1 }));
    io.to(campaignRoom(cid)).emit('combat:player:damage', {
      characterId: actor.id,
      characterName: actor.name,
      damage: -1,
      currentHp: 1,
      maxHp: participant.maxHp,
      tempHp: participant.tempHp,
    });
    saves.successes = 3;
    stable = true;
    saves.stable = true;
  } else if (isNat1) {
    saves.failures = Math.min(3, saves.failures + 2);
  } else if (breakdown.total >= 10) {
    saves.successes = Math.min(3, saves.successes + 1);
  } else {
    saves.failures = Math.min(3, saves.failures + 1);
  }

  if (!stable && saves.successes >= 3) { stable = true; saves.stable = true; }
  if (saves.failures >= 3) dead = true;

  const saveData = {
    characterName: actor.name, roll, breakdown, isNatural20: isNat20, isNatural1: isNat1,
    success: !isNat1 && (isNat20 || breakdown.total >= 10), successes: saves.successes, failures: saves.failures, stable, dead,
  };
  const socketId = playerSocketIds.get(actor.id);
  if (socketId) io.to(socketId).emit('combat:death:save', saveData);
  void updateCharacter(cid, actor.id, c => ({ ...c, deathSaves: saves })).then(() => {
    if (socketId) io.to(socketId).emit('character:reward:update', { characterId: actor.id });
  });

  // Only the terminal outcomes below (stabilize/miracle/death) ever reached the journal — the
  // roll-by-roll saves leading up to them (or a plain ongoing failure/success) had no record at
  // all anywhere but the dying player's own private HUD event above.
  if (!(isNat20 || (stable && !isNat20))) {
    const saveMsg = {
      text: `${actor.name} rolls a death save: ${roll}${isNat1 ? ' (natural 1, counts double)' : ''} — ${roll >= 10 ? 'SUCCESS' : 'FAILURE'} (${saves.successes}/3 successes, ${saves.failures}/3 failures).`,
      senderName: 'System', timestamp: Date.now(), breakdown,
    };
    void postChat(cid, saveMsg, [actor.id]);
  }

  if (dead) {
    await markPlayerDead(cid, participant, actor.id);
  } else if (stable && !isNat20) {
    const stableMsg = { text: `${actor.name} has stabilized.`, senderName: 'Combat', timestamp: Date.now() };
    void postChat(cid, stableMsg, [actor.id]);
  } else if (isNat20) {
    const miracleMsg = { text: `${actor.name} surges back to life!`, senderName: 'Combat', timestamp: Date.now() };
    void postChat(cid, miracleMsg, [actor.id]);
  }

  await delay(1500);
  // Re-resolved after the wait — the fight may have ended, or merged into another, meanwhile.
  const now = fightOf(cid, actor.id);
  if (now?.currentActor?.id === actor.id) advanceTurn(cid, now);
}

/**
 * Spare the Dying's "the creature becomes Stable" — sets deathSaves.stable directly instead of
 * rolling, same shape runDeathSave's nat-20/3-successes branches already leave behind. Player-only:
 * creatures have no death-save tracking in this engine (they just die outright at 0 HP), so this
 * silently no-ops for a non-player target, an already-stable one, one that's still standing, or
 * one that's already truly dead (3 failures) — callers that spend something first ask
 * stabilizeBlocker, so a spell is refused before it costs anything.
 */
export function stabilizeBlocker(target: Participant | undefined): string | null {
  if (!target?.isPlayer) return 'Spare the Dying needs a dying creature at 0 Hit Points.';
  if (target.isDead()) return `${target.name} is already dead.`;
  if (!target.isDown()) return `${target.name} isn't at 0 Hit Points.`;
  if (target.deathSaves.stable) return `${target.name} is already stable.`;
  return null;
}

export async function stabilizeParticipant(cid: string, participant: Participant): Promise<void> {
  if (stabilizeBlocker(participant)) return;
  participant.deathSaves.stable = true;
  const socketId = playerSocketIds.get(participant.id);
  if (socketId) {
    io.to(socketId).emit('combat:death:save', {
      characterName: participant.name, roll: 0, isNatural20: false, isNatural1: false,
      success: true, successes: participant.deathSaves.successes, failures: participant.deathSaves.failures,
      stable: true, dead: false,
    });
  }
  void updateCharacter(cid, participant.id, c => ({ ...c, deathSaves: participant.deathSaves })).then(() => {
    if (socketId) io.to(socketId).emit('character:reward:update', { characterId: participant.id });
  });
  const stableMsg = { text: `${participant.name} has stabilized.`, senderName: 'Combat', timestamp: Date.now() };
  void postChat(cid, stableMsg, [participant.id]);
}

/** Display name of whoever dealt a blow to `charId` — a combatant in their fight, else undefined. */
export function combatantName(cid: string, charId: string, sourceId: string | undefined): string | undefined {
  return sourceId ? fightOf(cid, charId)?.findParticipant(sourceId)?.name : undefined;
}

/**
 * Single place a player character is declared dead. Both routes here (failing a third death save,
 * and being hit while already at 0 HP) used to inline these same three emits, which meant an
 * `onKill` hook wired into one would silently miss the other.
 */
export async function markPlayerDead(cid: string, participant: Participant, charId: string, sourceId?: string, permanent = false): Promise<void> {
  participant.deathSaves = { ...participant.deathSaves, failures: 3, stable: false };
  // A killing blow on the downed (not whoever dropped them) is the one the Memorial names.
  const killedBy = combatantName(cid, charId, sourceId);
  const diedAtSecs = await getWorldTimeSecs(cid); // Revivify's minute runs from here
  await updateCharacter(cid, charId, c => ({
    ...c, currentHp: 0, deathState: permanent ? 'permadead' : 'dead',
    death: { ...c.death, ...(killedBy ? { killedBy } : {}), diedAtSecs },
  }));
  io.to(campaignRoom(cid)).emit('combat:player:dead', { characterId: charId, characterName: participant.name, ...(permanent ? { permanent } : {}) });
  await endSummonsOfDead(cid, charId);
  const deadMsg = { text: `${participant.name} has perished.`, senderName: 'Combat', timestamp: Date.now() };
  void postChat(cid, deadMsg, [participant.id]);
  const map = dungeonOf(cid, participant.name);
  if (map) void recordFact(cid, map, { kind: 'player_dead', name: participant.name });
  await getStateEngine(cid).trigger('onKill', {
    participantId: charId, participantName: participant.name, isPlayer: true, sourceId,
  });
}


const DIAMOND = /^diamond$/i;
// Worth 300+ GP — Chromatic Orb's 50 GP "Diamond" (SPELL_MATERIALS) mustn't pass. A DM/AI-given one with no cost set is trusted.
const isRevivifyDiamond = (i: { name: string; quantity: number; cost?: number }) => DIAMOND.test(i.name) && i.quantity > 0 && (i.cost ?? 300) >= 300;

/** Why Revivify can't bring `target` back right now, or null if it can — checked before any slot is spent. */
export async function revivifyBlocker(cid: string, casterId: string, targetId: string): Promise<string | null> {
  const [caster, target] = await Promise.all([getCharacter(cid, casterId), getCharacter(cid, targetId)]);
  if (!caster || !target) return 'No such character.';
  if (target.deathState !== 'dead') return `${target.name} ${target.deathState ? 'is beyond saving.' : 'is not dead.'}`;
  const died = target.death?.diedAtSecs;
  if (died !== undefined && await getWorldTimeSecs(cid) - died > 60) return `${target.name} died more than a minute ago — Revivify can't reach them.`;
  if (!caster.inventory?.some(isRevivifyDiamond)) return 'Revivify needs a Diamond (300 GP), consumed by the spell.';
  return null;
}

/** Revivify: brings a dead (not permadead) character back at 1 HP. Call revivifyBlocker first; its Diamond is the spell's
 * consumed material, burnt by the cast's component gate (trySpendSpellCast). */
export async function reviveCharacter(cid: string, casterId: string, targetId: string, spellName = 'Revivify'): Promise<void> {
  const caster = await getCharacter(cid, casterId);
  const deathSaves = { successes: 0, failures: 0, stable: false };
  const target = await updateCharacter(cid, targetId, ({ deathState: _dead, ...c }) => ({ ...c, currentHp: 1, deathSaves }));
  const participant = fightOf(cid, targetId)?.findParticipant(targetId);
  if (participant) { participant.currentHp = 1; participant.deathSaves = deathSaves; }

  const name = target?.name ?? participant?.name ?? targetId;
  const maxHp = participant?.maxHp ?? target?.maxHp ?? 1;
  io.to(campaignRoom(cid)).emit('combat:player:heal', { characterId: targetId, characterName: name, healAmount: 1, currentHp: 1, maxHp, sourceName: spellName });
  io.to(campaignRoom(cid)).emit('party:revived', { characterName: name });
  const sid = playerSocketIds.get(targetId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: targetId });
  void postChat(cid, { text: `${caster?.name ?? 'Someone'} casts ${spellName} — ${name} gasps back to life!`, senderName: 'Combat', timestamp: Date.now() }, [targetId]);
}

/** Dies outright, outside a fight — a deadly puzzle answered wrong (dungeon/puzzle.ts, the Director's lethal DAMAGE).
 * No death saves: the 2024 rules' instant death. Runs the same wipe check a trap death does (damage.ts). */
export async function killOutsideFight(cid: string, charId: string, killedBy: string): Promise<void> {
  const diedAtSecs = await getWorldTimeSecs(cid);
  const updated = await updateCharacter(cid, charId, c => ({ ...c, currentHp: 0, deathState: 'dead', death: { ...c.death, killedBy, diedAtSecs } }));
  if (!updated) return;
  io.to(campaignRoom(cid)).emit('combat:player:dead', { characterId: charId, characterName: updated.name });
  await endSummonsOfDead(cid, charId);
  void postChat(cid, { text: `${updated.name} has perished.`, senderName: 'System', timestamp: Date.now() }, [charId]);
  const map = dungeonOf(cid, updated.name);
  if (map) await recordFact(cid, map, { kind: 'player_dead', name: updated.name });
  const chars = await listCharacters(cid);
  if (chars.length && chars.every(c => (c.currentHp ?? 0) <= 0)) endCombatDefeated(cid);
}
