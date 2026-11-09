// A magic item's parts in plain words — the builder's part cards and the item page say the same thing.
import type { ItemDesign, ItemEffect, ItemPart } from "../types/magicItems.ts";

const ABILITY: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function describeEffect(e: ItemEffect, dc?: number): string {
  const who = e.target === "self" ? "you" : e.target === "touch" ? "a creature you touch" : e.target === "ranged" ? `a creature within ${e.rangeFt ?? 30} ft`
    : `each creature in a ${e.area?.sizeFt ?? 15}-ft ${e.area?.shape ?? "sphere"}${e.rangeFt ? ` within ${e.rangeFt} ft` : " around you"}`;
  const self = e.target === "self";
  const save = e.save ? ` make${self ? "" : "s"} a DC ${dc ?? 13} ${ABILITY[e.save]} save` : "";
  const what = [
    e.damage && `take${self || e.save ? "" : "s"} ${e.damage.dice} ${e.damage.type}${e.save ? " (half on a success)" : ""}`,
    e.condition && `${e.save ? "on a failure " : ""}${self ? "are" : "is"} ${e.condition} for ${e.rounds && e.rounds >= 10 ? plural(Math.round(e.rounds / 10), "minute") : plural(e.rounds ?? 1, "round")}${e.repeatSave ? ", saving again at the end of each of its turns" : ""}`,
    e.heal && `regain${self ? "" : "s"} ${e.heal} HP`,
    e.tempHp && `gain${self ? "" : "s"} ${e.tempHp} temporary HP`,
    e.stabilize && `${self ? "are" : "is"} stabilized`,
  ].filter(Boolean).join(", and ");
  return `${who[0]!.toUpperCase()}${who.slice(1)}${save}${what ? `${save ? "; " : " "}${what}` : ""}.`;
}

const TRIGGER: Record<string, string> = { turnStart: "At the start of your turn", onDown: "When you drop to 0 HP", onKill: "When you finish off a creature" };

export function describePart(p: ItemPart, d?: Pick<ItemDesign, "dc">): string {
  switch (p.kind) {
    case "bonus": return `+${p.amount} to ${p.to === "attack" ? "attack and damage rolls" : p.to === "ac" ? "AC" : "every saving throw"}.`;
    case "resistance": return `Resistance to ${p.damageType} damage.`;
    case "immunity": return `Can't be ${p.condition}.`;
    case "speed": return `+${p.ft} ft speed.`;
    case "light": return `Sheds bright light for ${p.ft} ft.`;
    case "onHit": return `Weapon hits deal an extra ${p.dice} ${p.damageType}.`;
    case "ward": return `${p.damageType} damage you take is cut by ${p.dice}.`;
    case "retaliate": return `A creature that hits you in melee takes ${p.dice} ${p.damageType}.`;
    case "trigger": return `${TRIGGER[p.when]}: ${describeEffect(p.effect, d?.dc)}`;
    case "power": return `${p.name} (${p.action === "bonusAction" ? "Bonus Action" : "Action"}, ${plural(p.cost, "charge")}): ${describeEffect(p.effect, d?.dc)}`;
    case "castSpell": return `Casts ${p.spell}${p.level > 1 ? ` at level ${p.level}` : ""} (${plural(p.cost, "charge")}).`;
    case "container": return `Holds ${p.lb} lb inside, and weighs the same however full.`;
    case "narrative": return p.text;
    case "attunement": return "Requires attunement.";
    case "requires": return `Only usable by ${p.className ?? `someone proficient with ${p.proficiency}`}.`;
  }
}

export function describeCharges(d: Pick<ItemDesign, "charges">): string | null {
  const c = d.charges;
  if (!c) return null;
  const back = c.recharge === "dawn" ? `regains ${c.dice ?? "all"} at dawn` : `regains all on a ${c.recharge === "short" ? "Short or Long" : "Long"} Rest`;
  return `${plural(c.max, "charge")}; ${back}.`;
}
