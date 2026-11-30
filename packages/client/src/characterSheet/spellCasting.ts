import type { AbilityKey, ActionResource, Character, Spell, StoredFamiliar } from "shared";
import { CREATURE_TYPES, asCastBy, spellMastery, applyMetamagics, metamagicBlocker, featureSpellFor, orbForSpell, hasClassLevel, ladderSpellNames, ladderChargeFor, ladderOnly, canCastRituals, heldWeaponBlocker, castingBlocker, isWeapon, actionCostFromCastingTime, castsOnSelf, explorationAim, spellRangeFeet, freeCastKeyForSpell, resourceCurrent, invocationSpell, spellComponentBlocker, componentsChecked, castableSlotLevels, spellSlotTable, spellSlotsLeft, damageTypeChoice, damageTypeOptionsFor } from "shared";
import { dispatch } from "../events.ts";

// Shared by the character sheet's Spells tab and the combat hotbar, so both cast through the
// exact same gates and dispatches.

export interface CastContext {
  character: Character;
  combatActive: boolean;
  isMyTurn: boolean;
  resources: Record<ActionResource, number>;
  /** The Metamagic option armed on the HUD for the next cast, and what disarms it once used. */
  metamagic?: string[] | undefined;
  onMetamagicUsed?: () => void;
}

export interface SpellChoices {
  damageType?: string | undefined;
  command?: string | undefined;
  skill?: string | undefined;
  ability?: AbilityKey | undefined;
  mode?: string | undefined;
  /** Find Familiar only — the FindFamiliarModal's pick. */
  familiar?: StoredFamiliar | undefined;
  /** The answer a spell's `asks` question wants (Augury's plan, Locate Object's kind). */
  question?: string | undefined;
  /** Slot level to cast at (upcasting) — unset means the lowest free slot that fits. */
  slotLevel?: number | undefined;
  /** Cast as a Ritual: no slot, 10 extra minutes (see ritualBlock). */
  ritual?: boolean | undefined;
  /** Read off this Spell Scroll (InventoryTab): the scroll pays, at the spell's own level — see scrollBlocked. */
  scrollId?: string | undefined;
  /** A magic item's power or spell (crafting/MagicItemDetail.tsx): its charges pay, at `slotLevel` — gated like a scroll. */
  itemCast?: { itemId: string; part: number } | undefined;
}

export function commandOptionsFor(spell: Spell): string[] | undefined {
  return spell.combat?.commandOptions;
}

export function skillOptionsFor(spell: Spell): string[] | undefined {
  return spell.combat?.skillOptions;
}

export function abilityOptionsFor(spell: Spell): AbilityKey[] | undefined {
  return spell.combat?.abilityOptions;
}

export function modeOptionsFor(spell: Spell): string[] | undefined {
  // A cure that ends one condition (Lesser Restoration) is picked like a mode: it rides on chosenMode (api runtime/cure.ts).
  const c = spell.combat;
  return c?.modeOptions ?? (c?.cures?.one ? c.cures.conditions : c?.summonScales?.creatureTypeOptions ?? (c?.hookOptions ? Object.keys(c.hookOptions) : c?.maskTypePick ? [...CREATURE_TYPES] : c?.modeSpells ? Object.keys(c.modeSpells) : c?.grantsBreath?.damageTypes));
}

/** Slot levels this cast could go in — empty for cantrips and slot-free casts (invocation, free recast), which never upcast. */
export function upcastOptionsFor(character: Character, spell: Spell): number[] {
  if (orbForSpell(character, spell.name) || ladderOnly(character, spell.name) || spell.level <= 0 || invocationSpell(character, spell.name) || isFreeRecast(character, spell)) return [];
  const levels = castableSlotLevels(character, spell.level);
  // A crystal's or rod's charge, or Spell Mastery (Wizard 18), casts it at its own level free (trySpendSpellCast); slots upcast it.
  return ladderChargeFor(character, spell.name) || spellMastery(character, spell.name) ? [...new Set([spell.level, ...levels])] : levels;
}

export function hasSpellChoices(character: Character, spell: Spell): boolean {
  return !!(spell.combat?.asks || damageTypeChoice(character, spell) || commandOptionsFor(spell) || skillOptionsFor(spell) || abilityOptionsFor(spell) || modeOptionsFor(spell)) || upcastOptionsFor(character, spell).length > 1;
}

export function defaultSpellChoices(character: Character, spell: Spell): SpellChoices {
  return {
    damageType: damageTypeChoice(character, spell)?.defaultType,
    command: commandOptionsFor(spell)?.[0],
    skill: skillOptionsFor(spell)?.[0],
    ability: abilityOptionsFor(spell)?.[0],
    mode: modeOptionsFor(spell)?.[0],
    slotLevel: upcastOptionsFor(character, spell)[0],
  };
}

/**
 * What goes out as the cast's chosenDamageType: a spell's own pick always (Chromatic Orb), a wand's only when it changes
 * something — the default sent as an override would turn a two-type spell (Ice Knife) all one type.
 */
function chosenDamageTypeFor(character: Character, spell: Spell, picked: string | undefined): string | undefined {
  const choice = damageTypeChoice(character, spell);
  if (!choice || !picked) return undefined;
  return damageTypeOptionsFor(spell) || picked !== choice.defaultType ? picked : undefined;
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];
export function ordinalLevel(level: number): string {
  return ORDINAL[level] ?? `${level}th`;
}

/** "1st 3/4 · 2nd 2/3 · Pact (2nd) 1/2" — every slot level the character has, left over max. */
export function slotSummary(character: Character): string {
  const table = spellSlotTable(character);
  const left = spellSlotsLeft(character);
  const parts = table.slots.flatMap((max, i) => (max > 0 ? [`${ordinalLevel(i + 1)} ${left.slots[i]}/${max}`] : []));
  if (table.pact) parts.push(`Pact (${ordinalLevel(table.pact.level)}) ${left.pact}/${table.pact.count}`);
  return parts.join(" · ");
}

// Casting times outside action/bonus/reaction (Snare/Alarm's "1 Min.", ...) cost a full
// action in this app's simplified combat model.
export function spellActionCost(spell: Spell): ActionResource {
  return actionCostFromCastingTime(spell.castingTime) ?? "action";
}

/** What casting costs right now: a sustained beam you are already concentrating on (Witch Bolt) costs its follow-up action, not the casting time's. */
function castCost(character: Character, spell: Spell): ActionResource {
  return spell.combat?.sustainedBeam && isFreeRecast(character, spell) ? spell.combat.sustainedBeam.actionCost : spellActionCost(spell);
}

function mainHandWeaponOf(character: Character) {
  const item = character.inventory?.find((i) => i.id === character.equipment?.mainHand);
  return item && isWeapon(item) ? item : undefined;
}

// One-shot self-buffs that only matter on the weapon hit they're cast for (Divine Smite,
// Booming Blade/Green-Flame Blade, ...) — bundle cast + attack into one interaction rather than
// a separate "next hit" queue. Duration buffs like Divine Favor/Zephyr Strike stay on the old
// immediate-self-cast path below — they carry hooks now, not an onHit damage effect, so the
// damage-effect check below already excludes them without needing a duration check too.
export function isBundledSmite(spell: Spell): boolean {
  return (
    spell.combat?.resolution !== "attack" &&
    !spell.combat?.save &&
    spellRangeFeet(spell) === 0 &&
    !!spell.combat?.onHit?.some((e) => e.type === "damage")
  );
}

// Redirecting an already-sustained spell (Hunter's Mark, Witch Bolt) is free — no slot spent —
// so the empty-slots gate must not block it.
function isFreeRecast(character: Character, spell: Spell): boolean {
  return character.conditions?.some(
    (c) => c.name === "Concentrating" && c.concentration?.spellName === spell.name,
  ) ?? false;
}

// A leveled spell needs a free slot at or above its level (a pact slot counts when its level is
// high enough). A Magic Initiate spell with its once-per-Long-Rest charge unspent needs no slot
// (trySpendSpellCast), nor does an invocation's at-will spell (Armor of Shadows, Pact of the Chain).
function noSlotFor(ctx: CastContext, spell: Spell): boolean {
  if (orbForSpell(ctx.character, spell.name)) return false;
  const miKey = freeCastKeyForSpell(ctx.character, spell.name);
  const miCharge = !!miKey && resourceCurrent(ctx.character, miKey) > 0;
  // A crystal's or rod's unspent charge pays (trySpendSpellCast); a spell they have only through it has no slot to fall back on.
  if (ladderChargeFor(ctx.character, spell.name)) return false;
  if (ladderOnly(ctx.character, spell.name)) return spell.level >= 1;
  return spell.level >= 1 && castableSlotLevels(ctx.character, spell.level).length === 0 && !miCharge && !isFreeRecast(ctx.character, spell) && !invocationSpell(ctx.character, spell.name) && !spellMastery(ctx.character, spell.name);
}

/** Why this cast is refused before it starts: untrained armor or a dead wand (any spell, cantrips too), else V/S/M (Silenced, no
 * free hand, missing material/focus) — the same shared checks the server's trySpendSpellCast runs, V/S/M gated the
 * same way: level-1, slot-spending casts only (a free recast never reaches it). */
export function componentBlockReason(ctx: CastContext, spell: Spell): string | null {
  return castingBlocker(ctx.character)
    ?? (componentsChecked(spell) && !isFreeRecast(ctx.character, spell) ? spellComponentBlocker(ctx.character, spell) : null);
}

/** A spell the character can cast right now: castable (cantrip, always prepared, prepared grid — shared preparation.ts) or from a held crystal/rod. */
export function isPrepared(character: Character, name: string): boolean {
  return !!character.spells?.includes(name) || ladderSpellNames(character).includes(name) || !!orbForSpell(character, name);
}

export function castBlocked(ctx: CastContext, spell: Spell): boolean {
  if (!featureSpellFor(spell.name) && !isPrepared(ctx.character, spell.name)) return true;
  // A feature that plays out as a spell (Divine Spark, Turn Undead): its pool, not a slot; no armor or component gate.
  const feature = featureSpellFor(spell.name);
  if (feature) return !ctx.combatActive || !ctx.isMyTurn || !ctx.resources[castCost(ctx.character, spell)] || (resourceCurrent(ctx.character, feature.resourceKey) <= 0 && (!feature.altResourceKey || resourceCurrent(ctx.character, feature.altResourceKey) <= 0)); // the fallback pool (Intimidating Presence's Rage use)
  // Exploration-castable spells (Snare) skip the action-economy gate entirely outside combat —
  // same spell slot spend, no action/turn requirement. Cast mid-fight, they're gated normally.
  // journalOnly (Ceremony) needs the same bypass since it never resolves through combat at all
  // — the server hard-blocks it separately if combat is active.
  if (orbForSpell(ctx.character, spell.name)) return ctx.combatActive || !!castingBlocker(ctx.character);
  const explorationCast = (spell.combat?.explorationCastable || spell.combat?.journalOnly) && !ctx.combatActive;
  return (
    !!spell.combat?.reactionTrigger || // Shield, Hellish Rebuke, Absorb Elements: offered when their trigger happens, never cast by hand
    (!!spell.combat?.notInCombat && ctx.combatActive) || // Prayer of Healing's 10 minutes: out of a fight only (the server refuses it too)
    (!explorationCast && (!ctx.combatActive || !ctx.isMyTurn || !ctx.resources[castCost(ctx.character, spell)])) ||
    noSlotFor(ctx, spell) ||
    !!componentBlockReason(ctx, spell) ||
    !!heldWeaponBlocker(ctx.character, spell) ||
    (isBundledSmite(spell) && (!mainHandWeaponOf(ctx.character) || !ctx.resources.action))
  );
}

/**
 * Whether the Ritual button applies and is blocked: a Bard, Cleric, Druid or Wizard casting a ritual spell they know, out of a fight, whose
 * components (the V/S/M gate the slot cast also has) are in hand. `undefined` when it isn't offered at all. The server (tryRitualCast) decides again.
 */
export function ritualBlock(ctx: CastContext, spell: Spell): { blocked: boolean; reason: string | null } | undefined {
  if (orbForSpell(ctx.character, spell.name)) return undefined;
  // Prepared, or (Wizard Ritual Adept) anywhere in the spellbook.
  const known = (ctx.character.spells ?? []).includes(spell.name) || (hasClassLevel(ctx.character, "Wizard") && !!ctx.character.spellbook?.includes(spell.name));
  if (!spell.isRitual || ctx.combatActive || !canCastRituals(ctx.character) || !known) return undefined;
  const reason = castingBlocker(ctx.character) ?? spellComponentBlocker(ctx.character, spell);
  return { blocked: !!reason || !!spell.combat?.reactionTrigger, reason };
}

/**
 * Whether reading this Spell Scroll is blocked here and now: it needs no slot, preparation or Material component (the
 * scroll pays), only a turn and the action in a fight, or an effect that works outside one. A spell waiting on a trigger or
 * the next hit can't be read. Who may read it is the server's call (api combat/runtime/scrolls.ts).
 */
export function scrollBlocked(ctx: CastContext, spell: Spell): boolean {
  const explorationCast = spell.combat?.explorationCastable && !ctx.combatActive;
  return !!spell.combat?.reactionTrigger || isBundledSmite(spell) || !!castingBlocker(ctx.character)
    || (!explorationCast && (!ctx.combatActive || !ctx.isMyTurn || !ctx.resources[castCost(ctx.character, spell)]));
}

export function castSpell(ctx: CastContext, sheetSpell: Spell, choices: SpellChoices) {
  const unshaped = asCastBy(ctx.character, sheetSpell); // Improved Elemental Fury's reach on the map
  // Metamagic armed on the HUD: the map and the cost read the shaped spell; the server reshapes its own copy by name. Never on a scroll.
  const metamagic = ctx.metamagic?.length && !choices.scrollId && !choices.itemCast && ctx.metamagic.every(o => !metamagicBlocker(unshaped, o)) ? ctx.metamagic : undefined;
  const spell = metamagic ? applyMetamagics(unshaped, metamagic) : unshaped;
  const scroll = choices.scrollId ? { scrollId: choices.scrollId } : choices.itemCast ? { itemCast: choices.itemCast } : {};
  if (choices.scrollId || choices.itemCast ? scrollBlocked(ctx, spell) : choices.ritual ? ritualBlock(ctx, spell)?.blocked !== false : castBlocked(ctx, spell)) return;
  const { character } = ctx;
  if (metamagic) ctx.onMetamagicUsed?.();

  if (isBundledSmite(spell)) {
    dispatch("vtt:sheet:closed", {});
    dispatch("vtt:targeting:start", {
      kind: "weapon",
      // Non-null: castBlocked above already rejects a bundled smite with no main-hand weapon.
      weapon: mainHandWeaponOf(character)!,
      actionType: "action",
      bonusSpell: spell,
      // Divine Smite and friends upcast like any spell; the slot is spent when the swing hits.
      bonusSpellSlotLevel: choices.slotLevel ?? upcastOptionsFor(character, spell)[0] ?? spell.level,
      ...(spell.combat?.weaponDamageTypeOptions && choices.damageType ? { bonusSpellDamageType: choices.damageType } : {}),
    });
    return;
  }

  dispatch("vtt:sheet:closed", {});
  // Out of slots but castable anyway (Magic Initiate charge) — ask at the spell's own level.
  const slotLevel = choices.scrollId ? spell.level : choices.slotLevel ?? upcastOptionsFor(character, spell)[0] ?? spell.level;

  // Nothing to pick on the map, so resolve immediately on the caster: self-range buffs/utility,
  // Armor of Shadows' self-only Mage Armor (despite its Touch range), summons (Find Familiar), and
  // any exploration cast outside combat — the canvas only targets during a fight (traps aside).
  const selfCast = !!orbForSpell(character, spell.name) || castsOnSelf(spell)
    || invocationSpell(character, spell.name)?.selfOnly
    || spell.combat?.journalOnly // a rite the table narrates (Ceremony): nothing on the map to pick
    || (!ctx.combatActive && spell.combat?.explorationCastable && !spell.combat.placesTrap && !explorationAim(spell)); // a buff for others or a door to touch is aimed on the map
  if (selfCast && (!spell.combat?.area || spell.combat?.narrative)) {
    dispatch("vtt:combat:spell:cast", {
      casterName: character.name,
      casterId: character.id,
      spell,
      slotLevel,
      targetIds: [character.id],
      chosenFamiliar: choices.familiar,
      ...(choices.question ? { question: choices.question } : {}),
      ...(metamagic ? { metamagic } : {}),
      ...(choices.ritual ? { ritual: true } : {}),
      ...scroll,
    });
    return;
  }
  dispatch("vtt:targeting:start", {
    kind: "spell",
    spell,
    slotLevel,
    casterId: character.id,
    actionType: castCost(character, spell),
    chosenDamageType: chosenDamageTypeFor(character, spell, choices.damageType),
    chosenCommand: commandOptionsFor(spell) ? choices.command : undefined,
    chosenSkill: skillOptionsFor(spell) ? choices.skill : undefined,
    chosenAbility: abilityOptionsFor(spell) ? choices.ability : undefined,
    chosenMode: modeOptionsFor(spell) ? choices.mode : undefined,
    casterLevel: character.level,
    ...(choices.question ? { question: choices.question } : {}),
    ...(choices.ritual ? { ritual: true as const } : {}),
    ...(metamagic ? { metamagic } : {}),
    ...scroll,
  });
}
