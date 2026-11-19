// ── Spell components (V/S/M) — 2024 PHB casting gate ─────────────────────────
// Parsed off Spell.components (the CSV's "V, S, M (...)" string). A Material component with a
// cost or that the spell consumes is hard-required; any other can be replaced by a spellcasting
// focus (any class may use any focus — see itemCatalog.ts). Level 1 only for now: SPELL_MATERIALS
// has no entries past level 1, so higher spells' M passes by default.

import type { Character } from "./character.ts";
import type { Spell } from "./spells.ts";
import { hasFeature } from "../rules/features.ts";
import { SpellMaterial, flattenInventory, isContainer, type Item } from "./items.ts";
import { ComponentPouch } from "./itemCatalog.ts";

export interface SpellComponents {
  v: boolean;
  s: boolean;
  m: { text: string; cost?: number; consumed: boolean } | null;
}

export function parseComponents(components: string): SpellComponents {
  const mStart = components.indexOf("M (");
  const head = mStart === -1 ? components : components.slice(0, mStart);
  const tags = head.split(",").map(t => t.trim());
  if (mStart === -1) return { v: tags.includes("V"), s: tags.includes("S"), m: null };
  const text = components.slice(mStart + 3, components.lastIndexOf(")"));
  const cost = text.match(/(\d[\d,]*)\+?\s*gp/i)?.[1];
  return {
    v: tags.includes("V"),
    s: tags.includes("S"),
    m: { text, consumed: /\bconsumes\b/i.test(text), ...(cost ? { cost: Number(cost.replace(/,/g, "")) } : {}) },
  };
}

const mat = (name: string, description: string, props: { cost?: number; consumed?: boolean; weight?: number; spellcastingFocus?: boolean } = {}) =>
  new SpellMaterial({ id: `material-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, description, quantity: 1, weight: 0, ...props });

/** Spell name → its Material component as an item. Keyed by spell; one entry per level-1 spell with an M component. */
export const SPELL_MATERIALS: Record<string, SpellMaterial> = {
  // Abjuration
  "Alarm": mat("Bell and Silver Wire", "Alarm's material component."),
  "Armor of Agathys": mat("Shard of Blue Glass", "Armor of Agathys's material component."),
  "Ceremony": mat("Powdered Silver", "25 GP of powdered silver. Consumed by Ceremony.", { cost: 25, consumed: true }),
  "Mage Armor": mat("Cured Leather", "Mage Armor's material component."),
  "Protection from Evil and Good": mat("Holy Water", "A flask of Holy Water. Consumed by Protection from Evil and Good.", { cost: 25, consumed: true, weight: 1 }),
  "Sanctuary": mat("Mirror Shard", "A shard of glass from a mirror. Sanctuary's material component."),
  "Shield of Faith": mat("Prayer Scroll", "Shield of Faith's material component."),
  "Snare": mat("Rope", "25 feet of rope. Consumed by Snare.", { consumed: true, weight: 2.5 }),
  "Wardaway": mat("Miniature Clay Hand", "Wardaway's material component."),
  // Conjuration
  "Find Familiar": mat("Incense", "Burning incense worth 10+ GP. Consumed by Find Familiar.", { cost: 10, consumed: true }),
  "Goodberry": mat("Sprig of Mistletoe", "Goodberry's material component."),
  "Grease": mat("Pork Rind", "A bit of pork rind or butter. Grease's material component."),
  "Ice Knife": mat("Piece of Ice", "A drop of water or a piece of ice. Ice Knife's material component."),
  "Tenser's Floating Disk": mat("Drop of Mercury", "Tenser's Floating Disk's material component."),
  "Unseen Servant": mat("String and Wood", "A bit of string and of wood. Unseen Servant's material component."),
  // Divination
  "Beast Bond": mat("Fur Wrapped in Cloth", "Beast Bond's material component."),
  "Comprehend Languages": mat("Soot and Salt", "A pinch of soot and salt. Comprehend Languages's material component."),
  "Detect Poison and Disease": mat("Yew Leaf", "Detect Poison and Disease's material component."),
  "Identify": mat("Pearl", "A pearl worth 100+ GP. Identify's material component (not consumed).", { cost: 100 }),
  // Enchantment
  "Animal Friendship": mat("Morsel of Food", "Animal Friendship's material component."),
  "Bane": mat("Drop of Blood", "Bane's material component."),
  // Same name/cost as the HolySymbol focus, so a bought one satisfies Bless too.
  "Bless": mat("Holy Symbol", "A Holy Symbol worth 5+ GP — Bless's material component, and a spellcasting focus.", { cost: 5, weight: 1, spellcastingFocus: true }),
  "Hex": mat("Petrified Eye of a Newt", "Hex's material component."),
  "Sleep": mat("Pinch of Sand", "A pinch of sand or rose petals. Sleep's material component."),
  "Tasha's Hideous Laughter": mat("Tart and Feather", "Tasha's Hideous Laughter's material component."),
  // Evocation
  // Named "Diamond" so Revivify's 300 GP Diamond also satisfies it; Revivify's own check requires cost ≥ 300, so this one can't go the other way.
  "Chromatic Orb": mat("Diamond", "A diamond worth 50+ GP. Chromatic Orb's material component (not consumed).", { cost: 50 }),
  "Tasha's Caustic Brew": mat("Rotten Food", "Tasha's Caustic Brew's material component."),
  "Witch Bolt": mat("Lightning-Struck Twig", "A twig struck by lightning. Witch Bolt's material component."),
  // Illusion
  "Color Spray": mat("Colorful Sand", "A pinch of colorful sand. Color Spray's material component."),
  "Illusory Script": mat("Ink", "Ink worth 10+ GP. Consumed by Illusory Script.", { cost: 10, consumed: true }),
  "Silent Image": mat("Bit of Fleece", "Silent Image's material component."),
  // Necromancy
  "False Life": mat("Drop of Alcohol", "False Life's material component."),
  // Transmutation
  "Create or Destroy Water": mat("Water and Sand", "A mix of water and sand. Create or Destroy Water's material component."),
  "Feather Fall": mat("Small Feather", "A small feather or piece of down. Feather Fall's material component."),
  "Jump": mat("Grasshopper's Hind Leg", "Jump's material component."),
  "Longstrider": mat("Pinch of Dirt", "Longstrider's material component."),
};

/** RAW hard requirement: a focus can't stand in for a material that has a cost or is consumed. */
export function materialIsHardRequired(m: SpellMaterial): boolean {
  return m.consumed || (m.cost ?? 0) > 0;
}

/** Name match plus the "worth N+ GP" floor. An item with no cost set (DM/AI-given) is trusted to be worth enough — same leniency Revivify's Diamond check has. */
function satisfies(item: Item, m: SpellMaterial): boolean {
  return item.quantity > 0 && item.name.toLowerCase() === m.name.toLowerCase() && (item.cost ?? m.cost ?? 0) >= (m.cost ?? 0);
}

type CasterView = Pick<Character, "inventory" | "equipment" | "conditions"> & Partial<Pick<Character, "spellSources" | "wildShape">>;

/** Spell sources that cast with no Material component (Druid 2 Wild Companion's Find Familiar). */
const MATERIAL_FREE_SOURCES = new Set(["Wild Companion"]);
export function freeOfMaterial(char: Partial<Pick<Character, "spellSources" | "divineIntervention" | "class" | "level" | "classes">>, spellName: string): boolean {
  return MATERIAL_FREE_SOURCES.has(char.spellSources?.[spellName] ?? "") || char.divineIntervention === spellName // Divine Intervention: no Material components
    || (spellName === "Summon Dragon" && !!char.class && hasFeature(char as Pick<Character, "class" | "level" | "classes">, "Dragon Companion")); // Draconic 18
}

/** Why this caster can't cast the spell right now (V: Silenced, S: no free hand or held focus, M: material/focus missing), or null if they can. */
export function spellComponentBlocker(char: CasterView, spell: Pick<Spell, "name" | "components">): string | null {
  const { v, s, m } = parseComponents(spell.components);
  const mute = char.conditions?.find(c => c.name === "Silenced" || c.name === "Incapacitated"); // 2024 Incapacitated: "you can't speak"
  if (v && mute) return `${spell.name} has a Verbal component — you can't speak while ${mute.name}.`;
  // In Wild Shape (Druid 18 Beast Spells — castingBlocker refuses anyone else): no hands needed, only a Material with a cost
  // or one the spell consumes is out of reach.
  if (char.wildShape) {
    const costly = m && !freeOfMaterial(char, spell.name) && SPELL_MATERIALS[spell.name];
    return costly && materialIsHardRequired(costly) ? `${spell.name} needs ${costly.name} — it can't be cast in Wild Shape.` : null;
  }

  if (s) {
    const held = [char.equipment?.mainHand, char.equipment?.offHand];
    const freeHand = held.some(id => !id);
    const holdsFocus = held.some(id => id && char.inventory?.find(i => i.id === id)?.spellcastingFocus);
    if (!freeHand && !holdsFocus) return `${spell.name} has a Somatic component — you need a free hand or a held spellcasting focus.`;
  }

  const material = m && !freeOfMaterial(char, spell.name) && SPELL_MATERIALS[spell.name];
  if (!material) return null;
  const inventory = flattenInventory(char.inventory ?? []);
  if (inventory.some(i => satisfies(i, material))) return null;
  const worth = material.cost ? ` worth ${material.cost}+ GP` : "";
  if (materialIsHardRequired(material)) {
    return `${spell.name} needs ${material.name}${worth}${material.consumed ? ", which the spell consumes" : ""} — a spellcasting focus can't replace it.`;
  }
  if (inventory.some(i => i.spellcastingFocus)) return null;
  return `${spell.name} needs ${material.name} or a spellcasting focus (arcane focus, holy symbol, druidic focus, instrument, or component pouch).`;
}

/** The inventory after burning one unit of the spell's consumed material (searched inside containers too). Unchanged if nothing's consumed. Call after spellComponentBlocker passes. */
export function consumeSpellMaterial(inventory: Item[], spellName: string): Item[] {
  const material = SPELL_MATERIALS[spellName];
  if (!material?.consumed) return inventory;
  let done = false;
  const burn = (items: Item[]): Item[] =>
    items.flatMap(i => {
      if (done) return [i];
      if (satisfies(i, material)) {
        done = true;
        return i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : [];
      }
      return isContainer(i) ? [{ ...i, contents: burn(i.contents) }] : [i];
    });
  return burn(inventory);
}

/**
 * One-time Component Pouch for anyone with spells, holding one use of every material
 * `spellNames` need. The pouch isn't sold; it only comes from here. Reuses a pouch a
 * pre-existing character already bought. No-op once `componentPouchGranted` is set, so a sold/dropped pouch
 * never comes back. Called with the picked spells at character creation, and with none as a
 * read-time repair for characters made before pouches existed.
 */
export function grantComponentPouch<C extends Pick<Character, "inventory" | "spells" | "componentPouchGranted">>(char: C, spellNames: string[]): C {
  if (char.componentPouchGranted || !char.spells?.length) return char;
  const materials = [...new Set(spellNames)]
    .map(name => SPELL_MATERIALS[name])
    .filter((m): m is SpellMaterial => !!m);
  const inventory = char.inventory ?? [];
  const bought = inventory.find(i => i.id === ComponentPouch.DEFAULTS.id && isContainer(i));
  const pouch = bought && isContainer(bought) ? bought : { ...new ComponentPouch() };
  const filled = { ...pouch, contents: [...pouch.contents, ...materials.filter(m => !pouch.contents.some(c => c.id === m.id)).map(m => ({ ...m }))] };
  return {
    ...char,
    inventory: bought ? inventory.map(i => (i === bought ? filled : i)) : [...inventory, filled],
    componentPouchGranted: true,
  };
}
