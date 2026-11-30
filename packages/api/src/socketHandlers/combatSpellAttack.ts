import type { DamageContext, StoredFamiliar, Spell, SpellAttackResult, RollBreakdown, RollModifier, AttackContext, AbilityKey } from 'shared';
import { maskedType } from '@/combat/runtime/magicAura.ts';
import { feetApart } from '@/combat/runtime/proximity.ts';
import { critsFromClose } from '@/combat/conditions/restrictions.ts';
import { hasFeature, overwhelmingStrike, focusAttackLines, COVER_BONUS, castingBlocker, withWandDamageType, asCastBy, featureSpellFor, trySpendResource, wandCoreAttackLines, spellcastingAbilityFor, statMod, spellRangeFeet, resolveForcedMovement, effectApplies, actionCostFromCastingTime, requiresConcentration, closedDoorCells, spellTargetCount } from 'shared';
import { getCharacter, listCharacters, getConfig, getHouseRules, updateCharacter } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateCombatFlavour, postFlavourInOrder } from '../session-processor/imagePrompts.ts';
import { logError } from '../logger.ts';
import { io, campaignRoom, fightOf, toFight, positionsOf, dungeonOf, playerSocketIds, getStateEngine, STAT_FULL, toDungeonOf } from '../state.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { attackRollMods } from '../combat/stateEngine/hooks/RollModifierHook.ts';
import { spellSaveDc } from '../combat/stateEngine/hooks/DcModifierHook.ts';
import { rollD20, keptDie, withModifiers, reconcile, sumModifiers, rollDice, rollApplicableDamage, rollChainableDamage, resolveHit, maxDiceValue, exhaustionLine } from '../combat/dice.ts';
import { applyDamageToCreature, bladeWardPenalty, endHostilityCharms, applyHealingToPlayer } from '../combat/runtime/damage.ts';
import { findPart, partStruck } from '../combat/bodyParts.ts';
import { finaleTells } from '../combat/finishHim.ts';
import { trySpendSpellCast } from '../combat/runtime/resources.ts';
import { scrollCastFor } from '../combat/runtime/scrollCasts.ts';
import { emitSpellVfx } from '../combat/runtime/shared.ts';
import { breakSanctuaryOn, actedOffensively } from '../combat/runtime/statusEffects.ts';
import { startConcentrating, concentrationLinkOf, breakConcentration } from '../combat/runtime/concentration.ts';
import { spellRangeBlocker } from '../combat/runtime/range.ts';
import { sightBlocker } from '../combat/runtime/invisibility.ts';
import { hutBlocksSpell } from '@/combat/runtime/magicCircle.ts';
import { resolveSpellAttackOnObject } from '../combat/runtime/objects.ts';
import { coverFrom } from '../combat/runtime/cover.ts';
import { takenCells } from '../combat/runtime/movement.ts';
import { endTethersOnCasterTargets } from '../combat/runtime/tether.ts';
import { postChat } from '../partyGroups.ts';
import { sleep, cellsOfId, resolveSplashAoE, trySpendAction, dimensionalTravel, pickChainTarget, impactVisualFor } from './combatHelpers.ts';
import { empowerDice, metamagicSpell, spendMetamagic } from '../combat/runtime/metamagic.ts';
import { attackRollStages } from '../combat/runtime/rollPipeline.ts';
import { studiedAttacks } from '@/combat/stateEngine/tacticalMaster.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { spellModeSources, resolvePlayerAttack } from './combatAttack.ts';

/** What a cast of a non-attack spell carries — the `combat:spell:cast` socket payload, also what an AI-controlled party member's turn sends. */
export interface SpellCastPayload {
  casterId: string; casterName: string; spell: Spell; slotLevel: number; targetIds: string[];
  chosenDamageType?: string; chosenCommand?: string; chosenSkill?: string; chosenAbility?: AbilityKey; chosenMode?: string; chosenFamiliar?: StoredFamiliar;
  originGx?: number; originGy?: number; aimGx?: number; aimGy?: number;
  /** Cast as a Ritual (chat: /ritual): out of a fight only, no slot, 10 extra minutes. */
  ritual?: boolean;
  /** The plan an omen spell asks about (Augury: runtime/augury.ts). */
  question?: string;
  /** Read off this Spell Scroll in the caster's inventory (combat/runtime/scrolls.ts) — the socket handler's, not resolvePlayerSpellCast's. */
  scrollId?: string;
  /** A magic item's power or spell (combat/runtime/magicItems.ts) — the socket handler's too. */
  itemCast?: { itemId: string; part: number };
  /** A Sorcerer's Metamagic options shaping this cast (runtime/metamagic.ts; two with Sorcery Incarnate) — in a fight only. */
  metamagic?: string[];
}

/**
 * The client names a player's token by name (Canvas keys positions that way), so a click on an ally or on yourself
 * arrives as "Viper", not the character id. Hooks, conditions and the sheet all key on the id: a hook registered
 * under the name never matched an attack on its owner (Mage Armor did nothing). Every id is rewritten to the real one here.
 */
export async function canonicalTargetIds(cid: string, casterId: string, ids: string[]): Promise<string[]> {
  const encounter = fightOf(cid, casterId);
  const chars = ids.some(id => !encounter?.findParticipant(id)) ? await listCharacters(cid) : [];
  // A creature that's vanished (Banishment, Blink, Hurl Through Hell) can't be targeted from the battlefield.
  return ids.map(id => encounter?.findParticipant(id)?.id ?? chars.find(c => c.id === id || c.name === id)?.id ?? id).filter(id => id === casterId || !isVanished(cid, id));
}

export async function resolvePlayerSpellAttack(
  campaignId: string,
  { casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, targetPart, metamagic }: {
    casterId: string; casterName: string; targetIds: string[]; spell: Spell; slotLevel: number; chosenDamageType?: string;
    /** A Sorcerer's Metamagic options shaping this cast (runtime/metamagic.ts). */
    metamagic?: string[] | undefined;
    /** A targeted attack's body part on targetIds[0] — every beam at that creature aims at it (see resolvePlayerAttack). */
    targetPart?: string | undefined;
  },
): Promise<{ hit: boolean } | undefined> {
      const cid = campaignId;
      const encounter = fightOf(cid, casterId);
      if (!encounter || !targetIds.length) return;
      targetIds = await canonicalTargetIds(cid, casterId, targetIds);
      const aimedAt = targetIds[0];
      if (spell.combat?.reactionTrigger) return; // reaction spells are cast from the reaction offer only

      const char = await getCharacter(cid, casterId);
      if (!char) return;
      // Can't cast at all (untrained armor, a dead wand in hand): refused before the action is spent.
      const cantCast = castingBlocker(char);
      if (cantCast) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: cantCast });
        return;
      }
      // A feature that plays as a spell attack (homebrew Hunter's Echo's learned attack): rebuilt from the sheet so the client's copy
      // can't be spoofed, and paid from its pool instead of a slot — checked here, before the action is spent.
      const feature = featureSpellFor(spell.name);
      let featureUses: Record<string, number> | undefined;
      if (feature) {
        const rebuilt = feature.owns(char) ? feature.build(char, spell) : undefined;
        featureUses = rebuilt ? trySpendResource(char, feature.resourceKey) : undefined;
        if (!rebuilt || !featureUses) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: rebuilt ? `No uses of ${feature.poolLabel} left` : `You don't have ${feature.name}` });
          return;
        }
        spell = rebuilt;
      }
      // A Mimic wand's pick (shared wandCores.ts): the spell is cast as a copy whose damage is all the chosen type.
      spell = asCastBy(char, withWandDamageType(char, spell, chosenDamageType));
      if (metamagic?.length) {
        const shaped = metamagicSpell(cid, char, spell, metamagic, chosenDamageType);
        if ('refusal' in shaped) { const sid = playerSocketIds.get(casterId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason: shaped.refusal }); return; }
        spell = shaped.spell;
      }
      if (targetIds.every(id => encounter.findCreature(id)?.isDead())) return;

      // Redirecting an already-sustained spell (Witch Bolt) is free — no slot, and costs a Bonus
      // Action per RAW rather than the spell's normal casting-time cost (which paid for the
      // original cast already). Reaction-cast spells are never initiated from here — they are
      // offered mid-resolution by ReactionOfferHook, which spends the reaction itself.
      // A sustained beam (Witch Bolt) is only "free" against the target it is already locked on; any other
      // target is a new casting (a slot, and the old arc ends).
      const beam = spell.combat?.sustainedBeam;
      const link = await concentrationLinkOf(cid, casterId, spell.name);
      const free = !!link && (!beam || targetIds[0] === link.targetIds[0]);
      if (beam && free) {
        const refuse = (reason: string) => { const sid = playerSocketIds.get(casterId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); };
        const positions = positionsOf(cid, casterName);
        const from = positions[casterName] ?? positions[casterId];
        const to = positions[targetIds[0]!];
        const distFt = feetApart(cid, casterId, targetIds[0]!) ?? (from && to ? Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5 : 0); // height counts (a flyer)
        if ((encounter.currentRound?.number ?? 1) <= (link.startedRound ?? 0)) { refuse(`${spell.name}'s arc can only be used on a later turn`); return; }
        if (distFt > spellRangeFeet(spell, char.level) || coverFrom(cid, casterName, targetIds[0]!) === 'total') {
          await breakConcentration(cid, casterId);
          refuse(`${spell.name} ends — the target is out of range or behind total cover`);
          return;
        }
      }
      const rangeReason = free ? undefined : sightBlocker(encounter, cid, casterId, spell, targetIds) ?? spellRangeBlocker(encounter, cid, casterId, spell, char.level ?? 1, targetIds) ?? hutBlocksSpell(cid, casterId, spell, targetIds); // a Tiny Hut or a Globe between
      if (rangeReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: rangeReason });
        return;
      }
      const castCost = free ? (spell.combat?.sustainedRecast?.actionCostOverride ?? 'bonusAction') : (spell.combat?.actionCostOverride ?? actionCostFromCastingTime(spell.castingTime)); // Vampiric Touch's next touch is a Magic action
      if (castCost && castCost !== 'reaction' && !trySpendAction(cid, casterId, castCost)) return;
      if (castCost === 'action') dimensionalTravel(cid, char); // the Magic action

      if (featureUses) {
        const nextResourceUses = featureUses;
        await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
        io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
      }
      const castRefusal = free || feature ? null : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
      if (castRefusal) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
        return;
      }
      if (metamagic?.length) await spendMetamagic(cid, char, metamagic);
      let seekingUsed = false; // Seeking Spell rerolls one missed attack per cast

      // ponytail: Chaos Bolt/Chromatic Orb's leap is hardcoded by spell name rather than a
      // generic chain-effect schema field — generalize if a third chaining spell shows up.
      const chainable = spell.name === 'Chaos Bolt' || spell.name === 'Chromatic Orb';
      // A chaining spell draws each bolt as it resolves instead (its type can come off the damage roll).
      if (!chainable) emitSpellVfx(cid, { casterId, casterName, spell, targetIds, chosenDamageType });

      // A fresh concentration casting ends the old one now, before this cast's hooks land — breaking it after
      // (startConcentrating) tears this cast's own same-named hooks down with the old.
      if (requiresConcentration(spell) && !(beam && free)) await breakConcentration(cid, casterId);

      // Casting and attacking end a Sanctuary on you; an attack roll also ends Friends.
      await breakSanctuaryOn(cid, casterId);
      await endHostilityCharms(cid, casterId);
      await endTethersOnCasterTargets(cid, casterId, targetIds);

      const spellAbility = spellcastingAbilityFor(char, spell.name);
      const abilityMod = statMod(char.stats[spellAbility]);
      const charProf = char.proficiencyBonus ?? 2;
      // Bless/Bane — rerolled fresh against every attack, not fixed at cast time (see RollModifierHook).
      // Caster-side, so the same for every target in a chain (Chaos Bolt/Chromatic Orb); Blade
      // Ward is target-side instead and gets added per-target below, inside the loop.
      // Read off a Spell Scroll: the scroll's own attack bonus (SCROLL_TIERS) stands in for the reader's ability and proficiency.
      const scroll = scrollCastFor(casterId, spell.name);
      const baseToHitLines: RollModifier[] = scroll ? [{ label: 'Spell Scroll', value: scroll.attack }, ...attackRollMods(getStateEngine(cid), casterId), ...exhaustionLine(char)] : [
        { label: STAT_FULL[spellAbility.toUpperCase()] ?? spellAbility, value: abilityMod },
        { label: 'Proficiency', value: charProf },
        ...attackRollMods(getStateEngine(cid), casterId),
        ...wandCoreAttackLines(char, spell.school),
        ...focusAttackLines(char),
        ...exhaustionLine(char),
      ];
      const dc = spellSaveDc(getStateEngine(cid), char, spell.name);

      const engine = getStateEngine(cid);
      await engine.trigger('beforeSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });

      const chainCap = spell.name === 'Chromatic Orb' ? Math.max(1, slotLevel) : 8; // Chromatic Orb: at most as many leaps as the slot's level (2024); Chaos Bolt has no RAW cap, safety-capped
      const chainVisited = new Set(targetIds);
      const leapFrom = new Map<string, string>();
      const primaryEffect = spell.combat?.onHit?.find(e => e.type === 'damage');

      // One roll per bolt/blast the slot buys (Spellfire Flare); a client can't ask for more than that.
      const queue = targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max);
      const hitTargetIds: string[] = [];
      let chainJumps = 0;
      let attackIndex = 0;
      let first = true;
      while (queue.length) {
        const targetId = queue.shift()!;
        if (!first) await sleep(500);
        first = false;
        if (encounter.ended) return;

        // "A creature or an object" (Fire Bolt, Eldritch Blast, ...): a prop on the map is a legal target.
        if (spell.combat?.targetsObjects && !encounter.findCreature(targetId)) {
          const attacked = await resolveSpellAttackOnObject({
            cid, casterId, casterName, char, spell, targetId,
            toHitLines: [...baseToHitLines], slotLevel, chosenDamageType, abilityMod,
          });
          if (attacked) attackIndex++;
          continue;
        }
        const creature = encounter.findCreature(targetId);
        if (!creature || creature.isDead()) continue;
        // Cover (2024 PHB): Half +2 / Three-Quarters +5 AC; Total can't be targeted directly.
        const rawCover = coverFrom(cid, casterName, targetId);
        if (rawCover === 'total') {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${creature.name} has total cover` });
          continue;
        }
        const cover = spell.combat?.ignoresCover ? 'none' : rawCover; // Spellfire Flare: no benefit from Half or Three-Quarters Cover
        const part = targetId === aimedAt ? findPart(creature.parts, targetPart) : undefined;
        const creatureAc = creature.ac + COVER_BONUS[cover] + (part?.acMod ?? 0);
        attackIndex++;
        const toHitLines = [...baseToHitLines, ...bladeWardPenalty(cid, targetId, casterId)];
        const attackBonus = sumModifiers(toHitLines);

        // Redirecting an already-sustained spell (Witch Bolt) auto-hits, no roll — only the
        // initial slotted cast is a real attack roll that can miss.
        let roll = 0;
        let breakdown: RollBreakdown | undefined;
        let atkCtx: AttackContext;
        let total: number;
        let hit: boolean;
        if (free && beam) { // a held beam's damage needs no roll (Witch Bolt); a free re-touch still attacks (Vampiric Touch)
          atkCtx = {
            attackerId: casterId, attackerName: casterName,
            targetId, targetName: creature.name, targetIsPlayer: false,
            sourceName: spell.name, d20: 0, attackBonus, ac: creatureAc,
            total: attackBonus, hit: true,
          };
          total = attackBonus;
          hit = true;
        } else {
          const positions = positionsOf(cid, casterName);
          const casterPos = positions[casterName] ?? positions[casterId];
          const targetPos = positions[targetId];
          breakdown = withModifiers(rollD20(spellModeSources(cid, char, casterId, casterName, targetId, creature, casterPos, targetPos), char), toHitLines);
          roll = keptDie(breakdown);
          const caster = fightOf(cid, casterId)?.findParticipant(casterId);
          if (caster) caster.attackRolledThisTurn = true;
          await actedOffensively(cid, casterId); // as for a weapon swing: Advantage on this roll, then the Hide ends
          atkCtx = await engine.trigger('afterAttackRoll', await engine.trigger('beforeAttackRoll', {
            attackerId: casterId, attackerName: casterName,
            targetId, targetName: creature.name,
            targetIsPlayer: false,
            attackKind: 'spell', sourceName: spell.name,
            d20: roll,
            attackBonus,
            ac: creatureAc,
            total: roll + attackBonus,
            hit: resolveHit(roll, attackBonus, creatureAc),
          }));
          if (encounter.ended) return;
          await attackRollStages(cid, atkCtx); // the generic roll stages, after the attack's own

          total = atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
          hit = atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac) && !atkCtx.negatedBy; // Mirror Image
          // Seeking Spell: a miss rerolls the d20 once, and the new roll stands.
          if (!hit && spell.combat?.metamagic?.includes('Seeking Spell') && !seekingUsed) {
            seekingUsed = true;
            atkCtx.d20 = Math.floor(Math.random() * 20) + 1;
            total = atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
            hit = atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac) && !atkCtx.negatedBy; // Mirror Image
          }
          breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);
        }

        // Paralyzed, Unconscious: a hit from within 5 ft is a Critical Hit.
        const isCrit = atkCtx.d20 === 20 || (hit && critsFromClose(creature.conditions, feetApart(cid, casterId, targetId)));
        const struck = hit ? partStruck(creature.parts, part) : part; // as resolvePlayerAttack: an untargeted hit lands on a random part
        const wasBroken = struck?.broken ?? false;
        const rollSpellDamage = () => beam && free
        ? { total: rollDice(beam.damage), formula: beam.damage, damageType: beam.damageType }
        : chainable && primaryEffect
          ? rollChainableDamage(primaryEffect, char.level ?? 1, slotLevel, { deriveTypeFromRoll: spell.name === 'Chaos Bolt', chosenDamageType })
          : rollApplicableDamage(spell.combat?.onHit, maskedType(cid, targetId, creature.creatureType), char.level ?? 1, slotLevel, chosenDamageType, abilityMod, empowerDice(char, spell));
        let rolledDamage = rollSpellDamage();
        if (chainable) emitSpellVfx(cid, { casterId, casterName, spell, targetIds: [targetId], chosenDamageType: rolledDamage?.damageType ?? chosenDamageType, fromId: leapFrom.get(targetId) });
        let critRolls: number[] | undefined;
        if (isCrit && rolledDamage) {
          // Crit: a second pass of the spell's damage dice (maxed under Perkins Crit), summed — 5e
          // doubles dice, not the flat total. The formula stays the one pass; the log doubles it.
          const second = (await getHouseRules(cid)).perkinsCrit ? maxDiceValue(rolledDamage.formula) : rollSpellDamage()?.total;
          if (second !== undefined) {
            critRolls = [rolledDamage.total, second];
            rolledDamage = { ...rolledDamage, total: rolledDamage.total + second };
          }
        }

        // Boon of Irresistible Offense: a natural 20 adds the raised ability score.
        if (atkCtx.d20 === 20 && rolledDamage) rolledDamage = { ...rolledDamage, total: rolledDamage.total + overwhelmingStrike(char) };
        let damage: number | undefined;
        let damageRoll: number | undefined;
        let resistances: DamageContext['resistances'];
        let bonus: { spellName: string; damageType: string | undefined; total: number } | undefined;
        if (!hit) await studiedAttacks(cid, char, targetId, creature.name, encounter.currentRound?.number ?? 1); // Fighter 13
        if (hit && rolledDamage) {
          damageRoll = rolledDamage.total;
          const dmgCtx = await engine.trigger('beforeDamage', {
            sourceId: casterId, targetId, targetName: creature.name, fromAttackRoll: true,
            amount: damageRoll, // no spellcasting-mod bonus on spell damage, per 5e rules
            damageType: rolledDamage.damageType, sourceName: spell.name,
          });
          damage = Math.max(0, dmgCtx.amount);
          resistances = dmgCtx.resistances;
          // Hex, Hunter's Mark redirected onto a spell-attack cast, ... — OnHitBonusDamageHook
          // already folded these into `damage` above; itemized here too so the combat log shows
          // them as their own line instead of the total silently growing with no explanation,
          // same treatment combat:attack's weapon-hit path already gets.
          if (dmgCtx.bonusSources?.length) {
            const hookTotal = dmgCtx.bonusSources.reduce((sum, s) => sum + s.amount, 0);
            const hookNames = dmgCtx.bonusSources.map(s => s.sourceName).join(' + ');
            bonus = { spellName: hookNames, damageType: dmgCtx.bonusSources[0]?.damageType, total: hookTotal };
          }
          const headshot = await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, isCrit, damageType: rolledDamage.damageType, part: struck?.name, via: 'spell' });
          const drinker = spell.combat?.drainsHalf && damage > 0 ? encounter.findParticipant(casterId) : undefined; // Vampiric Touch
          if (drinker) applyHealingToPlayer(cid, drinker, casterId, Math.floor(damage / 2), spell.name, casterId);
          if (headshot) {
            damage += headshot;
            bonus = bonus
              ? { spellName: `${bonus.spellName} + Headshot`, damageType: bonus.damageType, total: bonus.total + headshot }
              : { spellName: 'Headshot', damageType: rolledDamage.damageType, total: headshot };
          }
          await engine.trigger('afterDamage', dmgCtx);

          if (chainable && chainJumps < chainCap && 'matchedDie' in rolledDamage && rolledDamage.matchedDie) {
            const next = pickChainTarget(cid, targetId, chainVisited);
            if (next) { chainVisited.add(next); leapFrom.set(next, targetId); chainJumps++; queue.push(next); }
          }
        } else if (!hit && rolledDamage && ((spell.level === 0 && hasFeature(char, 'Potent Cantrip')) || spell.combat?.halfOnMiss)) {
          // Evoker 3 Potent Cantrip, or a spell that says so (Melf's Acid Arrow): a miss still deals half its damage — a miss, so nothing that rides a hit.
          const dmgCtx = await engine.trigger('beforeDamage', {
            sourceId: casterId, targetId, targetName: creature.name, amount: Math.floor(rolledDamage.total / 2),
            damageType: rolledDamage.damageType, sourceName: spell.combat?.halfOnMiss ? spell.name : `${spell.name} (Potent Cantrip)`, missed: true,
          });
          damage = Math.max(0, dmgCtx.amount);
          resistances = dmgCtx.resistances;
          await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, damageType: rolledDamage.damageType, via: 'spell' });
          await engine.trigger('afterDamage', dmgCtx);
        }

        if (hit) {
          hitTargetIds.push(targetId);
          await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
            ownerId: targetId, casterId, casterLevel: char.level ?? 1, slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
          });

          // Thorn Whip's pull — same forced-movement pathway Tavern Brawler's shove uses above,
          // generalized to any onHit push/pull effect on an attack-resolution spell.
          const forcedMove = (spell.combat?.onHit ?? []).find(e => (e.type === 'push' || e.type === 'pull') && effectApplies(e, maskedType(cid, targetId, creature.creatureType), creature.size ?? 'Medium'));
          if (forcedMove?.distance) {
            const positions2 = positionsOf(cid, casterName);
            const casterPos2 = positions2[casterName] ?? positions2[casterId];
            const targetPos2 = positions2[targetId];
            if (casterPos2 && targetPos2) {
              const dungeon2 = dungeonOf(cid, casterName);
              const occupied2 = takenCells(fightOf(cid, targetId), positions2, targetId);
              const moved2 = resolveForcedMovement(
                dungeon2?.cells, occupied2, targetPos2.gx, targetPos2.gy, casterPos2.gx, casterPos2.gy,
                forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push',
                dungeon2 ? closedDoorCells(dungeon2, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
              );
              if (moved2.gx !== targetPos2.gx || moved2.gy !== targetPos2.gy) {
                positions2[targetId] = moved2;
                toDungeonOf(cid, targetId).emit('token:moved', { tokenId: targetId, gx: moved2.gx, gy: moved2.gy });
              }
            }
          }
        }

        // Ice Knife's shape: "hit or miss, the shard explodes" — a save-based AoE burst runs
        // unconditionally alongside the attack roll above, not gated by whether it hit.
        if (spell.combat?.onSave?.length && spell.combat.save) {
          await resolveSplashAoE(
            cid, casterId, casterName, spell.name,
            targetId, spell.combat.splashRadiusFt ?? 0, spell.combat.onSave,
            spell.combat.save.ability, spell.combat.save.halfOnSave, dc,
            char.level ?? 1, slotLevel,
          );
        }

        const atkResult: SpellAttackResult = {
          ...(cover !== 'none' ? { cover } : {}),
          attackerName: casterName,
          targetName: creature.name,
          targetId,
          ...(struck ? { targetPart: struck.name } : {}),
          ...(struck?.broken && !wasBroken ? { partBroken: struck.name } : {}),
          spellName: spell.name,
          d20: roll,
          breakdown,
          attackBonus,
          statName: 'Spellcasting',
          total,
          ac: atkCtx.ac,
          hit,
          isCrit,
          damage,
          damageRoll,
          damageType: rolledDamage?.damageType,
          damageFormula: rolledDamage?.formula,
          bonusSpellName: bonus?.spellName,
          bonusDamage: bonus?.total,
          bonusDamageType: bonus?.damageType,
          critRolls,
          resistances,
          remainingHp: hit ? encounter.findCreature(targetId)?.currentHp : undefined,
          targetDead: encounter.findCreature(targetId)?.isDead() ?? false,
        };
        toFight(encounter).emit('combat:spell:attack:result', atkResult);

        if (hit) {
          const visual = impactVisualFor(spell.combat, rolledDamage?.damageType);
          toFight(encounter).emit('combat:effect:impact', { targetId, targetName: creature.name, color: visual.color, style: visual.style });
        }

        // Only narrate the first attack roll of a multi-roll cast — a wall of AI flavour text
        // for every dart/blast/leap isn't worth the extra provider calls.
        if (attackIndex === 1) {
          void postFlavourInOrder(cid, (async () => {
            const config = await getConfig();
            if (!hasFeatureProvider(config, 'combatNarration') || finaleTells(encounter, atkResult)) return null;
            return generateCombatFlavour(atkResult, getFeatureProvider(config, 'combatNarration'));
          })(), text => postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [casterId])); // per-hit flavour stays unvoiced — only the aftermath is narrated
        }
      }

      // The sustained arc keeps its original start; only a fresh casting (re)starts concentration. It is locked
      // on its target hit or miss.
      if (requiresConcentration(spell) && !(beam && free)) {
        await startConcentrating(cid, casterId, spell.name, beam ? targetIds : hitTargetIds, [], encounter.currentRound?.number);
      }
      await engine.trigger('afterSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });
      return { hit: hitTargetIds.length > 0 };
}
