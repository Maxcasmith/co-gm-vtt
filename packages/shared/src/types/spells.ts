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
  /** heal only — no spellcasting modifier added (Heal's flat 70). */
  noAbilityMod?: boolean;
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
export type HookType = "castMarker" | "healingBlock" | "acModifier" | "recurringDamage" | "onHitBonusDamage" | "grantAdvantage" | "damageResistance" | "acOverride" | "retaliateDamage" | "attackerDisadvantage" | "sanctuaryWard" | "speedModifier" | "linkedActionEconomy" | "reactionLock" | "actionUnlock" | "rollModifier" | "conditionImmunity" | "illusionTag" | "movementDamage" | "illuminationSource" | "weaponAttackOverride" | "dcModifier" | "forcedTurn" | "tether" | "abilityCheckMode" | "provokeImmunity" | "sacredWeapon" | "vanish" | "blink" | "saveAdvantageVs" | "shareDamage" | "seesInvisible" | "revealedTo" | "magicAura" | "mirrorImage" | "outgoingDamagePenalty" | "levitate" | "maxHealing" | "nondetection" | "forcedDodge" | "extraAction" | "noAttacks" | "deathWard" | "unhindered" | "confusion" | "polymorph" | "movedTo" | "divineWord" | "noSpells" | "glibness" | "leavesFight";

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
  /** recurringDamage + saveToEnd: a success ends the whole spell on the owner (every hook of it, and the concentration once nobody
   * holds any), not just this hook (Ray of Enfeeblement). */
  saveEndsSpell?: boolean;
  /** outgoingDamagePenalty only — the die taken off each damage roll its owner makes (Ray of Enfeeblement: 8). */
  penaltyDie?: number;
  /** outgoingDamagePenalty only — just its weapon hits, and never below 1 (Reduce). */
  weaponHitsOnly?: boolean;
  /** recurringDamage only (Invisibility): ends the moment its owner makes an attack roll or casts a spell (actedOffensively). */
  endsIfOwnerActs?: boolean;
  /** endsIfOwnerActs / endsIfDamaged: only this hook ends, the spell goes on (Mislead's double outlasts its Invisibility; Eyebite's
   * sleeper waking leaves it free to pick another). */
  endsOnlyThis?: boolean;
  /** recurringDamage + saveToEnd: the saves are tallied — `tallyTo` successes end it, `tallyTo` failures and it stays with no more saves (Contagion). */
  tallyTo?: number;
  /** recurringDamage: Hit Points regained at each tick (Regenerate's 1 at the start of each turn). */
  regainsHp?: number;
  /** levitate: when it ends the creature falls, taking falling damage (Reverse Gravity), not floating down. */
  fallsWhenEnds?: boolean;
  /** recurringDamage only (Calm Emotions): ends when an ally of the owner that the owner can see takes damage. */
  endsIfAllySeenDamaged?: boolean;
  /** recurringDamage only (Calm Emotions' Indifference): the owner doesn't count the caster's side as foes (AI target choice). */
  pacifies?: boolean;
  /** recurringDamage only (Turn Undead): ends the moment its caster gains an incapacitating condition (Incapacitated, Stunned, Unconscious, ...). */
  endsIfCasterIncapacitated?: boolean;
  /** recurringDamage only (Friends): ends the moment the caster makes an attack roll, deals damage, or forces anyone to make a saving throw. */
  endsOnCasterHostility?: boolean;
  /** recurringDamage only (Friends): when it ends early, the target learns it was charmed — announced in the log. */
  revealsOnEnd?: boolean;
  /** recurringDamage only — rerolled at the same time as the tick; a success unregisters the hook (and clears the tracked condition(s)) instead of just skipping that tick's damage. */
  saveToEnd?: { ability: AbilityKey };
  /** recurringDamage + saveToEnd: the save is owed only when the owner can't see the caster (Fear). */
  saveOnlyUnseen?: boolean;
  /** recurringDamage + saveToEnd: the save comes first and the damage only on a failure (Phantasmal Killer). */
  saveBeforeDamage?: boolean;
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
  /** vanish only — a refuge the party chose (Rope Trick): a hero inside counts as gone from the fight (partyFled), not held. */
  refuge?: boolean;
  /** rollModifier only — a fixed amount instead of a die (Sundering Blow's +5). */
  flatBonus?: number;
  /** rollModifier + savesOnly — only saves with this ability (Slow's -2 to Dex saves). */
  saveAbility?: AbilityKey;
  /** rollModifier with appliesToAttacker — the hook's caster's own attacks don't get it (Sundering Blow: "another creature"). */
  notByCaster?: true;
  /** speedModifier only — flat feet added to base speed before multiplier (Longstrider's +10). */
  bonusFt?: number;
  /** speedModifier only — Speed can't be more than this (Gaseous Form's Fly 10). */
  capFt?: number;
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
  /** rollModifier only — checks with this one skill, fixed by the spell (Enthrall: Perception). */
  skill?: string;
  /** rollModifier / abilityCheckMode — narrows it to saving throws only (Mind Sliver's "-1d4 from the next saving throw"), not attack rolls too. Registers under kind 'rollModifierSaveOnly', queried by rollSavingThrow alongside the plain 'rollModifier' kind Bless/Bane use — never by the attack-roll sites. */
  savesOnly?: boolean;
  /** conditionImmunity only — condition(s) this hook's owner can't be given while it's registered (Heroism's Frightened immunity) — checked by applyCondition (runtime.ts), which silently no-ops instead of applying a listed condition. */
  immuneConditions?: Condition[];
  /** saveAdvantageVs only — Advantage on saves to avoid or end these conditions (Protection from Poison: Poisoned). */
  saveAdvantageVs?: Condition[];
  /** attackerDisadvantage only — every attacker, not listed types (Blur). */
  allAttackers?: boolean;
  /** mirrorImage only — how many duplicates (Mirror Image: 3). */
  duplicates?: number;
  /** levitate only — how high it lifts its owner (Levitate: 20). */
  heightFt?: number;
  /** attackerDisadvantage only — an attacker perceiving the owner with one of these senses is immune (Blur: blindsight, truesight). */
  exceptSenses?: string[];
  /** shareDamage only — the bond ends past this distance between caster and owner (Warding Bond: 60). */
  bondRangeFt?: number;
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
  /** recurringDamage + resavesOnDamage: no save at the turn edge — only when it's hurt (Dominate Beast). */
  resaveOnlyOnDamage?: boolean;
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
  /** grantAdvantage only — the Disadvantage counts only against the caster (Bestow Curse). */
  onlyCaster?: boolean;
  /** retaliateDamage only — it lasts whether or not the owner has Temporary Hit Points (Fire Shield; Armor of Agathys needs them). */
  ignoresTempHp?: boolean;
  /** onHitBonusDamage only — just on an attack roll's hit against a creature within this many feet of the owner (Conjure Minor Elementals). */
  targetWithinFt?: number;
  /** A save spell's hook owned by the caster, marked on the creature that failed (Bestow Curse's extra Necrotic on her hits). */
  onCaster?: boolean;
  /** forcedDodge only — the save at the start of each of the owner's turns (Bestow Curse: Wis); a failure spends the turn Dodging. */
  dodgeSave?: AbilityKey;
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
  /** abilityCheckMode only — Death Saving Throws too (Beacon of Hope). With `savesOnly`, saves alone: not checks. */
  alsoDeathSaves?: boolean;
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

/** What a concentrated spell's aura does (api runtime/auras.ts turns it into an AuraDef): a skill bonus (Pass without Trace),
 * Resistance to damage types, or 1 HP for an ally starting its turn at 0 (Aura of Life). */
export type SpellAuraEffect = { kind: "checkBonus"; skill: string; value: number } | { kind: "resistance"; types: string[] } | { kind: "dyingHeal"; amount: number };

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
  /** targetsWithinFt is measured from the first target only (Chain Lightning's leaping bolts), not between every pair. */
  withinFtOfFirst?: boolean;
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
  /** placesTrap only: when it springs, every creature within this many feet of it is caught (Glyph of Warding's 20 ft), and
   * the caster's side never sets it off. */
  trapBlastFt?: number;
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
    addsModToDamage?: boolean;
    /** The conjured weapon sheds this much light while held (Flame Blade: 10 bright + 10 dim). */
    lightFt?: number };
  grantsItem?: { name: string; quantity: number; description: string; effect: string; actionCost: "action" | "bonusAction"; foodPoints?: number;
    /** Each unit's weight (lb). */ weight?: number;
    /** How long it lasts when that isn't the spell's duration (Create Food and Water: Instantaneous, spoils in 24 hours). */ lastsSecs?: number };
  /** Lasting effects laid on each creature it reaches, as an Alchemy potion's are (api runtime/potions.ts addLasting): Fly's
   * fly Speed (the Flying condition), Darkvision's sight. They last the spell's duration, and its concentration if it has one. */
  grantsLasting?: ItemPart[];
  /** Raises each target's Hit Point maximum and current HP by `amount` (+ `perSlotAbove` per slot level above the spell's)
   * for the spell's duration — not temporary HP (Aid). api runtime/hpBoost.ts. */
  /** `dice`: rolled for each creature instead of `amount` (Heroes' Feast's 2d10); `secs`: how long, when the spell's own duration
   * isn't it (an Instantaneous feast's 24 hours). The spell's `hooks` are laid on each creature too. */
  maxHpBoost?: { amount: number; perSlotAbove?: number; dice?: string; secs?: number };
  /** The nonmagical weapon in the target's hand becomes magic: +bonus to attack and damage for the spell's duration, one
   * more at each slot level in `plusOneAtSlots` (Magic Weapon). api runtime/magicWeapon.ts. */
  enchantsWeapon?: { bonus: number; plusOneAtSlots?: number[] };
  /** Magically locks the shut door or container (an entity id in the cast's targets) the caster touches; the other
   * targets that are party members are designated to pass it (Arcane Lock). api dungeon/arcaneLock.ts. */
  locksObject?: boolean;
  /** Unlocks the locked, stuck or barred door or container aimed at within `rangeFt`, or suppresses an Arcane Lock on it for 10
   * minutes, with a loud knock (Knock). api dungeon/arcaneLock.ts. */
  unlocks?: { rangeFt: number };
  /** A hazard object placed on the aimed (unoccupied) cell: whoever ends a turn within `reachFt` saves against the spell
   * (its `save`, `onHit` damage, half on a success); a Bonus Action rolls it up to `moveFt`, and a creature it rolls into
   * saves and stops it; it sheds light `lightFt` bright + `lightFt` dim and lasts the concentration (Flaming Sphere).
   * api runtime/rollingHazard.ts. */
  rollingHazard?: { reachFt: number; moveFt: number; lightFt: number;
    /** A beam (Moonbeam): can be put on creatures; everyone in it saves when it appears or lands, on entering (once a turn) and at
     * the end of a turn there; an Action moves it, straight to the cell, over anyone between. */
    beam?: boolean;
    /** A spectral weapon (Spiritual Weapon): no ground around it; when it appears and after each Bonus Action move it makes a
     * melee spell attack (the caster's) at the nearest foe within 5 ft, for the spell's `onHit` damage + the casting modifier. */
    strikes?: boolean;
    /** A pack (Conjure Animals): a beam that needs an unoccupied space, spares the caster's side, and moves up to `moveFt` for
     * free on the caster's turn (once a round) instead of for an Action. */
    pack?: boolean;
    /** An eye (Arcane Eye): no ground, nothing it does — the caster's view from it is the narrator's; moved with a Bonus Action. */
    eye?: boolean;
    /** An emanation (Spirit Guardians): a beam centred on the caster that moves with them (foes only, as a pack). */
    emanation?: boolean;
    /** The turn edge a creature in it saves at: 'start' (Guardian of Faith) instead of the end. */
    turnTrigger?: "start";
    /** No save as it appears — only moving near it or the turn edge (Guardian of Faith). */
    noAppearSave?: boolean;
    /** It is gone once it has dealt this much damage in all (Guardian of Faith's 60). */
    damageCap?: number;
    /** No ground: at the start of each of the caster's turns it bites one foe within 5 ft — this save or these dice of Force
     * (Mordenkainen's Faithful Hound). Moved with a Magic action. */
    bite?: { ability: AbilityKey; dice: string };
    /** Rounds it lasts in a fight (default 10: a minute). */
    rounds?: number;
    /** It drifts this far straight away from its caster at the start of each of their turns, no action (Cloudkill). */
    driftFt?: number;
    /** Its ground is Heavily Obscured (Cloudkill's fog). */
    obscures?: boolean;
    /** Its ground is Difficult Terrain (Insect Plague's swarm). */
    difficult?: boolean;
    /** A striking hand (Bigby's Hand, with `strikes`): what it does to a foe within 5 ft — a fist's strike (no modifier), a push,
     * a grapple, or nothing the engine reads (Interposing). api runtime/hand.ts. */
    hand?: "fist" | "push" | "grasp" | "interpose";
    /** A striking spirit's hit lays the spell's `hooks` on the creature it hit (Conjure Fey's Frightened). */
    hitLaysHooks?: boolean;
    /** The caster's side in it is healed these dice + the casting modifier instead of saving (Conjure Celestial's Healing Light). */
    healsAllies?: string;
    /** A failed save lays the spell's `hooks` (Conjure Elemental's Restrained), joined to the concentration; with `holdsOne`, no
     * one else saves while a creature is held. */
    appliesHooks?: boolean;
    holdsOne?: boolean };
  /** Teleports the caster to the aimed cell: open, unoccupied, in sight, within `rangeFt` (Misty Step). No Opportunity
   * Attacks. Aimed like a point area (`area` + `rangeFtOverride`). api runtime/teleport.ts. */
  teleportsCaster?: { rangeFt: number;
    /** Any spot in range, seen or not (Dimension Door: one you can visualize or describe). */
    unseen?: boolean;
    /** One willing creature within 5 ft (the cast's target) comes along, landing within 5 ft of the caster (Dimension Door). */
    bringsOne?: boolean;
    /** Landing on an occupied space: no teleport, and each traveller takes these dice of Force (Dimension Door) — instead of a refusal. */
    blockedDamage?: string };
  /** An omen about a plan the caster names (the cast's `question`): the DM answers Weal / Woe / Weal and woe / Indifference
   * (Augury). api runtime/augury.ts. */
  omen?: boolean;
  /** The cast asks the caster a question in words (the cast's `question`; this is the sheet's label) and is refused without one
   * (Augury's plan, Locate Object's kind). */
  asks?: string;
  /** The answer to `asks` may run to this many words at most (Sending's 25). */
  asksMaxWords?: number;
  /** The cast-time pick chooses which hook set the save branch lays on a failure (Calm Emotions: Indifference or Calm); the
   * client offers the keys in its mode picker, the first is the default. Like commandEffects, without the word list. */
  hookOptions?: Record<string, HookSpec[]>;
  /** A spell the DM plays out: `text` with {caster} {spell} {answer} {dc} {hours} filled in by the engine ({hours} = hoursBase +
   * hoursPerSlot per slot level above the spell's). api runtime/dmRuling.ts. */
  dmRuling?: { text: string; hoursBase?: number; hoursPerSlot?: number;
    /** Told in a fight too, beside the spell's own resolution there (Suggestion: what the Charmed creature pursues). */
    inFight?: string;
    /** Each casting after the first before a Long Rest adds this chance of no answer (Divination's 25%, as Augury's). */
    noAnswerChance?: number };
  /** Its target must understand the caster — a creature that knows no language is refused (Suggestion). */
  understands?: boolean;
  /** An attack-roll spell that misses still deals half its damage, and nothing that rides a hit (Melf's Acid Arrow). */
  halfOnMiss?: boolean;
  /** Hooks a target that MADE its save gets (Ray of Enfeeblement: Disadvantage on its next attack). */
  hooksOnSave?: HookSpec[];
  /** The cast-time pick is a creature type (the client's mode picker lists them all); a `magicAura` hook masks the target as it
   * (Arcanist's / Nystul's Magic Aura). */
  maskTypePick?: boolean;
  /** Gives the creature touched a breath it can exhale (`breathGrant` → the "Dragon's Breath (exhale)" feature spell): one of
   * `damageTypes` (the mode picker; the first by default), `dice` by slot. api runtime/breath.ts. */
  grantsBreath?: { damageTypes: string[]; dice: Scaling };
  /** The save's DC is this, not the caster's own (a breath another's spell gave). */
  fixedDc?: number;
  /** A creature on the caster's side doesn't save — it's willing (Enlarge/Reduce: only an unwilling target saves). */
  alliesWilling?: boolean;
  /** Only willing creatures, none larger than `targetMaxSize`: a target hostile to the caster, or too big, refuses the cast
   * (Rope Trick's space). api spellCastSteps castStepRefusal. */
  willingOnly?: boolean;
  /** Stone Shape: a wall cell the cast's point names, within reach, opens into a passage. api spellCastSteps shapeStone. */
  shapesStone?: boolean;
  /** A barrier round the caster (Antilife Shell): a `radiusFt` Emanation that moves with them, which no creature but `passes`
   * types crosses; it ends if the caster's move pushes it over one. Held by concentration. api runtime/magicCircle.ts raiseShell. */
  shell?: { radiusFt: number; passes: CreatureType[] };
  /** A held spell's special function that ends it (Dispel Evil and Good): 'break' frees the creature touched of Charmed and
   * Frightened; 'dismiss' sends a creature of `types` within 5 ft home on a failed Charisma save. api runtime/dispelEvil.ts. */
  dispelsEvil?: { mode: "break" | "dismiss"; types: CreatureType[] };
  /** One level of Exhaustion goes from each target (Greater Restoration); a cast with none to ease is refused. api runtime/cure.ts. */
  easesExhaustion?: boolean;
  /** A wall of `lengthFt` from the cast's point toward its aim, laid as wall cells until the concentration ends (Wall of Force,
   * Wall of Stone). api runtime/walls.ts. */
  raisesWall?: { lengthFt: number; /** A creation of magical force — Disintegrate destroys it (Wall of Force). */ force?: boolean;
    /** Instead of a line, a ring of wall round a square this many feet on a side, centred on the point (Forcecage). */ ringFt?: number };
  /** An illusory double of the caster on their own cell, moved `rangeFt` with a Magic action (Mislead); it ends with the concentration. */
  placesDouble?: { rangeFt: number };
  /** Brings a hero dead no more than `withinDays` back at 1 HP, out of a fight (Raise Dead); `d20Penalty` on its D20 Tests, 1 off each
   * Long Rest (Character.revivalPenalty); `newBody`: a d10 on the species table, told to the DM (Reincarnate). api runtime/raiseDead.ts. */
  raisesDead?: { withinDays: number; d20Penalty?: number; newBody?: boolean; /** Back with every Hit Point (Resurrection), not 1. */ fullHp?: boolean };
  /** A passage `depthFt` deep through the wall at the cast's point, away from the caster, for the spell's duration (Passwall).
   * api runtime/walls.ts openPassage. */
  opensPassage?: { depthFt: number };
  /** A failed save moves the target to the cast's point if within `ft` of it (Telekinesis): hook `movedTo`. api runtime/walls.ts. */
  movesTarget?: { ft: number };
  /** An immobile barrier round the caster (Globe of Invulnerability): a spell of `maxLevel` or lower (+1 per slot above the spell's)
   * cast from outside can't reach anything in it. Held by concentration. api runtime/magicCircle.ts raiseGlobe. */
  globe?: { radiusFt: number; maxLevel: number };
  /** An Emanation round the caster that moves with them: no spell is cast in it, into it or out of it (Antimagic Field). api runtime/magicCircle.ts. */
  antimagic?: { radiusFt: number };
  /** A power word: a creature of `maxHp` or fewer takes `hooks`, one with more `elseHooks` — no save (Power Word Stun). api runtime/powerWords.ts. */
  powerWord?: { maxHp: number; hooks: HookSpec[]; elseHooks?: HookSpec[];
    /** At `maxHp` or fewer it dies; above, it takes `elseDamage` (Power Word Kill). */ kills?: boolean; elseDamage?: { dice: string; damageType: string } };
  /** Hit Points shared among the targets in the order picked, each to its maximum at most (Mass Heal's 700). api runtime/powerWords.ts. */
  sharedHeal?: number;
  /** A failed save's damage also lowers the target's Hit Point maximum by as much, never below 1 (Harm). api runtime/saveGates.ts. */
  drainsMaxHp?: boolean;
  /** Disintegrate: a hero it drops to 0 is dust (permadead); aimed at a wall of force (`raisesWall.force`), it destroys it. */
  disintegrates?: boolean;
  /** A bead on the cast's point: `baseDice` d`die` (+1 per slot above), +1 die each time the caster's turn ends, bursting in a
   * `radiusFt` sphere (Dex, half) when the spell ends (Delayed Blast Fireball). api runtime/evocation7.ts. */
  bead?: { baseDice: number; die: number; radiusFt: number };
  /** Prismatic Spray: a d8 ray per creature in the area, each its own Dex save. api runtime/evocation7.ts. */
  prismatic?: boolean;
  /** The caster's own save against a fixed DC first (Contact Other Plane): a failure is `dice` of `damageType` and `condition` until a
   * Long Rest, and the spell does nothing more; a success goes on to its DM ruling. api runtime/selfSave.ts. */
  selfSave?: { ability: AbilityKey; dc: number; dice: string; damageType: string; condition: Condition };
  /** A Reaction to a creature within `rangeFt` casting a spell: its Con save or the spell does nothing (Counterspell).
   * api runtime/counterspell.ts. */
  counters?: { rangeFt: number };
  /** Ends the spells on the creature or object picked: those up to the slot's level outright, higher ones on a check
   * (DC 10 + their level) — Dispel Magic. api runtime/dispel.ts. */
  dispels?: boolean;
  /** This spell is a curse (Hex, Bestow Curse) — what Remove Curse (`endsCurses`) ends. */
  curse?: boolean;
  /** Ends every `curse` spell on the creature touched (Remove Curse). api runtime/dispel.ts. */
  endsCurses?: boolean;
  /** Creatures of these types fail its save outright (Blight: a Plant). api runtime/saveGates.ts. */
  autoFailsIf?: { creatureTypes: CreatureType[] };
  /** Sunlight at the aimed point: Bright Light for `radiusFt`, Dim as far again, dispelling overlapping Darkness of its
   * level or lower (Daylight). api runtime/daylight.ts. */
  sunlight?: { radiusFt: number };
  /** How many `grantsCompanion` creatures one casting makes: `base` + `perSlotAbove` per slot level above the spell's (Animate Dead). */
  /** `byAbilityMod`: as many as the caster's spellcasting modifier instead of `base` (Animate Objects). */
  companionCount?: { base: number; perSlotAbove: number; byAbilityMod?: boolean };
  /** How long what an Instantaneous spell makes lasts on the world clock (Animate Dead's 24 hours of control) — expiryOf. */
  lastsSecs?: number;
  /** The caster regains Hit Points equal to half the damage the spell dealt (Vampiric Touch). api combatSpellAttack.ts. */
  drainsHalf?: boolean;
  /** Hooks laid on each creature the spell held when its concentration ends (Haste's lethargy). api concentration.ts. */
  whenEnds?: HookSpec[];
  /** The caster must stand beside stone (a wall cell) to cast it (Meld into Stone). api spellCastSteps castStepRefusal. */
  needsStone?: boolean;
  /** A warded cube of `sideFt` at the aimed point (Mordenkainen's Private Sanctum): no Divination at creatures inside, no
   * teleporting in or out. api runtime/magicCircle.ts raiseSanctum. */
  sanctum?: { sideFt: number };
  /** A stationary dome of `radiusFt` around the caster (Leomund's Tiny Hut). api runtime/magicCircle.ts raiseHut. */
  hut?: { radiusFt: number };
  /** Lays its `area` (a line from the aimed point) as a wall of wind for `durationRounds`: ranged weapon attacks through it
   * miss and fog or gas on it is blown away (Wind Wall). api runtime/hazards.ts. */
  windWall?: { durationRounds: number };
  /** A wall of fire (Wall of Fire): its line, opaque, and a band of `bandFt` on the side away from the caster — standing in either
   * at a turn's end or walking in deals the spell's damage, no save. api spellCastSteps raiseFireWall. */
  fireWall?: { bandFt: number; durationRounds: number };
  /** A circle of `radiusFt` on the ground against these creature types (Magic Circle); cast with the mode named
   * `prisonMode` it is reversed into a prison. api runtime/magicCircle.ts. */
  /** `calm`: no Disadvantage on the warded types' attacks (Hallow — that's Magic Circle's). A spell lasting "Until dispelled" lays it for good. */
  wardCircle?: { radiusFt: number; types: CreatureType[]; prisonMode?: string; calm?: boolean };
  targetMaxSize?: CreatureSize;
  /** Heats the metal a creature holds or wears (Heat Metal): `dice` Fire, a Con save to drop it, Disadvantage while it's kept.
   * api runtime/heatMetal.ts. */
  heatsMetal?: { dice: Scaling };
  /** Cast again while concentrating on it, it is cast with these fields over its own (Heat Metal: a Bonus Action, no slot). */
  sustainedRecast?: Partial<SpellCombatMeta>;
  /** A spell of options, each its own mechanics (Alter Self): the cast-time pick (`chosenMode`, offered by the client's mode picker)
   * merges that option's fields over the spell's before it resolves (`withChosenMode`); the first is the default. */
  modeSpells?: Record<string, Partial<SpellCombatMeta>>;
  /** A zone over its area (a fight only): creatures standing in it have `conditions` and are immune to `immuneTo` damage (Silence:
   * Silenced + Deafened, Thunder). api runtime/zones.ts. */
  zone?: { conditions: Condition[]; immuneTo?: string[]; durationRounds: number };
  /** Creatures of these types save against it with Disadvantage (Shatter: Constructs). */
  saveDisadvantageIf?: { creatureTypes: CreatureType[] };
  /** Unattended objects in its area take its damage too (Shatter). api runtime/objects.ts damageObjectsInArea. */
  damagesObjects?: boolean;
  /** The held object sheds light `ft` (bright + dim) for good (Continual Flame). api runtime/heldLight.ts. */
  lightsHeldObject?: { ft: number };
  /** The nearest creature (of `creatureTypes`) or object of the kind the caster names, within `rangeFt` (Locate Animals or
   * Plants, Locate Object). api runtime/locate.ts. */
  locates?: { kind: "creature" | "object"; rangeFt: number; creatureTypes?: CreatureType[] };
  /** Mind reading in modes (cast-time `modeOptions`, THOUGHT_MODES): Sense / Read / Probe Deeper within `rangeFt` (Detect
   * Thoughts). api runtime/thoughts.ts. */
  thoughts?: { rangeFt: number };
  /** Cast again while concentrating on it, it is a Magic action at no slot that keeps the concentration (Detect Thoughts). */
  sustainedActions?: boolean;
  /** Ends these conditions on each target: all of them, or with `one` only one — the caster's pick (the cast's
   * `chosenMode`, offered by the client's mode picker), else the first in this list the target has (Lesser Restoration).
   * A cast with nothing to cure on any target is refused before anything is spent. api runtime/cure.ts. */
  cures?: { conditions: Condition[]; one?: boolean };
  /** Each target that is a hero gains the benefits of a Short Rest (Hit Dice spent for them, as for an offline party
   * member), then its `onHit` heal (Prayer of Healing). api runtime/spellRest.ts. */
  grantsShortRest?: boolean;
  /** A creature can't be affected by this spell again until it finishes a Long Rest (Character.spellRestLocks). */
  oncePerLongRest?: boolean;
  /** Refused in a fight (its casting takes too long to be played as one turn's action: Prayer of Healing's 10 minutes). */
  notInCombat?: boolean;
  /** An Emanation around the caster while they concentrate on this spell, read by the aura framework (api runtime/auras.ts,
   * shared rules/auras.ts AuraDef): who it reaches from the caster's side, and a data-only effect (Pass without Trace). */
  aura?: { radiusFt: number; affects: "allies" | "enemies" | "all"; includesHolder: boolean; effect: SpellAuraEffect;
    /** More effects on the same aura (Aura of Life: Necrotic Resistance and the 1 HP for the dying). */
    alsoEffects?: SpellAuraEffect[] };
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
  /** A 2024 summon stat block that scales with the spell's level (Otherworldly Steed): AC acBase + level, HP hpBase +
   * hpPerLevel x level, its attack at the caster's spell attack bonus for `dice` + level, of the damage type its creature
   * type gives (the cast-time pick from creatureTypeOptions, riding on chosenMode; the first by default). `replacesOwn`:
   * casting it again replaces the one the caster had. Applied by api companionFor. */
  summonScales?: {
    acBase: number; hpBase: number; hpPerLevel: number;
    attack: { name: string; dice: string; damageTypeByCreatureType: Record<string, string>; /** Added to the damage beside the spell's level (Giant Insect's +3). */ flatBonus?: number;
      /** One more die per slot level above the spell's (Animate Objects' Slam). */ diePerSlotAbove?: boolean };
    creatureTypeOptions: CreatureType[];
    replacesOwn?: boolean;
    /** Multiattack: half the spell's level, rounded down (Summon Dragon's Rends). */
    multiattackHalfLevel?: boolean;
    /** AC, HP and damage don't add the slot level (Animate Objects' fixed stat block). */
    flat?: boolean;
  };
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
  /** Its area's ground deals `dice` of `damageType` for every 5 ft a creature moves into or within it (Spike Growth). api runtime/spikes.ts. */
  stepDamage?: { dice: string; damageType: string };
  /**
   * Lays Heavily Obscured over this spell's area on cast (Fog Cloud) — any attack roll whose
   * line between attacker and target crosses one of these cells (or whose target stands in one)
   * gets disadvantage, both directions (see crossesObscuredArea, checked in both combat:attack
   * and combat:spell:attack). Combat-only: round-based expiry has nothing to advance against
   * outside an active encounter, so — unlike gameTime hooks — this isn't placed when the spell
   * is cast during exploration, only mid-combat.
   */
  obscuresArea?: { durationRounds: number; /** Magical darkness (Darkness): nonmagical light can't light it, and light spells of 2nd level or lower in it are dispelled. */ darkness?: boolean };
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
  senses?: { rangeFt: number; creatureTypes?: CreatureType[]; spellEffects?: boolean; poisonous?: boolean; /** Creatures that know a language or are telepathic (Detect Thoughts). */ thinking?: boolean; /** Traps in sight — that they are there and the kind of danger, not where (Find Traps). */ traps?: boolean };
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
  hazardSave?: { durationRounds: number; ignites?: boolean; condition?: Condition; oncePerTurn?: boolean;
    /** A failed save lays the spell's `hooks` (Web's escapable Restrained) instead of a bare condition. */
    appliesHooks?: boolean;
    /** 'start': the save is owed at the start of a turn there, not the end (Web). */
    turnTrigger?: "start" | "end";
    /** A failure pushes the creature this far from the caster (Gust of Wind). */
    pushFt?: number;
    /** A failure also ends the creature's Concentration (Sleet Storm). */
    breaksConcentration?: boolean;
    /** No save as it appears: only entering and turn edges owe one (Sleet Storm). */
    noCastSave?: boolean;
    /** Puts out flames in the area as it appears (Sleet Storm): Burning props and creatures. */
    douses?: boolean;
    /** A failure costs the creature its Action and Bonus Action this turn (Stinking Cloud). */
    losesActions?: boolean };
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
  for (const a of spell.combat?.withinFtOfFirst ? targets.slice(0, 1) : targets) for (const b of targets) { // Chain Lightning: each within reach of the first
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
  if (m) return Number(m[1]);
  const miles = t.match(/(\d+)\s*miles?/); // Meteor Swarm, Storm of Vengeance: "1 mile"
  return miles ? Number(miles[1]) * 5280 : 0;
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
  if (!c || c.reactionTrigger || c.placesTrap || c.placesIllusion || c.journalOnly || c.modeOptions?.length || c.grantsCompanion || c.grantsItem || c.followingObject || c.narrative || c.requiresRangedHit || c.launchesObject || c.teleportsCaster) return undefined;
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
 * What a cast out of a fight is aimed at on the map: a door or container (`locksObject`), the party members a ranged
 * buff or cure lands on (its hooks, lasting effects, raised maximum or cures — the server's exploration branch hands them to the
 * targets picked), or nothing — undefined: it is cast on the caster at once.
 */
/** The spell as cast with the option picked (`modeSpells`): that option's fields over the spell's own — the first option with none picked. */
export function withChosenMode<S extends Pick<Spell, "combat">>(spell: S, chosenMode: string | undefined): S {
  const options = spell.combat?.modeSpells;
  if (!options) return spell;
  const picked = (chosenMode && options[chosenMode]) || Object.values(options)[0];
  return picked ? { ...spell, combat: { ...spell.combat!, ...picked } } : spell;
}

export function explorationAim(spell: Pick<Spell, "range" | "combat">): "entity" | "party" | "point" | undefined {
  const c = spell.combat;
  if (c?.locksObject || c?.unlocks || c?.dispels) return "entity";
  if (c?.teleportsCaster) return "point";
  if (castsOnSelf(spell) || c?.placesTrap || c?.dmRuling) return undefined; // a DM ruling picks nobody on the map
  return c?.hooks?.length || c?.grantsLasting?.length || c?.maxHpBoost || c?.enchantsWeapon || c?.cures || c?.grantsShortRest ? "party" : undefined;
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
