// Magic item points (Max, 2026-11-07): every part costs points, the total sets the rarity — and through it the price and
// crafting time (2024 DMG) and the level to craft it (Xanathar's) — up to a cap. Costs are calibrated so the templates
// (official items, built from parts) land at their official rarity: magicItemPoints.selfcheck.ts holds them to it.
import type { Character, Project } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import { Armor, Container, Item as ItemClass, Weapon } from "../types/items.ts";
import type { ItemDesign, ItemEffect, ItemPart } from "../types/magicItems.ts";
import { WONDROUS_FORMS } from "../types/magicItems.ts";
import { SRD_WEAPONS } from "../types/itemCatalog.ts";
import { WEAPON_LEGEND } from "./weaponLegend.ts";
import { ARMOR_LEGEND } from "./armorLegend.ts";
import { SRD_ARMOR } from "../types/armorCatalog.ts";
// classProgression before srd: srd's class tables read it at load.
import "./classProgression.ts";
import { BACKGROUND_SKILLS, toolProficient } from "./srd.ts";

export const RARITIES = ["Common", "Uncommon", "Rare", "Very Rare", "Legendary"] as const;
export type Rarity = (typeof RARITIES)[number];
/** Most points each rarity holds; the last is the cap. */
export const RARITY_POINTS: Record<Rarity, number> = { Common: 2, Uncommon: 6, Rare: 12, "Very Rare": 20, Legendary: 30 };
export const POINT_CAP = RARITY_POINTS.Legendary;
/** 2024 DMG crafting a magic item: gp and days by rarity. */
export const RARITY_CRAFT: Record<Rarity, { gp: number; days: number }> = {
  Common: { gp: 50, days: 5 }, Uncommon: { gp: 200, days: 10 }, Rare: { gp: 2000, days: 50 }, "Very Rare": { gp: 20000, days: 125 }, Legendary: { gp: 100000, days: 250 },
};
/** Xanathar's Guide: the character level to craft each rarity. */
export const RARITY_LEVEL: Record<Rarity, number> = { Common: 1, Uncommon: 3, Rare: 6, "Very Rare": 11, Legendary: 17 };
export const ITEM_DCS = [13, 15, 17, 19] as const;

/** Average of a dice string ("2d6+1") — 0 for anything unreadable. */
export function diceAverage(dice: string): number {
  return dice.replace(/\s/g, "").split(/(?=[+-])/).reduce((n, term) => {
    const m = /^([+-]?)(\d*)d(\d+)$/.exec(term);
    if (m) return n + (m[1] === "-" ? -1 : 1) * Number(m[2] || 1) * (Number(m[3]) + 1) / 2;
    return n + (Number(term) || 0);
  }, 0);
}

const CONDITION_POINTS: Record<string, number> = { Stunned: 5, Paralyzed: 5, Charmed: 3, Incapacitated: 4, Restrained: 2, Frightened: 2, Poisoned: 2, Blinded: 2, Prone: 1, Deafened: 1 };

/** An effect's worth: reach, its damage or healing, what it leaves behind. */
export function effectPoints(e: ItemEffect): number {
  const reach = e.target === "area" ? ((e.area?.sizeFt ?? 0) > 30 ? 3 : (e.area?.sizeFt ?? 0) > 10 ? 2 : 1) : e.target === "ranged" ? 1 : 0;
  const damage = e.damage ? Math.ceil(diceAverage(e.damage.dice) / 3) : 0;
  const lasting = e.condition ? (CONDITION_POINTS[e.condition] ?? 2) + ((e.rounds ?? 1) > 1 ? 1 : 0) - (e.repeatSave ? 1 : 0) : 0;
  const mend = (e.heal ? Math.ceil(diceAverage(e.heal) / 4) : 0) + (e.tempHp ? Math.ceil(diceAverage(e.tempHp) / 5) : 0) + (e.stabilize ? 2 : 0);
  return reach + damage + Math.max(0, lasting) + mend;
}

/** One part's points, on this base. Limits are negative. */
export function partPoints(p: ItemPart, design: Pick<ItemDesign, "base">): number {
  switch (p.kind) {
    case "bonus":
      // Armour's AC sits a rarity up (2024 DMG: Armor +1 is Rare, Shield +1 Uncommon).
      if (p.to === "ac" && design.base.kind === "armor" && design.base.armor !== "Shield") return [0, 7, 13, 21][p.amount]!;
      if (p.to === "attack") return [0, 4, 9, 16][p.amount]!;
      return [0, 3, 8, 14][p.amount]!;
    case "resistance": return 8;
    case "immunity": return 5;
    case "speed": return Math.ceil(p.ft / 10) * 2;
    case "light": return 1;
    case "onHit": return Math.ceil(diceAverage(p.dice)) + 1;
    case "retaliate": return Math.ceil(diceAverage(p.dice));
    case "trigger": return effectPoints(p.effect) + (p.when === "turnStart" ? 2 : 0);
    case "power": return effectPoints(p.effect);
    case "castSpell": return p.level * 2 + (p.level === 0 ? 1 : 0);
    case "container": return Math.ceil(p.lb / 250) * 2;
    case "narrative": return [0, 1, 3, 6][p.tier]!;
    case "attunement": return -1;
    case "requires": return -1;
  }
}

/** The points of a whole design: its parts, its charges (more charges, more uses) and its DC. Never below 0. */
export function designPoints(d: ItemDesign): number {
  const parts = d.parts.reduce((n, p) => n + partPoints(p, d), 0);
  const charges = d.charges ? Math.ceil(d.charges.max / 3) + (d.charges.recharge === "short" ? 1 : 0) : 0;
  const dc = d.parts.some(p => (p.kind === "power" || p.kind === "trigger") && p.effect.save) ? ITEM_DCS.indexOf((d.dc ?? 13) as 13) : 0;
  return Math.max(0, parts + charges + Math.max(0, dc));
}

/** The rarity a total lands in; undefined past the cap. */
export const rarityOf = (points: number): Rarity | undefined => RARITIES.find(r => points <= RARITY_POINTS[r]);

/** The tool that makes this base (a weapon or armour's by its material, a wondrous form's own). */
export function designTool(d: Pick<ItemDesign, "base">): string {
  const b = d.base;
  if (b.kind === "wondrous") return WONDROUS_FORMS[b.form];
  if (b.kind === "armor") return /padded/i.test(b.armor) ? "Weaver's Tools" : /leather|hide/i.test(b.armor) ? "Leatherworker's Tools" : "Smith's Tools";
  const w = SRD_WEAPONS[b.weapon];
  if (!w) return "Smith's Tools";
  if (["Club", "Greatclub", "Quarterstaff"].includes(b.weapon) || w.properties.includes("ammunition")) return "Woodcarver's Tools";
  return ["Sling", "Whip"].includes(b.weapon) ? "Leatherworker's Tools" : "Smith's Tools";
}

export interface DesignCheck { label: string; ok: boolean }
/** Everything crafting this design asks for, each ticked or not — shown up front so nobody wastes their time. */
export function designChecklist(char: Pick<Character, "class" | "background" | "level" | "toolProficiencies" | "inventory" | "skillProficiencies">, d: ItemDesign): { points: number; rarity: Rarity | undefined; checks: DesignCheck[] } {
  const points = designPoints(d);
  const rarity = rarityOf(points);
  const tool = designTool(d);
  const arcana = char.skillProficiencies.includes("Arcana") || (BACKGROUND_SKILLS[char.background] ?? []).includes("Arcana");
  const checks: DesignCheck[] = [
    { label: rarity ? `${rarity} (${points} of ${POINT_CAP} points)` : `Over the ${POINT_CAP}-point cap`, ok: !!rarity },
    { label: "A name", ok: !!d.name.trim() },
    { label: "At least one part", ok: d.parts.some(p => p.kind !== "attunement" && p.kind !== "requires") },
    { label: "Arcana proficiency", ok: arcana },
    { label: `${tool} in your pack`, ok: (char.inventory ?? []).some(i => i.name === tool) },
    { label: `Proficient with ${tool}`, ok: toolProficient(char, tool) },
    ...(rarity ? [{ label: `Level ${RARITY_LEVEL[rarity]} for ${rarity}`, ok: (char.level ?? 1) >= RARITY_LEVEL[rarity] }] : []),
    ...(d.parts.some(p => p.kind === "power" || p.kind === "castSpell") ? [{ label: "Charges for its powers", ok: !!d.charges?.max }] : []),
  ];
  return { points, rarity, checks };
}

/** Why this design can't be crafted by this character, or null — the first unticked check. */
export function designBlocker(char: Parameters<typeof designChecklist>[0], d: ItemDesign): string | null {
  return designChecklist(char, d).checks.find(c => !c.ok)?.label ?? null;
}

/** What the base item itself costs: an SRD weapon's or armour's price; a wondrous form is the magic alone. */
export function basePriceGp(d: Pick<ItemDesign, "base">): number {
  const b = d.base;
  return b.kind === "weapon" ? SRD_WEAPONS[b.weapon]?.cost ?? 0 : b.kind === "armor" ? SRD_ARMOR[b.armor]?.cost ?? 0 : 0;
}

/** Crafting a design (2024 DMG): its rarity's gp and days, plus the base item's price — a Staff of Cure Wounds is 5 gp of
 * staff and 200 of magic — and what the finished item is worth (twice the magic, plus the base). Undefined past the cap. */
export function designCraft(d: ItemDesign): { gp: number; days: number; worth: number } | undefined {
  const rarity = rarityOf(designPoints(d));
  if (!rarity) return undefined;
  const base = basePriceGp(d);
  return { gp: RARITY_CRAFT[rarity].gp + base, days: RARITY_CRAFT[rarity].days, worth: RARITY_CRAFT[rarity].gp * 2 + base };
}

/** The finished item of a design: its base made, named, carrying the design, charges full. */
export function itemFromDesign(d: ItemDesign, id: string): Item {
  const common = { id, name: d.name, description: d.description ?? "", quantity: 1, design: d, ...(d.charges ? { charges: d.charges.max } : {}) };
  const price = rarityOf(designPoints(d));
  const cost = price ? RARITY_CRAFT[price].gp * 2 : 0; // what it's worth: twice its crafting cost (the DMG's price by rarity)
  // A weapon's or armour's +N is its Rank (itemRank.ts): it starts at that Legend milestone.
  const plus = (to: "attack" | "ac") => d.parts.reduce((n, p) => (p.kind === "bonus" && p.to === to ? Math.max(n, p.amount) : n), 0);
  if (d.base.kind === "weapon") {
    const n = plus("attack");
    return new Weapon({ ...SRD_WEAPONS[d.base.weapon]!, ...common, baseWeapon: d.base.weapon, cost: (SRD_WEAPONS[d.base.weapon]?.cost ?? 0) + cost, attackBonus: n, legend: WEAPON_LEGEND.milestones[n] });
  }
  if (d.base.kind === "armor") return new Armor({ ...SRD_ARMOR[d.base.armor]!, ...common, cost: (SRD_ARMOR[d.base.armor]?.cost ?? 0) + cost, legend: ARMOR_LEGEND.milestones[plus("ac")] });
  const lb = d.parts.find(p => p.kind === "container");
  if (lb?.kind === "container") return new Container({ ...common, cost, weight: 15, maxWeight: lb.lb });
  return new ItemClass({ ...common, type: "item", cost, weight: 1 });
}

/** 2024 PHB: three attuned items; the house rule makes it the proficiency bonus. */
export const attunementLimit = (char: Pick<Character, "proficiencyBonus">, rule: "raw" | "proficiency") =>
  rule === "proficiency" ? char.proficiencyBonus ?? 2 : 3;
export const needsAttunement = (item: Pick<Item, "design">) => !!item.design?.parts.some(p => p.kind === "attunement");

/** The craft project making a design (rules/crafting.ts projects): supplies at a Mystic for its rarity's gp, its days of work. */
export function designProject(id: string, d: ItemDesign): Project | null {
  const craft = designCraft(d);
  if (!craft) return null;
  return { id, kind: "craft", label: d.name, hoursDone: 0, hoursNeeded: craft.days * 8, item: itemFromDesign(d, id), trades: ["mystic"], costGp: craft.gp, supplied: false };
}
