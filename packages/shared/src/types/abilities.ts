import type { ActionResource, EffectSpec, HookSpec, Spell } from "./spells.ts";
import { actionCostFromCastingTime } from "./spells.ts";
import { DAMAGE_TYPES } from "./combat.ts";
import { RESOURCE_DEFS, classLevel, hasClassLevel, hasOriginFeat, resourceCurrent, resourceMax, spellSlotsLeft, type AbilityKey, type Character } from "./character.ts";
import type { Condition } from "./conditions.ts";
import { FEATURE_SPELLS } from "./featureSpells.ts";
import { hasFeature } from "../rules/features.ts";
import { knownWildShapeForms } from "./wildShape.ts";

/**
 * A non-spell class feature a player can trigger mid-combat (Rage, Second Wind, Bardic
 * Inspiration, ...) — the generic "use ability" action this app was missing versus spell-cast
 * and weapon-attack being the only two player-triggered mechanics that existed. Deliberately
 * reuses EffectSpec (the same shape spells' onHit uses) instead of inventing a parallel effect
 * language, so the cast pipeline's existing dice/apply helpers (rollApplicableHeal, etc.) work
 * unchanged against an ability's effects too.
 *
 * `target` says who onUse/hooks apply to: 'self' (Second Wind, Rage — the caster) or 'ally'
 * (Bardic Inspiration — a chosen creature, sent as the socket payload's targetId).
 */
export interface AbilityDef {
  key: string;
  label: string;
  /** Owner — exactly one of class (Rage, Second Wind) or species (Healing Hands, Adrenaline Rush). See ownsAbility. */
  class?: string;
  species?: string;
  /** 'free' costs no action at all (Action Surge) — the server skips trySpendAction for it. */
  actionCost: ActionResource | "free";
  /** Key into RESOURCE_DEFS (character.ts) — this ability's limited-use pool, always spent from the caster regardless of `target`. Unset: no pool, usable whenever its action cost and gates allow (Reckless Attack). */
  resourceKey?: string;
  /** How much of `resourceKey` one use costs (Superior Defense: 3 Focus Points). Unset: 1. */
  resourceAmount?: number;
  /** Class or subclass feature that grants it — read through hasFeature, so any subclass listing the feature gets the ability. Replaces the `class` + `minLevel` gate when set. */
  feature?: string;
  /** Class level it arrives at (Reckless Attack at Barbarian 2) — unset means level 1. Only read with `class`. */
  minLevel?: number;
  /** Only on the user's own turn (Action Surge, Reckless Attack). */
  onOwnTurn?: true;
  /** A badge pushed on the user's activeEffects until their next turn starts (Reckless Attack's 'Reckless'). Refused while already on. */
  activeEffect?: string;
  /** Only before the user's first attack roll this turn (Reckless Attack). */
  firstAttackOnly?: true;
  /** Wild Shape: pick one of the druid's known Beast forms (abilityChoices); the payload's chosenItem names it. */
  formChoice?: true;
  /** Leave Wild Shape: only offered while in a form. */
  leavesWildShape?: true;
  /** Owner by Origin feat (hasOriginFeat — background, Human pick or ASI): Cursed Blood's werewolf form. */
  originFeat?: string;
  /** Cursed Blood: into the werewolf form ('enter', above half HP only) or out of a form taken by choice ('leave'). */
  werewolf?: "enter" | "leave";
  /** Takes the Disengage action too (Patient Defense, Step of the Wind). */
  grantsDisengage?: true;
  /** Font of Magic: a spell slot into Sorcery Points ('toPoints'), or points into a slot ('toSlot') — the slot level is the pick (abilityChoices). */
  fontOfMagic?: "toPoints" | "toSlot";
  /** A spell slot (the pick, any level) for one use of `resource` back (Font of Inspiration, Wild Resurgence). `whenEmpty`:
   * only with none of it left. Refused with the pool full — the slot would buy nothing. */
  slotForUse?: { resource: string; whenEmpty?: true; /** The lowest slot level that buys it (Holy Nimbus: 5). */ minLevel?: number };
  /** One use of this pool spent for an expended level 1 spell slot back (Wild Resurgence); `resourceKey` is its once per Long Rest. */
  useForSlot?: string;
  /** Takes the Hide action too (Cunning Action) — the same Stealth check against DC 15 the standard Hide makes. */
  hides?: true;
  /** Flurry of Blows: two Unarmed Strikes follow, needing no Bonus Action of their own (Participant.flurryLeft). */
  flurry?: true;
  /** Costs one attack of the Attack action (trySpendAttack) — or the action, starting it — instead of `actionCost` (Quivering Palm's end). */
  oneAttack?: true;
  /** Archdruid's Nature Magician: Wild Shape uses into one spell slot, 2 levels a use — the pick is the slot level (abilityChoices). */
  wildShapeToSlot?: true;
  /** Ends the Grappled condition on the user (Boon of Speed's Escape Artist). */
  endsGrappled?: true;
  /** Only in Dim Light or Darkness; the condition it grants ends after the user's next action, Bonus Action or Reaction
   * (Boon of the Night Spirit's Merge with Shadows — api runtime/nightSpirit.ts). */
  mergesWithShadows?: true;
  target: "self" | "ally";
  onUse: EffectSpec[];
  /** Self-buff hooks this activation registers (Rage's resistance + melee damage bonus) — reuses registerSpellHooks, the exact path a self-buff spell (Mage Armor, Divine Favor) already goes through. */
  hooks?: HookSpec[];
  /** Present only for a "pick a name from this list" ability (Tinker's Magic) — the socket payload's chosenItem must be one of these; the server grants it as an inventory item instead of running onUse/hooks. */
  itemChoices?: string[];
  /** Present only for a "spend any amount up to what's left" ability (Lay on Hands) — the socket payload's chosenAmount is clamped to the pool and healed directly, bypassing onUse's dice-scaling path entirely. */
  amountChoice?: true;
  /** With amountChoice: the amount is a number of dice of this size from the pool, rolled for the heal (Recover Vitality's d10s), not Hit Points. */
  amountDie?: number;
  /** Present only when this ability also offers a flat-cost alternative to healing (Lay on Hands 2024: spend 5 points to cure Poisoned instead of restoring HP). Requires amountChoice. */
  cureCost?: number;
  /** 'ally'-target abilities that may also target the caster (Lay on Hands can heal yourself). Unset/false abilities (Bardic Inspiration — "another creature" only) can't be self-targeted. */
  includeSelf?: boolean;
  /** Adds the caster's level in `class` to the onUse heal roll (Second Wind's "1d10 + Fighter level"). A class ability's heal
   * dice step with that class's level too (Wholeness of Body's Martial Arts die); a species one's with character level. */
  addLevelToHeal?: true;
  /** Adds this ability's modifier to the onUse heal or Temporary Hit Points roll, at least 1 in all (Wholeness of Body's, Tireless's Wisdom). */
  healAbility?: AbilityKey;
  /** Also grants a Dash's worth of movement, same event the standard Dash action sends (Adrenaline Rush). */
  grantsDash?: true;
  /** Only if the user hasn't moved this turn (Steady Aim). A self `speedModifier` with multiplier 0 among `hooks` also
   * zeroes the movement left this turn. */
  notAfterMoving?: true;
  /** Laid on the Melee weapon in the main hand (Sacred Weapon): refused without one; `hooks` get its id (heldWeaponId). Only with the Attack action — an action left, or the Attack action taken this turn. */
  imbuesHeldWeapon?: true;
  /** Adds one action to this turn's budget, once per turn and only on your own turn (Action Surge). */
  grantsAction?: true;
  /** A condition the use puts on the target (Dragon Wings' Flying, Nature's Veil's Invisible); `hooks` may end it later. */
  grantsCondition?: Condition;
  /** Step of the Wind: with Fleet Step (Open Hand 11), free right after another Bonus Action this turn (Participant.fleetStepReady). */
  fleetStep?: true;
  /** Pick a spell of `class`'s list, level 1 to `maxLevel`, to cast once from its pool (Divine Intervention) — the HUD lists them
   * from the spell catalogue; the payload's chosenItem names it. The pick is free; the cast spends the pool (freeCastKeyForSpell). */
  spellListChoice?: { class: string; maxLevel: number; pool: string; /** One more spell a feature adds to the list (Greater Divine Intervention: Wish). */ extra?: { feature: string; spell: string } };
  /** With `resourceKey` empty, `feature` lets it be paid with `amount` of `resource` instead (Sorcery Incarnate: Innate Sorcery for 2 Sorcery Points). */
  paidWhenEmpty?: { feature: string; resource: string; amount: number };
  /** Usable out of a fight too, from the sheet's Skills tab (api socketHandlers/featureOutOfCombat.ts): its heal, Temporary Hit
   * Points, pool swap, crafted item, pick or hooks. Movement, actions and conditions it gives are a fight's and don't apply. */
  outOfCombat?: true;
}

/**
 * The conditions Lay on Hands' cure can remove for its cureCost: Poisoned, and with Restoring Touch (Paladin 14) Blinded,
 * Charmed, Deafened, Frightened, Paralyzed and Stunned too (5 points each).
 */
export function curableConditions(character: Character): Condition[] {
  return ["Poisoned", ...(hasFeature(character, "Restoring Touch") ? (["Blinded", "Charmed", "Deafened", "Frightened", "Paralyzed", "Stunned"] as Condition[]) : [])];
}

/** A spell `spellListChoice` allows (Divine Intervention: a Cleric spell, levels 1 to 5, not a Reaction). */
export function spellListAllows(choice: NonNullable<AbilityDef["spellListChoice"]>, spell: Pick<Spell, "name" | "classes" | "level" | "castingTime">, character?: Character): boolean {
  if (choice.extra && spell.name === choice.extra.spell && character && hasFeature(character, choice.extra.feature)) return true;
  return spell.classes.includes(choice.class) && spell.level >= 1 && spell.level <= choice.maxLevel && actionCostFromCastingTime(spell.castingTime) !== "reaction";
}

/** The pool is empty but `paidWhenEmpty` can pay instead. */
export function paysWhenEmpty(character: Character, ability: AbilityDef): boolean {
  const alt = ability.paidWhenEmpty;
  return !!alt && !!ability.resourceKey && resourceCurrent(character, ability.resourceKey) <= 0 && hasFeature(character, alt.feature) && resourceCurrent(character, alt.resource) >= alt.amount;
}

/** Class abilities count from any class the character has levels in, not just the first (a Barbarian multiclassed into Fighter gets Second Wind). */
export function ownsAbility(character: Pick<Character, "class" | "level" | "classes" | "species">, ability: AbilityDef): boolean {
  if (ability.species) return character.species === ability.species;
  if (ability.originFeat) return hasOriginFeat(character as Character, ability.originFeat);
  if (ability.feature) return hasFeature(character, ability.feature);
  return !!ability.class && hasClassLevel(character, ability.class) && classLevel(character, ability.class) >= (ability.minLevel ?? 1);
}

/** Uses left in the ability's pool — Infinity for one with no pool (Reckless Attack). */
export function abilityUsesLeft(character: Character, ability: AbilityDef): number {
  if (!ability.resourceKey) return Infinity;
  return Math.floor(resourceCurrent(character, ability.resourceKey) / (ability.resourceAmount ?? 1)) || (paysWhenEmpty(character, ability) ? 1 : 0);
}

/** Owned, its pool (if any) exists at this level, and it makes sense right now — what the HUD and the AI offer. */
export function abilityAvailable(character: Character, ability: AbilityDef): boolean {
  if (ability.leavesWildShape && !character.wildShape) return false;
  if (ability.werewolf === "enter" && (character.werewolf || character.wildShape)) return false;
  if (ability.werewolf === "leave" && (!character.werewolf || character.werewolf.forced)) return false;
  if (ability.formChoice && !knownWildShapeForms(character).length) return false;
  return ownsAbility(character, ability) && (!ability.resourceKey || resourceMax(character, ability.resourceKey) > 0);
}

/** The names a "pick one" ability offers: Tinker's Magic's fixed list, Wild Shape's known forms, Font of Magic's slot levels. */
export function abilityChoices(character: Character, ability: AbilityDef): string[] | undefined {
  if (ability.fontOfMagic) return fontOfMagicChoices(character, ability.fontOfMagic);
  if (ability.wildShapeToSlot) return Array.from({ length: Math.min(4, resourceCurrent(character, "wildShape")) }, (_, i) => `Level ${2 * (i + 1)}`);
  if (ability.slotForUse) return slotForUseBlocker(character, ability.slotForUse) ? [] : slotLevelsLeft(character, ability.slotForUse.minLevel);
  return ability.itemChoices ?? (ability.formChoice ? knownWildShapeForms(character).map(f => f.name) : undefined);
}

/** 2024 PHB Creating Spell Slots: Sorcery Points for a level 1-5 slot. */
export const SLOT_CREATION_COST = [2, 3, 5, 6, 7] as const;

/** Font of Magic's picks: a slot she has left to expend, or a slot level she has the points to create — "Level N". */
export function fontOfMagicChoices(character: Character, dir: "toPoints" | "toSlot"): string[] {
  const points = resourceCurrent(character, "sorceryPoints");
  // A full pool takes no more: a slot spent then would be lost for nothing.
  if (dir === "toPoints") return points >= resourceMax(character, "sorceryPoints") ? [] : spellSlotsLeft(character).slots.flatMap((n, i) => (n > 0 ? [`Level ${i + 1}`] : []));
  return SLOT_CREATION_COST.flatMap((cost, i) => (cost <= points ? [`Level ${i + 1}`] : []));
}

const slotLevelsLeft = (character: Character, minLevel = 1): string[] => spellSlotsLeft(character).slots.flatMap((n, i) => (n > 0 && i + 1 >= minLevel ? [`Level ${i + 1}`] : []));

/** Why a slot can't buy a use of the pool back right now (AbilityDef.slotForUse), or undefined. */
export function slotForUseBlocker(character: Character, { resource, whenEmpty, minLevel }: NonNullable<AbilityDef["slotForUse"]>): string | undefined {
  const current = resourceCurrent(character, resource);
  const label = RESOURCE_DEFS[resource]?.label ?? resource;
  if (whenEmpty && current > 0) return `Only once you have no ${label} uses left`;
  if (current >= resourceMax(character, resource)) return `${label} is already full`;
  return slotLevelsLeft(character, minLevel).length ? undefined : minLevel ? `No level ${minLevel}+ spell slot left to expend` : "No spell slot left to expend";
}

/** The slot level in a Font of Magic pick ("Level 2" → 2). */
export function fontOfMagicLevel(choice: string | undefined): number | undefined {
  const n = Number(choice?.match(/^Level ([1-9])$/)?.[1]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Populated per-feature as each is wired up (see build audit) — empty is a valid, fully-functional state. */
export const ABILITY_DEFS: Record<string, AbilityDef> = {
  // 2024 PHB Fighter: Bonus Action, regain 1d10 + Fighter level HP. See RESOURCE_DEFS.secondWind
  // (character.ts) for the uses-per-rest pool.
  secondWind: {
    key: "secondWind", outOfCombat: true,
    label: "Second Wind",
    class: "Fighter",
    actionCost: "bonusAction",
    resourceKey: "secondWind",
    target: "self",
    onUse: [{ type: "heal", scaling: { mode: "cantrip", base: "1d10", tiers: [] } }],
    addLevelToHeal: true,
  },
  // 2024 PHB Fighter 2: no action cost, one additional action this turn. Once per turn even with
  // two uses at 17 (RESOURCE_DEFS.actionSurge). ponytail: RAW bars the extra action from the
  // Magic action; not enforced — only Eldritch Knights and multiclass casters can hit it.
  actionSurge: {
    key: "actionSurge",
    label: "Action Surge",
    class: "Fighter",
    minLevel: 2,
    actionCost: "free",
    resourceKey: "actionSurge",
    onOwnTurn: true,
    target: "self",
    onUse: [],
    grantsAction: true,
  },
  // 2024 PHB Barbarian: Bonus Action, resistance to B/P/S + a flat melee damage bonus (+2 at
  // 1-8, +3 at 9-15, +4 at 16-20 — the "0dN+flat" base/tiers below is the existing flat-value
  // dice idiom, same one Armor of Agathys' fixed temp HP already uses).
  // ponytail: RAW Rage ends early (no attack/damage-taken for a full turn, or donning Heavy
  // armor) and requires re-toggling each combat — 'endOfCombat' duration just keeps it on for
  // the rest of the fight once activated. Upgrade if early-end tracking ever gets built.
  rage: {
    key: "rage",
    label: "Rage",
    class: "Barbarian",
    actionCost: "bonusAction",
    resourceKey: "rage",
    target: "self",
    onUse: [],
    hooks: [
      { type: "damageResistance", duration: { until: "endOfCombat" }, resistanceMode: "resistance", damageType: "Bludgeoning" },
      { type: "damageResistance", duration: { until: "endOfCombat" }, resistanceMode: "resistance", damageType: "Piercing" },
      { type: "damageResistance", duration: { until: "endOfCombat" }, resistanceMode: "resistance", damageType: "Slashing" },
      // Advantage on Strength checks and Strength saving throws.
      { type: "abilityCheckMode", duration: { until: "endOfCombat" }, checkAbility: "str", advantage: true, alsoSaves: true },
      {
        type: "onHitBonusDamage",
        duration: { until: "endOfCombat" },
        requiresAttackAbility: "str",
        scaling: { mode: "cantrip", base: "0d4+2", tiers: [{ atLevel: 9, value: "0d4+3" }, { atLevel: 16, value: "0d4+4" }] },
      },
    ],
  },
  // 2024 PHB Rogue 3 Steady Aim: a Bonus Action, only if you haven't moved this turn — Advantage on your next attack roll
  // this turn (spent by it, own turn only), and your Speed is 0 until the end of the turn.
  steadyAim: {
    key: "steadyAim",
    label: "Steady Aim",
    class: "Rogue",
    minLevel: 3,
    actionCost: "bonusAction",
    onOwnTurn: true,
    notAfterMoving: true,
    target: "self",
    onUse: [],
    hooks: [
      { type: "grantAdvantage", self: true, consumeOnUse: true, ownTurnOnly: true, duration: { until: "startOfOwnerTurn" } },
      { type: "speedModifier", multiplier: 0, duration: { until: "startOfOwnerTurn" } },
    ],
  },
  // 2024 PHB Oath of Devotion 3 — Sacred Weapon: with the Attack action, a Channel Divinity use imbues the Melee weapon
  // held for 10 minutes: +Charisma (min +1) to its attack rolls, Radiant on a hit if that's better (SacredWeaponHook),
  // Bright Light 20 ft and Dim 20 ft beyond. Using it again replaces it.
  sacredWeapon: {
    key: "sacredWeapon",
    label: "Sacred Weapon",
    class: "Paladin",
    feature: "Sacred Weapon",
    actionCost: "free",
    onOwnTurn: true,
    imbuesHeldWeapon: true,
    resourceKey: "channelDivinityPaladin",
    target: "self",
    onUse: [],
    hooks: [
      { type: "sacredWeapon", duration: { until: "gameTime", gameSecs: 600 } },
      { type: "illuminationSource", illuminationRadiusFt: 20, duration: { until: "gameTime", gameSecs: 600 } },
    ],
  },
  // 2024 PHB Barbarian 2: declared on the turn's first attack roll — Advantage on Strength attack rolls and attack
  // rolls against you have Advantage, both until your next turn (the 'Reckless' badge, rollModeFor.ts). No pool.
  recklessAttack: {
    key: "recklessAttack",
    label: "Reckless Attack",
    class: "Barbarian",
    minLevel: 2,
    actionCost: "free",
    onOwnTurn: true,
    firstAttackOnly: true,
    activeEffect: "Reckless",
    target: "self",
    onUse: [],
  },
  // 2024 PHB Druid 2: Bonus Action into a known Beast form (wildShape.ts swaps it onto the sheet), Temporary Hit Points
  // equal to the Druid level. Out of a fight too (character:wildShape). Ends on Leave Wild Shape, Incapacitated, or a rest.
  wildShape: {
    key: "wildShape",
    label: "Wild Shape",
    class: "Druid",
    minLevel: 2,
    actionCost: "bonusAction",
    resourceKey: "wildShape",
    target: "self",
    onUse: [],
    formChoice: true,
  },
  // Cursed Blood (homebrew Origin feat): a Bonus Action into or out of werewolf form while above half HP (api
  // runtime/werewolf.ts). Below half the curse takes it over by itself — no ability for that, and no way out.
  werewolfForm: {
    key: "werewolfForm", label: "Werewolf Form", originFeat: "Cursed Blood",
    actionCost: "bonusAction", target: "self", onUse: [], werewolf: "enter",
  },
  leaveWerewolfForm: {
    key: "leaveWerewolfForm", label: "Leave Werewolf Form", originFeat: "Cursed Blood",
    actionCost: "bonusAction", target: "self", onUse: [], werewolf: "leave",
  },
  leaveWildShape: {
    key: "leaveWildShape",
    label: "Leave Wild Shape",
    class: "Druid",
    minLevel: 2,
    actionCost: "bonusAction",
    target: "self",
    onUse: [],
    leavesWildShape: true,
  },
  // 2024 PHB Monk 2 Monk's Focus. Patient Defense and Step of the Wind each come free (Disengage, or Dash) or for a
  // Focus Point (Disengage + Dodge, or Disengage + Dash); Flurry of Blows is a Focus Point for two Unarmed Strikes.
  // ponytail: Step of the Wind's doubled jump isn't modelled — jumping is a spell hook (Jump), not a Speed.
  patientDefense: {
    key: "patientDefense", label: "Patient Defense", class: "Monk", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], grantsDisengage: true,
  },
  patientDefenseFocus: {
    key: "patientDefenseFocus", label: "Patient Defense (Focus)", class: "Monk", minLevel: 2,
    actionCost: "bonusAction", resourceKey: "focusPoints", target: "self", onUse: [], grantsDisengage: true, activeEffect: "Dodging",
  },
  stepOfTheWind: {
    key: "stepOfTheWind", label: "Step of the Wind", class: "Monk", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], grantsDash: true, fleetStep: true,
  },
  stepOfTheWindFocus: {
    key: "stepOfTheWindFocus", label: "Step of the Wind (Focus)", class: "Monk", minLevel: 2,
    actionCost: "bonusAction", resourceKey: "focusPoints", target: "self", onUse: [], grantsDisengage: true, grantsDash: true, fleetStep: true,
  },
  flurryOfBlows: {
    key: "flurryOfBlows", label: "Flurry of Blows", class: "Monk", minLevel: 2,
    actionCost: "bonusAction", resourceKey: "focusPoints", target: "self", onUse: [], onOwnTurn: true, flurry: true,
  },
  // 2024 PHB Rogue 2 Cunning Action: Dash, Disengage or Hide as a Bonus Action. No pool.
  cunningDash: {
    key: "cunningDash", label: "Cunning Action: Dash", class: "Rogue", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], grantsDash: true,
  },
  cunningDisengage: {
    key: "cunningDisengage", label: "Cunning Action: Disengage", class: "Rogue", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], grantsDisengage: true,
  },
  cunningHide: {
    key: "cunningHide", label: "Cunning Action: Hide", class: "Rogue", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], hides: true,
  },
  // 2024 PHB Sorcerer 2 Font of Magic. A slot into Sorcery Points needs no action; points into a slot (SLOT_CREATION_COST)
  // is a Bonus Action, the slot vanishing at the next Long Rest (it's stored as a negative spellSlotsUsed, which the Long
  // Rest's reset clears). ponytail: a Pact Magic slot can't be converted — only Sorcerer/Warlock multiclasses could.
  fontSlotToPoints: {
    key: "fontSlotToPoints", outOfCombat: true, label: "Font of Magic: Slot to Points", class: "Sorcerer", minLevel: 2,
    actionCost: "free", target: "self", onUse: [], fontOfMagic: "toPoints",
  },
  fontPointsToSlot: {
    key: "fontPointsToSlot", outOfCombat: true, label: "Font of Magic: Points to Slot", class: "Sorcerer", minLevel: 2,
    actionCost: "bonusAction", target: "self", onUse: [], fontOfMagic: "toSlot",
  },
  // 2024 PHB Bard 5 Font of Inspiration: expend a spell slot (no action) to regain one Bardic Inspiration use.
  fontOfInspiration: {
    key: "fontOfInspiration", outOfCombat: true, label: "Font of Inspiration", feature: "Font of Inspiration",
    actionCost: "free", target: "self", onUse: [], slotForUse: { resource: "bardicInspiration" },
  },
  // 2024 PHB Druid 5 Wild Resurgence: with no Wild Shape uses left, a spell slot (no action) buys one back; once a Long
  // Rest, a Wild Shape use buys back a level 1 slot. ponytail: "once on each of your turns" isn't tracked — with the
  // pool empty-only gate, a second the same turn needs a use spent in between (one Bonus Action a turn: rare).
  wildResurgence: {
    key: "wildResurgence", outOfCombat: true, label: "Wild Resurgence: Slot to Wild Shape", feature: "Wild Resurgence",
    actionCost: "free", target: "self", onUse: [], slotForUse: { resource: "wildShape", whenEmpty: true },
  },
  wildResurgenceSlot: {
    key: "wildResurgenceSlot", outOfCombat: true, label: "Wild Resurgence: Wild Shape to Slot", feature: "Wild Resurgence",
    actionCost: "free", target: "self", onUse: [], resourceKey: "wildResurgence", useForSlot: "wildShape",
  },
  // 2024 PHB Sorcerer: Bonus Action, 1 minute (~10 rounds) of +1 spell save DC and Advantage on
  // spell attack rolls. selfSpellAttacksOnly keeps the Advantage grant off weapon attacks — see
  // registerSpellHooks' grantAdvantage case and the 'grantAdvantageSelfSpellOnly' kind.
  innateSorcery: {
    key: "innateSorcery",
    label: "Innate Sorcery",
    class: "Sorcerer",
    actionCost: "bonusAction",
    resourceKey: "innateSorcery",
    paidWhenEmpty: { feature: "Sorcery Incarnate", resource: "sorceryPoints", amount: 2 },
    target: "self",
    onUse: [],
    hooks: [
      { type: "dcModifier", duration: { until: "rounds", rounds: 10 }, value: 1 },
      { type: "grantAdvantage", duration: { until: "rounds", rounds: 10 }, self: true, selfSpellAttacksOnly: true },
    ],
  },
  // 2024 PHB Bard: Bonus Action, grants an ally a d6 usable on their next failed d20 Test within
  // the hour (consumeOnUse — spent the instant rollAndConsumeRollMods rolls it into a d20 Test).
  bardicInspiration: {
    key: "bardicInspiration", outOfCombat: true,
    label: "Bardic Inspiration",
    class: "Bard",
    actionCost: "bonusAction",
    resourceKey: "bardicInspiration",
    target: "ally",
    onUse: [],
    hooks: [
      { type: "rollModifier", duration: { until: "gameTime", gameSecs: 3600 }, dieSize: 6, sign: 1, consumeOnUse: true },
    ],
  },
  // 2024 PHB Artificer: Magic action (modeled as the 'action' cost), create one mundane item
  // from the list within 5ft, gone at your next Long Rest. ponytail: simplified — the item lands
  // straight in inventory rather than tracking world position + Long-Rest expiry, and none of
  // these get a mechanical effect (Caltrops don't hazard, Rope doesn't climb); upgrade if a
  // player actually wants Tinker's Magic to do more than furnish flavor gear.
  tinkersMagic: {
    key: "tinkersMagic", outOfCombat: true,
    label: "Tinker's Magic",
    class: "Artificer",
    actionCost: "action",
    resourceKey: "tinkersMagic",
    target: "self",
    onUse: [],
    itemChoices: [
      "Ball Bearings", "Basket", "Bedroll", "Bell", "Blanket", "Block and Tackle", "Bottle, Glass",
      "Bucket", "Caltrops", "Candle", "Crowbar", "Flask", "Grappling Hook", "Hunting Trap", "Jug",
      "Lamp", "Manacles", "Net", "Oil", "Paper", "Parchment", "Pole", "Pouch", "Rope", "Sack",
      "Shovel", "Spikes, Iron", "String", "Tinderbox", "Torch", "Vial",
    ],
  },
  // 2024 PHB Paladin: Bonus Action, touch a creature and spend any amount of the Lay on Hands
  // pool (RESOURCE_DEFS.layOnHands) to heal it — see AbilityDef.amountChoice. 'ally' target
  // reuses the same self-or-other-party-member picker Bardic Inspiration uses (clicking your own
  // token is a valid "ally" pick there already).
  // 2024 PHB Open Hand 6: Bonus Action, the Martial Arts die + Wisdom modifier (at least 1) Hit Points back. Uses are the
  // Wisdom modifier per Long Rest (RESOURCE_DEFS.wholenessOfBody). The tiers are martialArtsDie's, by Monk level.
  wholenessOfBody: {
    key: "wholenessOfBody", outOfCombat: true,
    label: "Wholeness of Body",
    class: "Monk",
    feature: "Wholeness of Body",
    actionCost: "bonusAction",
    resourceKey: "wholenessOfBody",
    target: "self",
    onUse: [{ type: "heal", scaling: { mode: "cantrip", base: "1d6", tiers: [{ atLevel: 5, value: "1d8" }, { atLevel: 11, value: "1d10" }, { atLevel: 17, value: "1d12" }] } }],
    healAbility: "wis",
  },
  // 2024 PHB Draconic 14 Dragon Wings: Bonus Action, a Fly Speed for an hour (the Flying condition — it lasts the fight).
  // Once per Long Rest, then 3 Sorcery Points a use.
  dragonWings: {
    key: "dragonWings",
    label: "Dragon Wings",
    class: "Sorcerer",
    feature: "Dragon Wings",
    actionCost: "bonusAction",
    resourceKey: "dragonWings",
    paidWhenEmpty: { feature: "Dragon Wings", resource: "sorceryPoints", amount: 3 },
    target: "self",
    onUse: [],
    grantsCondition: "Flying",
  },
  // 2024 PHB Ranger 14 Nature's Veil: Bonus Action, Invisible until the end of your next turn (attacking doesn't end it —
  // it isn't the Hide action). Wisdom-modifier uses per Long Rest.
  naturesVeil: {
    key: "naturesVeil",
    label: "Nature's Veil",
    class: "Ranger",
    feature: "Nature's Veil",
    actionCost: "bonusAction",
    resourceKey: "naturesVeil",
    target: "self",
    onUse: [],
    grantsCondition: "Invisible",
    hooks: [{ type: "recurringDamage", conditionNames: ["Invisible"], duration: { until: "endOfOwnerNextTurn" } }],
  },
  // 2024 PHB Circle of the Land 14 Nature's Sanctuary: Magic action and a Wild Shape use — for 1 minute the druid's
  // sanctuary aura is up (AURA_DEFS "Nature's Sanctuary": Half Cover and the Nature's Ward Resistance for allies in it).
  naturesSanctuary: {
    key: "naturesSanctuary",
    label: "Nature's Sanctuary",
    class: "Druid",
    feature: "Nature's Sanctuary",
    actionCost: "action",
    resourceKey: "wildShape",
    target: "self",
    onUse: [],
    hooks: [{ type: "castMarker", duration: { until: "rounds", rounds: 10 } }],
  },
  // 2024 PHB Monk 18 Superior Defense: at the start of your turn, 3 Focus Points for Resistance to every damage type but Force,
  // 1 minute. ponytail: any time on your own turn (RAW: its start), and becoming Incapacitated doesn't end it early.
  superiorDefense: {
    key: "superiorDefense",
    label: "Superior Defense",
    class: "Monk",
    feature: "Superior Defense",
    actionCost: "free",
    onOwnTurn: true,
    resourceKey: "focusPoints",
    resourceAmount: 3,
    target: "self",
    onUse: [],
    hooks: DAMAGE_TYPES.filter(t => t !== "Force").map(damageType => ({ type: "damageResistance" as const, duration: { until: "rounds" as const, rounds: 10 }, resistanceMode: "resistance" as const, damageType })),
  },
  // 2024 PHB Oath of Devotion 20 Holy Nimbus: a Bonus Action, 10 minutes — enemies starting their turn in the Aura of
  // Protection take Radiant damage equal to Charisma modifier + Proficiency Bonus (api stateEngine/hooks/HolyNimbusHook.ts).
  // Once a Long Rest, or a level 5 slot buys the use back. ponytail: its Holy Ward (Advantage on saves a Fiend or Undead
  // forces) and its sunlight aren't modelled — a save doesn't know its source, and lights are the dungeon's.
  holyNimbus: {
    key: "holyNimbus",
    label: "Holy Nimbus",
    class: "Paladin",
    feature: "Holy Nimbus",
    actionCost: "bonusAction",
    resourceKey: "holyNimbus",
    target: "self",
    onUse: [],
    hooks: [{ type: "castMarker", duration: { until: "rounds", rounds: 100 } }],
  },
  holyNimbusSlot: {
    key: "holyNimbusSlot", outOfCombat: true, label: "Holy Nimbus: Level 5 Slot", class: "Paladin", feature: "Holy Nimbus",
    actionCost: "free", target: "self", onUse: [], slotForUse: { resource: "holyNimbus", whenEmpty: true, minLevel: 5 },
  },
  // 2024 PHB Druid 20 Archdruid — Nature Magician: no action, once per Long Rest — Wild Shape uses into one spell slot of twice
  // as many levels (api socketHandlers/combatAbility.ts natureMagician).
  natureMagician: {
    key: "natureMagician", outOfCombat: true,
    label: "Nature Magician",
    class: "Druid",
    feature: "Archdruid",
    actionCost: "free",
    resourceKey: "natureMagician",
    target: "self",
    onUse: [],
    wildShapeToSlot: true,
  },
  // 2024 PHB Epic Boon of the Night Spirit — Merge with Shadows: in Dim Light or Darkness, a Bonus Action to become Invisible
  // until right after your next action, Bonus Action or Reaction.
  mergeWithShadows: {
    key: "mergeWithShadows",
    label: "Merge with Shadows",
    feature: "Boon of the Night Spirit",
    actionCost: "bonusAction",
    target: "self",
    onUse: [],
    grantsCondition: "Invisible",
    mergesWithShadows: true,
  },
  // 2024 PHB Epic Boon of Speed — Escape Artist: a Bonus Action Disengage that also ends the Grappled condition on you.
  escapeArtist: {
    key: "escapeArtist",
    label: "Escape Artist",
    feature: "Boon of Speed",
    actionCost: "bonusAction",
    target: "self",
    onUse: [],
    grantsDisengage: true,
    endsGrappled: true,
  },
  // 2024 PHB Open Hand 17 Quivering Palm, the ending half: forgo one attack of the Attack action (or take an action) — the
  // creature carrying the vibrations makes a Con save or takes 10d12 Force, half on a success (api stateEngine/monkTechniques.ts).
  quiveringPalm: {
    key: "quiveringPalm",
    label: "End Quivering Palm",
    class: "Monk",
    feature: "Quivering Palm",
    actionCost: "action",
    oneAttack: true,
    onOwnTurn: true,
    target: "self",
    onUse: [],
  },
  // 2024 PHB Evoker 14 Overchannel: armed for the next level 1-5 Wizard damage spell this turn (api combat/runtime/overchannel.ts).
  overchannel: {
    key: "overchannel",
    label: "Overchannel",
    class: "Wizard",
    feature: "Overchannel",
    actionCost: "free",
    onOwnTurn: true,
    target: "self",
    onUse: [],
    activeEffect: "Overchannel",
  },
  // 2024 PHB Ranger 10 Tireless: Magic action, Temporary Hit Points 1d8 + Wisdom modifier (at least 1); Wisdom-modifier
  // uses per Long Rest (RESOURCE_DEFS.tireless). The Short Rest's Exhaustion −1 is rest.ts.
  tireless: {
    key: "tireless", outOfCombat: true,
    label: "Tireless",
    class: "Ranger",
    feature: "Tireless",
    actionCost: "action",
    resourceKey: "tireless",
    target: "self",
    onUse: [{ type: "tempHp", scaling: { mode: "cantrip", base: "1d8", tiers: [] } }],
    healAbility: "wis",
  },
  // 2024 PHB Cleric 10 Divine Intervention: any Cleric spell of level 5 or lower, cast without a slot or Material components,
  // once per Long Rest. Picked here (no action); cast from the hotbar as the spell it is (Character.divineIntervention).
  divineIntervention: {
    key: "divineIntervention", outOfCombat: true,
    label: "Divine Intervention",
    class: "Cleric",
    minLevel: 10,
    actionCost: "free",
    target: "self",
    onUse: [],
    // Cleric 20 Greater Divine Intervention: Wish too — then 2d4 Long Rests before Divine Intervention again (GREATER_DI_LOCKOUT).
    spellListChoice: { class: "Cleric", maxLevel: 5, pool: "divineIntervention", extra: { feature: "Greater Divine Intervention", spell: "Wish" } },
  },
  layOnHands: {
    key: "layOnHands", outOfCombat: true,
    label: "Lay on Hands",
    class: "Paladin",
    actionCost: "bonusAction",
    resourceKey: "layOnHands",
    target: "ally",
    onUse: [],
    amountChoice: true,
    cureCost: 5,
    includeSelf: true,
  },
  // 2024 PHB Epic Boon of Recovery — Recover Vitality: a Bonus Action, spend dice from a pool of ten d10s and heal their roll.
  recoverVitality: {
    key: "recoverVitality", outOfCombat: true,
    label: "Recover Vitality",
    feature: "Boon of Recovery",
    actionCost: "bonusAction",
    resourceKey: "recoverVitality",
    target: "self",
    onUse: [],
    amountChoice: true,
    amountDie: 10,
  },
  // 2024 PHB Aasimar: Magic action, touch a creature, it regains HP equal to Proficiency Bonus d4s.
  // PB tracks character level (2 → 6 at 5/9/13/17), so the cantrip-level tiers encode it directly.
  healingHands: {
    key: "healingHands", outOfCombat: true,
    label: "Healing Hands",
    species: "Aasimar",
    actionCost: "action",
    resourceKey: "healingHands",
    target: "ally",
    includeSelf: true,
    onUse: [{ type: "heal", scaling: { mode: "cantrip", base: "2d4", tiers: [{ atLevel: 5, value: "3d4" }, { atLevel: 9, value: "4d4" }, { atLevel: 13, value: "5d4" }, { atLevel: 17, value: "6d4" }] } }],
  },
  // 2024 PHB Orc: Dash as a Bonus Action plus Temporary HP equal to Proficiency Bonus — the
  // "0dN+flat" tiers are the same flat-value idiom Rage uses, stepping with PB by level.
  adrenalineRush: {
    key: "adrenalineRush", outOfCombat: true,
    label: "Adrenaline Rush",
    species: "Orc",
    actionCost: "bonusAction",
    resourceKey: "adrenalineRush",
    target: "self",
    onUse: [{ type: "tempHp", scaling: { mode: "cantrip", base: "0d4+2", tiers: [{ atLevel: 5, value: "0d4+3" }, { atLevel: 9, value: "0d4+4" }, { atLevel: 13, value: "0d4+5" }, { atLevel: 17, value: "0d4+6" }] } }],
    grantsDash: true,
  },
};

/** Abilities that stay "on" after use (their hooks outlive the activation) — what a "Feature active" tactic condition can check for. */
export const ACTIVATABLE_FEATURES: AbilityDef[] = Object.values(ABILITY_DEFS).filter(a => a.hooks?.length);

export type BreathShape = "cone" | "line";

/** Dragonborn Breath Weapon as the HUD builds it, cone or line — FEATURE_SPELLS["Breath Weapon"] (featureSpells.ts) is the one definition. */
export function breathWeaponSpell(character: Character, shape: BreathShape): Spell | undefined {
  return FEATURE_SPELLS["Breath Weapon"]!.build(character, { combat: { area: { shape, size: 0, origin: "self" } } } as Spell);
}

/** Favored Enemy isn't an AbilityDef — it's a free Hunter's Mark cast — but it's a feature all the same. */
export const FAVORED_ENEMY_FEATURE = "favoredEnemy";

export interface CombatFeature { key: string; label: string; actionCost: AbilityDef["actionCost"] }

/**
 * What an aiControlled character's "Use Feature" tactic can pick from: every owned ABILITY_DEFS
 * entry with a pool (Rage, Second Wind, ...) except pick-an-item ones (Tinker's Magic), plus
 * Favored Enemy's free Hunter's Mark.
 */
export function combatFeatures(character: Character): CombatFeature[] {
  const abilities = Object.values(ABILITY_DEFS)
    .filter(a => abilityAvailable(character, a) && !a.itemChoices && !a.fontOfMagic)
    .map(a => ({ key: a.key, label: a.label, actionCost: a.actionCost }));
  return resourceMax(character, FAVORED_ENEMY_FEATURE) > 0
    ? [...abilities, { key: FAVORED_ENEMY_FEATURE, label: "Favored Enemy (Hunter's Mark)", actionCost: "bonusAction" }]
    : abilities;
}
