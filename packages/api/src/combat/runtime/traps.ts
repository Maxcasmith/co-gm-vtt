import { characterSize, type CreatureType, type SpellSaveResult, type TrapEffect } from 'shared';
import { saveDungeon, listCharacters } from '../../storage.ts';
import { toClientDungeon, broadcastDungeon, roomAt } from '../../dungeon/index.ts';
import { addRoomDetail } from '../../dungeon/narrateEvents.ts';
import { recordFact } from '../../dungeon/facts.ts';
import { Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { logDebug } from '../../logger.ts';
import { fightOf, toFightOf, playerSocketIds, dungeonOf, io, getStateEngine } from '../../state.ts';
import { registerSpellHooks } from '../stateEngine/registerSpellHooks.ts';
import { getWorldTimeSecs } from './environment.ts';
import { calcMaxHp, rollApplicableDamage } from '../dice.ts';
import { applyDamageToCreature, applyDamageToPlayer } from './damage.ts';
import { advanceTurn } from './lifecycle.ts';
import { rollSavingThrow, effectConditions } from './rolls.ts';
import { applyCondition } from './statusEffects.ts';
import { damageAfterSave } from '@/combat/runtime/evasion.ts';
import { postChat } from '../../partyGroups.ts';

// Fallback only for a trap entity saved before manifest-authored traps carried real effect data
// (placer.ts now always populates entity.trap). No damage — guessing a lethal formula for a trap
// whose actual effect was never recorded is worse than under-reacting to it.
const DEFAULT_TRAP_EFFECT: TrapEffect = { effects: [] };

/**
 * The one trap-trigger listener, called from every place a token can step onto a trap's cell:
 * checkDungeonProximity (dungeon exploration and in-combat player movement both flow through
 * player token:move) and the AI movement loop below (enemy steps). Single-use — the trap is
 * removed from the dungeon the instant it springs, matching Snare and the "trap springs" trope.
 */
export async function checkTrapAt(cid: string, gx: number, gy: number, triggerId: string, triggerName: string, isPlayer: boolean): Promise<void> {
  if ((fightOf(cid, triggerId)?.findParticipant(triggerId)?.elevationFt ?? 0) > 0) return; // a flyer passes over it
  const dungeon = dungeonOf(cid, isPlayer ? triggerName : triggerId);
  const entity = dungeon?.entities.find(e => {
    if (e.type !== 'trap' || e.trap?.sprung) return false;
    const radius = e.trap?.radiusFt ?? 0;
    return Math.max(Math.abs(e.x - gx), Math.abs(e.y - gy)) * 5 <= radius;
  });
  if (!dungeon || !entity) return;

  const trapDef = entity.trap ?? DEFAULT_TRAP_EFFECT;

  // A party-placed trap (Snare, Alarm) lasts as long as its spell: past that it is gone, unsprung.
  if (entity.expiresAtSecs !== undefined && await getWorldTimeSecs(cid) >= entity.expiresAtSecs) {
    dungeon.entities = dungeon.entities.filter(e => e.id !== entity.id);
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
    return;
  }

  // Some traps ignore what is too big to be caught by them (Snare: Small, Medium or Large).
  if (trapDef.maxTriggerSize) {
    const sizes = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
    const char = isPlayer ? (await listCharacters(cid)).find(c => c.name === triggerName) : undefined;
    const size = char ? characterSize(char) : (fightOf(cid, triggerId)?.findParticipant(triggerId)?.creature?.size ?? 'Medium');
    if (sizes.indexOf(size) > sizes.indexOf(trapDef.maxTriggerSize)) return;
  }

  // 'seal' traps aren't single-use in the usual sense — the consequence (a door sealed shut, an
  // alarm sounding) outlasts the trigger, so the entity stays in place with its hidden
  // escapeSkill/escapeDC intact for the DM's ground truth to keep reasoning about (see
  // describeDungeonGroundTruth's entityStatus). No save, no damage: just narrate the trigger, plain.
  // A sprung trap stays part of the room's dressing — whoever sprang it saw it, so it isn't re-told on a walk-in. Not
  // an alarm: that one's a secret between the trap and whoever set it.
  const alarm = trapDef.kind !== 'seal' && !trapDef.save && trapDef.effects.length === 0;
  const room = alarm ? undefined : roomAt(dungeon, entity.x, entity.y);
  if (room) addRoomDetail(room, `${entity.name} — already sprung`, true);

  if (trapDef.kind === 'seal') {
    entity.discovered = true;
    // Once: Castle Black test 3's portcullis dropped again on Shifter, stepping up to heave it.
    entity.trap = { ...trapDef, sprung: true };
    // One that drops over a door locks it — keyless, its escape DC the lock's, so it's picked or forced, never keyed.
    const door = trapDef.locksDoorId ? dungeon.entities.find(e => e.id === trapDef.locksDoorId && e.type === 'door') : undefined;
    if (door) {
      door.doorState = 'locked';
      door.lockpickDC = trapDef.escapeDC ?? door.lockpickDC ?? 15;
      void recordFact(cid, dungeon, { kind: 'door_state', doorId: door.id, state: 'locked' });
    }
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
    const msg = { text: `${triggerName} triggers ${entity.name}!${door ? ' The door slams shut and locks.' : ''}`, senderName: 'System', timestamp: Date.now() };
    void postChat(cid, msg, [isPlayer ? triggerName : triggerId]);
    logDebug(`[trap] ${entity.name} (seal) triggered by ${triggerName} at (${gx},${gy})`);
    void recordFact(cid, dungeon, { kind: 'trap_sprung', trapId: entity.id, by: triggerName });
    return;
  }

  // A spell's alert (Alarm) sounds "whenever a creature touches or enters" the area for as long as it lasts, and
  // the caster designates who doesn't set it off — here, the caster's whole side. It is not used up.
  const spellAlert = alarm && !!entity.placedBy;
  if (spellAlert) {
    const onPartySide = isPlayer || fightOf(cid, triggerId)?.findParticipant(triggerId)?.teamId === PLAYERS_TEAM_ID;
    if (onPartySide) return;
  } else {
    dungeon.entities = dungeon.entities.filter(e => e.id !== entity.id);
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }

  // Alert-only trap (Alarm) — no save, no effects, nothing to resolve. Notify just the caster
  // who set it rather than broadcasting a "triggers!" line to the whole table.
  if (alarm) {
    const caster = entity.placedBy ? (await listCharacters(cid)).find(c => c.name === entity.placedBy) : undefined;
    const sid = caster ? playerSocketIds.get(caster.id) : undefined;
    if (sid) {
      io.to(sid).emit('chat:message', { text: `Your ${entity.name} alerts you — ${triggerName} passed through it.`, senderName: 'System', timestamp: Date.now() });
    }
    logDebug(`[trap] ${entity.name} (alert-only) triggered by ${triggerName} at (${gx},${gy}), notified ${entity.placedBy ?? 'nobody (unplaced)'}`);
    return;
  }

  let participant: Participant | undefined;
  let targetId = triggerId;

  if (isPlayer) {
    const char = (await listCharacters(cid)).find(c => c.name === triggerName);
    if (!char) return;
    targetId = char.id;
    participant = fightOf(cid, char.id)?.findParticipant(char.id) ?? new Participant({
      id: char.id, name: char.name, initiative: 0, isPlayer: true,
      currentHp: char.currentHp ?? calcMaxHp(char), maxHp: calcMaxHp(char), tempHp: char.tempHp ?? 0,
    });
  } else {
    participant = fightOf(cid, triggerId)?.findParticipant(triggerId);
    if (!participant) return;
  }

  logDebug(`[trap] ${triggerName} (isPlayer=${isPlayer}) steps on ${entity.name} at (${gx},${gy})`);
  let saved = false;
  let saveRoll: Awaited<ReturnType<typeof rollSavingThrow>> | undefined;
  if (trapDef.save) {
    const result = await rollSavingThrow(cid, targetId, trapDef.save.ability, trapDef.save.dc, effectConditions(trapDef.effects));
    saved = result.saved;
    saveRoll = result;
    console.log(`[trap] ${triggerName} triggers ${entity.name} — save vs DC${trapDef.save.dc}: ${saved ? 'SAVE' : 'FAIL'}`);
    logDebug(`[trap] ${triggerName} triggers ${entity.name} — save vs DC${trapDef.save.dc}: ${saved ? 'SAVE' : 'FAIL'}`);
  }

  const targetType: CreatureType = isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
  const rolledDamage = rollApplicableDamage(trapDef.effects, targetType, 1, 1);
  let damage: number | undefined;
  const left = rolledDamage && (trapDef.save ? await damageAfterSave(cid, targetId, trapDef.save.ability, rolledDamage.total, saved, trapDef.save.halfOnSave) : rolledDamage.total);
  if (rolledDamage && left) {
    damage = left;
    if (isPlayer) await applyDamageToPlayer(cid, participant, damage, { charId: targetId, sourceName: entity.name, damageType: rolledDamage.damageType });
    else await applyDamageToCreature(cid, targetId, damage, { damageType: rolledDamage.damageType });
  }

  const conditionsApplied: string[] = [];
  if (!saved) {
    for (const effect of trapDef.effects) {
      if (effect.type === 'condition' && effect.condition) {
        await applyCondition(cid, targetId, effect.condition, undefined);
        conditionsApplied.push(effect.condition);
      }
    }
  }

  // What the trap leaves on whoever failed it (Snare: restrained, with an end-of-turn Dexterity save and an Arcana escape).
  if (!saved && trapDef.hooks?.length) {
    const placer = entity.placedBy ? (await listCharacters(cid)).find(c => c.name === entity.placedBy) : undefined;
    await registerSpellHooks(getStateEngine(cid), trapDef.hooks, entity.name, {
      ownerId: targetId, casterId: placer?.id ?? targetId, casterLevel: placer?.level ?? 1, slotLevel: 1,
      currentRound: fightOf(cid, targetId)?.currentRound?.number ?? 1,
      ...(trapDef.save ? { dc: trapDef.save.dc } : {}), currentWorldTimeSecs: await getWorldTimeSecs(cid),
    });
  }

  const msg = { text: `${triggerName} triggers ${entity.name}!`, senderName: 'System', timestamp: Date.now(), breakdown: saveRoll?.breakdown };
  void postChat(cid, msg, [isPlayer ? triggerName : triggerId]);
  void recordFact(cid, dungeon, { kind: 'trap_sprung', trapId: entity.id, by: triggerName, ...(trapDef.save ? { saved } : {}) });

  // Reuses the same SpellSaveResult broadcast every other save-based spell renders through the
  // combat log — a trap's save roll should be just as visible as Snare's DC was when it was cast.
  if (saveRoll && trapDef.save) {
    const result: SpellSaveResult = {
      casterName: entity.placedBy ?? entity.name,
      spellName: entity.name,
      dc: trapDef.save.dc,
      saveAbility: trapDef.save.ability,
      slotLevel: 1,
      outcomes: [{
        targetId, targetName: triggerName, isPC: isPlayer,
        roll: saveRoll.roll, breakdown: saveRoll.breakdown, total: saveRoll.total, dc: trapDef.save.dc,
        saved, damage,
        conditionsApplied: conditionsApplied.length ? conditionsApplied : undefined,
        remainingHp: isPlayer ? participant.currentHp : participant.creature?.currentHp,
        targetDead: participant.isDead(),
      }],
    };
    toFightOf(cid, targetId).emit('combat:spell:save:result', result);
  }
}

