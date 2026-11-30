import type { Condition, DamageContext, StoredFamiliar, Weapon, Spell, SpellSaveOutcome, CreatureType, Character, ActionResource, DungeonEntity, EffectSpec, AbilityKey, SpellCombatMeta, Dungeon } from 'shared';
import { cellOfId } from '@/combat/runtime/proximity.ts';
import { recomputeLightSources } from '@/combat/runtime/environment.ts';
import { heightApart } from '@/combat/runtime/proximity.ts';
import { closedDoorCells, resolveForcedMovement, SIZE_CELLS, gap3dFt, gapFt, type CreatureSize, creatureInArea, inArea, spellRangeFeet, type SpellArea, spellcastingAbilityFor, isWeapon, statMod, resolveSpellDamageDice, characterSenses, illuminationAt, PACT_FAMILIAR_FORMS, FAMILIAR_FORMS, FAMILIAR_KINDS, speedFt, spellDurationSecs, IMBUED_PREFIX, IMBUED_REUSABLE, IMBUED_PLUS_MOD, attacksPerAction, hasFeature } from 'shared';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter, saveDungeon, loadPartyAllies } from '../storage.ts';
import { type Encounter, type Participant } from '../domain/encounter.ts';
import { logDebug } from '../logger.ts';
import { io, fightOf, toFight, positionsOf, dungeonOf, fightDungeon, playerSocketIds, type PendingWeaponBonus, getStateEngine, toDungeonOf } from '../state.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { RecurringDamageHook } from '../combat/stateEngine/hooks/RecurringDamageHook.ts';
import { spellSaveDc } from '../combat/stateEngine/hooks/DcModifierHook.ts';
import { rollApplicableDamage } from '../combat/dice.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '../combat/runtime/damage.ts';
import { endSummon } from '../combat/runtime/summons.ts';
import { findSpell } from '@/routes/spells.ts';
import { emitResources } from '../combat/runtime/shared.ts';
import { commitEquipment } from './inventory.ts';
import { effectiveSpeedFor } from '../combat/runtime/statusEffects.ts';
import { rollSavingThrow, effectConditions } from '../combat/runtime/rolls.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';
import { takenCells } from '../combat/runtime/movement.ts';
import { sizeOf } from '../combat/ai/planEvaluator.ts';
import { endSpellEarly } from '../combat/runtime/spellEnd.ts';
import { tokenKey } from '../combat/ai/planEvaluator.ts';
import { getWorldTimeSecs, litAt, DARKVISION_THRESHOLD } from '../combat/runtime/environment.ts';
import { applyEffects } from '../effects.ts';
import { postChat } from '../partyGroups.ts';

/** Staggers multi-target spell resolution (Magic Missile's darts, Bless's allies, ...) so results land one at a time rather than all at once. */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Cells a side the participant `id` covers on the map — 1 for a hero or a Medium creature, 2 for a Large one. */
export function cellsOfId(cid: string, id: string): number {
  const p = fightOf(cid, id)?.findParticipant(id);
  return SIZE_CELLS[p ? sizeOf(p) : 'Medium'];
}

/** Every living participant within radiusFt (Chebyshev, 5ft/cell — same convention as checkTrapAt/RetaliationOfferHook's range check) of a grid point. Positions are best-effort; a participant with no placed token is skipped rather than assumed in range. Exported for origin points that aren't an existing participant (e.g. an environmental blast). */
export function participantsNearPoint(cid: string, encounter: Encounter, gx: number, gy: number, radiusFt: number, excludeIds: Set<string> = new Set(), pointSize: CreatureSize = 'Medium'): string[] {
  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  const all = [...encounter.players, ...encounter.enemies];
  return all
    .filter(p => !p.isDead() && !excludeIds.has(p.id))
    .filter(p => {
      const pos = positions[p.id] ?? positions[p.name];
      if (!pos) return false;
      // Any of its cells will do: a Large creature is near a point its far side touches. A point that is itself a creature's
      // place (pointSize) counts from that creature's whole space.
      return gap3dFt({ gx, gy }, pointSize, 0, pos, sizeOf(p), p.elevationFt) <= radiusFt; // the point is on the ground; a flyer above it may be out of reach
    })
    .map(p => p.id);
}

/**
 * True if a living creature on the opposing team is within 5ft of (gx,gy) — the "hostile creature
 * within reach" condition a ranged weapon/spell attack imposes Disadvantage under (PHB: "you have
 * Disadvantage on an attack roll with a ranged weapon if a hostile creature is within 5 feet of
 * you"). ponytail: skips the "unless that creature is Incapacitated" carve-out — no cheap sync
 * access to an arbitrary nearby participant's conditions from here; add if it matters in practice.
 */
export function hasHostileWithinMeleeRange(cid: string, actorId: string, gx: number, gy: number): boolean {
  const encounter = fightOf(cid, actorId);
  const actor = encounter?.findParticipant(actorId);
  if (!encounter || !actor) return false;
  return participantsNearPoint(cid, encounter, gx, gy, 5, new Set([actorId]), sizeOf(actor))
    .some(id => encounter.findParticipant(id)?.teamId !== actor.teamId);
}

/**
 * True if a living, non-Incapacitated ally of actorId (same team, excluding actorId) is within
 * 5ft of (gx,gy) — Sneak Attack's (2024 PHB) "ally within 5 feet of the target" substitute for
 * Advantage. Unlike hasHostileWithinMeleeRange this does check Incapacitated, since Sneak
 * Attack's own text calls it out by name.
 */
export async function hasHelpfulAllyWithinMeleeRange(cid: string, actorId: string, gx: number, gy: number): Promise<boolean> {
  const encounter = fightOf(cid, actorId);
  const actor = encounter?.findParticipant(actorId);
  if (!encounter || !actor) return false;
  const allyIds = participantsNearPoint(cid, encounter, gx, gy, 5, new Set([actorId]))
    .filter(id => encounter.findParticipant(id)?.teamId === actor.teamId);
  for (const id of allyIds) {
    const participant = encounter.findParticipant(id);
    if (!participant) continue;
    const conditions = participant.isPlayer
      ? (await getCharacter(cid, id))?.conditions
      : encounter.findCreature(id)?.conditions;
    if (!conditions?.some(c => c.name === 'Incapacitated')) return true;
  }
  return false;
}

/** Every living participant within radiusFt of centerId's own token, centerId included — see participantsNearPoint for the underlying distance rule. */
export function nearbyParticipantIds(cid: string, centerId: string, radiusFt: number): string[] {
  const encounter = fightOf(cid, centerId);
  if (!encounter) return [];
  const positions = positionsOf(cid, centerId);
  const all = [...encounter.players, ...encounter.enemies];
  const center = all.find(p => p.id === centerId);
  const centerPos = center ? (positions[center.id] ?? positions[center.name]) : undefined;
  if (!centerPos) return center && !center.isDead() ? [centerId] : [];
  // Measured from the whole of the centre creature's space, so a Large target's splash reaches as far on every side (client canvas/aoe.ts inSplash).
  const rest = participantsNearPoint(cid, encounter, centerPos.gx, centerPos.gy, radiusFt, new Set([centerId]), center ? sizeOf(center) : 'Medium');
  return center?.isDead() ? rest : [centerId, ...rest];
}

/**
 * Resolves a save-based AoE splash (Hail of Thorns' "target and each creature within 5ft",
 * Ice Knife's Cold burst) against every living creature within radiusFt of centerId, centerId
 * included. Shared by the bundled-weapon-hit path and the ranged-spell-attack path since both
 * need the identical "gather nearby, roll a save each, apply the same damage effects" shape —
 * only how the caller gets to a centerId differs.
 */
export async function resolveSplashAoE(
  cid: string, casterId: string, casterName: string, spellName: string,
  centerId: string, radiusFt: number, effects: EffectSpec[], saveAbility: AbilityKey, halfOnSave: boolean, dc: number,
  casterLevel: number, slotLevel: number, excludeIds: Set<string> = new Set(),
): Promise<SpellSaveOutcome[]> {
  const ids = nearbyParticipantIds(cid, centerId, radiusFt).filter(id => !excludeIds.has(id));
  return resolveSaveDamage(cid, casterId, casterName, spellName, ids, effects, saveAbility, halfOnSave, dc, casterLevel, slotLevel);
}

/** The save-and-damage of resolveSplashAoE on a given set of creatures (a Lightning head's arc picks its own). Returns each one's outcome. */
export async function resolveSaveDamage(
  cid: string, casterId: string, casterName: string, spellName: string,
  targetIds: string[], effects: EffectSpec[], saveAbility: AbilityKey, halfOnSave: boolean, dc: number,
  casterLevel: number, slotLevel: number,
): Promise<SpellSaveOutcome[]> {
  const encounter = targetIds[0] ? fightOf(cid, targetIds[0]) : undefined;
  if (!encounter) return [];
  const engine = getStateEngine(cid);
  const outcomes: SpellSaveOutcome[] = [];

  for (const targetId of targetIds) {
    const participant = encounter.findParticipant(targetId);
    if (!participant || participant.isDead()) continue;

    const { saved, roll, total, breakdown } = await rollSavingThrow(cid, targetId, saveAbility, dc, effectConditions(effects));
    const targetType: CreatureType = participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
    const rolledDamage = rollApplicableDamage(effects, targetType, casterLevel, slotLevel);

    let damage: number | undefined;
    let resistances: DamageContext['resistances'];
    if (rolledDamage && (!saved || halfOnSave)) {
      const dmgCtx = await engine.trigger('beforeDamage', {
        sourceId: casterId, targetId, targetName: participant.name,
        amount: saved ? Math.floor(rolledDamage.total / 2) : rolledDamage.total,
        damageType: rolledDamage.damageType, sourceName: spellName, saved,
      });
      damage = Math.max(0, dmgCtx.amount);
      resistances = dmgCtx.resistances;
      if (participant.isPlayer) await applyDamageToPlayer(cid, participant, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
      else await applyDamageToCreature(cid, targetId, damage, { damageType: rolledDamage.damageType });
      await engine.trigger('afterDamage', dmgCtx);
    }

    outcomes.push({
      targetId, targetName: participant.name, isPC: participant.isPlayer,
      roll, breakdown, total, dc, saved, damage, damageType: rolledDamage?.damageType, resistances,
      remainingHp: participant.isPlayer ? participant.currentHp : participant.creature?.currentHp,
      targetDead: participant.isDead(),
    });
  }

  if (outcomes.length) {
    toFight(encounter).emit('combat:spell:save:result', { casterName, spellName, dc, saveAbility, slotLevel, outcomes });
  }
  return outcomes;
}

/** When a spell that lasts a fixed time runs out on the world clock — undefined for one that doesn't (Instantaneous, Until dispelled). */
export async function expiryOf(cid: string, spell: Spell): Promise<number | undefined> {
  const secs = spellDurationSecs(spell) ?? spell.combat?.lastsSecs; // an Instantaneous spell's creation (Animate Dead)
  return secs ? await getWorldTimeSecs(cid) + secs : undefined;
}

/** Drops a spell's `grantsItem` spec straight into the caster's inventory (Goodberry's ten berries) — stacked as one Consumable entry, same shape `consumable:used` already decrements. They vanish when the spell's duration runs out (expireSpellCreations). */
export async function grantItem(cid: string, casterId: string, spec: NonNullable<Spell['combat']>['grantsItem'], spell: Spell): Promise<void> {
  if (!spec) return;
  const expiresAtSecs = spec.lastsSecs ? await getWorldTimeSecs(cid) + spec.lastsSecs : await expiryOf(cid, spell);
  const item = {
    id: randomUUID(), type: 'consumable' as const,
    name: spec.name, description: spec.description, quantity: spec.quantity,
    effect: spec.effect, actionCost: spec.actionCost,
    // What it adds to a Long Rest's food pot (Goodberry: a day's nourishment a berry).
    ...(spec.foodPoints !== undefined ? { foodPoints: spec.foodPoints } : {}),
    ...(spec.weight !== undefined ? { weight: spec.weight } : {}),
    ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}),
  };
  await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
  const sid = playerSocketIds.get(casterId);
  if (sid) io.to(sid).emit('character:inventory:add', [item]);
}

/**
 * Magic Stone: imbues pebbles — thrown weapons in the caster's inventory that use the spell's casting
 * ability (see IMBUED_PREFIX). Casting again ends the spell on any pebbles still affected, so the
 * previous stack is replaced rather than added to. They fade at the next Long Rest, standing in for the minute.
 * The granted weapon (pebbles, Produce Flame's flame) lands in the main hand, ready to throw.
 */
export async function grantWeapon(cid: string, casterId: string, spec: NonNullable<Spell['combat']>['grantsWeapon'], spellName: string, slotLevel = 0): Promise<void> {
  if (!spec) return;
  const tag = `${IMBUED_PREFIX}${spellName}`;
  const char = await getCharacter(cid, casterId);
  const pebble = {
    id: randomUUID(), type: 'weapon' as const, name: spec.name, description: spec.description, quantity: spec.quantity,
    damage: spec.damageScaling ? (resolveSpellDamageDice(spec.damageScaling, char?.level ?? 1, slotLevel) ?? spec.damage) : spec.damage, damageType: spec.damageType, attackBonus: 0, range: spec.range,
    ...(spec.lightFt ? { lightEmissionRangeFt: spec.lightFt } : {}),
    properties: [...spec.properties, tag, ...(spec.reusable ? [IMBUED_REUSABLE] : []), ...(spec.addsModToDamage ? [IMBUED_PLUS_MOD] : [])],
    isFinesse: false, expiresOnLongRest: true,
  };
  const stale = (char?.inventory ?? []).filter(i => i.type === 'weapon' && (i as Weapon).properties?.includes(tag));
  await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => !stale.some(o => o.id === i.id)), pebble] }));
  const sid = playerSocketIds.get(casterId);
  if (sid) {
    for (const old of stale) io.to(sid).emit('character:inventory:remove', { itemId: old.id, quantity: 0 });
    io.to(sid).emit('character:inventory:add', [pebble]);
  }
  if (!char) return;
  // A two-hander being put down frees the off hand too, as does a stale stack that was in it.
  const prevMain = char.inventory?.find(i => i.id === char.equipment?.mainHand);
  const offHand = char.equipment?.offHand;
  const freesOff = !!offHand && ((!!prevMain && isWeapon(prevMain) && prevMain.twoHanded && offHand === prevMain.id) || stale.some(o => o.id === offHand));
  await commitEquipment(cid, char, { mainHand: pebble.id, ...(freesOff ? { offHand: undefined } : {}) });
}

const FAMILIAR_NAMES = new Set(['Familiar', ...Object.keys(PACT_FAMILIAR_FORMS)]);

/** The Find Familiar modal's pick, trimmed and capped — undefined unless it has a name. */
export function sanitizeFamiliar(raw: StoredFamiliar | undefined): StoredFamiliar | undefined {
  if (!raw || typeof raw.name !== 'string' || typeof raw.description !== 'string') return undefined;
  const name = raw.name.trim().slice(0, 40);
  if (!name) return undefined;
  const form = typeof raw.form === 'string' && raw.form in PACT_FAMILIAR_FORMS ? raw.form : undefined;
  const beast = typeof raw.beast === 'string' && raw.beast in FAMILIAR_FORMS ? raw.beast : undefined;
  const kind = FAMILIAR_KINDS.find(k => k === raw.kind);
  return { name, description: raw.description.trim().slice(0, 500), ...(form ? { form } : {}), ...(beast ? { beast } : {}), ...(kind ? { kind } : {}) };
}

/**
 * A summon spell's companion. Find Familiar takes the modal's name/description, its animal shape (Bat, Owl, …) and spirit kind (Celestial, Fey or
 * Fiend), and a Pact of the Chain special form's stat block when the caster has the Pact; it's tagged `familiar` so a later summon replaces it
 * (grantCompanion). Every companion records the spell that conjured it and when that runs out.
 */
export function companionFor(char: Character, spell: Spell, familiar: StoredFamiliar | undefined, expiresAtSecs: number | undefined, at: { slotLevel?: number; chosenMode?: string | undefined } = {}): NonNullable<Spell['combat']>['grantsCompanion'] {
  const base = spell.combat?.grantsCompanion;
  if (!base) return base;
  const summoned = { summonedBy: spell.name, ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}) };
  const scales = spell.combat?.summonScales;
  if (scales) return { ...base, ...scaledSummon(char, spell, scales, at.slotLevel ?? spell.level, at.chosenMode), ...summoned };
  if (spell.name !== 'Find Familiar') return { ...base, ...summoned };
  const pact = familiar?.form && char.invocations?.includes('Pact of the Chain') ? PACT_FAMILIAR_FORMS[familiar.form] : undefined;
  const beast = familiar?.beast ? FAMILIAR_FORMS[familiar.beast] : undefined;
  // Druid Wild Companion: always a Fey spirit, gone after a Long Rest.
  const wild = char.spellSources?.['Find Familiar'] === 'Wild Companion';
  const shape = pact ?? { ...(beast ?? base), creatureType: wild ? 'Fey' : familiar?.kind ?? 'Fey' };
  return {
    ...shape,
    ...(wild ? { endsOnLongRest: true as const } : {}),
    ...(familiar ? { name: familiar.name } : {}),
    ...(familiar?.description ? { appearance: familiar.description } : {}),
    familiar: true,
    ...summoned,
  };
}

/** A summonScales stat block at `level`: its AC, HP, creature type and attack (the caster's spell attack bonus). */
function scaledSummon(char: Character, spell: Spell, s: NonNullable<SpellCombatMeta['summonScales']>, level: number, picked: string | undefined) {
  const creatureType = s.creatureTypeOptions.find(t => t === picked) ?? s.creatureTypeOptions[0]!;
  // shortcut: ability + Proficiency only - a wand or focus's +N to spell attacks isn't counted; add it if a summon should get it.
  const bonus = statMod(char.stats[spellcastingAbilityFor(char, spell.name)]) + (char.proficiencyBonus ?? 2);
  const lv = s.flat ? 0 : level; // Animate Objects: a fixed stat block
  const [count, die] = s.attack.dice.split('d');
  const dice = s.attack.diePerSlotAbove ? `${Number(count) + Math.max(0, level - spell.level)}d${die}` : s.attack.dice;
  return {
    creatureType, ac: s.acBase + lv, hp: s.hpBase + s.hpPerLevel * lv, ...(s.multiattackHalfLevel ? { multiattack: Math.floor(level / 2) } : {}),
    attacks: [{ name: s.attack.name, bonus, damage: `${dice}+${lv + (s.attack.flatBonus ?? 0)}`, damageType: s.attack.damageTypeByCreatureType[creatureType] ?? 'Force' }],
  };
}

/** How many companions a cast conjures: one, `companionCount`'s base (+ per slot above), or the caster's modifier (Animate Objects). */
export function companionsWanted(char: Character, spell: Spell, slotLevel: number): number {
  const cc = spell.combat?.companionCount;
  if (!cc) return 1;
  const base = cc.byAbilityMod ? Math.max(1, statMod(char.stats[spellcastingAbilityFor(char, spell.name)])) : cc.base;
  return base + cc.perSlotAbove * Math.max(0, slotLevel - spell.level);
}

/** Saves the summoned familiar to the caster's stored list (upsert by name) for the modal to offer next time. */
export async function rememberFamiliar(cid: string, casterId: string, familiar: StoredFamiliar | undefined): Promise<void> {
  if (!familiar) return;
  const key = familiar.name.toLowerCase();
  const updated = await updateCharacter(cid, casterId, c => ({
    ...c,
    familiars: [...(c.familiars ?? []).filter(f => f.name.toLowerCase() !== key), familiar],
  }));
  const sid = playerSocketIds.get(casterId);
  if (sid && updated?.familiars) io.to(sid).emit('character:familiars:update', { characterId: casterId, familiars: updated.familiars });
}

/**
 * Summons a spell's `grantsCompanion` spec via the same party_join effect a recruited NPC ally
 * uses (persists, auto-joins turn order if combat is active) — tagged with `ownerId: casterId`
 * so the summoner gets the same drag/move control over its token as their own (the "telepathic
 * link," simplified — see EnemyStatBlock.ownerId), and dropped at the caster's own cell so it
 * actually has a token to grab in the first place.
 */
export async function grantCompanion(cid: string, casterId: string, casterName: string, spec: NonNullable<Spell['combat']>['grantsCompanion']): Promise<void> {
  if (!spec) return;
  const id = randomUUID();
  // Casting Find Familiar again swaps the form (2024 PHB: "you instead cause it to adopt a new eligible form") — the old one goes, in the fight too.
  if (spec.familiar) {
    // FAMILIAR_NAMES catches familiars summoned before the `familiar` tag existed.
    for (const old of (await loadPartyAllies(cid)).filter(a => a.ownerId === casterId && (a.familiar || FAMILIAR_NAMES.has(a.name)))) await endSummon(cid, old.id);
  }
  // One at a time (Find Steed): the one the caster already had goes.
  if (spec.summonedBy && findSpell(spec.summonedBy)?.combat?.summonScales?.replacesOwn) {
    for (const old of (await loadPartyAllies(cid)).filter(a => a.ownerId === casterId && a.summonedBy === spec.summonedBy)) await endSummon(cid, old.id);
  }
  // party_join keeps one ally per name: a second of the same kind (Animate Dead's zombies) is numbered.
  const taken = new Set((await loadPartyAllies(cid)).map(a => a.name));
  let name = spec.name;
  for (let n = 2; taken.has(name); n++) name = `${spec.name} ${n}`;
  await applyEffects(cid, [{ type: 'party_join', ally: { ...spec, name, id, ownerId: casterId } }], [casterId]);
  const pos = positionsOf(cid, casterName)[casterName] ?? positionsOf(cid, casterName)[casterId];
  if (pos) {
    const positions = positionsOf(cid, casterName);
    positions[id] = { gx: pos.gx, gy: pos.gy };
    toDungeonOf(cid, id).emit('token:moved', { tokenId: id, gx: pos.gx, gy: pos.gy });
  }
}

/**
 * The cell an effect spreads from, for cover: the point the caster picked for a point-origin area
 * (Acid Splash, Sleep), otherwise the caster themself (single targets, Self-origin emanations).
 */
export function effectOriginCell(
  combat: SpellCombatMeta | undefined, originGx: number | undefined, originGy: number | undefined, casterCell: { gx: number; gy: number } | undefined,
): { gx: number; gy: number } | undefined {
  if (combat?.area?.origin === 'point' && originGx !== undefined && originGy !== undefined) return { gx: Math.floor(originGx), gy: Math.floor(originGy) };
  return casterCell;
}

/**
 * The payload a spell leaves on its caster's weapon hit — the damage and hooks that resolve against
 * whichever creature the swing lands on. Built once here for both ways a spell reaches a hit: queued
 * by an earlier self-cast (Searing Smite) or bundled into the attack itself (Booming Blade,
 * Green-Flame Blade, Divine Smite), so the two can never drift apart again.
 */
/** 2024 PHB: a Ranged weapon is one that fires ammunition; a thrown Melee weapon (javelin, handaxe) is still a Melee weapon. */
export function isRangedWeapon(weapon: Weapon): boolean {
  return !!weapon.ammoSlug || !!weapon.properties?.includes('ammunition');
}

export function pendingBonusFor(char: Character, spell: Spell, slotLevel: number): PendingWeaponBonus {
  const combat = spell.combat;
  return {
    spellName: spell.name,
    effects: combat?.onHit ?? [],
    hooks: combat?.hooks,
    save: combat?.save,
    casterLevel: char.level ?? 1,
    slotLevel,
    impactColor: combat?.impactColor,
    impactStyle: combat?.impactStyle,
    splashRadiusFt: combat?.splashRadiusFt,
    splashOnHit: combat?.splashOnHit,
    casterAbilityMod: statMod(char.stats[spellcastingAbilityFor(char, spell.name)]),
    requiresMeleeHit: combat?.requiresMeleeHit,
    requiresRangedHit: combat?.requiresRangedHit,
    saveAdvantageIfSize: combat?.saveAdvantageIfSize,
    endsOnSave: combat?.endsOnSave,
  };
}

/**
 * Spends one of the actor's per-turn resources, telling them why if they have none left.
 * Returns false when the action must not proceed.
 *
 * Only gates the participant whose turn it is — a reaction spent on someone else's turn goes
 * through ReactionOfferHook, which does its own check against the same budget.
 */
/** What a Dash adds: the actor's Speed after conditions and speed hooks (Longstrider's +10, Ray of Frost's -10, Restrained's 0), not the printed number. */
export async function dashFtFor(cid: string, char: Character): Promise<number> {
  return effectiveSpeedFor(cid, char.id, speedFt(char));
}

export function trySpendAction(cid: string, actorId: string, kind: ActionResource): boolean {
  const fight = fightOf(cid, actorId);
  if (fight?.cinematic) return false; // a boss finale holds the fight (combat/finishHim.ts)
  const participant = fight?.findParticipant(actorId);
  if (!participant) return true; // not tracked in this encounter — don't block on missing state
  if (participant.trySpend(kind)) {
    emitResources(cid, participant);
    return true;
  }
  const sid = playerSocketIds.get(actorId);
  const label = kind === 'bonusAction' ? 'bonus action' : kind;
  if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `No ${label} left this turn` });
  return false;
}

/**
 * One attack of the Attack action (2024 PHB). The first spends the action and leaves attacksPerAction − 1 more in it (Extra
 * Attack, Thirsting Blade); those cost nothing more — but only with a weapon that has them (Thirsting Blade's are the pact
 * weapon's). Grapple and Shove replace one of these attacks too.
 */
/**
 * Epic Boon of Dimensional Travel: right after taking the Attack action or the Magic action (a spell with an action's casting
 * time), 30 feet of movement that doesn't provoke (Participant.freeMoveFt, like Tactical Shift). ponytail: a move, not a
 * teleport — it still walks a route (the client sends a destination, the server checks a path); an aimed hero teleport
 * would need a map pick.
 */
export function dimensionalTravel(cid: string, char: Character): void {
  const p = hasFeature(char, 'Boon of Dimensional Travel') ? fightOf(cid, char.id)?.findParticipant(char.id) : undefined;
  if (!p) return;
  p.freeMoveFt += 30;
  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('movement:granted', { ft: 30 });
}

export function trySpendAttack(cid: string, char: Character, weaponId: string): boolean {
  const fight = fightOf(cid, char.id);
  const p = fight?.findParticipant(char.id);
  if (p && !fight?.cinematic && p.attacksLeft > 0 && attacksPerAction(char, weaponId) > 1) {
    p.attacksLeft--;
    p.attackActionTaken = true;
    emitResources(cid, p);
    return true;
  }
  if (!trySpendAction(cid, char.id, 'action')) return false;
  if (p) {
    p.attacksLeft = attacksPerAction(char, weaponId) - 1;
    p.attackActionTaken = true;
    emitResources(cid, p);
  }
  dimensionalTravel(cid, char); // the Attack action taken
  return true;
}

/**
 * Nearest living enemy within 30ft of `fromId` not already hit this casting — Chaos Bolt and
 * Chromatic Orb's leap target. Enemies-only pool: RAW allows any creature, but an offensive bolt
 * leaping onto an ally is vanishingly rare table behavior and not worth a mid-resolution targeting
 * prompt.
 */
export function pickChainTarget(cid: string, fromId: string, visited: Set<string>, radiusFt = 30): string | undefined {
  const encounter = fightOf(cid, fromId);
  if (!encounter) return undefined;
  const positions = positionsOf(cid, fromId);
  const fromPos = positions[fromId];
  if (!fromPos) return undefined;
  let best: string | undefined;
  let bestDist = Infinity;
  for (const p of encounter.enemies) {
    if (p.isDead() || visited.has(p.id)) continue;
    const pos = positions[p.id];
    if (!pos) continue;
    const dist = Math.max(Math.abs(pos.gx - fromPos.gx), Math.abs(pos.gy - fromPos.gy)) * 5;
    if (dist <= radiusFt && dist < bestDist) { best = p.id; bestDist = dist; }
  }
  return best;
}

// Fallback impact visual for spells that don't declare their own impactColor — keyed by damage
// type so any new damage spell gets a fitting burst for free. 'fire' reuses the flame-lick style
// built for Searing Smite; every other type just tints the default starburst.
// ponytail: one shared color/style per damage type, not a bespoke shape per element — add a new
// TokenSpecialEffect style (like 'fire') the day a specific type needs more than a recolor.
const DAMAGE_TYPE_VISUAL: Record<string, { color: string; style?: 'fire' }> = {
  fire: { color: '#ff8c1a', style: 'fire' },
  cold: { color: '#8fd9ff' },
  lightning: { color: '#7fd4ff' },
  thunder: { color: '#8f7bff' },
  radiant: { color: '#ffe066' },
  necrotic: { color: '#7a3fa0' },
  force: { color: '#c9a0ff' },
  poison: { color: '#7fbf3f' },
  acid: { color: '#9fd63a' },
  psychic: { color: '#ff5fd1' },
  bludgeoning: { color: '#a9825f' },
  piercing: { color: '#d8d8e0' },
  slashing: { color: '#e0b84a' },
};
export function impactVisualFor(spellCombat: Spell['combat'], damageType: string | undefined): { color: string; style?: 'fire' } {
  if (spellCombat?.impactColor) return { color: spellCombat.impactColor, ...(spellCombat.impactStyle ? { style: spellCombat.impactStyle } : {}) };
  const key = damageType?.toLowerCase();
  return (key && DAMAGE_TYPE_VISUAL[key]) || { color: '#e8e8e8' };
}

/**
 * Places a hidden trap on the battlefield (Snare) instead of resolving against creatures now —
 * shared by the normal in-combat cast path and the exploration-cast path (spells tagged
 * `combat.explorationCastable`, which skip the action-economy gate entirely — see the
 * combat:spell:cast handler below). The trap sits inert until checkTrapAt (shared with
 * dungeon-authored traps) fires when something later steps on its cell.
 */
export async function placeTrapSpell(cid: string, char: Character, casterName: string, spell: Spell, originGx: number | undefined, originGy: number | undefined, slotLevel = spell.level): Promise<void> {
  const combat = spell.combat;
  const dungeon = dungeonOf(cid, casterName);
  if (!dungeon || originGx === undefined || originGy === undefined) {
    logDebug(`[trap] placesTrap cast blocked — dungeon=${!!dungeon} originGx=${originGx} originGy=${originGy}`);
    return;
  }
  const dc = spellSaveDc(getStateEngine(cid), char, spell.name);
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'trap', x: originGx, y: originGy, name: spell.name,
    discovered: false, hideDC: dc, placedBy: casterName,
    // The spell's own duration (Snare, Alarm: 8 hours) — the trap is gone when it runs out.
    ...(spellDurationSecs(spell) ? { expiresAtSecs: await getWorldTimeSecs(cid) + spellDurationSecs(spell)! } : {}),
    trap: {
      ...(combat?.trapMaxSize ? { maxTriggerSize: combat.trapMaxSize } : {}),
      ...(combat?.hooks?.length ? { hooks: combat.hooks } : {}),
      ...(combat?.save ? { save: { ability: combat.save.ability, dc, halfOnSave: combat.save.halfOnSave } } : {}),
      effects: combat?.onHit ?? [],
      ...(combat?.trapRadiusFt ? { radiusFt: combat.trapRadiusFt } : {}),
      ...(combat?.trapBlastFt ? { blastFt: combat.trapBlastFt, ignoresParty: true } : {}),
      slotLevel,
    },
  };
  dungeon.entities = [...dungeon.entities, entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  const msg = { text: `${casterName} sets ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [casterName]);
  console.log(`[trap] ${casterName} places ${spell.name} at (${originGx},${originGy}), DC${dc}`);
  logDebug(`[trap] ${casterName} places ${spell.name} at (${originGx},${originGy}), DC${dc}`);
}

/** Conjures a spell's `followingObject` spec at the caster's own token position (Tenser's Floating Disk) — see DungeonEntity.followsId. No-ops quietly if there's no dungeon or the caster has no placed token yet, same as placeTrapSpell. */
export async function placeFollowingObject(cid: string, casterId: string, casterName: string, spec: NonNullable<Spell['combat']>['followingObject'], spell: Spell): Promise<void> {
  if (!spec) return;
  const dungeon = dungeonOf(cid, casterName);
  const pos = positionsOf(cid, casterName)[casterId] ?? positionsOf(cid, casterName)[casterName];
  if (!dungeon || !pos) return;

  const expiresAtSecs = await expiryOf(cid, spell);
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'object', x: pos.gx, y: pos.gy, name: spec.name,
    discovered: true, followsId: casterName, leashFt: spec.leashFt, // a player's token is keyed by name (token:move), not by character id
    ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}),
  };
  dungeon.entities = [...dungeon.entities, entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/**
 * Lays a hazard overlay over the area a spell was cast on (Entangle/Grease's `difficultTerrain`, Fog Cloud's `obscuresArea`, Create
 * Bonfire's fire) — every cell whose centre the spell's own template reaches (the shared `inArea` the targeting preview draws), so a
 * 20-foot-radius sphere is a disc of cells, not a square. Tagged with the spell so it ends with the caster's concentration
 * (clearHazardsOf), and pruned at its expiry round by pruneExpiredHazardCells (lifecycle.ts).
 */
export function placeHazardCells(
  cid: string, origin: { gx: number; gy: number }, area: SpellArea,
  spec: { multiplier?: number | undefined; obscures?: boolean | undefined; darkness?: boolean | undefined; zone?: { conditions: Condition[]; immuneTo: string[] } | undefined; perStep?: { dice: string; damageType: string } | undefined; deflects?: boolean | undefined; durationRounds: number; saveEffect?: NonNullable<Dungeon['hazardCells']>[number]['saveEffect'] } | undefined, fight: Encounter,
  spell: { casterId: string; name: string }, visual?: NonNullable<Spell['combat']>['hazardVisual'],
  /** Where a directional area (a Self line or cone: Gust of Wind) is aimed; a point area ignores it. */
  aim?: { gx: number; gy: number },
): void {
  if (!spec) return;
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon) return;
  const reach = Math.ceil(area.size / 5) + 1;
  const cx = Math.floor(origin.gx);
  const cy = Math.floor(origin.gy);
  const expiresOnRound = (fight.currentRound?.number ?? 1) + spec.durationRounds;
  const added: NonNullable<typeof dungeon.hazardCells> = [];
  for (let dx = -reach; dx <= reach; dx++) {
    for (let dy = -reach; dy <= reach; dy++) {
      const gx = cx + dx, gy = cy + dy;
      if (!inArea(area, origin.gx, origin.gy, aim?.gx ?? origin.gx, aim?.gy ?? origin.gy, gx + 0.5, gy + 0.5, area.origin === 'self')) continue;
      added.push({
        gx, gy, multiplier: spec.multiplier, obscures: spec.obscures, ...(spec.darkness ? { darkness: true } : {}), ...(spec.zone ? { zone: spec.zone } : {}), ...(spec.perStep ? { perStep: spec.perStep } : {}), ...(spec.deflects ? { deflects: true } : {}), saveEffect: spec.saveEffect, expiresOnRound, fightId: fight.id, spell,
        style: visual?.style, color: visual?.color, emission: visual?.emission,
      });
    }
  }
  dungeon.hazardCells = [...(dungeon.hazardCells ?? []), ...added];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  if (spec.darkness) void dispelLightsIn(cid, dungeon, added);
}

/** Darkness: a light spell of 2nd level or lower whose bearer stands in the darkness is dispelled (2024 Darkness). */
async function dispelLightsIn(cid: string, dungeon: Dungeon, cells: { gx: number; gy: number }[]): Promise<void> {
  const engine = getStateEngine(cid);
  const inside = (id: string) => { const at = cellOfId(cid, id); return !!at && cells.some(c => c.gx === at.gx && c.gy === at.gy); };
  for (const h of engine.getHooksByKind('illuminationSource')) {
    if ((findSpell(h.source)?.level ?? 99) <= 2 && inside(h.ownerId)) engine.unregisterBySource(h.ownerId, h.source);
  }
  await recomputeLightSources(cid, dungeon);
}

/** Returns Difficult Terrain cells inside the area to normal ground (Mold Earth's "cause the ground to become normal terrain"). Fog and other obscuring hazards are left alone. */
/** Removes the hazard cells in `area`: Difficult Terrain ('terrain', which leaves fog alone) or fog ('obscurement', which leaves ground alone). */
export function clearHazardCells(cid: string, origin: { gx: number; gy: number }, area: SpellArea, fight: Encounter, kind: 'terrain' | 'obscurement' = 'terrain'): void {
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon?.hazardCells?.length) return;
  const targeted = (h: NonNullable<Dungeon['hazardCells']>[number]) => kind === 'obscurement' ? !!h.obscures : !h.obscures && !!h.multiplier;
  const kept = dungeon.hazardCells.filter(h => !targeted(h) || !inArea(area, origin.gx, origin.gy, origin.gx, origin.gy, h.gx + 0.5, h.gy + 0.5, false));
  if (kept.length === dungeon.hazardCells.length) return;
  dungeon.hazardCells = kept;
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/**
 * True when the target is standing somewhere dark enough that seeing it clearly needs a sense
 * that works in darkness (PHB: no light + no darkvision imposes Disadvantage on the attack roll)
 * — false if a light source reaches the target's own cell (that always mitigates it, regardless
 * of the attacker's vision) or the attacker's senses reach that far. No wall-blocked line of
 * sight for either the light radius or the sense range — same distance-only simplification the
 * other range checks in this file already make (see hasHostileWithinMeleeRange).
 */
export function targetBeyondAttackerVisionInDarkness(
  cid: string, char: Character,
  attackerGx: number, attackerGy: number, targetGx: number, targetGy: number,
): boolean {
  const dungeon = dungeonOf(cid, char.name);
  if ((dungeon ? illuminationAt(dungeon, targetGx, targetGy) : 1) > DARKVISION_THRESHOLD) return false;
  if (dungeon && litAt(dungeon, positionsOf(cid, char.name), targetGx, targetGy)) return false;

  const distFt = Math.max(Math.abs(attackerGx - targetGx), Math.abs(attackerGy - targetGy)) * 5;
  return !characterSenses(char).some(s => s.rangeFt >= distFt);
}

/**
 * Spends `actorId`'s action to shake `targetId` out of a spell that says so (Sleep's Unconscious). They must be within
 * 5 feet of each other and the target must actually hold such an effect — nothing is spent otherwise.
 */
export async function resolveShake(cid: string, actorId: string, targetId: string): Promise<boolean> {
  const fight = fightOf(cid, actorId);
  const actor = fight?.findParticipant(actorId);
  const target = fight?.findParticipant(targetId);
  const sid = playerSocketIds.get(actorId);
  const refuse = (reason: string) => { if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); return false; };
  if (!fight || !actor || !target || actor.isDown()) return false;
  const holds = getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage').filter((h): h is RecurringDamageHook => h instanceof RecurringDamageHook && h.endsIfShaken);
  if (!holds.length) return refuse(`${target.name} isn't under anything a shake would end`);
  const here = positionsOf(cid, tokenKey(actor))[tokenKey(actor)];
  const there = positionsOf(cid, tokenKey(target))[tokenKey(target)];
  if (!here || !there || Math.max(Math.abs(here.gx - there.gx), Math.abs(here.gy - there.gy)) * 5 > 5 || heightApart(cid, actorId, targetId) > 5) return refuse(`${target.name} is out of reach`);
  if (!trySpendAction(cid, actorId, 'action')) return false;
  for (const hook of holds) await endSpellEarly(cid, hook);
  void postChat(cid, { text: `${actor.name} shakes ${target.name} awake.`, senderName: 'System', timestamp: Date.now() }, [actorId]);
  return true;
}

/**
 * The listed targets actually inside a self-origin template (an emanation, a cone, a line) — re-anchored on the caster's
 * real cell, so the client's list can't reach past it. A placed area keeps the list as sent.
 * ponytail: placed areas aren't checked — the client sends a continuous point, older callers a grid cell; see the
 * Laterbase "Placed area targets trust the client" entry.
 */
export function targetsInArea(cid: string, casterName: string, spell: Spell, targetIds: string[], aimGx: number | undefined, aimGy: number | undefined, point?: { gx: number; gy: number }): string[] {
  const area = spell.combat?.area;
  const encounter = fightOf(cid, casterName);
  const positions = positionsOf(cid, casterName);
  const casterPos = positions[casterName];
  if (!area || spell.combat?.placesTrap || !encounter || !casterPos) return targetIds;
  const at = (p: Participant) => positions[p.isPlayer ? p.name : p.id];
  // A point's area sits on the ground: the client picked who is in it across the map, and only height is checked again
  // here (shared creatureInArea) — a flyer high over a Fireball's point is out of it.
  if (area.origin !== 'self' && spellRangeFeet(spell) > 0) {
    if (!point) return targetIds;
    return targetIds.filter(id => {
      const p = encounter.findParticipant(id);
      const pos = p && at(p);
      return !p || !pos || !p.elevationFt || creatureInArea(area, point.gx, point.gy, point.gx, point.gy, pos, sizeOf(p), false, { originElevFt: 0, elevFt: p.elevationFt });
    });
  }
  const caster = encounter.findParticipant(casterName);
  const origin = { gx: casterPos.gx + 0.5, gy: casterPos.gy + 0.5 };
  const aim = { gx: aimGx ?? origin.gx + 1, gy: aimGy ?? origin.gy };
  return targetIds.filter(id => {
    const p = encounter.findParticipant(id);
    const pos = p && at(p);
    // A shape from the caster starts at their height.
    return !!p && !!pos && creatureInArea(area, origin.gx, origin.gy, aim.gx, aim.gy, pos, sizeOf(p), true, { originElevFt: caster?.elevationFt ?? 0, elevFt: p.elevationFt });
  });
}

/** Shoves `targetId` `ft` feet straight away from the cell `from`, stopping at walls, shut doors and creatures. `refKey` is any
 * token in the same dungeon (whose map the positions are read from). */
export function pushFrom(cid: string, refKey: string, from: { gx: number; gy: number }, targetId: string, ft: number): void {
  const positions = positionsOf(cid, refKey);
  const target = fightOf(cid, targetId)?.findParticipant(targetId);
  const key = target ? tokenKey(target) : targetId;
  const at = positions[key];
  if (!at) return;
  const dungeon = dungeonOf(cid, refKey);
  const moved = resolveForcedMovement(
    dungeon?.cells, takenCells(fightOf(cid, targetId), positions, targetId), at.gx, at.gy, from.gx, from.gy, ft, 'push',
    dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
  );
  if (moved.gx === at.gx && moved.gy === at.gy) return;
  positions[key] = moved;
  toDungeonOf(cid, targetId).emit('token:moved', { tokenId: targetId, gx: moved.gx, gy: moved.gy });
}
