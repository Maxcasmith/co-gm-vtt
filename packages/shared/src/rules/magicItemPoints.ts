// Magic item points (Max, 2026-11-07): every part costs points, the total sets the rarity — and through it the price and
// crafting time (2024 DMG) and the level to craft it (Xanathar's) — up to a cap. Costs are calibrated so the templates
// (official items, built from parts) land at their official rarity: magicItemPoints.selfcheck.ts holds them to it.
import type { Character, Project } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import { Consumable, Container, Item as ItemClass } from "../types/items.ts";
import type { ItemDesign, ItemEffect, ItemPart, PotionDuration } from "../types/magicItems.ts";
import { INSTANT_POTION_PARTS, WONDROUS_FORMS } from "../types/magicItems.ts";
import { describePart } from "./magicItemText.ts";
import { RUNECARVERS_TOOLS } from "../types/toolCatalog.ts";
// classProgression before srd: srd's class tables read it at load.
import "./classProgression.ts";
import { hasFeature } from "./features.ts";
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

/** One part's points. Limits are negative. */
export function partPoints(p: ItemPart): number {
  switch (p.kind) {
    case "bonus": return (p.to === "attack" ? [0, 4, 9, 16] : [0, 3, 8, 14])[p.amount]!;
    case "ward": return Math.ceil(diceAverage(p.dice));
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
    // Worn, it's always on (Goggles of Night, Uncommon); a potion's lasts its duration (potionPartPoints).
    case "darkvision": return p.ft > 60 ? 4 : 3;
    default: return potionPartPoints(p);
  }
}

// Potions (Alchemy, Max 2026-11-11): their own costs, since an hour of a power is worth far less than a ring's forever.
// Lasting parts are priced at an hour and moved by the duration; what happens when it's drunk isn't. Calibrated so the
// potion templates land at their official rarity (magicItemPoints.selfcheck.ts).
const POTION_DURATION_POINTS: Record<PotionDuration, number> = { "1min": -2, "10min": -1, "1h": 0, longRest: 2 };
/** Giant Strength: a score of 19 to 30. */
const SCORE_POINTS = [3, 4, 5, 7, 9, 11, 12, 15, 18, 21, 24, 27];

function drinkPoints(e: ItemEffect): number {
  const heal = e.heal ? Math.max(1, Math.ceil((diceAverage(e.heal) - 3) / 3.3)) : 0;
  const temp = e.tempHp ? Math.ceil(diceAverage(e.tempHp) / 5) : 0;
  const damage = e.damage ? Math.ceil(diceAverage(e.damage.dice) / 4) : 0;
  const lasting = e.condition ? (CONDITION_POINTS[e.condition] ?? 2) + 1 : 0;
  return heal + temp + damage + lasting;
}

/** One potion part's points. */
export function potionPartPoints(p: ItemPart): number {
  switch (p.kind) {
    case "drink": return drinkPoints(p.effect);
    case "cure": return p.conditions.reduce((n, c) => n + (CONDITION_POINTS[c] ?? 1), 0);
    case "resistance": return p.damageType === "All" ? 10 : 4;
    case "immunity": return 2;
    case "speed": return Math.ceil(p.ft / 5);
    case "light": return 1;
    case "bonus": return p.amount * 2;
    case "rollBonus": return { 4: 5, 6: 7, 8: 9 }[p.die];
    case "advantage": return 1;
    case "acFloor": return Math.max(1, p.ac - 13);
    case "initiative": return Math.ceil(p.amount / 2);
    case "invisible": return 8;
    case "movement": return p.mode === "fly" ? 13 : 1;
    case "darkvision": return p.ft > 60 ? 3 : 2;
    case "waterBreathing": return 3;
    case "tongues": return 3;
    case "abilityScore": return SCORE_POINTS[Math.max(0, Math.min(11, p.score - 19))]!;
    case "narrative": return [0, 1, 3, 6][p.tier]!;
    default: return 0;
  }
}

/** A part's points as this design prices it: a potion's own costs, else a magic item's. */
export const designPartPoints = (d: Pick<ItemDesign, "base">, p: ItemPart) => d.base.kind === "potion" ? potionPartPoints(p) : partPoints(p);

/** Whether a potion has anything that lasts — its lasting parts, or a condition its drink lays. */
export const potionLasts = (d: Pick<ItemDesign, "parts">) =>
  d.parts.some(p => !INSTANT_POTION_PARTS.includes(p.kind) || (p.kind === "drink" && !!p.effect.condition));

function potionPoints(d: ItemDesign): number {
  const instant = d.parts.filter(p => INSTANT_POTION_PARTS.includes(p.kind)).reduce((n, p) => n + potionPartPoints(p), 0);
  const lasting = d.parts.filter(p => !INSTANT_POTION_PARTS.includes(p.kind)).reduce((n, p) => n + potionPartPoints(p), 0);
  const moved = potionLasts(d) ? Math.max(lasting ? 1 : 0, lasting + POTION_DURATION_POINTS[d.duration ?? "1h"]) : 0;
  const dc = d.parts.some(p => p.kind === "drink" && p.effect.save) ? Math.max(0, ITEM_DCS.indexOf((d.dc ?? 13) as 13)) : 0;
  return Math.max(0, instant + moved + dc);
}

/** The points of a whole design: its parts, its charges (more charges, more uses) and its DC. Never below 0. */
export function designPoints(d: ItemDesign): number {
  if (d.base.kind === "potion") return potionPoints(d);
  const parts = d.parts.reduce((n, p) => n + partPoints(p), 0);
  const charges = d.charges ? Math.ceil(d.charges.max / 3) + (d.charges.recharge === "short" ? 1 : 0) : 0;
  const dc = d.parts.some(p => (p.kind === "power" || p.kind === "trigger") && p.effect.save) ? ITEM_DCS.indexOf((d.dc ?? 13) as 13) : 0;
  return Math.max(0, parts + charges + Math.max(0, dc));
}

/** The rarity a total lands in; undefined past the cap. */
export const rarityOf = (points: number): Rarity | undefined => RARITIES.find(r => points <= RARITY_POINTS[r]);

export const ALCHEMISTS_SUPPLIES = "Alchemist's Supplies";
export const HERBALISM_KIT = "Herbalism Kit";
/** A potion that only heals or cures — what a Herbalism Kit makes too (2024 PHB: Potion of Healing, Antitoxin). */
const herbal = (d: Pick<ItemDesign, "parts">) =>
  d.parts.every(p => p.kind === "cure" || (p.kind === "drink" && !p.effect.damage && !p.effect.condition));

/** Every tool that makes this base, any one will do: a wondrous form's own, Runecarver's Tools for a rune, Alchemist's
 * Supplies for a potion (Max: a Herbalism Kit as well for one that only heals or cures). */
export const designTools = (d: Pick<ItemDesign, "base" | "parts">): string[] =>
  d.base.kind === "wondrous" ? [WONDROUS_FORMS[d.base.form]] : d.base.kind === "rune" ? [RUNECARVERS_TOOLS]
    : herbal(d) ? [ALCHEMISTS_SUPPLIES, HERBALISM_KIT] : [ALCHEMISTS_SUPPLIES];
export const designTool = (d: Pick<ItemDesign, "base" | "parts">): string => designTools(d).join(" or ");

export interface DesignCheck { label: string; ok: boolean }
/** Everything crafting this design asks for, each ticked or not — shown up front so nobody wastes their time. */
export function designChecklist(char: Pick<Character, "class" | "background" | "level" | "toolProficiencies" | "inventory" | "skillProficiencies">, d: ItemDesign): { points: number; rarity: Rarity | undefined; checks: DesignCheck[] } {
  const points = designPoints(d);
  const rarity = rarityOf(points);
  const tools = designTools(d);
  const tool = tools.join(" or ");
  const carried = tools.filter(t => (char.inventory ?? []).some(i => i.name === t));
  const arcana = char.skillProficiencies.includes("Arcana") || (BACKGROUND_SKILLS[char.background] ?? []).includes("Arcana");
  const checks: DesignCheck[] = [
    { label: rarity ? `${rarity} (${points} of ${POINT_CAP} points)` : `Over the ${POINT_CAP}-point cap`, ok: !!rarity },
    { label: "A name", ok: !!d.name.trim() },
    { label: "At least one part", ok: d.parts.some(p => p.kind !== "attunement" && p.kind !== "requires") },
    { label: "Arcana proficiency", ok: arcana },
    { label: `${tool} in your pack`, ok: carried.length > 0 },
    { label: `Proficient with ${carried.join(" or ") || tool}`, ok: (carried.length ? carried : tools).some(t => toolProficient(char, t)) },
    ...(rarity ? [{ label: `Level ${RARITY_LEVEL[rarity]} for ${rarity}`, ok: (char.level ?? 1) >= RARITY_LEVEL[rarity] }] : []),
    ...(d.parts.some(p => p.kind === "power" || p.kind === "castSpell") ? [{ label: "Charges for its powers", ok: !!d.charges?.max }] : []),
  ];
  return { points, rarity, checks };
}

/** Why this design can't be crafted by this character, or null — the first unticked check. */
export function designBlocker(char: Parameters<typeof designChecklist>[0], d: ItemDesign): string | null {
  return designChecklist(char, d).checks.find(c => !c.ok)?.label ?? null;
}

/** Crafting a design (2024 DMG): its rarity's gp and days, and what it's worth — twice that. A potion is a consumable:
 * half the gp (Max), the same days. Undefined past the cap. */
export function designCraft(d: ItemDesign): { gp: number; days: number; worth: number } | undefined {
  const rarity = rarityOf(designPoints(d));
  if (!rarity) return undefined;
  const gp = RARITY_CRAFT[rarity].gp / (d.base.kind === "potion" ? 2 : 1);
  return { gp, days: RARITY_CRAFT[rarity].days, worth: gp * 2 };
}

/** The finished item of a design, charges full: a wondrous item or a loose rune, carrying the design. */
export function itemFromDesign(d: ItemDesign, id: string): Item {
  const common = { id, name: d.name, description: d.description ?? "", quantity: 1, design: d, cost: designCraft(d)?.worth ?? 0, ...(d.charges ? { charges: d.charges.max } : {}) };
  if (d.base.kind === "potion") {
    // 2024 PHB: drinking a potion is a Bonus Action. Its heal is healDice, so the heal path, the tactics scorer and the
    // inventory's give-to-an-ally button read it like any healing potion's.
    const heal = d.parts.find(p => p.kind === "drink" && p.effect.heal);
    return new Consumable({
      ...common, weight: 0.5, actionCost: "bonusAction", effect: d.parts.map(p => describePart(p, d)).join(" "),
      ...(heal?.kind === "drink" ? { healDice: heal.effect.heal } : {}),
    });
  }
  if (d.base.kind === "rune") return new ItemClass({ ...common, type: "item", weight: 0 });
  const lb = d.parts.find(p => p.kind === "container");
  if (lb?.kind === "container") return new Container({ ...common, weight: 15, maxWeight: lb.lb });
  return new ItemClass({ ...common, type: "item", weight: 1 });
}

/** 2024 PHB: three attuned items; the house rule makes it the proficiency bonus. Thief 13 Use Magic Device: four, at least. */
export const attunementLimit = (char: Pick<Character, "proficiencyBonus"> & Partial<Pick<Character, "class" | "level" | "classes">>, rule: "raw" | "proficiency") =>
  Math.max(rule === "proficiency" ? char.proficiencyBonus ?? 2 : 3, char.class && hasFeature(char as Pick<Character, "class" | "level" | "classes">, "Use Magic Device") ? 4 : 0);

/** The craft project making a design (rules/crafting.ts projects): supplies at a Mystic for its rarity's gp, its days of work. */
export function designProject(id: string, d: ItemDesign): Project | null {
  const craft = designCraft(d);
  if (!craft) return null;
  const trades: Project["trades"] = d.base.kind === "potion" ? ["apothecary", "herbalist"] : ["mystic"];
  return { id, kind: "craft", label: d.name, hoursDone: 0, hoursNeeded: craft.days * 8, item: itemFromDesign(d, id), trades, costGp: craft.gp, supplied: false };
}
