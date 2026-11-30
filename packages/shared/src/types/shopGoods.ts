// What each trade sells and buys (Max, 2026-11-04). A shop's trades come off its place: an equipment shop has any mix of
// smithy / armourer / bowyer (its `**Trades:**` line), every other shop is its own Kind. A shop buys only what its
// trades sell — a smithy won't take a potion. Prices here are RAW gp; the shop's lifestyle moves them (shopValue.ts).
import { CORED_WANDS, Crystal, DruidicFocus, HEALING_POTIONS, HealersKit, HolySymbol, Lockpick, Orb, Rod, SRD_WEAPONS, Staff, Torch, TrapDisarmKit, Arrow, Bolt, SlingBullet, Needle, FirearmBullet } from "./itemCatalog.ts";
import { Armor, Item, Weapon, consumableHealDice, isArmor, isWeapon } from "./items.ts";
import { SRD_ARMOR } from "./armorCatalog.ts";
import { RUNE_KEYS, isRuneItem, runeItem } from "./runes.ts";
import { SPELL_MATERIALS } from "./spellComponents.ts";
import { runecarversTools, toolItem, toolItems } from "./toolCatalog.ts";
import { FOOD_ITEMS, foodItem } from "../rules/food.ts";
import { specialAmmo } from "./ammoHeads.ts";

export const TRADES = ["smithy", "armourer", "bowyer", "apothecary", "herbalist", "mystic", "jeweller", "temple", "shrine", "bookseller", "general-store", "grocer", "bakery", "butcher"] as const;
export type Trade = typeof TRADES[number];
export const isTrade = (kind: string | undefined): kind is Trade => TRADES.includes(kind as Trade);
/** The trades an equipment shop can mix. */
export const EQUIPMENT_TRADES: readonly Trade[] = ["smithy", "armourer", "bowyer"];

/** Who sells each spell material, and for how much when the material has no "worth N+ GP" of its own. A material no
 * one sells (a drop of your own blood, a piece of ice) is left out. Only the materials a party member's spells need
 * are stocked. */
export const MATERIAL_TRADES: Record<string, { trades: Trade[]; price?: number }> = {
  "Pearl": { trades: ["jeweller"] },
  "Diamond": { trades: ["jeweller"] },
  "Powdered Silver": { trades: ["jeweller"] },
  "Shard of Blue Glass": { trades: ["jeweller"], price: 0.5 },
  "Bell and Silver Wire": { trades: ["jeweller"], price: 1 },
  "Holy Water": { trades: ["temple", "shrine"] },
  "Holy Symbol": { trades: ["temple", "shrine"] },
  "Prayer Scroll": { trades: ["temple", "shrine"], price: 0.1 },
  "Incense": { trades: ["temple", "shrine"] },
  "Sprig of Mistletoe": { trades: ["herbalist"], price: 0.01 },
  "Yew Leaf": { trades: ["herbalist"], price: 0.01 },
  "Petrified Eye of a Newt": { trades: ["herbalist"], price: 0.05 },
  "Grasshopper's Hind Leg": { trades: ["herbalist"], price: 0.01 },
  "Pinch of Dirt": { trades: ["herbalist"], price: 0.01 },
  "Pinch of Sand": { trades: ["herbalist"], price: 0.01 },
  "Fur Wrapped in Cloth": { trades: ["herbalist"], price: 0.05 },
  "Drop of Mercury": { trades: ["apothecary"], price: 0.5 },
  "Soot and Salt": { trades: ["apothecary"], price: 0.01 },
  "Drop of Alcohol": { trades: ["apothecary"], price: 0.01 },
  "Water and Sand": { trades: ["apothecary"], price: 0.01 },
  "Colorful Sand": { trades: ["apothecary"], price: 0.05 },
  "Ink": { trades: ["bookseller"] },
  "Lightning-Struck Twig": { trades: ["mystic"], price: 1 },
  "Miniature Clay Hand": { trades: ["mystic"], price: 0.5 },
  "Rope": { trades: ["general-store"], price: 1 },
  "String and Wood": { trades: ["general-store"], price: 0.01 },
  "Bit of Fleece": { trades: ["general-store"], price: 0.01 },
  "Small Feather": { trades: ["general-store"], price: 0.01 },
  "Cured Leather": { trades: ["general-store"], price: 0.1 },
  "Mirror Shard": { trades: ["general-store"], price: 0.05 },
  "Pork Rind": { trades: ["general-store"], price: 0.01 },
  "Morsel of Food": { trades: ["general-store"], price: 0.01 },
  "Tart and Feather": { trades: ["general-store"], price: 0.05 },
  // Level 2's costed materials (a focus can't stand in for them).
  "Gold Dust": { trades: ["jeweller"] },
  "Platinum Rings": { trades: ["jeweller"] },
  "Ruby Dust": { trades: ["jeweller"] },
  "Jade Dust": { trades: ["jeweller"] },
  "Onyx": { trades: ["jeweller"] },
  "Powdered Gemstones": { trades: ["jeweller"] },
  "Gem": { trades: ["jeweller"] },
  "Gilded Acorn": { trades: ["jeweller"] },
  "Divinatory Tokens": { trades: ["mystic"] },
  "Book": { trades: ["bookseller"] },
  // Level 3's.
  "Powdered Diamond": { trades: ["jeweller"] },
  "Diamond Dust": { trades: ["jeweller"] },
  "Jeweled Horn or Glass Eye": { trades: ["jeweller"] },
  "Silver Pin": { trades: ["jeweller"] },
  "Gilded Flower": { trades: ["jeweller"] },
  "Gilded Skull": { trades: ["jeweller"] },
  "Tear-Filled Gem": { trades: ["jeweller"] },
  // Level 4's.
  "Rare Chest and Replica": { trades: ["jeweller"] },
  "Gem-Encased Undead Eyeball": { trades: ["mystic"] },
  "Gilded Playing Card": { trades: ["jeweller"] },
  "Platinum-Inlaid Vial": { trades: ["jeweller"] },
  "Lockbox": { trades: ["jeweller"] },
  "Gold-Inlaid Vial": { trades: ["jeweller"] },
  // Level 5's.
  "Moonstone": { trades: ["jeweller"] },
  "Agate": { trades: ["jeweller"] },
  "Crystal Rod": { trades: ["jeweller"] },
  "Sunburst Pendant": { trades: ["jeweller"] },
  "Holy Incense": { trades: ["temple", "shrine"] },
  "Ruby": { trades: ["jeweller"] },
  "Incense and Ivory Strips": { trades: ["temple", "shrine"] },
  "Jewel": { trades: ["jeweller"] },
  "Rare Oils": { trades: ["apothecary"] },
  "Scrying Focus": { trades: ["mystic"] },
  "Reliquary": { trades: ["temple", "shrine"] },
  "Dragon-Engraved Object": { trades: ["jeweller"] },
  "Rare Inks": { trades: ["bookseller"] },
  // Level 6's.
  "Black Pearl Powder": { trades: ["jeweller"] },
  "Gem-Encrusted Statuette": { trades: ["jeweller"] },
  "Jewel-Encrusted Dagger": { trades: ["jeweller"] },
  "Black Onyx": { trades: ["jeweller"] },
  "Sapphire": { trades: ["jeweller"] },
  "Opal": { trades: ["jeweller"] },
  "Divination Tools": { trades: ["mystic"] },
  "Platinum-Plated Dragon Scale": { trades: ["jeweller"] },
  "Fine Ruby Dust": { trades: ["jeweller"] },
  "Silver Rod": { trades: ["jeweller"] },
  "Gem-Encrusted Bowl": { trades: ["jeweller"] },
  "Soul Vessel": { trades: ["mystic"] },
  "Silver Cage": { trades: ["jeweller"] },
  "Bloody Vial": { trades: ["mystic"] },
  "Outer-Planes Symbol": { trades: ["mystic"] },
  "Mushroom Powder": { trades: ["apothecary"] },
  // Level 7's.
  "Quicksilver, Doll and Crystal Rod": { trades: ["mystic"] },
  "Dragon Statuette": { trades: ["jeweller"] },
  "Pure Ruby Dust": { trades: ["jeweller"] },
  "Miniature Door": { trades: ["jeweller"] },
  "Miniature Sword": { trades: ["jeweller"] },
  "Forked Metal Rod": { trades: ["mystic"] },
  "Statuette of the Caster": { trades: ["jeweller"] },
  "Flawless Diamond": { trades: ["jeweller"] },
  "Gem Dust": { trades: ["jeweller"] },
  "Powdered Ruby": { trades: ["jeweller"] },
  "Fine Powdered Diamond": { trades: ["jeweller"] },
  "Platinum Cord": { trades: ["jeweller"] },
  // Level 8's.
  "Clone Diamond and Vessel": { trades: ["jeweller"] },
  "Holy Reliquary": { trades: ["temple", "shrine"] },
  // Level 9's.
  "Jacinth and Silver Bar": { trades: ["jeweller"] },
  "Gate Diamond": { trades: ["jeweller"] },
  "Statuette of the Target": { trades: ["jeweller"] },
  "Adamantine Piece": { trades: ["jeweller"] },
  "Jade Circlet": { trades: ["jeweller"] },
  "Diamond-Dust Hourglass": { trades: ["jeweller"] },
  "Diamonds": { trades: ["jeweller"] },
};

const isRanged = (w: Weapon) => w.properties.includes("ammunition");
const AMMO = () => [new Arrow(), new Bolt(), new SlingBullet(), new Needle(), new FirearmBullet()];
const weapons = () => Object.values(SRD_WEAPONS).map(w => new Weapon(w));

/** Each trade's own goods (materials aside): fresh catalog items, one pack each. */
const GOODS: Record<Trade, () => Item[]> = {
  smithy: () => weapons().filter(w => !isRanged(w)),
  armourer: () => Object.values(SRD_ARMOR).map(a => new Armor(a)),
  // Special heads sit in the catalog always; a shop stocks them only with Homebrew on (api shops/state.ts).
  bowyer: () => [...weapons().filter(isRanged), ...AMMO(), ...specialAmmo()],
  apothecary: () => HEALING_POTIONS.map(p => ({ ...p })),
  herbalist: () => [new DruidicFocus()],
  mystic: () => [...RUNE_KEYS.map(k => runeItem(k, `rune-${k}`)), runecarversTools(), new Orb(), new Crystal(), new Rod(), new Staff(), new DruidicFocus(), ...CORED_WANDS.map(w => ({ ...w }))],
  jeweller: () => [],
  temple: () => [new HolySymbol()],
  shrine: () => [new HolySymbol()],
  bookseller: () => [toolItem("Calligrapher's Supplies")],
  "general-store": () => [new Torch(), new HealersKit(), new Lockpick(), new TrapDisarmKit(), new Item(foodItem("rations")), ...toolItems()],
  grocer: () => FOOD_ITEMS.map(f => new Item({ ...f })),
  bakery: () => [new Item(foodItem("bread")), new Item(foodItem("meat-pie"))],
  butcher: () => [new Item(foodItem("salted-meat")), new Item(foodItem("smoked-fish"))],
};

/** The spell materials `trades` stock for spells the party knows (`spellNames`), priced. */
function materialGoods(trades: readonly Trade[], spellNames: Iterable<string>): Item[] {
  const out = new Map<string, Item>();
  for (const spell of spellNames) {
    const m = SPELL_MATERIALS[spell];
    const sold = m && MATERIAL_TRADES[m.name];
    // One stock line per material; spells sharing one (Diamond Dust: Nondetection 25, Stoneskin 100) sell it at the dearest's worth.
    if (!m || !sold || !sold.trades.some(t => trades.includes(t)) || (out.get(m.id)?.cost ?? -1) >= (m.cost ?? sold.price ?? 0)) continue;
    out.set(m.id, { ...m, cost: m.cost ?? sold.price });
  }
  return [...out.values()];
}

/** Everything `trades` sell, the party's spell materials included. Ids are the catalog's — one stock line each. */
export function tradeGoods(trades: readonly Trade[], spellNames: Iterable<string>): Item[] {
  const out = new Map<string, Item>();
  for (const item of [...trades.flatMap(t => GOODS[t]()), ...materialGoods(trades, spellNames)]) if (!out.has(item.id)) out.set(item.id, item);
  return [...out.values()];
}

/** Whether a shop of `trades` wants this item at all. Broken runes, keys and letters are worth nothing to anyone. */
export function buysItem(trades: readonly Trade[], item: Item): boolean {
  if (item.runeBroken || item.keyFor || item.document || !(item.cost && item.cost > 0)) return false;
  const has = (t: Trade) => trades.includes(t);
  if (item.type === "spellMaterial") return MATERIAL_TRADES[item.name]?.trades.some(has) ?? false;
  if (isRuneItem(item) || item.scrollSpell) return has("mystic");
  if (item.spellcastingFocus) {
    if (item.name === "Holy Symbol") return has("temple") || has("shrine");
    if (item.name === "Druidic Focus" && has("herbalist")) return true;
    if (has("mystic")) return true;
  }
  if (isWeapon(item)) return has(isRanged(item) ? "bowyer" : "smithy");
  if (item.type === "ammunition") return has("bowyer");
  if (isArmor(item)) return has("armourer");
  if (item.design?.base.kind === "potion") return has("apothecary") || has("herbalist");
  if (consumableHealDice(item)) return has("apothecary");
  // Plain goods (food included): any of its trades that sells one by that name.
  return trades.some(t => GOODS[t]().some(g => g.name === item.name));
}
