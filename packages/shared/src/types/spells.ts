import type { AbilityKey, Character } from "./character.ts";
import type { CreatureSize, CreatureType, EnemyStatBlock } from "./combat.ts";
import { CREATURE_SIZES, gap3dFt } from "./combat.ts";
import type { HookDuration, ReactionTrigger } from "./combat-hooks.ts";
import type { Condition } from "./conditions.ts";
import type { ItemPart } from "./magicItems.ts";

// One tier of a scaling progression, e.g. { atLevel: 5, value: '2d10' }
export interface ScalingTier {
  atLevel: number;
  value: string;
}

// 'cantrip' scales with character level (5/11/17); 'spell-slot' scales with the slot level cast
// at; 'ability-mod' ignores base/tiers entirely and resolves to the caster's spellcasting
// ability modifier instead (Heroism's temp HP "equal to your spellcasting ability modifier") —
// formatted as "1d1+N" (same flat-value idiom Armor of Agathys already uses for a fixed number)
// so it still flows through the ordinary dice-string pipeline (resolveSpellDamageDice/rollDice)
// unmodified everywhere else. 'cantrip-plus-ability-mod' stacks the two: base/tiers pick a
// cantrip-scaled dice string same as 'cantrip' (empty base below the first tier is valid — no
// dice at all yet), and the caster's ability modifier is always added on top (Green-Flame
// Blade's splash: flat mod alone below level 5, mod+1d8 at 5, etc).
export interface Scaling {
  mode: "cantrip" | "spell-slot" | "ability-mod" | "cantrip-plus-ability-mod";
  base: string;
  tiers: ScalingTier[];
}

export interface EffectSpec {
  /** 'reactionMove' (Dissonant Whispers): on a failed save the target spends its Reaction, if it has one, to move as far from the caster as its Speed allows. */
  type: "damage" | "condition" | "push" | "pull" | "heal" | "tempHp" | "reactionMove";
  damageType?: string; // Fire, Acid, Force, ... — the default/fallback when damageTypeOptions is set
  /** Caster picks one at cast time (Chromatic Orb, Chaos Bolt) — damageType above is the default. */
  damageTypeOptions?: string[];
  scaling?: Scaling; // present for damage/heal/tempHp effects
  condition?: Condition;
  duration?: {
    value: number;
    unit: "round" | "minute" | "hour" | "until-save" | "instant";
  };
  distance?: number; // feet, present for push/pull effects
  /** push only (Infestation): instead of away from the caster, the target moves one 5 ft step in a random compass direction (a d4), if it has the Speed to — no Opportunity Attacks, and a blocked step means no move. */
  randomDirection?: boolean;
  /** Pull only (Lightning Lure): a sibling 'damage' effect on the same onHit only lands if the pull actually ends the target within this many feet of the caster — checked as a dry run before the real move happens. */
  requireEndWithinFt?: number;
  // Gates this effect to targets matching the condition — e.g. Divine Smite's +1d8 vs
  // Fiend/Undead is a second onHit damage effect with appliesIf.creatureType: ['Fiend','Undead'].
  // Omitted entirely = applies to any target.
  appliesIf?: { creatureType?: CreatureType[]; /** Largest size this applies to — Thorn Whip's "Large or smaller", Gust's "Medium or smaller". */ maxSize?: CreatureSize };
  /**
   * Only applies if the target fails a save — for bundled weapon-hit smites where the damage
   * lands unconditionally but a secondary effect doesn't (Thunderous Smite's push+Prone land
   * only on a failed STR save; the 2d6 Thunder damage next to it has no gate at all).
   * Unset/false = always applies, same as before this field existed.
   */
  gatedBySave?: boolean;
  /** damage only (Sorcerous Burst): a die that rolls its highest face adds another die of the same size, and that one can too; at most the caster's spellcasting modifier extra dice per roll. */
  explodeOnMaxDie?: boolean;
}

/**
 * The hook behaviours a spell can declare in data. Kept deliberately small — a new type is
 * only worth adding when no existing one covers the spell, the same discipline EffectSpec
 * follows. 'acModifier' is Shield's +5; 'recurringDamage' is Tasha's Caustic Brew's 2d4 at
 * the start of each affected creature's turn; 'onHitBonusDamage' is Hunter's Mark's extra
 * 1d6 whenever its caster (the owner) hits the marked target; 'damageResistance' is Absorb
 * Elements' resistance to the triggering type (also how innate stat-block resistances register);
 * 'acOverride' is Mage Armor's replace-the-base-formula (13 + Dex), not an additive bonus —
 * see AcOverrideHook for why that has to be a different hook from acModifier. 'retaliateDamage'
 * is Armor of Agathys' automatic (no reaction spent) damage back at whoever hits its owner —
 * sibling to recurringDamage but triggered by being hit rather than by turn start.
 * 'attackerDisadvantage' is Protection from Evil and Good's disadvantage imposed on the listed
 * creature types when they attack the warded owner — the inverse shape of grantAdvantage.
 * 'sanctuaryWard' is Sanctuary's ward — no value of its own, the DC comes from ctx.dc (the
 * caster's spell save DC, computed once at cast time, same pattern recurringDamage's saveToEnd
 * uses) since a plain-hooks spell never otherwise needs a DC. 'speedModifier' is Wardaway's
 * halved speed — a multiplier read at turn-start (see emitTurn), not enforced against actual
 * movement distance since nothing server-side is today (see Participant's action-economy note).
 * 'linkedActionEconomy' is Wardaway's "action or bonus action, not both" — arms itself on the
 * owner's next beforeTurn and disarms on that same turn's afterTurn regardless of whether it
 * fired, so `duration` is always 'endOfCombat' (self-managed, no generic expiry needed).
 * 'dcModifier' is Innate Sorcery's +1 to the owner's own spell save DC — reuses `value` the same
 * way acModifier does, just added at each DC computation site (dcBonusFor) instead of an AC one.
 */
export type HookType = "castMarker" | "healingBlock" | "acModifier" | "recurringDamage" | "onHitBonusDamage" | "grantAdvantage" | "damageResistance" | "acOverride" | "retaliateDamage" | "attackerDisadvantage" | "sanctuaryWard" | "speedModifier" | "linkedActionEconomy" | "reactionLock" | "actionUnlock" | "rollModifier" | "conditionImmunity" | "illusionTag" | "movementDamage" | "illuminationSource" | "weaponAttackOverride" | "dcModifier" | "forcedTurn" | "tether" | "abilityCheckMode" | "provokeImmunity" | "sacredWeapon" | "vanish" | "blink";

/**
 * A hook declared by a spell, instantiated into a live Hook class by the engine's factory
 * when the spell is cast. Expiry hooks are not declarable here — the engine derives those
 * from `duration`.
 */
export interface HookSpec {
  type: HookType;
  /**
   * Which stage this fires on is a property of the hook class, not the data — and which
   * participant it attaches to is decided by the casting path (the caster for a reaction,
   * each failed-save target for an area effect). Neither is declared here.
   */
  duration: HookDuration;
  /** Higher runs first. Modifiers should outrank reaction offers so an offer sees the final value. */
  priority?: number;
  value?: number; // acModifier: the AC bonus; dcModifier: the spell save DC bonus
  scaling?: Scaling; // recurringDamage/onHitBonusDamage: dice, upcast-aware; weaponAttackOverride: Shillelagh's level-scaled replacement die (resolved once at cast time into WeaponAttackOverrideHook.damageDie)
  damageType?: string; // recurringDamage/onHitBonusDamage/damageResistance: Fire, Acid, Force, ...
  /** damageResistance only — which way the multiplier goes. reduceFlat subtracts a flat `1d{reduceDieSize}` instead of multiplying (the Resistance cantrip). */
  resistanceMode?: "resistance" | "vulnerability" | "immunity" | "reduceFlat";
  /** damageResistance only, resistanceMode 'reduceFlat' — the die subtracted from incoming damage, rerolled fresh each hit (Resistance's 1d4). */
  reduceDieSize?: number;
  /** damageResistance only — caster picks one at cast time (Resistance's 11-type choice) instead of a fixed damageType; resolved against SpellHookContext.chosenDamageType same idiom as EffectSpec.damageTypeOptions. */
  damageTypeOptions?: string[];
  /** damageResistance only — gate by the damage's source spell instead of its type (Shield's "no damage from Magic Missile"). Takes priority over damageType when both would be set. */
  spellName?: string;
  /** acOverride only — the flat part of the replacement formula (13 for Mage Armor); + Dex mod is added live. */
  baseValue?: number;
  /** acOverride only — self-disables (rather than needing early teardown) the moment the target has body armor equipped. */
  requiresUnarmored?: boolean;
  /** recurringDamage only — named condition to apply while this hook is registered, cleared when it ends (Searing Smite's Burning). For more than one at once (Tasha's Hideous Laughter's Prone+Incapacitated), use conditionNames instead. */
  conditionName?: Condition;
  /** recurringDamage only — same as conditionName but for applying/clearing several conditions together as one unit, sharing the same expiry/saveToEnd roll (Tasha's Hideous Laughter). */
  conditionNames?: Condition[];
  /** recurringDamage only — grants temp HP each tick instead of/alongside a damage tick (Heroism's "temp HP at the start of each of its turns"). Same scaling shape as `scaling`, just applied as healing. */
  tempHpScaling?: Scaling;
  /** recurringDamage only — unregisters (and clears any tracked condition) the moment this hook's own caster deals its owner damage, in addition to its normal duration (Animal Friendship/Charm Person's "ends if you damage it" — allies aren't tracked, only the caster). */
  endsIfCasterDamages?: boolean;
  /** recurringDamage only (Friends): ends the moment the target takes damage from anyone. */
  endsIfDamaged?: boolean;
  /** recurringDamage only (Turn Undead): ends the moment its caster gains an incapacitating condition (Incapacitated, Stunned, Unconscious, ...). */
  endsIfCasterIncapacitated?: boolean;
  /** recurringDamage only (Friends): ends the moment the caster makes an attack roll, deals damage, or forces anyone to make a saving throw. */
  endsOnCasterHostility?: boolean;
  /** recurringDamage only (Friends): when it ends early, the target learns it was charmed — announced in the log. */
  revealsOnEnd?: boolean;
  /** recurringDamage only — rerolled at the same time as the tick; a success unregisters the hook (and clears the tracked condition(s)) instead of just skipping that tick's damage. */
  saveToEnd?: { ability: AbilityKey };
  /** recurringDamage only — player-initiated escape (spend an action, roll this skill vs the hook's own dc) instead of an automatic per-turn save (Ensnaring Strike/Entangle's Strength (Athletics) check, as opposed to saveToEnd's Searing Smite-style reroll). Skill name must be a key of SKILL_ABILITY. */
  escapeSkillCheck?: string;
  /** recurringDamage + escapeSkillCheck: a success ends the whole spell for everyone (concentration included), not just this hook (Ensnaring Strike's "On a success, the spell ends"; Entangle frees only the one who rolled). */
  escapeEndsSpell?: boolean;
  /** recurringDamage + escapeSkillCheck: "or a creature within reach of it" may spend its own action on the check too (Ensnaring Strike). That creature rolls its own bonus against the same DC. */
  escapeHelpers?: boolean;
  /** recurringDamage only — 'afterTurn' for RAW's "repeats the save at the end of each of its turns" (Cause Fear, Wrathful Smite's Frightened) instead of the usual start-of-turn tick. Defaults to 'beforeTurn'. */
  recurringStage?: "beforeTurn" | "afterTurn";
  /** attackerDisadvantage only — which creature types get the disadvantage imposed on them (Protection from Evil and Good). */
  creatureTypes?: CreatureType[];
  /** Same meaning as EffectSpec.gatedBySave — this hook only registers if the triggering save was failed (Searing Smite's Burning starts only if the weapon-hit STR/CON save is failed). */
  gatedBySave?: boolean;
  /** grantAdvantage/onHitBonusDamage/rollModifier/damageResistance only — unregisters itself after firing once (Guiding Bolt's single next attack, Zephyr Strike's one-shot bonus damage, Bardic Inspiration's single die) instead of lasting the full duration (Faerie Fire's whole concentration, Divine Favor's every hit, Bless/Bane's every roll). */
  consumeOnUse?: boolean;
  /** speedModifier only — fraction of base speed available (0.5 = halved). Omit for a pure-bonusFt modifier (Longstrider). */
  multiplier?: number;
  /** vanish only — where the creature goes (Banishment's "a harmless demiplane"). It comes back when the source ends. */
  plane?: string;
  /** rollModifier only — a fixed amount instead of a die (Sundering Blow's +5). */
  flatBonus?: number;
  /** rollModifier with appliesToAttacker — the hook's caster's own attacks don't get it (Sundering Blow: "another creature"). */
  notByCaster?: true;
  /** speedModifier only — flat feet added to base speed before multiplier (Longstrider's +10). */
  bonusFt?: number;
  /**
   * grantAdvantage only — false (default) grants advantage to attacks made AGAINST the hook's
   * owner (Faerie Fire's outline, Guiding Bolt's guiding light). true flips it: advantage on
   * attacks made BY the owner (Zephyr Strike's "give yourself advantage on one attack") — a
   * different query site (combat.ts checks the attacker's own hooks, not the target's), so it's
   * registered under a different kind ('grantAdvantageSelf') to keep the two lookups apart.
   */
  self?: boolean;
  /** grantAdvantage only, self:true — narrows it to spell attack rolls only (Innate Sorcery), registering under kind 'grantAdvantageSelfSpellOnly' instead of the plain 'grantAdvantageSelf' every weapon AND spell attack site checks. Weapon-attack resolution never queries this narrower kind. */
  selfSpellAttacksOnly?: boolean;
  /** grantAdvantage only, self:true — flips it to disadvantage instead (Frostbite's "disadvantage on the next weapon attack it makes"). Registers under kind 'grantDisadvantageSelf' rather than 'grantAdvantageSelf'. */
  disadvantage?: boolean;
  /** grantAdvantage only, self:true — feet of speed granted immediately (not through the normal per-turn speedModifier query) the moment the hook fires, hit or miss (Zephyr Strike's +30ft on that attack). Sent straight to the owner's own socket since movement is client-owned. */
  speedBonusOnUseFt?: number;
  /** actionUnlock only — which HUD action this makes available this turn (Expeditious Retreat's 'dash-bonus', Jump's 'jump') — see ACTION_UNLOCKS in CombatDock.tsx for what each one costs/grants. */
  action?: string;
  /** rollModifier only — the die added to (Bless) or subtracted from (Bane/Blade Ward) every attack roll/save, rerolled fresh each time. 4 for Bless/Bane's 1d4. */
  dieSize?: number;
  /** rollModifier only — 1 to add (Bless), -1 to subtract (Bane, Blade Ward). */
  sign?: 1 | -1;
  /** rollModifier only — false/omitted (Bless/Bane) modifies the owner's OWN attack rolls and saves. true (Blade Ward) flips it: modifies the roll of whoever ATTACKS the owner instead — registers under kind 'rollModifierVsAttacker' so it's queried at the attacker's roll (see bladeWardPenalty, combat/runtime/damage.ts) rather than getHooksOwnedBy(attackerId, 'rollModifier'). */
  appliesToAttacker?: boolean;
  /** rollModifier only — scopes the modifier to ability checks using one chosen skill (Guidance) instead of attack rolls/saves. Registers under kind 'rollModifierCheck', with the hook's `skill` set from SpellHookContext.chosenSkill (the caster's cast-time pick, see SpellCombatMeta.skillOptions) — queried by roll:check (socketHandlers/rolls.ts), not the attack/save sites. */
  scopedToChosenSkill?: boolean;
  /** rollModifier only — narrows it to saving throws only (Mind Sliver's "-1d4 from the next saving throw"), not attack rolls too. Registers under kind 'rollModifierSaveOnly', queried by rollSavingThrow alongside the plain 'rollModifier' kind Bless/Bane use — never by the attack-roll sites. */
  savesOnly?: boolean;
  /** conditionImmunity only — condition(s) this hook's owner can't be given while it's registered (Heroism's Frightened immunity) — checked by applyCondition (runtime.ts), which silently no-ops instead of applying a listed condition. */
  immuneConditions?: Condition[];
  /** illusionTag only — label for what's being concealed (Disguise Self's "Disguised"), shown back to whoever successfully investigates it. The DC itself is always the caster's own spell save DC (ctx.dc), not authored here. */
  illusionTagName?: string;
  /** movementDamage only — how many feet the owner has to move in one leg before this fires (Booming Blade's 5ft). Reuses `scaling`/`damageType` from the damage effect fields above. */
  thresholdFt?: number;
  /** reactionLock only — narrows the block to Opportunity Attacks specifically (Shocking Grasp) instead of every reaction (Arms of Hadar's full block). */
  opportunityOnly?: boolean;
  /** grantAdvantage with `self` + `disadvantage` only: the Disadvantage is for weapon attack rolls, not spell attacks (Frostbite). Unset = any attack roll (Vicious Mockery). */
  weaponAttacksOnly?: boolean;
  /** onHitBonusDamage only — just weapon attacks made with this ability (Rage's damage: Strength-based attacks). */
  requiresAttackAbility?: AbilityKey;
  /** Spent the moment the owner finishes a weapon attack, hit or miss — an extra that rides one attack (Zephyr Strike's 1d8 Force, which a miss wastes). */
  spentWithAttack?: boolean;
  /** Works only on the owner's own turn, not on a Reaction in someone else's (Zephyr Strike's "on your turn": an Opportunity Attack takes neither the Advantage nor the extra damage). */
  ownTurnOnly?: boolean;
  /** damageResistance (Resistance): works once per turn — the first matching hit in each creature's turn is reduced, later ones that turn are not. actionUnlock (Jump): the unlocked action can be used once per turn, which the server enforces (`combat:unlock:use`). */
  oncePerTurn?: boolean;
  /** actionUnlock only — feet of movement the server grants when the action is used (Jump's 30). */
  grantsMovementFt?: number;
  /** illuminationSource only — radius (ft) of light this owner sheds while the hook is registered (Light's 20, Dancing Lights'/Starry Wisp's 10). Written into the dungeon's per-token `lightSources` next to equipped torches — see recomputeLightSources in combat/runtime/environment.ts. */
  illuminationRadiusFt?: number;
  /** recurringDamage only — ends it the moment an ally of the caster (not the caster) damages the owner (Compelled Duel; with endsIfCasterDamages, Animal Friendship and Charm Person's "you or your allies"). */
  endsIfAllyDamages?: boolean;
  /** recurringDamage + saveToEnd only — on its own first failed save the hook does not end: its conditions become these instead and it stops saving (Sleep: Incapacitated until the end of its next turn, then Unconscious for the duration). */
  escalatesTo?: Condition[];
  /** recurringDamage only — each time the owner takes damage it rolls the hook's save again, with Advantage if set, and a success ends the effect (Tasha's Hideous Laughter). */
  resavesOnDamage?: { advantage: boolean };
  /** recurringDamage only — ends when someone within 5 ft spends an action to shake the owner (Sleep). */
  endsIfShaken?: boolean;
  /** forcedTurn only — on the owner's next turn it moves toward or away from the caster using its Speed (Command: Approach stops within 5 ft, Flee runs as far as it can), then the turn is over. */
  forcedMove?: "towardCaster" | "awayFromCaster";
  /** forcedTurn only — the order holds on every one of the owner's turns for the hook's duration, not just the next (Turn Undead's "tries to move as far from you as it can on its turns"). */
  everyTurn?: boolean;
  /** forcedTurn only — the owner drops whatever it is holding (Command: Drop). */
  dropsHeld?: boolean;
  /** forcedTurn only — a condition the owner gains at the start of that turn (Command: Grovel's Prone). */
  forcedCondition?: Condition;
  /** tether only — the owner can't willingly move to a space more than this many feet from the caster, and the effect ends if the caster ends a turn that far from it (Compelled Duel's 30 ft). */
  tetherFt?: number;
  /** tether only — ends when the caster makes an attack roll against, or casts a spell on an enemy of, anyone but the owner (Compelled Duel). */
  endsOnCasterTargetsOthers?: boolean;
  /** On an autoHit spell (a mark the caster holds): this hook belongs to the marked creature, not the caster (Hex's ability-check Disadvantage). */
  onTarget?: boolean;
  /** grantAdvantage + self + disadvantage only — the Disadvantage doesn't apply to attacks against the caster (Compelled Duel: "against creatures other than you"). */
  exceptCaster?: boolean;
  /** grantAdvantage + self only — the Advantage holds only against SpellHookContext.markedTargetId, and isn't spent on anyone else (Vex: "your next attack roll against that creature"). */
  markedTargetOnly?: boolean;
  /** grantAdvantage + self only — the Advantage is for the owner's next attack roll, ability check OR saving throw, whichever comes first (Silvery Barbs). */
  anyD20Test?: boolean;
  /** grantAdvantage + self only — the owner's attacks have Advantage only against a creature within this many feet of the CASTER, and only while the owner and the caster can see each other (Beast Bond's linked beast). */
  nearCasterFt?: number;
  /** grantAdvantage (target side) only — the owner is outlined: it can't benefit from the Invisible condition, so attackers see it as if it were not Invisible (Faerie Fire). */
  outlines?: boolean;
  /** rollModifier only — the die is added to the owner's initiative rolls (Gift of Alacrity), and nothing else. Registers under kind 'rollModifierInitiative'. */
  forInitiative?: boolean;
  /** abilityCheckMode only — Disadvantage (default) or, with `advantage`, Advantage on ability checks with the ability picked at cast time (Hex). The pick arrives as chosenAbility. */
  advantage?: boolean;
  /** abilityCheckMode only — a fixed ability instead of the cast-time pick (Rage's Strength). */
  checkAbility?: AbilityKey;
  /** abilityCheckMode only — saving throws with that ability get the same mode (Rage: Strength checks and saves). */
  alsoSaves?: boolean;
  /**
   * Same meaning and shape as EffectSpec.appliesIf — gates the whole spec (hook AND any
   * conditionName it applies) to targets of a matching creature type, checked once against
   * the actual target at registration time. Reuses Divine Smite's allow-list shape rather than
   * adding exclude-list semantics: Cause Fear's "immune if Construct or Undead" is authored as
   * an explicit allow-list of the other 12 types, same as Protection from Evil and Good's list.
   * Omitted entirely = applies to any target, same as EffectSpec's.
   */
  appliesIf?: { creatureType?: CreatureType[] };
}

// ── VFX ─────────────────────────────────────────────────────────────────────
/** Damage types that have an element effect — the lowercase of the damage type (Fire → fire). Physical types (slashing/piercing/bludgeoning) keep the weapon-swing marks instead. */
export const VFX_ELEMENTS = ["fire", "cold", "lightning", "radiant", "poison", "necrotic", "thunder", "force", "acid", "psychic"] as const;
export type VfxElement = (typeof VFX_ELEMENTS)[number];
/** Reusable cast shapes: missile = projectile caster → each target; explosion = burst at the area origin (caster for self emanations); cone/line = spread from the caster along the aim; strike = burst on each target, no projectile. */
export type VfxShape = "missile" | "explosion" | "cone" | "strike" | "line";

/** The element a damage type draws as, or undefined for a type with no element effect. */
export function vfxElementOf(damageType: string | undefined): VfxElement | undefined {
  const t = damageType?.toLowerCase();
  return VFX_ELEMENTS.find(e => e === t);
}

/** The element a cast of `combat` draws as: its authored vfx.element, else the cast-time pick, else its first damage effect's type, else its first damage hook's. */
export function spellVfxElement(combat: SpellCombatMeta | undefined, chosenDamageType?: string): VfxElement | undefined {
  if (combat?.vfx?.element) return combat.vfx.element;
  const firstDamage = [...(combat?.onHit ?? []), ...(combat?.onSave ?? [])].find(e => e.type === "damage" && e.damageType);
  // A spell whose only damage lands later (Tasha's Caustic Brew's acid at turn start) draws in that hook's type.
  const hookDamage = combat?.hooks?.find(h => h.type !== "damageResistance" && h.damageType);
  return vfxElementOf(chosenDamageType ?? firstDamage?.damageType ?? hookDamage?.damageType);
}

export interface SpellCombatMeta {
  /** The Metamagic options shaping this cast (metamagic.ts; two with Sorcery Incarnate) — set on the server's copy only, read where the cast resolves. */
  metamagic?: string[];
  /** No attack roll or save — the target is affected automatically (Hunter's Mark, Hex). */
  autoHit?: boolean;
  resolution: "attack" | "save" | "auto" | "none";
  attackType?: "melee" | "ranged"; // when resolution === 'attack'
  save?: { ability: AbilityKey; halfOnSave: boolean }; // when resolution === 'save'
  area?: {
    shape: "sphere" | "cone" | "cube" | "line" | "cylinder" | "emanation";
    size: number;
    width?: number;
    origin: "point" | "self";
  };
  /**
   * Places a hidden trap on the battlefield at the targeted cell instead of resolving against
   * creatures now (Snare) — `save`/`onHit` describe what fires when something steps on it later,
   * via the same trap-trigger path dungeon-authored traps use (see checkTrapAt).
   */
  placesTrap?: boolean;
  /**
   * placesTrap only — how far (feet, Chebyshev/cell distance) from the placed cell something can
   * step before triggering it (Alarm's 20-ft cube). Omitted = single exact-cell trigger, same as
   * a pressure-plate trap (Snare).
   */
  trapRadiusFt?: number;
  /**
   * Blocks this spell from being cast at all while combat is active (Ceremony) — no mechanical
   * resolution ever happens, it just spends the slot and posts a journal/chat entry. Implies
   * explorationCastable's action-economy bypass; a spell doesn't need both flags set.
   */
  journalOnly?: boolean;
  /**
   * Castable outside combat (Snare) — same spell slot spend, but skips the action-economy gate
   * entirely (no action cost, no turn requirement) since there's no turn structure to spend
   * against during exploration. Cast mid-combat, the spell falls through to the normal
   * action-gated path instead — this only changes behavior when nothing's fighting.
   */
  explorationCastable?: boolean;
  // Discrete non-AoE multi-target casts — click one creature per target during targeting until
  // the max is reached (Magic Missile's darts, Bless/Aid's "up to three creatures"). Both
  // default to 1 (ordinary single-target spell) when omitted.
  targetsMin?: number;
  targetsMax?: number;
  /** A pool of Hit Points split among the targets instead of a heal roll each (Preserve Life): only Bloodied targets take a
   * share, none past half its Hit Point maximum, divided in the order picked (healRiders.ts healPoolShares). */
  healPool?: number;
  /** A save spell that also heals one creature on the caster's side in its area (Land's Aid) — these dice, to the most hurt
   * of them (healRiders.ts healOneInArea). */
  areaHeal?: string;
  /** Every target must be within this many feet of every other (Cause Fear's extra creatures: "within 30 feet of each other"). Refused before anything is spent; see targetClusterBlocker. */
  targetsWithinFt?: number;
  /** Range (ft) to use instead of the CSV `range` column, for a spell whose text says "Self" but reaches a target (Lightning Lure: Self, one creature within 15 feet). Read through spellRangeFeet. */
  rangeFtOverride?: number;
  /** Range that grows with the caster's level ("the range doubles at 5, 11 and 17" — Spare the Dying): the last tier the caster has reached wins; below the first, the CSV/override range stands. */
  rangeFtByLevel?: { atLevel: number; ft: number }[];
  /** "A creature or an object" (Fire Bolt, Eldritch Blast, Sorcerous Burst, Starry Wisp): a prop on the map is a legal attack-roll target. See types/objects.ts. */
  targetsObjects?: boolean;
  /** "A flammable object hit by this spell starts burning if it isn't being worn or carried" (Fire Bolt) — props are never worn or carried. */
  ignitesFlammable?: boolean;
  /** placesTrap only: a creature larger than this never sets the trap off (Snare: Small, Medium or Large). */
  trapMaxSize?: CreatureSize;
  /** The caster must be holding a main-hand weapon whose name contains one of these words (Shillelagh: Club, Quarterstaff). Checked before anything is spent — see heldWeaponBlocker. */
  requiresHeldWeapon?: string[];
  /** The target gains no benefit from Half or Three-Quarters Cover against this spell's save or attack roll (Sacred Flame, Spellfire Flare). Total Cover still shields it. */
  ignoresCover?: boolean;
  /** The next weapon hit that carries this spell must be a Melee weapon or Unarmed Strike (Divine/Searing/Thunderous Smite: "immediately after hitting a creature with a Melee weapon or an Unarmed Strike"). Checked before anything is spent. */
  requiresMeleeHit?: boolean;
  /** Mirror of requiresMeleeHit for "your Ranged weapon or ammunition" (Hail of Thorns): a swing with a Melee weapon doesn't use the armed spell up, and the cast is refused before anything is spent when the weapon is one. */
  requiresRangedHit?: boolean;
  /** A target of at least this size has Advantage on the save (Ensnaring Strike: "A Large or larger creature has Advantage on this save"). */
  saveAdvantageIfSize?: CreatureSize;
  /** A successful save ends the spell outright, concentration included (Ensnaring Strike: "the vines shrivel away, and the spell ends"). */
  endsOnSave?: boolean;
  /** Feet added to the area's size for each slot level above the spell's own (Fog Cloud: "The fog's radius increases by 20 feet for each spell slot level above 1"). */
  areaGrowthPerSlotFt?: number;
  /** Casting it is also a Dash: the caster's Speed is granted at once, as the Action would (Expeditious Retreat's "You take the Dash action"). */
  dashOnCast?: boolean;
  /** An object thrown by the spell: pick one lone prop within range, then the creature to throw it at. It flies up to `rangeFt` in a straight line, past anyone who saves (each creature in its path rolls the spell's save) and stops at the first who fails or at a wall; the object takes the same damage as what it strikes (Catapult). */
  launchesObject?: { rangeFt: number };
  /** A sustained beam: after the initial attack, each later turn the caster may spend `actionCost` to deal `damage` to the same target automatically, even if the first attack missed (Witch Bolt). Ends when the target is beyond the spell's range or has Total Cover from the caster. */
  sustainedBeam?: { damage: string; damageType: string; actionCost: "bonusAction" };
  /** An effect that radiates from the caster (a self-origin area) leaves the caster out of it (Earth Tremor: "each creature other than you"). Enforced server-side on the save branch. */
  excludesCaster?: boolean;
  /** "Each creature of your choice" in an area (Word of Radiance, Sleep): the caster's allies are left out, since there's no per-creature picker and nobody chooses their own side. Enforced server-side on the save branch. */
  excludesAllies?: boolean;
  /** +1 to targetsMax per slot level cast above the spell's own level (Magic Missile's extra dart per upcast). */
  targetsScaleWithSlot?: boolean;
  /** targetsMax grows with character level instead of slot level (Eldritch Blast's extra beam at 5/11/17) — cantrips have no slot to upcast into, so this is the cantrip-scaling equivalent of targetsScaleWithSlot. */
  targetsScaleWithCantripLevel?: boolean;
  onHit?: EffectSpec[];
  onSave?: EffectSpec[];
  /** Persistent effects this spell registers with the StateEngine when cast. */
  hooks?: HookSpec[];
  /** Ring color pulsing on the caster while this self-buff is armed (see pendingWeaponBonuses). */
  auraColor?: string;
  /** Burst color played on the target when the armed buff's weapon hit lands. */
  impactColor?: string;
  /** Visual variant for the aura — omit for the default crackling-ring look. */
  auraStyle?: 'fire';
  /** Visual variant for the impact burst — omit for the default starburst look. */
  impactStyle?: 'fire';
  /**
   * Present on reaction-cast spells (castingTime 'Reaction', see actionCostFromCastingTime).
   * Tells the engine what mid-resolution event should offer this spell to its owner.
   */
  reactionTrigger?: ReactionTrigger;
  /** GM/engine-only note that this spell's mechanics are partial — what's missing and why, not player-facing. */
  todo?: string;
  /** Drops N copies of a Consumable straight into the caster's inventory on cast (Goodberry's ten berries) — no attack/save/hook involved. */
  /** Imbues the caster's pebbles/ammunition: a stack of thrown weapons that attack and damage with the spell's casting ability and are spent one per throw (Magic Stone). */
  grantsWeapon?: { name: string; quantity: number; description: string; damage: string; damageType: string; range: number; properties: string[];
    /** Damage dice by caster level, resolved when the weapon is conjured (Produce Flame's 1d8 → 4d8); `damage` is the fallback. */
    damageScaling?: Scaling;
    /** Not spent by a throw (Produce Flame's flame stays in your hand for the duration); Magic Stone's pebbles are. */
    reusable?: boolean;
    /** The casting ability modifier is added to damage as well as the attack (Magic Stone); Produce Flame's isn't. */
    addsModToDamage?: boolean };
  grantsItem?: { name: string; quantity: number; description: string; effect: string; actionCost: "action" | "bonusAction"; foodPoints?: number };
  /** Lasting effects laid on each creature it reaches, as an Alchemy potion's are (api runtime/potions.ts addLasting): Fly's
   * fly Speed (the Flying condition), Darkvision's sight. They last the spell's duration, and its concentration if it has one. */
  grantsLasting?: ItemPart[];
  /**
   * Every other living creature within this many feet of the resolved target also rolls the
   * same save against the same gated damage effects (Hail of Thorns' "target and each creature
   * within 5ft", Ice Knife's Cold burst). Read differently depending on `resolution`: for a
   * bundled weapon-hit spell it gates `onHit`'s `gatedBySave` damage effects; for an
   * attack-resolution spell it applies to `onSave`'s effects instead, independent of whether the
   * attack roll itself hit.
   */
  splashRadiusFt?: number;
  /**
   * Green-Flame Blade's splash: a single nearest enemy within splashRadiusFt of the hit target
   * takes this flat damage automatically, no save involved — distinct from the Hail-of-Thorns
   * save-based splash above (splashRadiusFt + gatedBySave onHit effects). Only meaningful when
   * `resolution` is 'none' (the bundled weapon-hit path); a spell should set either this or the
   * save-based splash, not both.
   */
  splashOnHit?: EffectSpec[];
  /**
   * Summons a companion creature on cast (Find Familiar, Unseen Servant) — joins the caster's
   * side via the same persistent party-ally pipeline a recruited NPC uses (party_join effect):
   * its own Creature/Participant, its own rolled initiative and turn-order slot if combat is
   * active, HP/AC/attacks all real. Reuses that system's existing lifecycle wholesale — no
   * separate dismiss/expiry flow, same as any other party ally today.
   */
  grantsCompanion?: Omit<EnemyStatBlock, "id">;
  /**
   * Conjures a followable, non-creature object at the caster's own position (Tenser's Floating
   * Disk) — a DungeonEntity of type 'object' with followsId set to the caster, snapped to catch
   * up whenever token:move puts them past leashFt away. Weight capacity is NOT modeled — the
   * codebase has no item-weight field anywhere (Item/Weapon/Armor/Consumable), and adding one
   * is a schema change affecting every item in the game, not something to smuggle in for one
   * ritual spell.
   */
  followingObject?: { name: string; leashFt: number };
  /**
   * Lays Difficult Terrain over this spell's area on cast (Entangle, Grease) — extra feet-per-cell
   * a walked path costs while crossing it, cleared after durationRounds. Read client-side (see
   * Canvas.tsx's drag-cost calculation against Dungeon.hazardCells) since movement cost is
   * entirely client-owned today; not enforced server-side, same trust model as movementRemaining
   * itself.
   */
  difficultTerrain?: { multiplier: number; durationRounds: number };
  /**
   * Lays Heavily Obscured over this spell's area on cast (Fog Cloud) — any attack roll whose
   * line between attacker and target crosses one of these cells (or whose target stands in one)
   * gets disadvantage, both directions (see crossesObscuredArea, checked in both combat:attack
   * and combat:spell:attack). Combat-only: round-based expiry has nothing to advance against
   * outside an active encounter, so — unlike gameTime hooks — this isn't placed when the spell
   * is cast during exploration, only mid-combat.
   */
  obscuresArea?: { durationRounds: number };
  /** Buttons offered at cast time for a "choose one of these named options" spell (Command's Halt/Approach/Drop/Flee/Grovel) — same idea as an EffectSpec's damageTypeOptions, just spell-wide instead of per-effect since Command's options aren't all damage. Picked value arrives as chosenCommand and must be one of these (the server refuses any other word); the first is the default. What each does is `commandEffects`. */
  commandOptions?: string[];
  /** Cast-time skill picker (Guidance's "choose a skill") — same shape as commandOptions/damageTypeOptions, just for a rollModifier hook's scopedToChosenSkill. Picked value arrives as chosenSkill and is threaded into SpellHookContext. */
  skillOptions?: string[];
  /** How long the concentration lasts by the slot it was cast with, when that grows — the last tier reached wins; below the first the CSV duration stands (Hex). */
  concentrationSecsBySlot?: { atLevel: number; secs: number }[];
  /** Only creatures of these types are legal targets; any other target is refused before anything is spent ("Target a Beast", "One Humanoid"). Players count as Humanoids. */
  targetsOnly?: CreatureType[];
  /** A target with an Intelligence score above this is refused (Beast Bond: "fails if the beast's Intelligence score is 4 or higher"). */
  targetsMaxInt?: number;
  /** On cast, the caster is told in chat what lies within `rangeFt` that the spell senses — creatures of these types (Detect Evil and Good), creatures with a spell effect on them and its school (Detect Magic), creatures that attack with poison (Detect Poison and Disease). A wall between blocks it ("blocked by 1 foot of stone, dirt, or wood"). One reading at the cast, not a running one. */
  senses?: { rangeFt: number; creatureTypes?: CreatureType[]; spellEffects?: boolean; poisonous?: boolean };
  /** Touching a creature, the caster is told in chat which ongoing spells are affecting it (Identify's second paragraph). */
  revealsSpells?: boolean;
  /** The save is made with Advantage against a caster who is already fighting the target — it is hostile to the caster in a fight (Charm Person: "if you or your allies are fighting it"). */
  advantageIfFighting?: boolean;
  /** Targets that automatically succeed on the save: by species ("creatures that don't sleep, such as elves") or creature type ("Immunity to the Exhaustion condition" — creatures carry no condition-immunity list, so a type stands in) (Sleep). */
  autoSavesIf?: { species?: string[]; creatureTypes?: CreatureType[] };
  /** Cast-time ability picker (Hex's "choose one ability"): the labels offered. The pick arrives as chosenAbility and is threaded into SpellHookContext. */
  abilityOptions?: AbilityKey[];
  /** What each commandOptions word does, by label: the hooks that land on the target that fails the save (Command). */
  commandEffects?: Record<string, { hooks: HookSpec[] }>;
  /** Only creatures of these types can be affected; anything else automatically succeeds on the save (Friends: Humanoids). */
  affectsOnly?: CreatureType[];
  /** A target hostile to the caster in a fight automatically succeeds on the save (Friends: "if you're fighting it"). */
  autoSavesIfHostile?: boolean;
  /** After a cast on a target, that same caster's later casts on it succeed automatically for this many game seconds (Friends: 24 hours). */
  cooldownGameSecs?: number;
  /** A bundled weapon swing (True Strike) lets the caster pick the type of the weapon's own damage from these ("Radiant or the weapon's normal type"). WEAPON_TYPE_PICK means keep the weapon's. */
  weaponDamageTypeOptions?: string[];
  /** The bundled weapon attack uses the caster's spellcasting ability for the attack and damage rolls instead of Strength/Dexterity (True Strike). */
  weaponUsesCastingAbility?: boolean;
  /**
   * The spell leaves ground that makes a creature save when it moves in or ends its turn there: Create Bonfire's burn (the damage dice and
   * type come from the spell's own onHit), Grease's fall (`condition`). `oncePerTurn` (default true) limits a creature to one entry save per
   * turn per cast — Grease says "enters the area *or* ends its turn there" with no such limit, so it turns it off. `ignites` sets flammable props alight.
   */
  hazardSave?: { durationRounds: number; ignites?: boolean; condition?: Condition; oncePerTurn?: boolean };
  /** No effect on the map: the cast announces itself and the table / AI GM does the rest (Mage Hand, Prestidigitation, ...). Never asks for a target, in a fight or out of one. */
  narrative?: boolean;
  /** Cast-time mode picker for a utility spell that offers several effects (Mold Earth, Control Flames): the labels shown. The pick arrives as chosenMode; the ones with an entry in modeEffects do something in a fight, the rest are narrative. */
  modeOptions?: string[];
  /** What a chosen mode does mechanically, by its label in modeOptions. difficultTerrain/clearsDifficultTerrain act on the area at the cast point; extinguishes puts out Burning props and creatures in it. */
  modeEffects?: Record<string, { difficultTerrain?: { multiplier: number; durationRounds: number }; clearsDifficultTerrain?: boolean; extinguishes?: boolean; /** Soaks every creature in the area: Wet (Create or Destroy Water's water and rain). */ wets?: boolean; /** Disperses fog in the area — every obscuring hazard cell in it goes (Create or Destroy Water's Destroy Water). */ clearsObscurement?: boolean }>;
  /** How difficultTerrain/obscuresArea's cells are drawn on the map (Entangle's vines, Grease/Fog Cloud's smudge) — see Dungeon.hazardCells.style. */
  hazardVisual?: { style: "vines" | "smudge"; color: string; /** Light each laid cell gives off, in feet (Create Bonfire's fire). */ emission?: number };
  /** The cast's visual effect (Cinematic VFX setting): which reusable shape plays, in which element. `element` defaults to the cast's damage type (chosen, else the first damage effect's) — see spellVfxElement. Absent = no cast effect; hits still flash by damage type. */
  vfx?: { shape: VfxShape; element?: VfxElement };
  /** Places an illusion (Minor Illusion, Silent Image) at the targeted cell: a labelled 'object' entity the size of the spell's cube that ends with the spell's concentration and that others see through by Studying it (Investigation vs the caster's save DC). */
  placesIllusion?: boolean;
  /** With placesIllusion: the caster can move the placed image with a Magic action to any spot within this range of them (Silent Image). */
  movesIllusion?: { rangeFt: number };
  /**
   * Overrides actionCostFromCastingTime(spell.castingTime) for the engine's action-economy gate.
   * For a spell whose RAW text splits into two differently-costed steps that this engine resolves
   * as one immediate cast (Produce Flame: a Bonus Action to conjure the flame, then a separate
   * Action each time you actually attack with it) — the resolved cast needs costing at the more
   * expensive step, not the cheaper one castingTime alone would suggest.
   */
  actionCostOverride?: "action" | "bonusAction" | "reaction";
  /**
   * Replaces `onHit` entirely (not stacked on top of it) when the target is below its max HP at
   * resolution time — Toll the Dead's 1d12 instead of 1d8. A target-condition swap of the whole
   * damage set rather than a stacking bonus, so it can't reuse EffectSpec.appliesIf (which sums
   * every matching effect together instead of picking one).
   */
  onHitIfTargetMissingHp?: EffectSpec[];
  /** Spare the Dying — sets the target's death saves to Stable directly instead of dealing damage or granting a hook. Player-only; a no-op against a creature target (see stabilizeParticipant, combat/runtime/deathSaves.ts). */
  stabilizesTarget?: boolean;
  /** Revivify — brings a dead (not permadead) party member back at 1 HP, consuming the caster's Diamond. See reviveCharacter, combat/runtime/deathSaves.ts. */
  revivesTarget?: boolean;
}

export interface Spell {
  name: string;
  source: string;
  level: number; // 0 = cantrip, 1–9 = spell level
  levelLabel: string; // 'Cantrip' | '1st' | '2nd' | …
  castingTime: string;
  duration: string;
  school: string; // normalized, e.g. 'Evocation' (ritual stripped out)
  range: string;
  components: string;
  classes: string[]; // canonical class names, e.g. ['Wizard', 'Sorcerer']
  text: string;
  atHigherLevels: string;
  isRitual: boolean;
  combat?: SpellCombatMeta; // GM/engine-only metadata; not for player-facing display
}

/**
 * The per-turn action economy resources a participant spends. Named here because the same
 * union is the return of actionCostFromCastingTime, the client's targeting actionType, and
 * the server-side budget on Participant.
 */
export type ActionResource = "action" | "bonusAction" | "reaction";

/** 'Action' → 'action', 'Bonus Action' → 'bonusAction', reactions → 'reaction'; rituals/long casts → null (not castable mid-combat). */
export function actionCostFromCastingTime(
  castingTime: string,
): ActionResource | null {
  const t = castingTime.trim().toLowerCase();
  if (t === "action") return "action";
  if (t === "bonus" || t === "bonus action") return "bonusAction";
  if (t.includes("reaction")) return "reaction";
  return null;
}

/** True for spells whose `duration` text starts with 'Concentration' (e.g. 'Concentration, up to 1 minute'). */
export function requiresConcentration(spell: Spell): boolean {
  return spell.duration.trim().toLowerCase().startsWith("concentration");
}

const DURATION_UNIT_SECS: Record<string, number> = { round: 6, minute: 60, hour: 3600, day: 86400 };

/** Seconds a spell's fixed duration ("8 hours", "1 minute", "Concentration, up to 1 hour") lasts, or undefined for Instantaneous / Until dispelled / anything else. */
export function spellDurationSecs(spell: Pick<Spell, "duration">): number | undefined {
  const m = spell.duration.toLowerCase().match(/^(?:concentration, up to )?(\d+) (round|minute|hour|day)s?/);
  return m ? Number(m[1]) * DURATION_UNIT_SECS[m[2]!]! : undefined;
}

/** Seconds a concentration spell's "Concentration, up to N unit" duration lasts, or undefined if it doesn't say. */
export function concentrationSecs(spell: Spell): number | undefined {
  const m = spell.duration.toLowerCase().match(/^concentration, up to (\d+) (round|minute|hour|day)s?/);
  return m ? Number(m[1]) * DURATION_UNIT_SECS[m[2]!]! : undefined;
}

/** concentrationSecs, stretched by the slot the spell was cast with when it says so (Hex: up to 1 hour, 4 hours from a 2nd-level slot, 8 from 3rd-4th, 24 from 5th). */
export function concentrationSecsAt(spell: Spell, slotLevel: number): number | undefined {
  const reached = spell.combat?.concentrationSecsBySlot?.filter(t => slotLevel >= t.atLevel).at(-1);
  return reached?.secs ?? concentrationSecs(spell);
}

/** How long casting `spell` as a Ritual takes, in seconds: its own casting time (a minute, an hour) plus the 10 extra minutes. */
export function ritualTimeSecs(spell: Pick<Spell, "castingTime">): number {
  const m = /(\d+)\s*(min|hr)/i.exec(spell.castingTime);
  const own = m ? Number(m[1]) * (m[2]!.toLowerCase() === "hr" ? 3600 : 60) : 0;
  return own + 600;
}

/** The reason a chosen target isn't legal for a spell that names the creature types it works on ("Target a Beast"), or undefined when all are. Players count as Humanoids. */
export function targetTypeBlocker(spell: Pick<Spell, "combat">, targets: { name: string; type: CreatureType; int?: number | undefined }[]): string | undefined {
  const only = spell.combat?.targetsOnly;
  const bad = only?.length ? targets.find(t => !only.includes(t.type)) : undefined;
  if (bad) return `${bad.name} isn't a ${only!.join(" or ")}`;
  const maxInt = spell.combat?.targetsMaxInt;
  const sharp = maxInt === undefined ? undefined : targets.find(t => t.int !== undefined && t.int > maxInt);
  return sharp ? `${sharp.name} is too clever for it (Intelligence ${sharp.int}, the limit is ${maxInt})` : undefined;
}

/** The reason chosen targets break a "within N feet of each other" rule (`targetsWithinFt`), or undefined. Positions are grid cells, 5 ft each. */
export function targetClusterBlocker(spell: Pick<Spell, "name" | "combat">, targets: { name: string; gx: number; gy: number; elevFt?: number }[]): string | undefined {
  const limit = spell.combat?.targetsWithinFt;
  if (limit === undefined) return undefined;
  for (const a of targets) for (const b of targets) {
    if (gap3dFt(a, "Medium", a.elevFt ?? 0, b, "Medium", b.elevFt ?? 0) > limit) return `${spell.name}: ${a.name} and ${b.name} are more than ${limit} feet apart`;
  }
  return undefined;
}

/**
 * How far a spell reaches, in feet: its engine override if it has one (stepped up with the caster's level
 * when it has `rangeFtByLevel` — Spare the Dying's 15/30/60/120), else the CSV `range` text. Every
 * targeting/range check goes through this, never parseRangeFeet directly.
 */
export function spellRangeFeet(spell: Pick<Spell, "range" | "combat">, casterLevel?: number): number {
  const tiers = spell.combat?.rangeFtByLevel;
  if (tiers?.length && casterLevel !== undefined) {
    const reached = tiers.filter(t => casterLevel >= t.atLevel).at(-1);
    if (reached) return reached.ft;
  }
  return spell.combat?.rangeFtOverride ?? parseRangeFeet(spell.range);
}

/**
 * Whether the spell's text makes the caster see what it picks ("a creature you can see within range", Magic Missile's darts):
 * such a spell cannot be aimed at a creature the caster cannot see, an Invisible one. An area spell is aimed at a point, so
 * it still catches an unseen creature standing in it.
 */
export function spellNeedsSight(spell: Pick<Spell, "text">): boolean {
  return /\byou can see\b/i.test(spell.text);
}

/** Parses a spell's `range` field into feet for targeting math. 'Self'→0, 'Touch'→5, 'Sight'/'Unlimited'→Infinity. */
export function parseRangeFeet(range: string): number {
  const t = range.trim().toLowerCase();
  if (t === "self" || t.startsWith("self (")) return 0;
  if (t === "touch") return 5;
  if (t === "sight" || t === "unlimited") return Infinity;
  const m = t.match(/(\d+)\s*feet/);
  return m ? Number(m[1]) : 0;
}

/**
 * Resolves a Scaling to the dice formula to roll. Cantrip mode picks the highest tier
 * the caster's character level qualifies for; spell-slot mode picks the highest tier
 * the slot it was cast at qualifies for (i.e. upcasting); ability-mod ignores level/slot
 * entirely and returns `base` with the caster's spellcasting modifier appended (Heroism's flat
 * "1d1+N" temp HP; Magic Stone's "1d6+N" damage — base carries whatever dice belong before the
 * modifier, not hardcoded to a flat value).
 */
export function resolveSpellDamageDice(
  scaling: Scaling | undefined,
  casterLevel: number,
  slotLevel: number,
  casterAbilityMod?: number,
): string | undefined {
  if (!scaling) return undefined;
  if (scaling.mode === "ability-mod") {
    const mod = casterAbilityMod ?? 0;
    return `0d1${mod >= 0 ? "+" : ""}${mod}`; // no dice, just the modifier — "1d1+N" would be N+1
  }
  const level = scaling.mode === "cantrip" || scaling.mode === "cantrip-plus-ability-mod" ? casterLevel : slotLevel;
  let value = scaling.base;
  for (const tier of scaling.tiers) {
    if (level >= tier.atLevel) value = tier.value;
  }
  if (scaling.mode === "cantrip-plus-ability-mod") {
    const mod = casterAbilityMod ?? 0;
    const modStr = `${mod >= 0 ? "+" : ""}${mod}`;
    return value ? `${value}${modStr}` : `0d1${modStr}`; // flat modifier alone: no dice yet (rollDice floors a total at 1)
  }
  return value;
}

/**
 * How an AI-controlled party member can cast a spell, or undefined when it can't yet. A spell needs a click
 * shape the AI has no way to give: a placed trap or illusion, a mode pick, a trigger (reaction),
 * a weapon swing to ride (bundled smite; Hail of Thorns needs a Ranged weapon the AI isn't known to hold), a companion or object. Everything else is one attack roll, one
 * target, the caster themself, or a template the AI places over its target.
 */
export function aiCastRoute(spell: Pick<Spell, "range" | "combat">): "attack" | "target" | "self" | "area" | undefined {
  const c = spell.combat;
  if (!c || c.reactionTrigger || c.placesTrap || c.placesIllusion || c.journalOnly || c.modeOptions?.length || c.grantsCompanion || c.grantsItem || c.followingObject || c.narrative || c.requiresRangedHit || c.launchesObject) return undefined;
  if (c.resolution === "attack") return "attack";
  if (c.area) return "area";
  if (spellRangeFeet(spell) === 0) return !c.save && c.onHit?.some(e => e.type === "damage") ? undefined : "self";
  return "target";
}

/**
 * A spell with nothing to pick on the map: Self range, a summon, a conjured item or object (Goodberry's berries, Tenser's disk), or
 * pure narrative — cast on the caster in one click, from the sheet or the hotbar, and resolved on the caster by the server.
 */
export function castsOnSelf(spell: Pick<Spell, "range" | "combat">): boolean {
  const c = spell.combat;
  return spellRangeFeet(spell) === 0 || !!(c?.grantsCompanion || c?.grantsItem || c?.followingObject || c?.narrative);
}

/**
 * A spell cast on yourself that does nothing until your next weapon hit: a smite or a strike with bonus damage and/or hooks that wait for the hit
 * (Thunderous, Wrathful and Searing Smite, Ensnaring Strike, Hail of Thorns). In 2024 these are cast "immediately after hitting", so the slot is
 * spent on the hit, not when the cast arms them.
 */
export function armsOnNextHit(spell: Pick<Spell, "range" | "combat">): boolean {
  const c = spell.combat;
  return castsOnSelf(spell) && !c?.onHit?.some((e) => e.type === "tempHp") && !!(c?.onHit?.length || (c?.save && c.hooks?.some((h) => h.gatedBySave)));
}

/** How many discrete targets a spell needs picked before it fires — {min:1,max:1} for any ordinary single-target spell. */
export function spellTargetCount(spell: Spell, slotLevel: number, casterLevel?: number): { min: number; max: number } {
  const combat = spell.combat;
  const baseMax = combat?.targetsMax ?? 1;
  let max = combat?.targetsScaleWithSlot ? baseMax + Math.max(0, slotLevel - spell.level) : baseMax;
  // Eldritch Blast's shape: extra beams by character level (1/5/11/17), not by slot — cantrips
  // don't upcast, so targetsScaleWithSlot's slotLevel math doesn't apply here at all.
  if (combat?.targetsScaleWithCantripLevel) {
    const level = casterLevel ?? 1;
    max = baseMax + (level >= 17 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0);
  }
  return { min: combat?.targetsMin ?? 1, max };
}

/** True if an effect's appliesIf conditions (creature type, size) are all satisfied by the target. Size is only checked when the caller knows it. */
export function effectApplies(effect: Pick<EffectSpec, "appliesIf">, targetCreatureType: CreatureType, targetSize?: CreatureSize): boolean {
  const types = effect.appliesIf?.creatureType;
  if (types && !types.includes(targetCreatureType)) return false;
  const max = effect.appliesIf?.maxSize;
  return !max || !targetSize || CREATURE_SIZES.indexOf(targetSize) <= CREATURE_SIZES.indexOf(max);
}

type FamiliarForm = Omit<EnemyStatBlock, "id">;
const familiar = (name: string, creatureType: CreatureType, cr: number, hp: number, ac: number, speed: number, [str, dex, con, int, wis, cha]: number[], reactionAttack: FamiliarForm["reactionAttack"] | undefined, extra: Partial<FamiliarForm> = {}): FamiliarForm =>
  ({ name, creatureType, cr, hp, ac, speed, stats: { str: str!, dex: dex!, con: con!, int: int!, wis: wis!, cha: cha! }, attacks: [], size: "Tiny", ...(reactionAttack ? { reactionAttack } : {}), ...extra });

/**
 * Find Familiar's named animal shapes (2024 PHB: "Bat, Cat, Frog, Hawk, Lizard, Octopus, Owl, Rat, Raven, Spider, Weasel, or another Beast that has a
 * Challenge Rating of 0"), as the spirit takes them. They carry no attacks — "A familiar can't attack". The caster picks the spirit's kind (Celestial, Fey
 * or Fiend) at cast time and it replaces the Beast type.
 * ponytail: statistics are the Monster Manual's printed ones as remembered, not re-checked against the 2024 book; walk, fly, swim and climb speeds
 * are folded into the best one. Any other CR 0 Beast falls back to the generic spirit (hp 1, AC 13).
 */
const spirit = (name: string, hp: number, ac: number, speed: number, stats: number[], size: CreatureSize = "Tiny"): FamiliarForm => familiar(name, "Fey", 0, hp, ac, speed, stats, undefined, { size });
export const FAMILIAR_FORMS: Record<string, FamiliarForm> = {
  Bat: spirit("Bat", 1, 12, 30, [2, 15, 8, 2, 12, 4]),
  Cat: spirit("Cat", 2, 12, 40, [3, 15, 10, 3, 12, 7]),
  Frog: spirit("Frog", 1, 11, 20, [1, 13, 8, 1, 8, 3]),
  Hawk: spirit("Hawk", 1, 13, 60, [5, 16, 8, 2, 14, 6]),
  Lizard: spirit("Lizard", 2, 10, 20, [2, 11, 10, 1, 8, 3]),
  Octopus: spirit("Octopus", 3, 12, 30, [4, 15, 11, 3, 10, 4], "Small"),
  Owl: spirit("Owl", 1, 11, 60, [3, 13, 8, 2, 12, 7]),
  Rat: spirit("Rat", 1, 10, 20, [2, 11, 9, 2, 10, 4]),
  Raven: spirit("Raven", 1, 12, 50, [2, 14, 8, 2, 12, 6]),
  Spider: spirit("Spider", 1, 12, 20, [2, 14, 8, 1, 10, 2]),
  Weasel: spirit("Weasel", 1, 13, 30, [3, 16, 8, 2, 12, 3]),
};

/**
 * Pact of the Chain's special Find Familiar forms (2024 PHB), stat blocks per the 2024 Monster
 * Manual. Attacks live in reactionAttack, never attacks[]: a familiar can't attack on its own
 * turn, only when its Warlock forgoes an attack (combat:familiar:attack).
 * ponytail: damage is the attack's first die term only (Imp's Sting also deals 2d6 Poison,
 * Sphinx of Wonder's Rend 2d6 Radiant) — rollDice takes one "XdY+Z"; fly/swim speeds dropped too.
 */
export const PACT_FAMILIAR_FORMS: Record<string, FamiliarForm> = {
  Imp: familiar("Imp", "Fiend", 1, 21, 13, 20, [6, 17, 13, 11, 12, 14], { name: "Sting", bonus: 5, damage: "1d6+3" }, { damageResistances: ["Cold"], damageImmunities: ["Fire", "Poison"] }),
  Pseudodragon: familiar("Pseudodragon", "Dragon", 0.25, 10, 14, 15, [6, 15, 13, 10, 12, 10], { name: "Bite", bonus: 4, damage: "1d4+2" }),
  Quasit: familiar("Quasit", "Fiend", 1, 25, 13, 40, [5, 17, 10, 7, 10, 10], { name: "Rend", bonus: 5, damage: "1d4+3" }, { damageResistances: ["Cold", "Fire", "Lightning"], damageImmunities: ["Poison"] }),
  Skeleton: familiar("Skeleton", "Undead", 0.25, 13, 14, 30, [10, 16, 15, 6, 8, 5], { name: "Shortsword", bonus: 5, damage: "1d6+3" }, { damageVulnerabilities: ["Bludgeoning"], damageImmunities: ["Poison"] }),
  "Slaad Tadpole": familiar("Slaad Tadpole", "Aberration", 0.125, 7, 12, 30, [7, 15, 10, 3, 5, 3], { name: "Bite", bonus: 4, damage: "1d6+2" }, { damageResistances: ["Acid", "Cold", "Fire", "Lightning", "Thunder"] }),
  "Sphinx of Wonder": familiar("Sphinx of Wonder", "Celestial", 1, 24, 13, 20, [6, 17, 13, 15, 12, 11], { name: "Rend", bonus: 5, damage: "1d4+3" }, { damageResistances: ["Necrotic", "Psychic", "Radiant"] }),
  Sprite: familiar("Sprite", "Fey", 0.25, 10, 15, 10, [3, 18, 10, 14, 13, 11], { name: "Needle Sword", bonus: 6, damage: "1d4+4" }),
  "Venomous Snake": familiar("Venomous Snake", "Beast", 0.125, 5, 12, 30, [2, 15, 11, 1, 10, 3], { name: "Bite", bonus: 4, damage: "1d4+2" }),
};

/** Why `spell` can't be cast with what the caster is holding (Shillelagh needs a Club or Quarterstaff), or null. Whole-word match on the weapon's name, so a Greatclub isn't a Club. */
export function heldWeaponBlocker(
  character: Pick<Character, "equipment" | "inventory">, spell: Pick<Spell, "name" | "combat">,
): string | null {
  const names = spell.combat?.requiresHeldWeapon;
  if (!names?.length) return null;
  const id = character.equipment?.mainHand;
  const held = id ? character.inventory?.find(i => i.id === id) : undefined;
  const ok = !!held && names.some(n => new RegExp(`\\b${n}\\b`, "i").test(held.name));
  return ok ? null : `${spell.name} needs you to be holding a ${names.join(" or ")}.`;
}

/** Property tag on a spell-imbued weapon, followed by the spell's name — what makes combat:attack use that spell's casting ability. */
export const IMBUED_PREFIX = "imbued:";
/** Extra property tags on an imbued weapon: kept after a throw, and adds the casting modifier to its damage. */
export const IMBUED_REUSABLE = "imbued-reusable";
export const IMBUED_PLUS_MOD = "imbued-plus-mod";

/** The damage types a spell itself lets its caster pick between (Chromatic Orb, Resistance, True Strike's weapon/radiant), if any. */
export function damageTypeOptionsFor(spell: Pick<Spell, "combat">): string[] | undefined {
  return spell.combat?.onHit?.find((e) => e.damageTypeOptions?.length)?.damageTypeOptions
    ?? spell.combat?.hooks?.find((h) => h.damageTypeOptions?.length)?.damageTypeOptions
    ?? spell.combat?.weaponDamageTypeOptions;
}

/** The pick that means "the weapon's own damage type" in a weaponDamageTypeOptions list. */
export const WEAPON_TYPE_PICK = "The weapon's own type";
