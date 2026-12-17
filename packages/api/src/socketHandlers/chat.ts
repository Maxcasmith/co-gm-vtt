import type { AttackResult, Character, CharacterStats } from 'shared';
import { Weapon as WeaponClass, aiCastRoute, castableSlotLevels, statMod, castsOnSelf, spellRangeFeet, asCastBy, spellTargetCount, FAVORED_ENEMY_FEATURE, inRoom, ABILITY_DEFS, abilityChoices } from 'shared';
import { listCharacters, getConfig, getCharacter } from '../storage.ts';
import { getFeatureProvider, getFeatureProviderOr, hasFeatureProvider } from '../providers/index.ts';
import { buildCombatScene, classifyCombatAction, type CombatCommand } from '@/session-processor/combatClassifier.ts';
import { executeDirective } from '@/combat/tactics/executionLoop.ts';
import type { TacticalContext } from '@/combat/ai/types.ts';
import type { Encounter } from '@/domain/encounter.ts';
import { resolveImprovisedAction, generateCombatFlavour, postFlavourInOrder, type ImprovisedActionResult } from '../session-processor/imagePrompts.ts';
import { weaponFor } from '../combat/runtime/ai.ts';
import { cancelBattlefieldAction } from '../combat/battlefield.ts';
import { answerFinishHim, finaleTells, promptedId } from '../combat/finishHim.ts';
import { resolveParley } from '../combat/parley.ts';
import { newClockTurn } from '../effects.ts';
import { handleAdminCommand } from '@/adminCommands.ts';
import { logError } from '../logger.ts';
import { fightOf, dungeonOf, positionsOf, STAT_FULL } from '../state.ts';
import { findSpell, spellFor } from '../routes/spells.ts';
import { inSession } from './context.ts';
import { breakConcentration, isConcentrating } from '@/combat/runtime/concentration.ts';
import { rollD20, keptDie, withModifiers, rollDice, fmtMod, resolveHit, sumModifiers, exhaustionLine } from '../combat/dice.ts';
import { conditionModeSources } from '../combat/conditions/rollModeFor.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '../combat/runtime/damage.ts';
import { rollSavingThrow } from '../combat/runtime/rolls.ts';
import { resolvePlayerItemUse } from './inventory.ts';
import { participantsNearPoint, trySpendAction, resolvePlayerAttack, resolvePlayerSpellAttack, resolvePlayerSpellCast, resolvePlayerAbilityUse } from './combat.ts';
import { nearbyObjects, roomAt } from '../dungeon/index.ts';
import { continueScene, dispatchDMResponse } from '../session.ts';
import { postChat, audienceTracks, toTracks, readChatContext } from '../partyGroups.ts';
import type { JoinContext } from './context.ts';
import { runRoll } from '@/combat/runtime/rollPipeline.ts';

/**
 * A strike from chat ("I swing at the goblin's sword arm"): the same weapon or spell attack the HUD makes, aimed at a
 * body part — it rolls the real weapon against the real AC plus the part's modifier, never a guessed DC. The HUD gates
 * weapon reach; chat has no HUD, so reach is checked here (the spell path checks its own range).
 */
export async function resolveStrike(cid: string, char: Character, name: string, result: ImprovisedActionResult, refuse: (reason: string) => void): Promise<void> {
  const targetId = result.targetId!;
  const part = result.part && result.part.toLowerCase() !== 'body' ? result.part : undefined;
  if (result.with === 'spell') {
    const spell = result.spellName ? findSpell(result.spellName) : undefined;
    if (!spell || !(char.spells ?? []).some(s => s.toLowerCase() === spell.name.toLowerCase())) return refuse(`You don't know ${result.spellName ?? 'that spell'}`);
    if (aiCastRoute(spell) !== 'attack') return refuse(`${spell.name} isn't an attack roll — cast it from your spell sheet`);
    const slotLevel = spell.level === 0 ? 0 : castableSlotLevels(char, spell.level)[0] ?? spell.level;
    await resolvePlayerSpellAttack(cid, { casterId: char.id, casterName: name, targetIds: [targetId], spell, slotLevel, targetPart: part });
    return;
  }
  const weapon = weaponFor(char);
  const positions = positionsOf(cid, name);
  const from = positions[name];
  const to = positions[targetId];
  if (from && to && Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5 > (weapon.extendedRange ?? weapon.range)) {
    return refuse(`That's out of reach of your ${weapon.name}`);
  }
  await resolvePlayerAttack(cid, { attackerId: char.id, attackerName: name, targetId, weapon, targetPart: part });
}

/** Ally features are aimed within 60 ft — the same ring the dock's ability targeting draws (Canvas reachCells). */
const FEATURE_REACH_FT = 60;

/**
 * Combat chat's own-thing route (session-processor/combatClassifier.ts): each command, in order, through the pipeline its
 * dock button or the AI party uses, paying that thing's own cost — a slot, an item, a feature's use, its Action or Bonus
 * Action. A spell that needs more than a line can say (an area to place, a choice, several targets) opens the player's own
 * cast flow instead (`promptCast`), and nothing after it runs. The first refusal stops the rest.
 */
export async function runCombatCommands(
  cid: string, encounter: Encounter, charId: string, commands: CombatCommand[],
  refuse: (reason: string) => void, promptCast: (spellName: string) => void, said = '',
): Promise<void> {
  let refused = false;
  const stop = (reason: string) => { refused = true; refuse(reason); };
  for (const c of commands) {
    const char = await getCharacter(cid, charId); // re-read: the last command spent a slot or an item
    const actor = encounter.findParticipant(charId);
    if (!char || !actor || refused) return;
    const positions = positionsOf(cid, char.name);
    const target = c.on && c.on !== 'self' && c.on !== 'area' ? encounter.findParticipant(c.on) : undefined;
    const reachFt = (id: string) => {
      const from = positions[char.name], to = positions[encounter.findParticipant(id)?.name ?? ''] ?? positions[id];
      return from && to ? Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5 : 0;
    };
    const ctx: TacticalContext = { cid, actor, positions, allParticipants: encounter.turnOrder, round: encounter.currentRound?.number ?? 1 };
    if (c.cmd === 'strike') {
      await resolveStrike(cid, char, char.name, { type: 'strike', answer: '', targetId: c.target!, part: c.part!, with: 'weapon' }, stop);
    } else if (c.cmd === 'cast') {
      const spell = spellFor(char, c.spell!);
      if (!spell) return stop(`You don't know ${c.spell}`);
      const route = aiCastRoute(spell);
      const slotLevel = spell.level === 0 ? 0 : castableSlotLevels(char, spell.level)[0] ?? spell.level;
      const on = target ?? (c.on === 'self' ? actor : undefined);
      if (route === 'attack' && target && !target.isPlayer) {
        await resolveStrike(cid, char, char.name, { type: 'strike', answer: '', targetId: target.id, part: c.part!, with: 'spell', spellName: spell.name }, stop);
      } else if (on && on !== actor && on.teamId === actor.teamId && spell.combat?.onHit?.some(e => e.type === 'damage') && !spell.combat.onHit.some(e => e.type === 'heal')) {
        // A line read as harming a friend is far likelier misread than meant: the HUD still can.
        return stop(`${spell.name} would hurt ${on.name} — cast it from your spell bar if you mean to`);
      } else if (on && (route === 'self' || (route === 'target' && spellTargetCount(spell, slotLevel, char.level ?? 1).max === 1))) {
        if (route === 'target' && on !== actor && reachFt(on.id) > spellRangeFeet(asCastBy(char, spell), char.level)) return stop(`${on.name} is out of range of ${spell.name}`);
        await executeDirective(cid, actor, char, { id: 'chat', type: 'directive', kind: 'castSpell', spellName: spell.name }, on, ctx);
      } else {
        promptCast(spell.name);
        return;
      }
    } else if (c.cmd === 'use') {
      const why = await resolvePlayerItemUse(cid, { characterId: char.id, characterName: char.name, itemId: c.item!, targetName: target?.name });
      if (why) stop(why);
    } else if (c.cmd === 'feature') {
      if (target && c.key !== FAVORED_ENEMY_FEATURE && reachFt(target.id) > FEATURE_REACH_FT) return stop(`${target.name} is out of reach`);
      // A "pick one" feature (Wild Shape's form) takes the option the player named, if they named one.
      const choices = ABILITY_DEFS[c.key!] ? abilityChoices(char, ABILITY_DEFS[c.key!]!) : undefined;
      const named = choices?.find(o => said.toLowerCase().includes(o.toLowerCase()));
      if (named) await resolvePlayerAbilityUse(cid, { casterId: char.id, abilityKey: c.key!, chosenItem: named });
      else await executeDirective(cid, actor, char, { id: 'chat', type: 'directive', kind: 'useFeature', featureKey: c.key! }, target ?? actor, ctx);
    }
  }
}

const DROPS_CONCENTRATION = /\b(drop|end|stop|release|break|let go of|cancel|dismiss)s?\b.*\bconcentrat/i;
const KEEPS_CONCENTRATION = /\b(not|never|don'?t|won'?t|keep|maintain|hold)\b/i;

export function registerChatHandlers(ctx: JoinContext): void {
  const { socket, player, charId, campaignId } = ctx;

  socket.on('chat:typing', typing => {
    void (async () => {
      const to = await toTracks(campaignId, await audienceTracks(campaignId, [player]));
      to.except(socket.id).emit('chat:typing', { name: player, typing: !!typing });
    })();
  });

  socket.on('cursor:move', cursor => {
    void (async () => {
      const to = await toTracks(campaignId, await audienceTracks(campaignId, [player]));
      to.except(socket.id).emit('cursor:move', { name: player, cursor });
    })();
  });

  socket.on('cursor:ping', ping => {
    void (async () => {
      const to = await toTracks(campaignId, await audienceTracks(campaignId, [player]));
      to.except(socket.id).emit('cursor:ping', { name: player, ping });
    })();
  });

  // The Adventure Log's Continue: the scene plays on one beat without anyone speaking (session.ts continueScene).
  socket.on('chat:continue', () => {
    void (async () => {
      if (!inSession(ctx) || fightOf(campaignId, player)) return;
      const me = await getCharacter(campaignId, charId);
      if (!me || me.deathState || (me.currentHp ?? 1) <= 0) return;
      newClockTurn(campaignId);
      continueScene(campaignId, [player]);
    })().catch(err => logError('chat:continue', err));
  });

  socket.on('chat:message', ({ text }) => {
    // Always the socket's own character — the payload's senderName isn't trusted.
    const senderName = player;
    newClockTurn(campaignId);
    if (text.startsWith('/admin ')) {
      // Spawns items and speaks as the DM — a development tool, never available in a real game.
      if (process.env.NODE_ENV === 'development') void handleAdminCommand(campaignId, charId, senderName, text.slice(7).trim());
      return;
    }

    // "/ritual Detect Magic": cast a ritual spell out of a fight, with no spell slot and 10 extra minutes (see tryRitualCast).
    const ritual = /^\/ritual\s+(.+)$/i.exec(text.trim());
    if (ritual) {
      void (async () => {
        if (!inSession(ctx)) return;
        const refuse = (reason: string) => socket.emit('combat:attack:blocked', { reason });
        const char = await getCharacter(campaignId, charId);
        if (!char || char.deathState) return;
        const spell = findSpell(ritual[1]!);
        if (!spell) return refuse(`There is no spell called "${ritual[1]!.trim()}"`);
        const at = positionsOf(campaignId, player)[player];
        // Nothing here picks a target or a point, so a ritual works only on yourself, a conjured thing, the spot you stand on or a rite the table narrates (Ceremony).
        if (!castsOnSelf(spell) && !spell.combat?.placesTrap && !spell.combat?.journalOnly) return refuse(`${spell.name} needs a target: cast it from your spell sheet with a slot`);
        await resolvePlayerSpellCast(campaignId, {
          casterId: charId, casterName: player, spell, slotLevel: spell.level, ritual: true,
          targetIds: castsOnSelf(spell) ? [charId] : [], ...(at ? { originGx: at.gx, originGy: at.gy } : {}),
        });
      })();
      return;
    }

    void (async () => {
      // The dead watch but don't speak — the client disables the input too (GamePage's deathState check).
      const me = await getCharacter(campaignId, charId);
      if (me?.deathState) return;
      // Nor does anyone at 0 HP, until a party member heals them.
      if ((me?.currentHp ?? 1) <= 0) { socket.emit('combat:attack:blocked', { reason: `${player} is unconscious` }); return; }
      // A boss finale (combat/finishHim.ts): only the PC it's asking speaks, and their line is their beat — no DM turn.
      const frozen = fightOf(campaignId, player);
      if (frozen?.cinematic) {
        const asked = promptedId(frozen.cinematic);
        if (asked !== charId) { socket.emit('combat:attack:blocked', { reason: asked ? `${frozen.findParticipant(asked)?.name} has the moment` : 'Wait for the DM' }); return; }
        await postChat(campaignId, { text, senderName, timestamp: Date.now() }, [player]);
        await answerFinishHim(campaignId, frozen, charId, text);
        return;
      }
      await postChat(campaignId, { text, senderName, timestamp: Date.now() }, [player]);

      // "I drop concentration on Create Bonfire": ending it is free and the player's call (PHB), so the engine does it, not the DM.
      // ponytail: the whole line is taken as the drop — "drop it and attack" loses the attack; classifier command if that shows up.
      if (DROPS_CONCENTRATION.test(text) && !KEEPS_CONCENTRATION.test(text) && await isConcentrating(campaignId, charId)) {
        await breakConcentration(campaignId, charId);
        return;
      }

      const encounter = fightOf(campaignId, player);
      if (encounter) {
        const currentActor = encounter.currentActor;
        if (currentActor?.name === senderName && currentActor.isPlayer) {
          void (async () => {
            const to = await toTracks(campaignId, await audienceTracks(campaignId, [player]));
            to.emit('dm:thinking', true);
            try {
              const config = await getConfig();
              if (!hasFeatureProvider(config, 'improvisedResolution')) return;
              const recent = (await readChatContext(campaignId, [player])).slice(-10).map(m => `[${m.senderName}]: ${m.text}`).join('\n');
              const char = await listCharacters(campaignId).then(cs => cs.find(c => c.name === senderName));
              // Classified first: something the player has (weapon, spell, item, feature) runs through its own pipeline and
              // pays its own cost; only "other" — a stunt, the room, talk — reaches the improvised resolver below.
              if (char) {
                const improv = getFeatureProvider(config, 'improvisedResolution');
                const commands = await classifyCombatAction(getFeatureProviderOr(config, 'actionClassifier', improv, 'improvisedActions'), buildCombatScene(encounter, char), recent, text);
                if (commands[0]?.cmd !== 'other') {
                  await runCombatCommands(campaignId, encounter, char.id, commands,
                    reason => socket.emit('combat:attack:blocked', { reason }),
                    spellName => socket.emit('combat:cast:prompt', { spellName }), text);
                  return;
                }
              }
              const enemies = encounter.enemies
                .filter(p => p.creature && !p.creature.isDead())
                .map(p => p.creature!.toStatBlock());

              const inventory = (char?.inventory ?? [])
                .filter(i => i.quantity > 0)
                .map(i => ({ id: i.id, name: i.name, quantity: i.quantity }));

              const dungeon = dungeonOf(campaignId, player);
              const pos = dungeon?.positions?.[player];
              const objects = dungeon && pos ? nearbyObjects(dungeon, pos.gx, pos.gy, 60) : [];
              const room = dungeon && pos ? roomAt(dungeon, pos.gx, pos.gy) : undefined;

              const result = await resolveImprovisedAction({
                playerName: senderName,
                playerClass: char?.class ?? 'Adventurer',
                message: text,
                enemies,
                inventory,
                knownSpells: char?.spells ?? [],
                objects: objects.map(o => ({ id: o.id, name: o.name })),
                ...(room && { roomBounds: { x: room.x, y: room.y, width: room.width, height: room.height } }),
                recentChat: recent,
                readying: Object.fromEntries(encounter.enemies.flatMap(p => {
                  const pending = p.creature?.battlefield.pending;
                  const action = pending && p.creature!.battlefieldActions.find(a => a.name === pending.name);
                  return action ? [[p.id, { name: action.name, telegraph: action.telegraph }]] : [];
                })),
              }, getFeatureProvider(config, 'improvisedResolution'));
              if (!result) return;

              // Validity checks before any narration is posted — mechanically rejecting the action
              // after the DM has already narrated it happening reads as broken (the flavour text
              // implies success while the action never actually resolved).
              // A strike spends its own action inside the real attack resolver.
              if (result.type !== 'question' && result.type !== 'strike' && char && !trySpendAction(campaignId, char.id, 'action')) return;

              const dmMsg = { text: result.answer, senderName: 'Virtual DM', timestamp: Date.now() };
              await postChat(campaignId, dmMsg, [player]);

              if (result.type === 'parley' && char) await resolveParley(campaignId, encounter, char, result, [player]);

              if (result.type === 'strike' && char && result.targetId) await resolveStrike(campaignId, char, senderName, result, (reason) => socket.emit('combat:attack:blocked', { reason }));

              // An interrupting stunt may do no damage at all (sand in its eyes) — it still rolls to land.
              if (result.type === 'attack' && result.dc && (result.damageFormula || result.interrupts) && result.targetId && char) {
                const statKey = (result.stat ?? 'str') as keyof CharacterStats;
                const lines = [{ label: STAT_FULL[statKey.toUpperCase()] ?? statKey.toUpperCase(), value: statMod(char.stats[statKey]) }, ...exhaustionLine(char)];
                const mod = sumModifiers(lines);
                // Through the roll stages against its DC: a miss can take a Heroic Inspiration reroll.
                const { breakdown } = await runRoll(campaignId, { rollerId: char.id, rollerName: senderName, kind: 'attack', label: 'improvised action', ability: statKey, dcs: [result.dc] },
                  () => withModifiers(rollD20(conditionModeSources(char, 'attack', statKey), char), lines));
                const roll = keptDie(breakdown);
                const { total } = breakdown;
                const hit = resolveHit(roll, mod, result.dc);
                const isCrit = roll === 20;
                const formula = result.damageFormula;
                const dmgRoll = hit && formula ? (isCrit ? rollDice(formula) + rollDice(formula) : rollDice(formula)) : undefined;

                // Applied before the line is written so a headshot's extra die shows in it.
                const headshot = hit && dmgRoll ? await applyDamageToCreature(campaignId, result.targetId, dmgRoll, { sourceId: char.id, isCrit, damageType: result.damageType, part: result.part, via: 'held' }) : 0;
                const dealt = dmgRoll === undefined ? undefined : `${dmgRoll + headshot}${headshot ? ` (${dmgRoll} + ${headshot} headshot)` : ''}`;
                const rollMsg = { text: `${senderName} rolls ${result.stat?.toUpperCase() ?? 'STR'}: ${roll}${fmtMod(mod)} = ${total} vs DC ${result.dc} — ${!hit ? 'MISS' : dealt === undefined ? 'HIT!' : `HIT! ${dealt} ${result.damageType ?? ''} damage`}.`, senderName: 'System', timestamp: Date.now(), breakdown };
                await postChat(campaignId, rollMsg, [player]);
                const interrupted = hit && result.interrupts ? encounter.findCreature(result.targetId) : undefined;
                if (interrupted) await cancelBattlefieldAction(campaignId, interrupted, `${senderName} stopped it`);

                const weapon = new WeaponClass({
                  id: 'improvised',
                  name: 'improvised action',
                  description: '',
                  quantity: 1,
                  damage: result.damageFormula ?? '',
                  damageType: result.damageType ?? '',
                  attackBonus: 0,
                  range: 5,
                  properties: [],
                });
                const atkResult: AttackResult = {
                  attackerName: senderName,
                  targetName: enemies.find(e => e.id === result.targetId)?.name ?? 'target',
                  targetId: result.targetId,
                  weaponName: weapon.name,
                  isMelee: weapon.range <= 10,
                  d20: roll,
                  breakdown,
                  attackBonus: mod,
                  statName: 'Attack',
                  total,
                  ac: result.dc,
                  hit,
                  isCrit,
                  damage: dmgRoll === undefined ? undefined : dmgRoll + headshot,
                  damageFormula: result.damageFormula,
                  remainingHp: encounter.findCreature(result.targetId)?.currentHp,
                  targetDead: encounter.findCreature(result.targetId)?.isDead() ?? false,
                };
                if (hasFeatureProvider(config, 'combatNarration') && !finaleTells(encounter, atkResult)) {
                  await postFlavourInOrder(campaignId, generateCombatFlavour(atkResult, getFeatureProvider(config, 'combatNarration'), text),
                    flavour => postChat(campaignId, { text: flavour, senderName: 'Combat', timestamp: Date.now() }, [player])); // per-hit flavour stays unvoiced — only the aftermath is narrated
                }
              } else if (result.type === 'aoe_damage' && char && result.damageFormula && result.radiusFt) {
                const matchedObject = result.originObjectId ? objects.find(o => o.id === result.originObjectId) : undefined;
                const guessed = !matchedObject && dungeon && room
                  && result.originGx != null && result.originGy != null
                  && inRoom(room, result.originGx, result.originGy)
                  && dungeon.cells[result.originGy]?.[result.originGx] === 1
                  ? { gx: result.originGx, gy: result.originGy }
                  : undefined;
                const origin = matchedObject ?? guessed;

                if (!origin) {
                  const rejectMsg = { text: `${senderName} finds nothing there to target.`, senderName: 'System', timestamp: Date.now() };
                  await postChat(campaignId, rejectMsg, [player]);
                } else {
                  const saveAbility = result.saveAbility ?? 'dex';
                  const dc = result.dc ?? 13;
                  for (const targetId of participantsNearPoint(campaignId, encounter, origin.gx, origin.gy, result.radiusFt)) {
                    const participant = encounter.findParticipant(targetId);
                    if (!participant) continue;

                    const { saved, total, breakdown } = await rollSavingThrow(campaignId, targetId, saveAbility, dc);
                    const dmgRoll = rollDice(result.damageFormula);
                    const damage = saved ? Math.floor(dmgRoll / 2) : dmgRoll;

                    if (participant.isPlayer) await applyDamageToPlayer(campaignId, participant, damage, { sourceId: char.id, damageType: result.damageType });
                    else await applyDamageToCreature(campaignId, targetId, damage, { sourceId: char.id, damageType: result.damageType, via: 'held' });

                    const saveMsg = {
                      text: `${participant.name} rolls ${saveAbility.toUpperCase()} save: ${total} vs DC ${dc} — ${saved ? 'SAVED' : 'FAILS'}, takes ${damage} ${result.damageType ?? ''} damage.`,
                      senderName: 'System', timestamp: Date.now(), breakdown,
                    };
                    await postChat(campaignId, saveMsg, [player]);
                  }
                }
              }
            } catch (err) { logError('index:improvisedAction', err); }
            finally { to.emit('dm:thinking', false); }
          })();
          return;
        }
      }

      dispatchDMResponse(campaignId, [player]);
    })();
  });
}
