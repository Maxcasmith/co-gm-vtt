import { resolveSpellDamageDice, spellTargetCount, type EffectSpec, type Scaling, type Spell } from "shared";

export type ValueKind = "damage" | "heal" | "tempHp";

export interface DamageLine {
  /** Dice as the player reads them ("3d6", "2d8 + 1d6", "5"). */
  dice: string;
  min: number;
  max: number;
  /** Midpoint of min and max. */
  avg: number;
  /** What the number is: harm, Hit Points restored, or a Temporary Hit Point buffer. */
  kind: ValueKind;
  /** One for most spells; every option for a pick-at-cast spell (Chromatic Orb). */
  types: string[];
  /** Context for the roll ("Dex save", "each turn"). */
  note?: string;
  /** Not part of one cast's hit on its target (a later tick, a gated target, someone else) — kept out of the total. */
  extra?: boolean;
  /** The caster's spellcasting modifier is added on top (not in min/max). */
  plusMod?: boolean;
}

const HOOK_NOTES: Record<string, string> = {
  recurringDamage: "each turn",
  onHitBonusDamage: "on each hit",
  movementDamage: "if it moves",
  retaliateDamage: "when you're hit",
  weaponAttackOverride: "weapon die",
};

/** Lowest and highest total of a dice string ("2d8+3d6", "1d1+4", "0d1+0"); unreadable terms count 0. */
export function diceRange(dice: string): [number, number] {
  return dice.replace(/\s/g, "").split(/(?=[+-])/).reduce<[number, number]>(([lo, hi], term) => {
    const m = /^([+-]?)(\d*)d(\d+)$/.exec(term);
    if (!m) { const k = Number(term) || 0; return [lo + k, hi + k]; }
    const n = Number(m[2] || 1), faces = Number(m[3]);
    return m[1] === "-" ? [lo - n * faces, hi - n] : [lo + n, hi + n * faces];
  }, [0, 0]);
}

/** "2d8+1d1+4" → "2d8 + 5"; flat-only formulas collapse to the number. */
function prettyDice(dice: string, min: number, max: number): string {
  if (min === max) return String(min);
  const terms = dice.replace(/\s/g, "").split(/(?=[+-])/);
  const rolled = terms.filter(t => /d/.test(t) && !/^[+-]?\d*d1$/.test(t)).map(t => t.replace(/^\+/, ""));
  const flat = min - rolled.reduce((n, t) => n + diceRange(t)[0], 0);
  return [...rolled, ...(flat ? [String(flat)] : [])].join(" + ").replace("+ -", "- ");
}

/** The level a spell is read at: a cantrip's is the caster's level, a leveled spell's is the slot it's cast with. */
interface Ctx { caster: number; slot: number }

function line(scaling: Scaling, types: string[], ctx: Ctx, note?: string, extra = !!note, times = 1, kind: ValueKind = "damage"): DamageLine | undefined {
  // Modifier left out.
  const dice = resolveSpellDamageDice(scaling, ctx.caster, ctx.slot, 0);
  if (!dice) return undefined;
  const [lo, hi] = diceRange(dice);
  const plusMod = scaling.mode === "ability-mod" || scaling.mode === "cantrip-plus-ability-mod";
  const each = plusMod && hi === 0 ? "" : prettyDice(dice, lo, hi); // modifier alone: no dice to show yet
  return {
    dice: times > 1 ? `${times} × ${/ /.test(each) ? `(${each})` : each}` : each,
    min: lo * times, max: hi * times, avg: (lo + hi) * times / 2, kind, types,
    ...(note ? { note } : {}), ...(extra ? { extra } : {}), ...(plusMod ? { plusMod } : {}),
  };
}

/** Every number a spell rolls — damage, healing and temporary Hit Points — from its combat data: the cast's own effects plus what its hooks deal or grant later. */
export function spellDamageLines(spell: Spell, level = baseLevel(spell)): DamageLine[] {
  const c = spell.combat;
  if (!c) return [];
  const ctx: Ctx = spell.level === 0 ? { caster: level, slot: 1 } : { caster: 1, slot: level };
  const valued = (effects: EffectSpec[] | undefined) => (effects ?? []).filter(e => (e.type === "damage" || e.type === "heal" || e.type === "tempHp") && e.scaling);
  const kindOf = (e: EffectSpec): ValueKind => (e.type === "heal" || e.type === "tempHp" ? e.type : "damage");
  const types = (e: EffectSpec) => e.type !== "damage" ? [] : e.damageTypeOptions?.length ? e.damageTypeOptions : [e.damageType ?? "Untyped"];
  // Darts and beams (Magic Missile, Eldritch Blast): every pick is its own hit, and they can all go to one target.
  const picks = c.autoHit || c.resolution === "attack" ? spellTargetCount(spell, ctx.slot, ctx.caster).max : 1;
  const hits = valued(c.onHit).map(e =>
    line(e.scaling!, types(e), ctx, e.appliesIf?.creatureType ? `vs ${e.appliesIf.creatureType.join(" or ")}` : undefined, undefined, kindOf(e) === "damage" ? picks : 1, kindOf(e)));
  // An attack spell's onSave is a burst the struck target is caught in too (Ice Knife) — part of the total.
  const saves = valued(c.onSave).map(e =>
    line(e.scaling!, types(e), ctx, `${c.save ? c.save.ability[0]!.toUpperCase() + c.save.ability.slice(1) : ""} save${c.splashRadiusFt ? `, ${c.splashRadiusFt} ft burst` : ""}`.trim(), false, 1, kindOf(e)));
  const splash = valued(c.splashOnHit).map(e => line(e.scaling!, types(e), ctx, "to one creature nearby", undefined, 1, kindOf(e)));
  const hooks = (c.hooks ?? []).filter(h => h.scaling && h.damageType && h.type !== "damageResistance").map(h =>
    line(h.scaling!, [h.damageType!], ctx, HOOK_NOTES[h.type]));
  // Temporary Hit Points a hook grants on its own (Heroism's each turn).
  const hookTemp = (c.hooks ?? []).filter(h => h.tempHpScaling).map(h => line(h.tempHpScaling!, [], ctx, HOOK_NOTES[h.type], undefined, 1, "tempHp"));
  return [...hits, ...saves, ...splash, ...hooks, ...hookTemp].filter((l): l is DamageLine => !!l);
}

/** Where a spell starts: character level 1 for a cantrip, its own slot for a leveled spell. */
export const baseLevel = (spell: Spell): number => (spell.level === 0 ? 1 : spell.level);

/** The levels above the base at which the spell's damage changes — character levels for a cantrip (5, 11, 17), slot levels for a leveled spell. */
export function spellDamageTiers(spell: Spell): number[] {
  const c = spell.combat;
  if (!c) return [];
  const base = baseLevel(spell);
  const candidates = new Set<number>();
  const scalings = [...(c.onHit ?? []), ...(c.onSave ?? []), ...(c.splashOnHit ?? []), ...(c.hooks ?? [])].flatMap(e => [e.scaling, "tempHpScaling" in e ? e.tempHpScaling : undefined].filter((x): x is Scaling => !!x));
  for (const sc of scalings) for (const t of sc.tiers) candidates.add(t.atLevel);
  if (c.targetsScaleWithCantripLevel) [5, 11, 17].forEach(l => candidates.add(l));
  if (c.targetsScaleWithSlot) for (let l = base + 1; l <= 9; l++) candidates.add(l);
  // Keep only the levels that move a number.
  const sig = (lv: number) => JSON.stringify(spellDamageLines(spell, lv).map(l => [l.dice, l.min, l.max]));
  let last = sig(base);
  return [...candidates].filter(l => l > base).sort((a, b) => a - b).filter(l => {
    const now = sig(l);
    if (now === last) return false;
    last = now;
    return true;
  });
}
