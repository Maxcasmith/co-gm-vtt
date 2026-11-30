// A magic item design as it arrives from a client (the builder): rebuilt field by field from what's allowed, never trusted
// as sent — dice strings, damage types, conditions, sizes and counts within bounds. Null when nothing usable is left.
import type { AbilityKey } from "../types/character.ts";
import { DAMAGE_TYPES } from "../types/combat.ts";
import { ITEM_NAME_MAX } from "../types/items.ts";
import { ITEM_AREAS, ITEM_CONDITIONS, ITEM_TRIGGERS, POTION_DURATIONS, POTION_MOVES, WONDROUS_FORMS, partAllowed, type ItemBase, type ItemDesign, type ItemEffect, type ItemPart } from "../types/magicItems.ts";
import { ITEM_DCS } from "./magicItemPoints.ts";

export const MAX_PARTS = 12;
export const NARRATIVE_MAX = 300;
const ABILITIES: AbilityKey[] = ["str", "dex", "con", "int", "wis", "cha"];
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown, max = 60) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v: unknown, lo: number, hi: number, dflt: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : dflt);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find(x => x === v);
/** "2d6", "1d4+2", "1d3", "3" — at most 10 dice (d2 to d20), plus up to 20. */
const dice = (v: unknown): string | undefined => {
  const m = typeof v === "string" ? /^(\d{1,2})d(2|3|4|6|8|10|12|20)(?:\+(\d{1,2}))?$|^(\d{1,2})$/.exec(v.replace(/\s/g, "")) : null;
  if (!m) return undefined;
  if (m[4]) return String(Math.min(20, Number(m[4])));
  return `${Math.max(1, Math.min(10, Number(m[1])))}d${m[2]}${m[3] ? `+${Math.min(20, Number(m[3]))}` : ""}`;
};
const damageType = (v: unknown) => DAMAGE_TYPES.find(t => t === v);

function readBase(v: unknown): ItemBase | null {
  const b = obj(v);
  const tag = oneOf(["offensive", "defensive"] as const, b.tag);
  if (b.kind === "rune") return tag ? { kind: "rune", tag } : null;
  if (b.kind === "potion") return { kind: "potion" };
  const form = oneOf(Object.keys(WONDROUS_FORMS) as (keyof typeof WONDROUS_FORMS)[], b.form);
  return b.kind === "wondrous" && form ? { kind: "wondrous", form } : null;
}

export function readEffect(v: unknown): ItemEffect | null {
  const e = obj(v);
  const target = oneOf(["self", "touch", "ranged", "area"] as const, e.target);
  if (!target) return null;
  const a = obj(e.area);
  const shape = oneOf(ITEM_AREAS, a.shape);
  const dmg = obj(e.damage);
  const dDice = dice(dmg.dice), dType = damageType(dmg.type);
  const condition = oneOf(ITEM_CONDITIONS, e.condition);
  const save = oneOf(ABILITIES, e.save);
  const heal = dice(e.heal), tempHp = dice(e.tempHp);
  const out: ItemEffect = {
    target,
    ...(target === "ranged" || (target === "area" && e.rangeFt) ? { rangeFt: int(e.rangeFt, 5, 120, 30) } : {}),
    ...(target === "area" ? { area: { shape: shape ?? "sphere", sizeFt: int(a.sizeFt, 5, 60, 15) } } : {}),
    ...(save ? { save } : {}),
    ...(dDice && dType ? { damage: { dice: dDice, type: dType } } : {}),
    ...(condition ? { condition, rounds: int(e.rounds, 1, 100, 1), ...(e.repeatSave && save ? { repeatSave: true } : {}) } : {}),
    ...(heal ? { heal } : {}),
    ...(tempHp ? { tempHp } : {}),
    ...(e.stabilize ? { stabilize: true } : {}),
  };
  return out.damage || out.condition || out.heal || out.tempHp || out.stabilize ? out : null;
}

export function readPart(v: unknown): ItemPart | null {
  const p = obj(v);
  switch (p.kind) {
    case "bonus": { const to = oneOf(["attack", "ac", "saves"] as const, p.to); return to ? { kind: "bonus", to, amount: int(p.amount, 1, 3, 1) as 1 | 2 | 3 } : null; }
    case "resistance": { const t = p.damageType === "All" ? "All" : damageType(p.damageType); return t ? { kind: "resistance", damageType: t } : null; }
    case "immunity": { const c = oneOf(ITEM_CONDITIONS, p.condition); return c ? { kind: "immunity", condition: c } : null; }
    case "speed": return { kind: "speed", ft: int(p.ft, 5, 30, 10) };
    case "light": return { kind: "light", ft: int(p.ft, 5, 60, 20) };
    case "onHit": case "retaliate": case "ward": { const d = dice(p.dice), t = damageType(p.damageType); return d && t ? { kind: p.kind, dice: d, damageType: t } : null; }
    case "trigger": { const when = oneOf(ITEM_TRIGGERS, p.when), effect = readEffect(p.effect); return when && effect ? { kind: "trigger", when, effect } : null; }
    case "power": {
      const effect = readEffect(p.effect);
      return effect ? { kind: "power", name: str(p.name) || "Power", action: p.action === "bonusAction" ? "bonusAction" : "action", cost: int(p.cost, 1, 10, 1), effect } : null;
    }
    case "castSpell": { const spell = str(p.spell); return spell ? { kind: "castSpell", spell, level: int(p.level, 0, 9, 1), cost: int(p.cost, 1, 10, 1) } : null; }
    case "container": return { kind: "container", lb: int(p.lb, 50, 1000, 500) };
    case "narrative": { const text = str(p.text, NARRATIVE_MAX); return text ? { kind: "narrative", text, tier: int(p.tier, 1, 3, 1) as 1 | 2 | 3 } : null; }
    case "drink": {
      // Its condition lasts the potion's duration, not rounds of its own.
      const effect = readEffect({ ...obj(p.effect), target: "self" });
      if (!effect) return null;
      const { rounds: _r, repeatSave: _s, ...rest } = effect;
      return { kind: "drink", effect: rest };
    }
    case "cure": {
      const conditions = (Array.isArray(p.conditions) ? p.conditions : []).map(c => oneOf(ITEM_CONDITIONS, c)).filter((c): c is NonNullable<typeof c> => !!c);
      return conditions.length ? { kind: "cure", conditions: [...new Set(conditions)] } : null;
    }
    case "rollBonus": { const die = oneOf(["4", "6", "8"] as const, String(p.die)); return die ? { kind: "rollBonus", die: Number(die) as 4 | 6 | 8 } : null; }
    case "advantage": { const ability = oneOf(ABILITIES, p.ability); return ability ? { kind: "advantage", ability } : null; }
    case "acFloor": return { kind: "acFloor", ac: int(p.ac, 12, 20, 16) };
    case "initiative": return { kind: "initiative", amount: int(p.amount, 1, 10, 5) };
    case "invisible": return { kind: "invisible" };
    case "movement": { const mode = oneOf(POTION_MOVES, p.mode); return mode ? { kind: "movement", mode } : null; }
    case "darkvision": return { kind: "darkvision", ft: int(p.ft, 30, 120, 60) };
    case "waterBreathing": return { kind: "waterBreathing" };
    case "tongues": return { kind: "tongues" };
    case "abilityScore": { const ability = oneOf(ABILITIES, p.ability); return ability ? { kind: "abilityScore", ability, score: int(p.score, 19, 30, 21) } : null; }
    case "attunement": return { kind: "attunement" };
    case "requires": { const proficiency = str(p.proficiency), className = str(p.className); return proficiency || className ? { kind: "requires", ...(proficiency ? { proficiency } : {}), ...(className ? { className } : {}) } : null; }
    default: return null;
  }
}

/** A client's design, clean — or null. Only parts its base allows (partAllowed); attunement at most once; at most MAX_PARTS parts. */
export function readDesign(v: unknown): ItemDesign | null {
  const d = obj(v);
  const base = readBase(d.base);
  const name = str(d.name, ITEM_NAME_MAX);
  if (!base || !name) return null;
  const parts = (Array.isArray(d.parts) ? d.parts : []).map(readPart)
    .filter((p): p is ItemPart => !!p && partAllowed(base, p) && (base.kind === "potion" || p.kind !== "resistance" || p.damageType !== "All"))
    .filter((p, i, all) => p.kind !== "attunement" || all.findIndex(x => x.kind === "attunement") === i).slice(0, MAX_PARTS);
  const c = obj(d.charges);
  const recharge = oneOf(["dawn", "short", "long"] as const, c.recharge);
  const chargeDice = dice(c.dice);
  // A potion has no charges; everything else no duration.
  const duration = base.kind === "potion" ? oneOf(POTION_DURATIONS, d.duration) : undefined;
  return {
    name, base, parts,
    ...(duration ? { duration } : {}),
    ...(base.kind !== "potion" && c.max ? { charges: { max: int(c.max, 1, 20, 3), recharge: recharge ?? "dawn", ...(chargeDice ? { dice: chargeDice } : {}) } } : {}),
    ...(ITEM_DCS.includes(Number(d.dc) as 13) ? { dc: Number(d.dc) } : {}),
    ...(str(d.description, NARRATIVE_MAX) ? { description: str(d.description, NARRATIVE_MAX) } : {}),
  };
}
