import type { DamageContext, Weapon, SpellSaveOutcome, SpellSaveResult, CreatureType, Character, Condition, SpellCombatMeta } from 'shared';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { failsSaveOutright } from '../combat/conditions/restrictions.ts';
import { withChosenMode, hasFeature, ladderSpellNames, offSheetSpells, orbForSpell, orbDay, orbSpellAvailable, castsOnSelf, concentrationSecsAt, targetTypeBlocker, targetClusterBlocker, armsOnNextHit, setTempHp, spellcastingAbilityFor, statMod, spellRangeFeet, resolveForcedMovement, effectApplies, actionCostFromCastingTime, requiresConcentration, resolveSpellDamageDice, hasClassLevel, trySpendResource, closedDoorCells, randomForcedStep, featureSpellFor, invocationSpell, speedFt, characterSize, heldWeaponBlocker, spellTargetCount, wandCorePerk, castingBlocker, withWandDamageType, asCastBy } from 'shared';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter, listCharacters, getConfig } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateSpellSaveFlavour, postFlavourInOrder } from '../session-processor/imagePrompts.ts';
import { logError } from '../logger.ts';
import { io, campaignRoom, fightOf, toFight, positionsOf, dungeonOf, playerSocketIds, pendingWeaponBonuses, getStateEngine, toDungeonOf } from '../state.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { spellSaveDc } from '../combat/stateEngine/hooks/DcModifierHook.ts';
import { blessedHealer, discipleOfLife, healOneInArea, healPoolShares } from '@/combat/runtime/healRiders.ts';
import { huntersLore } from '@/combat/runtime/huntersPrey.ts';
import { adv, dis, keptDie, reconcile, rollDice, fmtMod, rollApplicableDamage, rollApplicableHeal } from '../combat/dice.ts';
import { applyDamageToCreature, applyDamageToPlayer, applyHealingToPlayer, applyHealingToCreature, grantTempHpToPlayer, endHostilityCharms, healingMaxed } from '../combat/runtime/damage.ts';
import { tryRitualCast } from '../combat/runtime/ritual.ts';
import { trySpendSpellCast, spellCastBlocker } from '../combat/runtime/resources.ts';
import { scrollCastFor } from '../combat/runtime/scrollCasts.ts';
import { emitResources, emitSpellVfx } from '../combat/runtime/shared.ts';
import { compelledWalk } from '../combat/runtime/forcedMove.ts';
import { applyCondition, breakSanctuaryOn, actedOffensively, effectiveSpeedFor } from '../combat/runtime/statusEffects.ts';
import { startConcentrating, isConcentratingOn, breakConcentration } from '../combat/runtime/concentration.ts';
import { revealToCaster } from '../combat/runtime/senses.ts';
import { placeIllusion } from '../combat/runtime/illusions.ts';
import { rollSave, effectConditions, spellbreakerLines } from '../combat/runtime/rolls.ts';
import { auraSaveLines } from '@/combat/runtime/auras.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';
import type { CastMarkerHook } from '../combat/stateEngine/hooks/CastMarkerHook.ts';
import { extinguishArea, igniteObjectsIn, igniteObjectsInArea } from '../combat/runtime/objects.ts';
import { spellRangeBlocker } from '../combat/runtime/range.ts';
import { sightBlocker } from '../combat/runtime/invisibility.ts';
import { launchBlocker, planLaunch, landObject } from '../combat/runtime/launch.ts';
import { hpOf, maxHpOf } from '../combat/ai/planEvaluator.ts';
import { coverSaveEffect } from '../combat/runtime/cover.ts';
import { takenCells } from '../combat/runtime/movement.ts';
import { endTethersOnCasterTargets } from '../combat/runtime/tether.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { stabilizeParticipant, stabilizeBlocker, revivifyBlocker, reviveCharacter } from '../combat/runtime/deathSaves.ts';
import { legendaryResists } from '../combat/legendary.ts';
import { postChat } from '../partyGroups.ts';
import { grantSpellLasting } from '@/combat/runtime/potions.ts';
import { castStepRefusal, resolveCastSteps, spendFeaturePool } from './spellCastSteps.ts';
import { sleep, cellsOfId, expiryOf, grantItem, grantWeapon, sanitizeFamiliar, companionFor, companionsWanted, rememberFamiliar, grantCompanion, effectOriginCell, pendingBonusFor, dashFtFor, trySpendAction, dimensionalTravel, impactVisualFor, placeTrapSpell, placeFollowingObject, placeHazardCells, clearHazardCells, targetsInArea } from './combatHelpers.ts';
import { empowerDice, metamagicSpell, spendMetamagic } from '../combat/runtime/metamagic.ts';
import { runRoll } from '../combat/runtime/rollPipeline.ts';
import { type SpellCastPayload, canonicalTargetIds } from './combatSpellAttack.ts';
import { evades } from '@/combat/runtime/evasion.ts';
import { grantWandCoreCastTempHp, markWandCoreTargets } from '@/combat/stateEngine/hooks/WandCoreHook.ts';

  // Save-based spell (single-target or AoE) — computes the DC once, then rolls each
  // affected target's save mechanically and applies damage/conditions behind the curtain.
export async function resolvePlayerSpellCast(
  campaignId: string,
  { casterId, casterName, spell: spellAsSent, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, chosenFamiliar, originGx, originGy, aimGx, aimGy, ritual, metamagic, question }: SpellCastPayload,
): Promise<void> {
      let spell = withChosenMode(spellAsSent, chosenMode); // a spell of options (Alter Self) casts as the one picked
      const cid = campaignId;
      if (spell.combat?.sustainedRecast && await isConcentratingOn(cid, casterId, spell.name)) spell = { ...spell, combat: { ...spell.combat, ...spell.combat.sustainedRecast } }; // re-heating (Heat Metal)
      // A caster at 0 HP casts nothing until someone heals them (creature casters have no character: never blocked here).
      const caster = await getCharacter(cid, casterId);
      // Unconscious, or can't cast at all (untrained armor, a dead wand in hand): refused before anything is spent.
      // A feature that plays out as a spell (Breath Weapon, Channel Divinity) isn't spellcasting: armor and wands don't stop it.
      // Only a spell the character has castable (cantrip, always prepared, or in the prepared grid — rules/preparation.ts), one from a held
      // crystal/rod, or a feature that plays out as a spell. A Wizard's unprepared spellbook ritual still goes as a Ritual (Ritual Adept).
      // Always prepared off the list (Favored Enemy's Hunter's Mark — rules/preparation.ts offSheetSpells) is prepared too.
      const unprepared = caster && !featureSpellFor(spell.name) && !caster.spells?.includes(spell.name) && caster.divineIntervention !== spell.name && !offSheetSpells(caster).includes(spell.name) && !ladderSpellNames(caster).includes(spell.name) && !scrollCastFor(casterId, spell.name)
        && !(ritual && hasClassLevel(caster, 'Wizard') && caster.spellbook?.includes(spell.name));
      const cantCast = (caster?.currentHp ?? 1) <= 0 ? `${casterName} is unconscious` : unprepared ? `${spell.name} isn't prepared` : caster && !featureSpellFor(spell.name) ? castingBlocker(caster) : null;
      if (cantCast) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: cantCast });
        return;
      }
      // A feature spell is rebuilt from the sheet before anything reads it (the exploration branch below included).
      const featureDef = featureSpellFor(spell.name);
      if (featureDef) {
        const rebuilt = caster && featureDef.owns(caster) ? featureDef.build(caster, spell) : undefined;
        if (!rebuilt) { const sid = playerSocketIds.get(casterId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `You don't have ${featureDef.name}` }); return; }
        spell = rebuilt;
      }
      // Orb utility is resolved by the GM; charges are enforced here against fresh inventory.
      if (caster && orbForSpell(caster, spell.name)) {
        const sid = playerSocketIds.get(casterId);
        const refuse = (reason: string) => { if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); };
        if (fightOf(cid, casterId)) { refuse('Use orb utility spells outside combat'); return; }
        if (ritual) { refuse('Orb spells cannot bypass their daily use as rituals'); return; }
        const day = orbDay(await getWorldTimeSecs(cid));
        let spent = false;
        const updated = await updateCharacter(cid, casterId, c => {
          const orb = orbForSpell(c, spell.name);
          if (!orb || !orbSpellAvailable(orb, spell.name, day)) return c;
          spent = true;
          return { ...c, inventory: (c.inventory ?? []).map(i => i.id === orb.id && spell.name !== 'Message' ? { ...i,
            orbSpellDays: { ...i.orbSpellDays, [spell.name]: day },
          } : i) };
        });
        if (!spent) { refuse(`${spell.name} has already been used from this orb today; it refreshes at dawn`); return; }
        if (sid && updated) io.to(sid).emit('character:inventory:set', { characterId: casterId, inventory: updated.inventory ?? [] });
        void postChat(cid, { text: `${casterName} casts ${spell.name} through their orb. Resolve its normal casting time, targets, concentration and effects with the GM.${spell.name === 'Message' ? '' : ' Its daily use is spent until dawn.'}`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        return;
      }
      // A Mimic wand's pick (shared wandCores.ts): the spell is cast as a copy whose damage is all the chosen type.
      if (caster) spell = asCastBy(caster, withWandDamageType(caster, spell, chosenDamageType));
      // Metamagic shapes the spell before anything reads it (cost, range, targets); it's paid once the cast goes ahead.
      if (metamagic?.length) {
        const sid = playerSocketIds.get(casterId);
        if (!caster || !fightOf(cid, casterId)) { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'Metamagic is for casting in a fight' }); return; }
        const shaped = metamagicSpell(cid, caster, spell, metamagic, chosenDamageType);
        if ('refusal' in shaped) { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: shaped.refusal }); return; }
        spell = shaped.spell;
      }
      const familiar = sanitizeFamiliar(chosenFamiliar);
      targetIds = await canonicalTargetIds(cid, casterId, targetIds);

      // A Ritual is out of a fight only: in one the same spell is cast normally, with a slot. It also needs an effect that works out here.
      if (ritual) {
        const reason = fightOf(cid, casterId) ? `${spell.name} can't be cast as a ritual in a fight — cast it normally, with a spell slot`
          : !spell.combat?.explorationCastable && !spell.combat?.journalOnly ? `${spell.name} has nothing to do as a ritual outside a fight` : undefined;
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // A spell with a reaction trigger (Shield, Hellish Rebuke, Absorb Elements) is cast when that trigger happens,
      // through the reaction offer, which spends the Reaction. Cast by hand it would cost nothing and fire for no reason.
      if (spell.combat?.reactionTrigger) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} is cast as a reaction, when its trigger happens` });
        return;
      }

      // Journal-only spells (Ceremony) never resolve mechanically and can't be cast while combat
      // is active — no action, no attack/save, just a slot spend and a journal/chat line.
      if (spell.combat?.journalOnly) {
        if (fightOf(cid, casterId)) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} can't be cast in combat` });
          return;
        }
        const char = await getCharacter(cid, casterId);
        if (!char) return;
        const castRefusal = ritual ? await tryRitualCast(cid, casterId, char, spell) : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        await grantWandCoreCastTempHp(cid, char, spell.school);
        const msg = { text: `${casterName} performs the rite of ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
        return;
      }

      // Exploration-castable spells (combat.explorationCastable) skip the whole action-economy/
      // encounter gate outside combat: same spell slot spend, no action, no turn. Cast during an
      // active fight, they fall through to the normal gated path below instead. Two shapes: traps
      // (Snare, Alarm) place on the battlefield; everything else (Detect Magic, Comprehend
      // Languages, ...) has no mechanical resolution of its own — just spend the slot and
      // announce so the GM can narrate what it senses/does.
      if (spell.combat?.explorationCastable && !fightOf(cid, casterId)) {
        const char = await getCharacter(cid, casterId);
        if (!char) return;
        const stepRefusal = await castStepRefusal(cid, casterId, casterName, spell, targetIds, false, originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined, question, chosenMode);
        if (stepRefusal) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: stepRefusal });
          return;
        }
        // A feature spell (Divine Sense) pays from its pool out here too.
        const castRefusal = featureDef ? (featureDef.free ? null : await spendFeaturePool(cid, char, featureDef.resourceKey, featureDef.poolLabel, featureDef.altResourceKey))
          : ritual ? await tryRitualCast(cid, casterId, char, spell)
          : spell.combat.sustainedActions && await isConcentratingOn(cid, casterId, spell.name) ? null // held already: no slot again
          : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        await grantWandCoreCastTempHp(cid, char, spell.school);
        if (await resolveCastSteps(cid, { casterId, casterName, spell, slotLevel, casterLevel: char.level ?? 1, targetIds, chosenMode, question, at: originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined, dc: spellSaveDc(getStateEngine(cid), char, spell.name) })) return;
        if (spell.combat.placesTrap) {
          await placeTrapSpell(cid, char, casterName, spell, originGx, originGy, slotLevel);
          return;
        }
        // A Concentration spell cast out here ends the one before it, same as in a fight, and is held until the timer or a break.
        if (requiresConcentration(spell)) await breakConcentration(cid, casterId);
        await revealToCaster(cid, casterId, casterName, spell, targetIds);
        let heldOn = [casterId];
        // Temporary Hit Points laid on yourself out of a fight (False Life): they are on the sheet when the fight starts.
        const tempHpEffect = spell.combat.onHit?.find(e => e.type === 'tempHp');
        const tempHpDice = tempHpEffect && (resolveSpellDamageDice(tempHpEffect.scaling, char.level ?? 1, slotLevel) ?? tempHpEffect.scaling?.base);
        if (tempHpDice) {
          const amount = rollDice(tempHpDice) + wandCorePerk(char, spell.school, 'castTempHp');
          const updated = await updateCharacter(cid, casterId, c => ({ ...c, tempHp: setTempHp(c.tempHp, amount) }));
          io.to(campaignRoom(cid)).emit('combat:player:tempHp', { characterId: casterId, characterName: casterName, tempHp: updated?.tempHp ?? 0 });
        }
        if (spell.combat.grantsItem) await grantItem(cid, casterId, spell.combat.grantsItem, spell);
        if (spell.combat.grantsWeapon) await grantWeapon(cid, casterId, spell.combat.grantsWeapon, spell.name, slotLevel);
        if (spell.combat.grantsCompanion) {
          // Animate Dead raises several
          for (let n = companionsWanted(char, spell, slotLevel); n > 0; n--) await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell), { slotLevel, chosenMode }));
          await rememberFamiliar(cid, casterId, familiar);
        }
        if (spell.combat.followingObject) await placeFollowingObject(cid, casterId, casterName, spell.combat.followingObject, spell);
        // A Self spell (Disguise Self) buffs the caster; one with a range (Longstrider's touch) buffs the creatures
        // picked, as many as the slot buys.
        const owners = spellRangeFeet(spell) > 0 && targetIds.length ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : [casterId];
        if (spell.combat.grantsLasting?.length) {
          heldOn = owners;
          await grantSpellLasting(cid, casterId, spell, owners);
        }
        if (spell.combat.hooks?.length) {
          heldOn = owners;
          for (const ownerId of owners) {
            await registerSpellHooks(getStateEngine(cid), spell.combat.hooks, spell.name, {
              ownerId, casterId, casterLevel: char.level ?? 1, slotLevel,
              currentRound: 1, chosenMode, chosenAbility,
              dc: spellSaveDc(getStateEngine(cid), char, spell.name),
              currentWorldTimeSecs: await getWorldTimeSecs(cid),
            });
          }
        }
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
        if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, heldOn, [], undefined, concentrationSecsAt(spell, slotLevel));
        return;
      }

      // Combat casting — resolved within the caster's own fight.
      const encounter = fightOf(cid, casterId);
      if (!encounter) return;

      const char = await getCharacter(cid, casterId);
      if (!char) return;

      // Out of the spell's range: refused before anything is spent, whichever spell it is.
      const rangeReason = sightBlocker(encounter, cid, casterId, spell, targetIds) ?? spellRangeBlocker(encounter, cid, casterId, spell, char.level ?? 1, targetIds, originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined);
      const refusal = await castStepRefusal(cid, casterId, casterName, spell, targetIds, true, originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined, question, chosenMode) ?? rangeReason;
      if (refusal) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: refusal });
        return;
      }

      // Revivify — the one cast that targets the dead, so it can't go through the target loop
      // below (which skips them). Checked before the action and slot are spent.
      if (spell.combat?.revivesTarget) {
        const target = encounter.findParticipant(targetIds[0] ?? '');
        const blocker = target?.isPlayer ? await revivifyBlocker(cid, casterId, target.id) : 'Revivify only works on a fallen party member.';
        const sid = playerSocketIds.get(casterId);
        if (blocker) { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: blocker }); return; }
        if (!trySpendAction(cid, casterId, 'action')) return;
        const castRefusal = await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        await grantWandCoreCastTempHp(cid, char, spell.school);
        await reviveCharacter(cid, casterId, target!.id);
        return;
      }

      // Shillelagh: you must be holding a Club or Quarterstaff. Refused before anything is spent.
      const heldReason = heldWeaponBlocker(char, spell);
      if (heldReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: heldReason });
        return;
      }

      // Spare the Dying: "a creature that has 0 Hit Points and isn't dead". Refused before anything is spent.
      if (spell.combat?.stabilizesTarget) {
        const reason = stabilizeBlocker(encounter.findParticipant(targetIds[0] ?? ''));
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // "Target a Beast" / "One Humanoid": a creature of another type isn't a legal target. Refused before anything is spent.
      const typeReason = targetTypeBlocker(spell, targetIds.flatMap(id => {
        const p = encounter.findParticipant(id);
        return p ? [{ name: p.name, type: spellTypeOf(cid, p), int: p.creature?.stats.int }] : [];
      }));
      if (typeReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: typeReason });
        return;
      }

      // "The creatures must be within 30 feet of each other" (Cause Fear's extra targets). Refused before anything is spent.
      const clusterReason = targetClusterBlocker(spell, targetIds.flatMap(id => {
        const p = encounter.findParticipant(id);
        const at = p ? positionsOf(cid, casterName)[p.isPlayer ? p.name : p.id] : undefined;
        return p && at ? [{ name: p.name, ...at, elevFt: p.elevationFt }] : [];
      }));
      if (clusterReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: clusterReason });
        return;
      }

      // A thrown object (Catapult): a loose prop, then the creature to throw it at. Refused before anything is spent.
      if (spell.combat?.launchesObject) {
        const reason = launchBlocker(cid, encounter, casterName, targetIds, spell, char.level ?? 1);
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // Command is one of its listed words (2024: "Choose the command from these options"); anything else is refused before a slot is spent.
      if (spell.combat?.commandOptions && chosenCommand !== undefined && !spell.combat.commandOptions.includes(chosenCommand)) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name}: choose ${spell.combat.commandOptions.join(', ')}` });
        return;
      }

      // A mark moves only once its target is down (Hex, Hunter's Mark: "if the target drops to 0 Hit Points before this spell ends, you can use a Bonus Action…").
      if (spell.combat?.autoHit && requiresConcentration(spell) && await isConcentratingOn(cid, casterId, spell.name)) {
        const marked = encounter.marks.get(casterId);
        const held = marked ? encounter.findParticipant(marked.targetId) : undefined;
        if (held && !held.isDown() && !held.isDead() && !targetIds.includes(held.id)) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} stays on ${held.name} until it drops to 0 Hit Points` });
          return;
        }
      }

      // A feature that plays out as a spell (FEATURE_SPELLS: Breath Weapon, Divine Spark, Turn Undead): rebuilt from
      // the character so the client's copy can't be spoofed — only its pick (Breath Weapon's shape) is read. Spends
      // the feature's pool instead of a slot, checked before the action is spent.
      const feature = featureSpellFor(spell.name);
      let featureUses: Record<string, number> | undefined;
      if (feature) {
        const rebuilt = feature.owns(char) ? feature.build(char, spell) : undefined;
        featureUses = !rebuilt ? undefined : feature.free ? { ...char.resourceUses } : trySpendResource(char, feature.resourceKey) ?? (feature.altResourceKey ? trySpendResource(char, feature.altResourceKey) : undefined); // the fallback pool (Intimidating Presence's Rage use)
        if (!rebuilt || !featureUses) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: rebuilt ? `No uses of ${feature.poolLabel} left` : `You don't have ${feature.name}` });
          return;
        }
        spell = rebuilt;
      }
      // An area spell lands on who is really inside its template, not whoever the client listed.
      if (spell.combat?.area) targetIds = targetsInArea(cid, casterName, spell, targetIds, aimGx, aimGy, originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined);
      // "Another creature" (Divine Spark): a single-target spell that can't be aimed at its caster. Refused before anything is spent.
      if (spell.combat?.excludesCaster && !spell.combat.area && (targetIds.includes(casterId) || targetIds.includes(casterName))) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} can't target yourself` });
        return;
      }
      // Armor of Shadows: the free Mage Armor is on yourself only.
      if (invocationSpell(char, spell.name)?.selfOnly) targetIds = [casterId];

      // Longer casting times (Find Familiar's 1 hour, Snare's 1 minute) cost a full action mid-fight,
      // same as the client's spellActionCost — Pact of the Chain's "cast it as a Magic action" too.
      const castCost = spell.combat?.actionCostOverride ?? actionCostFromCastingTime(spell.castingTime) ?? 'action';
      if (castCost !== 'reaction' && !trySpendAction(cid, casterId, castCost)) return;
      if (castCost === 'action') dimensionalTravel(cid, char); // the Magic action

      if (featureUses) {
        const nextResourceUses = featureUses;
        await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
        io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
      }

      // Redirecting an already-sustained spell (Hunter's Mark, Witch Bolt) is free — no slot, per
      // RAW — checked first so it wins over Favored Enemy below: retargeting a mark you're
      // already concentrating on costs neither a slot nor a Favored Enemy use.
      const alreadySustaining = await isConcentratingOn(cid, casterId, spell.name);

      // Ranger's Favored Enemy: Hunter's Mark twice per Long Rest with no slot spent, per 2024
      // PHB — the resource is spent here instead of the slot below, same shape as Redirecting an
      // already-sustained spell being free, just costing a different pool instead of nothing.
      let spentFavoredEnemy = false;
      if (!alreadySustaining && spell.name === "Hunter's Mark" && hasClassLevel(char, 'Ranger')) {
        const nextResourceUses = trySpendResource(char, 'favoredEnemy');
        if (nextResourceUses) {
          spentFavoredEnemy = true;
          await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
          io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
        }
      }

      const free = spentFavoredEnemy || alreadySustaining || !!feature;
      // A smite or strike waiting on your next hit is paid for by that hit: now it only has to be affordable.
      const paidOnHit = armsOnNextHit(spell) && targetIds.length === 1 && targetIds[0] === casterId;
      // Paid on a later hit, after the scroll's cast is over: a scroll can't stand in for it (combat/runtime/scrolls.ts).
      const castRefusal = paidOnHit && scrollCastFor(casterId, spell.name) ? `${spell.name} can't be read from a scroll`
        : free ? null : paidOnHit ? spellCastBlocker(char, slotLevel, spell.name) : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
      if (castRefusal) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
        return;
      }
      if (metamagic?.length) await spendMetamagic(cid, char, metamagic);
      await grantWandCoreCastTempHp(cid, char, spell.school);

      emitSpellVfx(cid, { casterId, casterName, spell, targetIds, chosenDamageType, originGx, originGy, aimGx, aimGy });
      // A concentration casting ends the old one here, before anything this cast lays down: breaking it after (startConcentrating)
      // takes this cast's own hooks and ground with it, since both share caster + spell name (a second Create Bonfire cleared both fires).
      if (requiresConcentration(spell) && !(alreadySustaining && spell.combat?.sustainedActions)) await breakConcentration(cid, casterId);
      await breakSanctuaryOn(cid, casterId);
      await actedOffensively(cid, casterId); // attacking or casting ends a Hide (and Invisibility)

      const combat = spell.combat;

      // Cures, ended bonds, and the spells that resolve wholly in a level-2 system (Aid, Arcane Lock): spellCastSteps.ts.
      if (await resolveCastSteps(cid, { casterId, casterName, spell, slotLevel, casterLevel: char.level ?? 1, targetIds, chosenMode, question, inFight: true, aim: aimGx !== undefined && aimGy !== undefined ? { gx: aimGx, gy: aimGy } : undefined, at: originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined, dc: spellSaveDc(getStateEngine(cid), char, spell.name) })) return;

      // Lasting effects (Fly, Darkvision): laid on the creatures picked, as many as the slot buys, held by concentration if it has one.
      if (combat?.grantsLasting?.length) {
        const owners = targetIds.length ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : [casterId];
        await grantSpellLasting(cid, casterId, spell, owners);
        for (const ownerId of combat.hooks?.length ? owners : []) await registerSpellHooks(getStateEngine(cid), combat.hooks!, spell.name, { ownerId, casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1, currentWorldTimeSecs: await getWorldTimeSecs(cid) }); // and its hooks (Gaseous Form)
        if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, owners, [], undefined, concentrationSecsAt(spell, slotLevel));
        void postChat(cid, { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        return;
      }

      // Utility spells with a menu of effects (Mold Earth, Control Flames): the picked mode acts on the
      // cube at the cast point. Modes with no entry in modeEffects are narrative — the cast still costs what it costs.
      if (combat?.modeOptions?.length) {
        const mode = chosenMode ? combat.modeEffects?.[chosenMode] : undefined;
        const at = originGx !== undefined && originGy !== undefined ? { gx: Math.round(originGx), gy: Math.round(originGy) } : undefined;
        const sizeFt = (combat.area?.size ?? 5) + (combat.areaGrowthPerSlotFt ?? 0) * Math.max(0, slotLevel - spell.level);
        const modeArea = { ...(combat.area ?? { shape: 'cube' as const, origin: 'point' as const }), size: sizeFt };
        if (mode && at) {
          const modeOrigin = { gx: originGx!, gy: originGy! };
          if (mode.clearsDifficultTerrain) clearHazardCells(cid, modeOrigin, modeArea, encounter);
          if (mode.clearsObscurement) clearHazardCells(cid, modeOrigin, modeArea, encounter, 'obscurement');
          if (mode.difficultTerrain) placeHazardCells(cid, modeOrigin, modeArea, mode.difficultTerrain, encounter, { casterId, name: spell.name }, combat.hazardVisual);
          if (mode.extinguishes || mode.wets) await extinguishArea(cid, encounter, at, sizeFt, !!mode.wets);
        }
        void postChat(cid, { text: `${casterName} casts ${spell.name}${chosenMode ? ` (${chosenMode})` : ''}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        return;
      }

      // Places a hidden trap on the battlefield (Snare) instead of resolving against creatures —
      // Canvas's AoE-origin click sends the targeted cell rather than gathering targetIds for a
      // placesTrap spell. The trap sits inert until checkTrapAt (shared with dungeon-authored
      // traps) fires when something later steps on its cell.
      if (combat?.placesTrap) {
        await placeTrapSpell(cid, char, casterName, spell, originGx, originGy, slotLevel);
        return;
      }

      // Self-buff spells (Divine Smite, Divine Favor, Zephyr Strike, Thunderous/Searing Smite,
      // ...) don't resolve now — they queue extra effects for this caster's next weapon hit
      // this turn. Damage-only smites (Divine Smite) apply unconditionally; smites with a
      // `save` also carry their condition/push effects and any `gatedBySave` hooks, resolved
      // by a save the TARGET rolls the instant the weapon hits (Thunderous Smite's push+Prone,
      // Searing Smite's Burning) — see the `pending.save` branch in combat:attack below.
      // ponytail: curse-style buffs that mark an enemy target over a duration (Hex, Hunter's
      // Mark) need target-lock + duration tracking, a different shape — not handled here yet.
      // Summons (Find Familiar) resolve here too, whatever their range — there's no target to pick.
      if (castsOnSelf(spell) && targetIds.length === 1 && targetIds[0] === casterId) {
        // tempHp effects (Armor of Agathys) apply immediately on cast rather than arming on the
        // next weapon hit like a smite's onHit damage does — there's no "hit" involved in
        // granting your own buff, and any hooks riding along (its retaliation damage) are the
        // same self-buff, not a separate next-hit payload, so they register right away too.
        const tempHpEffect = combat?.onHit?.find(e => e.type === 'tempHp');
        if (tempHpEffect) {
          const dice = resolveSpellDamageDice(tempHpEffect.scaling, char.level ?? 1, slotLevel) ?? tempHpEffect.scaling?.base;
          const participant = encounter.findParticipant(casterId);
          if (dice && participant?.isPlayer) grantTempHpToPlayer(cid, participant, rollDice(dice) + wandCorePerk(char, spell.school, 'castTempHp'));
          if (combat?.hooks?.length) {
            await registerSpellHooks(getStateEngine(cid), combat.hooks, spell.name, {
              ownerId: casterId, casterId, casterLevel: char.level ?? 1, slotLevel,
              currentRound: encounter.currentRound?.number ?? 1,
              currentWorldTimeSecs: await getWorldTimeSecs(cid),
            });
          }
        } else if (combat?.onHit?.length || (combat?.save && combat.hooks?.some(h => h.gatedBySave))) {
          // Bundled to the caster's next weapon hit this turn (Divine/Searing/Thunderous/Wrathful
          // Smite, Hail of Thorns) — an onHit bonus-damage effect, or save-gated hooks alone (Ensnaring
          // Strike's vines). Any hooks riding along (Searing Smite's Burning) resolve at that same hit, not now.
          const bonuses = pendingWeaponBonuses.get(cid) ?? {};
          bonuses[casterId] = { ...pendingBonusFor(char, spell, slotLevel), chargeOnHit: true };
          pendingWeaponBonuses.set(cid, bonuses);
          if (combat?.auraColor) {
            toFight(encounter).emit('combat:effect:aura:start', { casterId, casterName, color: combat.auraColor, style: combat.auraStyle });
          }
        } else if (combat?.hooks?.length) {
          // Passive self-buff with no weapon-hit payload (Mage Armor, Protection from Evil and
          // Good) — nothing to bundle to a future attack, so the hook(s) apply the moment this is
          // cast, same as the tempHp branch above.
          await registerSpellHooks(getStateEngine(cid), combat.hooks, spell.name, {
            ownerId: casterId, casterId, casterLevel: char.level ?? 1, slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
            currentWorldTimeSecs: await getWorldTimeSecs(cid),
            casterAbilityMod: statMod(char.stats[spellcastingAbilityFor(char, spell.name)]),
            // The spell save DC a hook rolls against later (Disguise Self's Investigation check) — a hook that needs one is dropped without it.
            dc: spellSaveDc(getStateEngine(cid), char, spell.name),
            chosenDamageType,
            heldWeaponId: char.equipment?.mainHand,
          });
          if (combat.grantsWeapon) await grantWeapon(cid, casterId, combat.grantsWeapon, spell.name, slotLevel);
          if (combat.grantsCompanion) await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell), { slotLevel, chosenMode })); // a summon beside its hooks (Summon Dragon's shared Resistance)
          if (combat.dashOnCast) {
            const sid = playerSocketIds.get(casterId);
            if (sid) io.to(sid).emit('movement:granted', { ft: await dashFtFor(cid, char) });
          }
        } else {
          // Pure narrative self-cast (Detect Magic, Detect Evil and Good, ...) — no mechanical
          // resolution of its own, just the announcement so the table knows it's active and the
          // GM can narrate what it senses. Previously fell through to a silent no-op here.
          await revealToCaster(cid, casterId, casterName, spell, targetIds);
          if (combat?.grantsItem) await grantItem(cid, casterId, combat.grantsItem, spell);
          if (combat?.grantsWeapon) await grantWeapon(cid, casterId, combat.grantsWeapon, spell.name, slotLevel);
          if (combat?.grantsCompanion) {
            for (let n = companionsWanted(char, spell, slotLevel); n > 0; n--) await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell), { slotLevel, chosenMode })); // Animate Objects: several
            await rememberFamiliar(cid, casterId, familiar);
          }
          if (combat?.followingObject) await placeFollowingObject(cid, casterId, casterName, combat.followingObject, spell);
          const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
          void postChat(cid, msg, [casterId]);
        }
        // Self-buff concentration spells (Detect Magic, Antimagic Field, ...) previously
        // returned above without starting concentration — harmless while none of them had
        // `hooks` a break needed to tear down, but wrong the moment one is cast alongside
        // another concentration spell (2024 rules auto-end the older one).
        if (requiresConcentration(spell)) {
          await startConcentrating(cid, casterId, spell.name, [casterId]);
        }
        return;
      }

      const engine = getStateEngine(cid);

      // No attack roll, no save — every target simply gets the effect (Hunter's Mark, Magic
      // Missile, Bless/Aid). Two shapes share this branch:
      //  - autoHit (Hunter's Mark, Witch Bolt redirects): the CASTER owns any hooks — it's their
      //    mark/bolt tracking a target, torn down if the caster loses concentration.
      //  - plain no-save buffs (Bless, Aid): each TARGET owns their own hook — it's their
      //    buff, not the caster's — and concentration links to every buffed ally, not the caster.
      // Multiple targets (Magic Missile's darts, Bless's up to three allies) resolve one at a
      // time, staggered, rather than all landing in the same instant.
      if (combat?.obscuresArea && originGx !== undefined && originGy !== undefined) {
        const base = combat.area ?? { shape: 'sphere' as const, size: 20, origin: 'point' as const };
        const grown = { ...base, size: base.size + (combat.areaGrowthPerSlotFt ?? 0) * Math.max(0, slotLevel - spell.level) };
        placeHazardCells(cid, { gx: originGx, gy: originGy }, grown, { obscures: true, darkness: combat.obscuresArea.darkness, durationRounds: combat.obscuresArea.durationRounds }, encounter, { casterId, name: spell.name }, combat.hazardVisual);
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
      }

      if (combat?.placesIllusion && originGx !== undefined && originGy !== undefined) {
        placeIllusion(cid, casterName, casterId, spellSaveDc(engine, char, spell.name), spell.name, combat.area?.size ?? 5, originGx, originGy, combat.movesIllusion?.rangeFt);
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
      }

      if (combat?.revealsSpells) await revealToCaster(cid, casterId, casterName, spell, targetIds);

      if (combat?.autoHit || !combat?.save) {
        const hookOwnerIsCaster = !!combat?.autoHit;
        const healAbility = spellcastingAbilityFor(char, spell.name);
        const healAbilityMod = statMod(char.stats[healAbility]);
        // Computed even for spells with no save of their own — a plain-hooks spell can still
        // carry a hook that rolls its own save later (Sanctuary's sanctuaryWard, read via ctx.dc
        // same as recurringDamage's saveToEnd), frozen at the caster's stats now same as any DC.
        const dc = spellSaveDc(engine, char, spell.name);
        const currentWorldTimeSecs = combat?.hooks?.length ? await getWorldTimeSecs(cid) : undefined;
        // Curses that target-lock via a caster-owned hook (Hunter's Mark, Hex) — captured here so
        // the "marked" token icon can be raised once concentration is confirmed below.
        let markedTarget: { targetId: string; targetName: string } | undefined;
        const cursedIds: string[] = [];
        let healedOther = false;
        let first = true;
        // A spell that names its target count (Magic Missile's darts, Bless's three) gets no more than the slot buys.
        // A spell that only lays terrain (Fog Cloud) has nothing to do to the creatures inside it.
        const terrainOnly = !!combat?.obscuresArea && !combat.hooks?.length && !combat.onHit?.length;
        const picked = terrainOnly ? [] : combat?.targetsMax !== undefined ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : targetIds;
        // Preserve Life: one pool split among the picks (Bloodied ones only, none past half).
        const poolShares = combat?.healPool !== undefined
          ? healPoolShares(combat.healPool, picked.flatMap(id => encounter.findParticipant(id) ?? []).filter(p => !p.isDead()))
          : undefined;
        for (const targetId of picked) {
          if (!first) await sleep(500);
          first = false;
          if (encounter.ended) return;

          const participant = encounter.findParticipant(targetId);
          if (!participant || participant.isDead()) continue;

          if (combat?.stabilizesTarget) await stabilizeParticipant(cid, participant);

          if (combat?.hooks?.length) {
            // A mark is the caster's (Hex's extra damage), but a curse on the creature itself belongs to it (Hex's check Disadvantage).
            const hookCtx = { casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1, dc, currentWorldTimeSecs, casterAbilityMod: healAbilityMod, chosenDamageType, chosenSkill, chosenAbility, chosenMode };
            await registerSpellHooks(engine, combat.hooks.filter(h => !hookOwnerIsCaster || !h.onTarget), spell.name, {
              ...hookCtx, ownerId: hookOwnerIsCaster ? casterId : targetId, markedTargetId: hookOwnerIsCaster ? targetId : undefined,
            });
            const cursed = hookOwnerIsCaster ? combat.hooks.filter(h => h.onTarget) : [];
            if (cursed.length) {
              await registerSpellHooks(engine, cursed, spell.name, {
                ...hookCtx, ownerId: targetId, targetCreatureType: spellTypeOf(cid, participant),
              });
              cursedIds.push(targetId);
            }
            if (hookOwnerIsCaster) markedTarget = { targetId, targetName: participant.name };
          }

          // Instant auto-hit damage on the spot (Witch Bolt redirects, Magic Missile darts) — no
          // roll, applies immediately rather than waiting on a hook, so redirecting to a new
          // target each activation needs no persistent mark to track.
          const targetType: CreatureType = spellTypeOf(cid, participant);
          const rolledDamage = rollApplicableDamage(combat?.onHit, targetType, char.level ?? 1, slotLevel, chosenDamageType, undefined, empowerDice(char, spell));
          if (rolledDamage) {
            const dmgCtx = await engine.trigger('beforeDamage', {
              sourceId: casterId, targetId, targetName: participant.name,
              amount: rolledDamage.total, damageType: rolledDamage.damageType, sourceName: spell.name,
            });
            const damage = Math.max(0, dmgCtx.amount);
            if (participant.isPlayer) {
              await applyDamageToPlayer(cid, participant, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
            } else if (participant.creature) {
              await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, damageType: rolledDamage.damageType, via: 'spell' });
            }
            await engine.trigger('afterDamage', dmgCtx);
            const visual = impactVisualFor(spell.combat, rolledDamage.damageType);
            toFight(encounter).emit('combat:effect:impact', { targetId, targetName: participant.name, color: visual.color, style: visual.style });
          }

          // Life 17 Supreme Healing: a spell's healing dice at their highest.
          const rolled = rollApplicableHeal(combat?.onHit, char.level ?? 1, slotLevel, healAbilityMod, hasFeature(char, 'Supreme Healing') || healingMaxed(cid, targetId)); // Beacon of Hope
          const share = poolShares?.get(targetId);
          const rolledHeal = rolled ? { total: rolled.total + discipleOfLife(char, slotLevel) } : share ? { total: share } : undefined;
          if (rolledHeal) {
            if (targetId !== casterId) healedOther = true;
            if (participant.isPlayer) {
              applyHealingToPlayer(cid, participant, targetId, rolledHeal.total, spell.name, casterId);
            } else if (participant.creature) {
              applyHealingToCreature(cid, targetId, rolledHeal.total);
            }
          }

          const verb = rolledDamage ? 'hits' : rolledHeal ? 'heals' : (hookOwnerIsCaster ? 'marks' : 'blesses');
          console.log(`[spell-mark] ${casterName} ${verb} ${participant.name} with ${spell.name}`);
          const msg = { text: `${casterName} ${verb} ${participant.name} with ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
          void postChat(cid, msg, [casterId]);
        }
        if (healedOther) blessedHealer(cid, encounter, char, slotLevel, spell.name);
        markWandCoreTargets(cid, char, spell, picked);

        if (requiresConcentration(spell)) {
          // The old concentration already came down when the cast was paid for — this just records the new one.
          await startConcentrating(cid, casterId, spell.name, hookOwnerIsCaster ? [casterId, ...cursedIds] : targetIds, [], undefined, concentrationSecsAt(spell, slotLevel));
          if (markedTarget) {
            encounter.marks.set(casterId, { ...markedTarget, spellName: spell.name });
            if (spell.name === "Hunter's Mark") await huntersLore(cid, char, markedTarget.targetId);
            toFight(encounter).emit('combat:mark', { casterId, ...markedTarget, spellName: spell.name, active: true });
          }
        }
        return;
      }

      await engine.trigger('beforeSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });

      // A feature spell casts with its own ability (Breath Weapon's Con, Divine Spark's Wis) — spellcastingAbilityFor reads FEATURE_SPELLS.
      const casterSpellAbility = spellcastingAbilityFor(char, spell.name);
      const casterAbilityMod = statMod(char.stats[casterSpellAbility]);
      const dc = spell.combat?.fixedDc ?? spellSaveDc(engine, char, spell.name, casterSpellAbility); // a given breath keeps its caster's DC

      const saveAbility = combat?.save?.ability ?? casterSpellAbility;
      const halfOnSave = combat?.save?.halfOnSave ?? false;
      // A spell whose effect depends on the word chosen (Command) carries one hook set per word; the first word is the default.
      const command = combat?.commandEffects ? combat.commandEffects[chosenCommand ?? combat.commandOptions?.[0] ?? ''] ?? { hooks: [] } : undefined;
      const effectiveOnHit = combat?.onHit;
      const picked = combat?.hookOptions ? combat.hookOptions[chosenMode ?? ''] ?? Object.values(combat.hookOptions)[0] : undefined; // Calm Emotions' pick
      const effectiveHooks = command?.hooks ?? picked ?? combat?.hooks;

      // Entangle / Grease / Create Bonfire: the ground the spell lays — Difficult Terrain, and/or ground that makes whoever enters it or
      // ends a turn in it save (burning, or falling Prone). One set of cells carries both, so a cell is never drawn or pruned twice.
      const hazardArea = combat?.area ?? { shape: 'cube' as const, size: 10, origin: 'point' as const };
      const hazardOrigin = originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined;
      const hz = combat?.hazardSave;
      const hzDmg = hz ? combat?.onHit?.find(e => e.type === 'damage') : undefined;
      const hzDice = hzDmg ? (resolveSpellDamageDice(hzDmg.scaling, char.level ?? 1, slotLevel) ?? hzDmg.scaling?.base) : undefined;
      const saveEffect = hz && (hzDice || hz.condition || hz.appliesHooks || hz.pushFt)
        ? { id: randomUUID(), ability: saveAbility, dc, dice: hzDice, damageType: hzDice ? hzDmg?.damageType ?? 'Fire' : undefined, condition: hz.condition, oncePerTurn: hz.oncePerTurn ?? true,
          turnTrigger: hz.turnTrigger, pushFt: hz.pushFt, ...(hz.breaksConcentration ? { breaksConcentration: true } : {}), ...(hz.losesActions ? { losesActions: true } : {}), ...(hz.appliesHooks ? { hookSpell: { name: spell.name, slotLevel, casterLevel: char.level ?? 1 } } : {}) }
        : undefined;
      if (hazardOrigin && (combat?.difficultTerrain || saveEffect)) {
        placeHazardCells(cid, hazardOrigin, hazardArea, {
          multiplier: combat?.difficultTerrain?.multiplier, durationRounds: combat?.difficultTerrain?.durationRounds ?? hz?.durationRounds ?? 10, saveEffect,
        }, encounter, { casterId, name: spell.name }, combat?.hazardVisual, aimGx !== undefined && aimGy !== undefined ? { gx: aimGx, gy: aimGy } : undefined);
        if (hz?.ignites) await igniteObjectsIn(cid, encounter, { gx: Math.round(originGx!), gy: Math.round(originGy!) }, hazardArea.size);
        if (hz?.douses) await extinguishArea(cid, encounter, { gx: Math.floor(originGx!), gy: Math.floor(originGy!) }, hazardArea.shape === 'cube' ? hazardArea.size : hazardArea.size * 2); // Sleet Storm
      }

      // "Flammable objects in the area that aren't worn or carried start burning" (Burning Hands): the template the caster aimed picks the props.
      if (combat?.ignitesFlammable && combat.area && originGx !== undefined && originGy !== undefined) {
        await igniteObjectsInArea(cid, encounter, combat.area, { gx: originGx, gy: originGy }, { gx: aimGx ?? originGx + 1, gy: aimGy ?? originGy }, combat.area.origin === 'self' || spellRangeFeet(spell) <= 0);
      }

      const chars = await listCharacters(cid);
      const outcomes: SpellSaveOutcome[] = [];
      const hookedTargetIds: string[] = [];
      const directConditions: { targetId: string; name: Condition }[] = [];
      const currentWorldTimeSecs = effectiveHooks?.length ? await getWorldTimeSecs(cid) : undefined;

      // "Each creature of your choice": only those hostile to the caster (see SpellCombatMeta.excludesAllies).
      const casterParticipant = encounter.findParticipant(casterId);
      const hostileToCaster = new Set(casterParticipant ? encounter.hostilesOf(casterParticipant).map(p => p.id) : []);
      // Forcing a saving throw is hostile: it ends a Friends the caster is holding (a new Friends replaces the old).
      await endHostilityCharms(cid, casterId);
      const hostileIds = combat?.excludesAllies && casterParticipant ? new Set(encounter.hostilesOf(casterParticipant).map(p => p.id)) : undefined;

      // Careful Spell: up to the Charisma modifier (at least one) of the caster's own side in it save outright and take
      // nothing on the save. Heightened Spell: the first of the other side saves with Disadvantage.
      const sideOfCaster = (id: string) => !!casterParticipant && encounter.findParticipant(id)?.teamId === casterParticipant.teamId;
      // Sculpt Spells (Evoker 6): an Evocation spell's 1 + its level of the others on the caster's side, the same outright save
      // and nothing on it. ponytail: RAW, any creatures the evoker can see — allies are the pick nearly every time.
      const sculpted = spell.school === 'Evocation' && hasFeature(char, 'Sculpt Spells') ? targetIds.filter(id => id !== casterId && sideOfCaster(id)).slice(0, 1 + slotLevel) : [];
      const careful = new Set([...(combat?.metamagic?.includes('Careful Spell') ? targetIds.filter(sideOfCaster).slice(0, Math.max(1, statMod(char.stats.cha))) : []), ...sculpted]);
      const heightened = combat?.metamagic?.includes('Heightened Spell') ? targetIds.find(id => !sideOfCaster(id)) : undefined;

      let firstTarget = true;
      // A spell that names its target count (Command, Charm Person, Bane) gets no more than the slot buys.
      // A thrown object's targets are whoever stands in its path, in flight order — not what the client listed.
      const launch = combat?.launchesObject ? planLaunch(cid, encounter, targetIds, combat.launchesObject.rangeFt) : undefined;
      let launchStruck: { id: string; damageRoll: number | undefined } | undefined;
      const savePicked = combat?.hazardSave?.noCastSave ? [] : launch ? launch.creatureIds : combat?.targetsMax !== undefined ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : targetIds;
      await endTethersOnCasterTargets(cid, casterId, savePicked.filter(id => hostileToCaster.has(id))); // a spell on an enemy ends a Compelled Duel on anyone else
      for (const targetId of savePicked) {
        if (hostileIds && !hostileIds.has(targetId)) continue;
        if (combat?.excludesCaster && targetId === casterId) continue; // Earth Tremor: "each creature other than you"
        if (!firstTarget) await sleep(500);
        firstTarget = false;
        if (encounter.ended) return;

        const participant = encounter.findParticipant(targetId);
        if (!participant || participant.isDead()) continue;

        let targetChar: Character | undefined;
        if (participant.isPlayer) {
          targetChar = chars.find(c => c.id === targetId || c.name === participant.name);
          if (!targetChar) continue;
        }
        const saveStats = targetChar?.stats ?? participant.creature?.stats;
        if (!saveStats) continue;
        // Cover from wherever the effect starts (2024 PHB): Total cover shields the target entirely;
        // Half/Three-Quarters add to a Dexterity save unless the spell ignores cover (Sacred Flame).
        const effectOrigin = effectOriginCell(combat, originGx, originGy, positionsOf(cid, casterName)[casterName]);
        const coverEffect = effectOrigin
          ? coverSaveEffect(cid, effectOrigin, participant.isPlayer ? participant.name : participant.id, saveAbility, !!combat?.ignoresCover, [casterName])
          : { blocked: false, modifiers: [] };
        if (coverEffect.blocked) continue;
        // Same modifier set every other save reads (rollSave) — Bless/Bane/Mind Sliver included.
        const aura = await auraSaveLines(cid, targetId, saveAbility);
        let breakdown = (await runRoll(cid, { rollerId: targetId, rollerName: participant.name, kind: 'save', label: `${spell.name} save`, ability: saveAbility, dcs: [dc] },
          () => rollSave(engine, targetId, saveStats, targetChar ?? participant.creature ?? {}, targetChar, saveAbility, [combat?.advantageIfFighting && hostileToCaster.has(targetId) && adv(`${casterName} is fighting it`), heightened === targetId && dis('Heightened Spell'), !!combat?.saveDisadvantageIf?.creatureTypes.includes(spellTypeOf(cid, participant)) && dis(`${spellTypeOf(cid, participant)}: ${spell.name}`)], effectConditions(effectiveOnHit, effectiveHooks), [...coverEffect.modifiers, ...aura, ...spellbreakerLines(targetChar, true)]))).breakdown;
        const d20 = keptDie(breakdown);
        const saveBonus = breakdown.total - d20;
        // Friends: automatic success against a non-Humanoid, against someone you're fighting, or on a
        // repeat cast within the cooldown. The roll above still shows, but cannot fail.
        const gateType: CreatureType = spellTypeOf(cid, participant);
        const autoSaveReason =
          combat?.affectsOnly && !combat.affectsOnly.includes(gateType) ? `${participant.name} isn't a ${combat.affectsOnly.join(' or ')}`
          : combat?.autoSavesIfHostile && hostileToCaster.has(targetId) ? `you're fighting ${participant.name}`
          : combat?.autoSavesIf && ((combat.autoSavesIf.species?.some(sp => sp === targetChar?.species || sp === participant.creature?.species || participant.name.toLowerCase().split(/\W+/).includes(sp.toLowerCase()))) || combat.autoSavesIf.creatureTypes?.includes(gateType)) ? `${participant.name} doesn't sleep or tire`
          : combat?.cooldownGameSecs && (engine.getHooksOwnedBy(targetId, 'castMarker') as CastMarkerHook[]).some(h => h.source === `${spell.name} (cooldown)` && h.casterId === casterId) ? `you've cast ${spell.name} on ${participant.name} too recently`
          : undefined;
        const saveCtx = await engine.trigger('beforeSave', {
          casterId, targetId, targetName: participant.name,
          targetIsPlayer: participant.isPlayer,
          spellName: spell.name,
          ability: saveAbility,
          dc,
          d20,
          saveBonus,
          total: d20 + saveBonus,
          saved: d20 + saveBonus >= dc,
          autoSucceeds: !!autoSaveReason,
          againstConditions: effectConditions(effectiveOnHit, effectiveHooks),
        });
        if (encounter.ended) return;

        // Re-derived from the context, so a hook that moved the DC or the bonus is reflected
        // before afterSave (and everything downstream) reads the outcome.
        saveCtx.total = saveCtx.d20 + saveCtx.saveBonus;
        saveCtx.saved = saveCtx.total >= saveCtx.dc;
        breakdown = reconcile(breakdown, saveCtx.d20, saveCtx.saveBonus);
        await engine.trigger('afterSave', saveCtx);
        if (encounter.ended) return;
        // A reaction at this stage (Silvery Barbs rerolling the d20) may have changed the die.
        saveCtx.total = saveCtx.d20 + saveCtx.saveBonus;
        saveCtx.saved = saveCtx.total >= saveCtx.dc;
        breakdown = reconcile(breakdown, saveCtx.d20, saveCtx.saveBonus);

        const roll = saveCtx.d20;
        const total = saveCtx.total;
        if (autoSaveReason) console.log(`[spell-save] ${participant.name} automatically succeeds against ${spell.name} — ${autoSaveReason}`);
        // A boss may turn a failed save that would lay a condition into a success (combat/legendary.ts).
        // Paralyzed, Petrified, Stunned, Unconscious: a Strength or Dexterity save fails outright.
        const outright = failsSaveOutright(participant.isPlayer ? targetChar?.conditions : participant.creature?.conditions, saveAbility);
        const saved = !(combat?.alliesWilling && !hostileToCaster.has(targetId)) && (careful.has(targetId) || (saveCtx.saved && !outright) || !!autoSaveReason || await legendaryResists(cid, participant.creature, effectConditions(effectiveOnHit, effectiveHooks).length > 0));
        console.log(`[spell-save] ${participant.name} vs ${spell.name} DC${saveCtx.dc}: d20=${roll}${fmtMod(saveCtx.saveBonus)}=${total} — ${saved ? 'SAVE' : 'FAIL'}`);

        // What was commanded, and whether it took.
        if (command && chosenCommand) {
          const cmdMsg = {
            text: saved ? `${participant.name} resists the command.` : `${participant.name} is commanded: "${chosenCommand}"!`,
            senderName: 'System', timestamp: Date.now(),
          };
          void postChat(cid, cmdMsg, [casterId]);
        }

        const targetType: CreatureType = spellTypeOf(cid, participant);
        const targetSize = participant.isPlayer && targetChar ? characterSize(targetChar) : (participant.creature?.size ?? 'Medium');
        const conditionEffects = (effectiveOnHit ?? []).filter(e => e.type === 'condition' && effectApplies(e, targetType, targetSize));
        const forcedMove = (effectiveOnHit ?? []).find(e => (e.type === 'push' || e.type === 'pull') && effectApplies(e, targetType, targetSize));

        // Lightning Lure-style pull: damage only lands if the pull actually ends the target
        // within requireEndWithinFt of the caster — resolved as a dry run here (same
        // deterministic resolveForcedMovement the real move below performs) purely to gate
        // damage; the token doesn't actually move until the block further down.
        let pullDamageGateOk = true;
        if (!saved && forcedMove?.distance && forcedMove.requireEndWithinFt !== undefined) {
          const positions0 = positionsOf(cid, casterName);
          const casterPos0 = positions0[casterName] ?? positions0[casterId];
          const targetPos0 = positions0[targetId] ?? positions0[participant.name];
          if (casterPos0 && targetPos0) {
            const dungeon0 = dungeonOf(cid, casterName);
            const occupied0 = takenCells(fightOf(cid, targetId), positions0, positions0[targetId] ? targetId : participant.name);
            const dryMove = resolveForcedMovement(
              dungeon0?.cells, occupied0, targetPos0.gx, targetPos0.gy, casterPos0.gx, casterPos0.gy,
              forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push',
              dungeon0 ? closedDoorCells(dungeon0, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
            );
            const endDistFt = Math.max(Math.abs(dryMove.gx - casterPos0.gx), Math.abs(dryMove.gy - casterPos0.gy)) * 5;
            pullDamageGateOk = endDistFt <= forcedMove.requireEndWithinFt;
          }
        }

        let damage: number | undefined;
        let resistances: DamageContext['resistances'];
        // Toll the Dead's bigger die against a target already missing HP — a target-condition
        // swap of the whole onHit set rather than a stacking bonus, so it needs its own field
        // instead of reusing appliesIf (which sums every matching effect together).
        const woundedOnHit = combat?.onHitIfTargetMissingHp?.length && hpOf(participant) < maxHpOf(participant)
          ? combat.onHitIfTargetMissingHp : effectiveOnHit;
        const rolledDamage = rollApplicableDamage(woundedOnHit, targetType, char.level ?? 1, slotLevel, chosenDamageType, casterAbilityMod, empowerDice(char, spell));
        // Evoker 3 Potent Cantrip: a made save against your cantrip still takes half its damage (and nothing else of it).
        const potent = spell.level === 0 && hasFeature(char, 'Potent Cantrip');
        const evading = evades(targetChar, saveAbility, halfOnSave || potent); // Evasion: none on a made Dex save, half on a failed one
        if (rolledDamage && (!saved || ((halfOnSave || potent) && !careful.has(targetId) && !evading)) && pullDamageGateOk) {
          const dmgCtx = await engine.trigger('beforeDamage', {
            sourceId: casterId, targetId, targetName: participant.name,
            amount: saved || evading ? Math.floor(rolledDamage.total / 2) : rolledDamage.total,
            damageType: rolledDamage.damageType, sourceName: spell.name, saved,
          });
          damage = Math.max(0, dmgCtx.amount);
          resistances = dmgCtx.resistances;

          // Both branches go through the shared appliers so a kill here clears turn order,
          // triggers the victory check, and fires onDown/onKill — the player branch used to
          // inline its own HP write and skipped all three.
          if (participant.isPlayer && targetChar) {
            await applyDamageToPlayer(cid, participant, damage, { charId: targetChar.id, sourceId: casterId, damageType: rolledDamage.damageType });
          } else if (participant.creature) {
            await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, damageType: rolledDamage.damageType, via: 'spell' });
          }
          await engine.trigger('afterDamage', dmgCtx);
        }

        const conditionsApplied = !saved
          ? conditionEffects.map(e => e.condition).filter((c): c is NonNullable<typeof c> => !!c)
          : undefined;

        if (conditionsApplied?.length) {
          for (const name of conditionsApplied) {
            await applyCondition(cid, targetId, name, casterId);
            // Linked to the concentration below so they end with the spell (clearing twice is harmless).
            directConditions.push({ targetId, name });
          }
        }

        // Lingering effects attach to whoever failed — Tasha's Caustic Brew coating a creature
        // in acid that ticks at the start of each of its turns until the spell ends.
        if (saved && !autoSaveReason && combat?.hooksOnSave?.length) await registerSpellHooks(engine, combat.hooksOnSave, `${spell.name} (saved)`, { ownerId: targetId, casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1, dc, currentWorldTimeSecs });
        if (!saved && effectiveHooks?.length) {
          await registerSpellHooks(engine, effectiveHooks, spell.name, {
            ownerId: targetId,
            casterId,
            casterLevel: char.level ?? 1,
            slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
            targetCreatureType: targetType,
            dc, chosenAbility, // Contagion's picked ability
            currentWorldTimeSecs,
          });
          hookedTargetIds.push(targetId);
        }
        // Friends: remember this cast so a repeat on the same creature inside the cooldown can't fail.
        if (combat?.cooldownGameSecs) {
          await registerSpellHooks(engine, [{ type: 'castMarker', duration: { until: 'gameTime', gameSecs: combat.cooldownGameSecs } }], `${spell.name} (cooldown)`, {
            ownerId: targetId, casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1,
            currentWorldTimeSecs: await getWorldTimeSecs(cid),
          });
        }

        if (!saved && forcedMove?.distance) {
          const positions = positionsOf(cid, casterName);
          const casterPos = positions[casterName] ?? positions[casterId];
          const targetKey = positions[targetId] ? targetId : participant.name;
          const targetPos = positions[targetKey];
          if (casterPos && targetPos) {
            const dungeon = dungeonOf(cid, casterName);
            const occupied = takenCells(fightOf(cid, targetId), positions, targetKey);
            const doorBlocked = dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined;
            // Infestation: a d4 picks the direction, and only a creature that can actually walk 5 ft goes anywhere.
            const moved = forcedMove.randomDirection
              ? ((await effectiveSpeedFor(cid, targetId, participant.creature?.speed ?? (targetChar ? speedFt(targetChar) : 30))) >= 5
                ? randomForcedStep(dungeon?.cells, occupied, targetPos.gx, targetPos.gy, rollDice('1d4'), doorBlocked)
                : targetPos)
              : resolveForcedMovement(
                dungeon?.cells, occupied, targetPos.gx, targetPos.gy, casterPos.gx, casterPos.gy,
                forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push', doorBlocked, cellsOfId(cid, targetId),
              );
            if (moved.gx !== targetPos.gx || moved.gy !== targetPos.gy) {
              positions[targetKey] = moved;
              toDungeonOf(cid, targetKey).emit('token:moved', { tokenId: targetKey, gx: moved.gx, gy: moved.gy });
            }
          }
        }

        // Dissonant Whispers: a target that fails must use its Reaction, if it has one, to run from the caster by the safest route.
        if (!saved && effectiveOnHit?.some(e => e.type === 'reactionMove') && participant.trySpend('reaction')) {
          emitResources(cid, participant);
          const fled = await compelledWalk(cid, participant, casterId, 'away', { safely: true });
          void postChat(cid, { text: fled ? `${participant.name} flees from ${casterName}.` : `${participant.name} has nowhere to flee.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        }

        // Plays whenever the spell actually landed on this target — damage, or (on a failed
        // save) a lingering condition/hook/forced-move with no damage of its own (Faerie Fire).
        if (damage !== undefined || !saved) {
          const visual = impactVisualFor(spell.combat, rolledDamage?.damageType);
          toFight(encounter).emit('combat:effect:impact', { targetId, targetName: participant.name, color: visual.color, style: visual.style });
        }

        outcomes.push({
          targetId,
          targetName: participant.name,
          isPC: participant.isPlayer,
          roll,
          breakdown,
          total,
          dc,
          saved,
          damage,
          damageType: rolledDamage?.damageType,
          resistances,
          conditionsApplied,
          remainingHp: participant.isPlayer ? participant.currentHp : participant.creature?.currentHp,
          targetDead: participant.isDead(),
        });
        // "On a failed save, the object strikes the target and stops moving."
        if (launch && !saved) { launchStruck = { id: targetId, damageRoll: rolledDamage?.total }; break; }
      }
      markWandCoreTargets(cid, char, spell, savePicked);
      if (combat?.areaHeal) await healOneInArea(cid, encounter, casterId, spell, savePicked, combat.areaHeal);

      // The object comes to rest, and takes the damage of whatever it struck — a creature or a wall.
      if (launch) {
        const hitDamage = launchStruck ? launchStruck.damageRoll : launch.hitSolid ? rollApplicableDamage(combat?.onHit, 'Construct', char.level ?? 1, slotLevel)?.total : undefined;
        await landObject(cid, launch, launchStruck?.id, hitDamage);
      }

      if (requiresConcentration(spell)) {
        await startConcentrating(cid, casterId, spell.name, hookedTargetIds, directConditions);
      }

      const result: SpellSaveResult = { casterName, spellName: spell.name, dc, saveAbility, slotLevel: spell.level, outcomes };
      toFight(encounter).emit('combat:spell:save:result', result);

      if (outcomes.length) {
        void postFlavourInOrder(cid, (async () => {
          const config = await getConfig();
          if (!hasFeatureProvider(config, 'combatNarration')) return null;
          return generateSpellSaveFlavour(result, getFeatureProvider(config, 'combatNarration'));
        })(), text => postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [casterId])); // per-hit flavour stays unvoiced — only the aftermath is narrated
      }
}
