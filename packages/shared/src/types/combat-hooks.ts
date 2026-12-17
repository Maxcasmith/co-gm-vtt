import type { AbilityKey } from "./character.ts";

/**
 * Lifecycle points the combat StateEngine fires hooks at. Every stage has exactly one
 * context type (see CONTEXT MUTATION below) and one place in the runtime that triggers it.
 *
 * Ordering within a single attack:
 *   beforeAttackRoll → (roll) → afterAttackRoll → beforeDamage → (apply) → afterDamage → onDown/onKill
 * Ordering across a turn:
 *   afterTurn (outgoing actor) → afterRound/beforeRound (only when the order wraps) → beforeTurn (incoming actor)
 * Every d20 roll — check, save, attack — also passes the generic roll stages (RollContext), in or out of a fight,
 * alongside its own (an attack's afterAttackRoll comes first, then afterRoll):
 *   beforeRoll → (roll) → afterRoll → onRollResolved
 */
export const HOOK_STAGES = [
  "beforeCombat",
  "afterCombat",
  "beforeRound",
  "afterRound",
  "beforeTurn",
  "afterTurn",
  "beforeAttackRoll",
  "afterAttackRoll",
  "beforeDamage",
  "afterDamage",
  "beforeSave",
  "afterSave",
  "beforeSpellCast",
  "afterSpellCast",
  "onDown",
  "onKill",
  "onMove",
  "beforeRoll",
  "afterRoll",
  "onRollResolved",
] as const;
export type HookStage = (typeof HOOK_STAGES)[number];

// ── Contexts ──────────────────────────────────────────────────────────────────
//
// CONTEXT MUTATION — the rule the whole engine rests on.
//
// A context is mutable working state, not a result. Hooks read it and write to the
// fields marked mutable below; the runtime then RE-DERIVES the outcome from the context
// after the stage returns, rather than trusting the local it computed before firing.
//
// For attacks that means, after `afterAttackRoll`:
//     ctx.total = ctx.d20 + ctx.attackBonus;
//     ctx.hit   = ctx.total >= ctx.ac;
// and for saves, after `beforeSave`:
//     ctx.total = ctx.d20 + ctx.saveBonus;
//     ctx.saved = ctx.total >= ctx.dc;
//
// This is what lets Shield work: it raises `ac` in `afterAttackRoll`, and an attack that
// had already cleared the old AC is re-checked against the new one and becomes a miss.
// Nothing is broadcast to clients until after the chain has run, so no result is ever
// emitted and then retracted.

export interface AttackContext {
  attackerId: string;
  attackerName: string;
  targetId: string;
  targetName: string;
  /** True when the *defender* is a player character — reaction offers only go to players. */
  targetIsPlayer: boolean;
  /** Display name of the weapon or spell driving the attack, for prompts and logs. */
  sourceName: string;
  /** Whether this is a weapon attack roll or a spell attack roll — Frostbite's Disadvantage is for weapon attacks only. Unset = treat as weapon. */
  attackKind?: "weapon" | "spell";
  d20: number;
  /** Mutable — total is re-derived as d20 + attackBonus. */
  attackBonus: number;
  /** Mutable — Shield's +5 lands here. */
  ac: number;
  /** Re-derived after each stage; do not write. */
  total: number;
  /** Re-derived after each stage; do not write. */
  hit: boolean;
  /** A hook turned this hit away whatever the roll (Mirror Image: a duplicate was struck) — every attack path reads it after the
   * hit is re-derived. */
  negatedBy?: string | undefined;
}

export interface DamageContext {
  sourceId: string;
  targetId: string;
  targetName: string;
  /** Mutable — resistance, absorption, and outright negation all set this (0 = fully prevented). */
  amount: number;
  // `| undefined` (rather than a bare optional) because api/client compile with
  // exactOptionalPropertyTypes and build these contexts straight from optional sources
  // such as `rolledDamage?.damageType` — same convention as AttackResult in combat.ts.
  damageType?: string | undefined;
  /** Every type one hit deals, its own (`damageType`) first; `amount` is their sum. Set only when there's more than one. The
   * engine keeps it: hooks read and write `amount`, one that turns on the type getting each line in turn (api Hook.perType). */
  lines?: { amount: number; damageType: string | undefined }[] | undefined;
  /** Display name of the weapon, spell, or effect dealing the damage. */
  sourceName: string;
  /** The damage comes from a saving throw the target made (half damage) — a Wet creature that saved against Cold doesn't freeze. */
  saved?: boolean | undefined;
  // Weapon-shape flags, set only on a weapon-attack hit (resolvePlayerAttack) — the Dueling
  // Fighting Style's "one-handed Melee weapon, no other weapon" gate needs to see the weapon's
  // hands and the attacker's other hand; nothing else reads these today.
  isMelee?: boolean | undefined;
  weaponTwoHanded?: boolean | undefined;
  hasOffhandWeapon?: boolean | undefined;
  // Sneak Attack's gate (2024 PHB): Advantage, or an ally within 5ft substitute, plus a
  // Finesse/Ranged weapon. Set only on a weapon-attack hit (resolvePlayerAttack) — nothing
  // else reads these today.
  attackRollMode?: "normal" | "advantage" | "disadvantage" | undefined;
  isFinesseOrRangedWeapon?: boolean | undefined;
  /** A living, non-Incapacitated ally of the attacker is within 5ft of the target. */
  allyAdjacentToTargetNotIncapacitated?: boolean | undefined;
  /** The inventory id of the weapon that landed a player's weapon hit (resolvePlayerAttack, an Opportunity Attack) —
   * its runes ride the hit (RuneDamageHook). Never set on spell or effect damage. */
  weaponId?: string | undefined;
  /** A hit from a weapon that isn't magic (Weapon.magic / a +N; a creature attack's `magic`) — Cursed Blood's werewolf resists
   * its Bludgeoning, Piercing and Slashing. Unset on everything else: spells and effects count as magical. Weapon hits only. */
  nonmagical?: boolean | undefined;
  /** A hit from a silvered weapon — a werewolf can't regain Hit Points until the attacker's next turn starts. Weapon hits only. */
  silvered?: boolean | undefined;
  /** The ability the weapon attack was made with (Rage's and Frenzy's "Strength-based attack"). Weapon hits only. */
  attackAbility?: "str" | "dex" | "con" | "int" | "wis" | "cha" | undefined;
  /** A Critical Hit — bonus damage dice a hook adds are rolled twice too ('perkins': the second pass is max dice, the house rule). */
  crit?: "rolled" | "perkins" | undefined;
  /** Damage from an attack roll that hit — a weapon's or a spell's (Hurl Through Hell's trigger). */
  fromAttackRoll?: boolean | undefined;
  /** Damage from an attack that missed (Graze) — resistances still apply, nothing that rides on a hit does. */
  missed?: boolean | undefined;
  /**
   * Bonus damage folded into `amount` by a hook this stage (OnHitBonusDamageHook — Hunter's
   * Mark, Divine Favor, ...), kept itemized here too so a caller building a combat-log breakdown
   * can show it as its own line instead of it silently vanishing into the opaque total.
   */
  bonusSources?: { sourceName: string; amount: number; damageType?: string | undefined }[] | undefined;
  /** Every resistance/vulnerability/immunity DamageResistanceHook applied, in order, with the amount
   * either side of it — the combat log's "Resistances" section. */
  resistances?: { label: string; before: number; after: number }[] | undefined;
}

export interface SaveContext {
  casterId: string;
  targetId: string;
  targetName: string;
  targetIsPlayer: boolean;
  spellName: string;
  ability: AbilityKey;
  /** Mutable — a hook may raise or lower the DC this target rolls against. */
  dc: number;
  d20: number;
  /** Mutable — total is re-derived as d20 + saveBonus. */
  saveBonus: number;
  /** Re-derived after each stage; do not write. */
  total: number;
  /** Re-derived after each stage; do not write. */
  saved: boolean;
  /** True when the save will succeed whatever it rolls (a creature the spell can't affect) — a reaction that rerolls the d20 has nothing to change. */
  autoSucceeds?: boolean;
  /** The conditions a failed save lays (effectConditions) — what Countercharm reads. */
  againstConditions?: string[];
}

/**
 * One d20 roll on its way through the generic roll stages. `d20`, `bonus` and `extras` are mutable; `total` is
 * re-derived after each stage (d20 + bonus + every extra). `dcs` are the numbers the roll is measured against — one
 * for a save or a plain check, several for a search (each hidden thing's DC), none when nobody knows (a DM check
 * asked with no DC): what a hook such as Tactical Mind weighs a roll against.
 */
export interface RollContext {
  rollerId: string;
  rollerName: string;
  kind: "check" | "save" | "attack";
  /** What the log calls it — "Athletics", "Dexterity save", "Longsword". */
  label: string;
  skill?: string | undefined;
  ability?: AbilityKey | undefined;
  /** Mutable. */
  d20: number;
  /** Mutable — every modifier the roll already had, summed. */
  bonus: number;
  /** Mutable — bonuses a hook adds after seeing the roll (Tactical Mind's 1d10), each with its label. */
  extras: { label: string; value: number }[];
  /** Re-derived after each stage; do not write. */
  total: number;
  /** Ascending. */
  dcs: number[];
}

/** The highest DC in `ctx.dcs` the total reaches, or undefined if none. */
export function highestDcCleared(ctx: Pick<RollContext, "dcs">, total: number): number | undefined {
  return ctx.dcs.filter(dc => total >= dc).at(-1);
}

export interface TurnContext {
  participantId: string;
  participantName: string;
  isPlayer: boolean;
  round: number;
}

export interface RoundContext {
  round: number;
}

export interface CombatContext {
  round: number;
}

export interface SpellCastContext {
  casterId: string;
  casterName: string;
  spellName: string;
  /** The spell's own level (0 = cantrip), independent of the slot it was cast with. */
  spellLevel: number;
  slotLevel: number;
  targetIds: string[];
}

/** Fired for both `onDown` (dropped to 0 HP) and `onKill` (dead outright / failed final death save). */
export interface DeathContext {
  participantId: string;
  participantName: string;
  isPlayer: boolean;
  /** Whoever dealt the finishing damage, when known. */
  sourceId?: string | undefined;
}

/**
 * Fired once per token:move, independent of the attack/turn/round chain above — the movement
 * counterpart, driving anything that reacts to a creature actually changing cells (Booming
 * Blade's "takes damage if it moves before your next turn", future terrain effects like a
 * Spike-Growth-shaped "damage per foot moved through this area"). Opportunity Attacks are NOT
 * driven through this — every creature with a reaction has that innately, not just ones a spell
 * touched, so it's checked directly in checkOpportunityAttacks (runtime.ts) rather than needing
 * a hook registered on anyone.
 *
 * Only the two endpoints are known (see checkOpportunityAttacks' own doc for why), so a hook
 * reacting to "did they cross into/out of some area" only ever sees where they started and
 * ended, not the cells in between.
 */
export interface MoveContext {
  participantId: string;
  participantName: string;
  fromGx: number;
  fromGy: number;
  toGx: number;
  toGy: number;
  /** Chebyshev distance in feet between the from/to cells — same convention as every other range check. */
  distanceFt: number;
}

/** Maps each stage to the context type the engine passes to hooks registered on it. */
export interface HookContextMap {
  beforeCombat: CombatContext;
  afterCombat: CombatContext;
  beforeRound: RoundContext;
  afterRound: RoundContext;
  beforeTurn: TurnContext;
  afterTurn: TurnContext;
  beforeAttackRoll: AttackContext;
  afterAttackRoll: AttackContext;
  beforeDamage: DamageContext;
  afterDamage: DamageContext;
  beforeSave: SaveContext;
  afterSave: SaveContext;
  beforeSpellCast: SpellCastContext;
  afterSpellCast: SpellCastContext;
  beforeRoll: RollContext;
  afterRoll: RollContext;
  onRollResolved: RollContext;
  onDown: DeathContext;
  onKill: DeathContext;
  onMove: MoveContext;
}

// ── Duration & triggers ───────────────────────────────────────────────────────

/**
 * When a registered hook stops applying. 'startOfOwnerTurn' is the 5e "until the start of
 * your next turn" window where "your" is whoever the hook is attached to (Shield, cast on and
 * watching the caster). 'startOfCasterNextTurn' is the same window but for an effect planted on
 * a target that must instead watch the CASTER's turn (Ray of Sickness's "until the end of your
 * next turn" — the target is Poisoned, but "your" means the caster who threw the ray, not the
 * target's own turn). 'rounds' covers fixed-length effects measured in combat rounds (Tasha's
 * Caustic Brew's 1 minute = 10 rounds) — these only ever tick while an encounter is running,
 * since rounds don't exist outside one. 'gameTime' is the same idea measured against the
 * campaign's real clock instead (Mage Armor's 8 hours, Comprehend Languages' 1 hour) — it
 * expires by wall-clock/narrative time passing (see sweepGameTimeExpiries in runtime.ts, called
 * wherever worldTimeSecs advances) regardless of whether combat is active, so it's the right
 * choice for anything cast during exploration that needs to actually run out.
 */
export interface HookDuration {
  /** endOfOwnerTurn: the end of the owner's current turn (Stinking Cloud's "until the end of the current turn"). */
  until: "startOfOwnerTurn" | "startOfCasterNextTurn" | "endOfOwnerTurn" | "endOfOwnerNextTurn" | "endOfCasterNextTurn" | "endOfCombat" | "rounds" | "gameTime";
  rounds?: number;
  /** gameTime only — how many game-seconds from the moment of casting until this expires. */
  gameSecs?: number;
}

/**
 * What prompts a reaction-cast spell to be offered to its owner mid-resolution. Declared on
 * the spell rather than inferred, so the engine knows *why* it is interrupting.
 *
 * 'beingHit' fires on afterAttackRoll, before damage — a defensive boost that might turn the
 * incoming hit into a miss (Shield). 'takingDamage' fires on afterDamage, after the hit already
 * landed — a retaliation cast back at whoever dealt the damage (Hellish Rebuke). The two need
 * different Hook classes (ReactionOfferHook vs RetaliationOfferHook in the api package) since
 * the shape of what's being decided is different, not just the stage. 'd20Success' (Silvery Barbs) is a third:
 * RerollOfferHook, one broker on the attack-roll stage and one on the save stage.
 */
export interface ReactionTrigger {
  on: "beingHit" | "takingDamage" | "d20Success" | "falling";
  /**
   * How an accepted 'takingDamage' pick resolves — 'retaliate' (default, Hellish Rebuke) casts
   * back at whoever dealt the damage; 'resist' (Absorb Elements) instead grants the owner
   * resistance to the triggering damage type and arms bonus damage on their next weapon hit.
   * Both shapes fire on the same afterDamage broker so a player who knows both sees them
   * together in one offer. Irrelevant for 'beingHit', which is always the defend shape.
   */
  resolve?: "retaliate" | "resist" | "reroll";
}
