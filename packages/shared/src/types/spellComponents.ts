// ── Spell components (V/S/M) — 2024 PHB casting gate ─────────────────────────
// Parsed off Spell.components (the CSV's "V, S, M (...)" string). A Material component with a
// cost or that the spell consumes is hard-required; any other can be replaced by a spellcasting
// focus (any class may use any focus — see itemCatalog.ts). Levels 1-9 (SPELL_COMPONENT_MAX_LEVEL): every levelled spell has its entry; cantrips are not checked.

import type { Character } from "./character.ts";
import type { Spell } from "./spells.ts";
import { hasFeature } from "../rules/features.ts";
import { SpellMaterial, flattenInventory, isContainer, type Item } from "./items.ts";
import { ComponentPouch } from "./itemCatalog.ts";
import { purseCp, type CurrencyDenomination } from "./characterTraits.ts";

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

const mat = (name: string, description: string, props: { cost?: number; consumed?: boolean; weight?: number; spellcastingFocus?: boolean; coinCp?: number } = {}) =>
  new SpellMaterial({ id: `material-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, description, quantity: 1, weight: 0, ...props });

/** The highest spell level the V/S/M gate is enforced for (the spell loop's progress); cantrips aren't gated yet. */
export const SPELL_COMPONENT_MAX_LEVEL = 9;

/** Whether the cast paths check this spell's components (levels 1 to SPELL_COMPONENT_MAX_LEVEL). */
export const componentsChecked = (spell: Pick<Spell, "level">) => spell.level >= 1 && spell.level <= SPELL_COMPONENT_MAX_LEVEL;

/** Spell name → its Material component as an item. Keyed by spell; one entry per level 1-9 spell with an M component. */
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

  // ── Level 2 ──
  // Abjuration
  "Aid": mat("Strip of White Cloth", "Aid's material component."),
  "Arcane Lock": mat("Gold Dust", "Gold dust worth 25+ GP. Consumed by Arcane Lock.", { cost: 25, consumed: true }),
  "Pass without Trace": mat("Mistletoe Ashes", "Ashes from burned mistletoe. Pass without Trace's material component."),
  // One item for the pair (50+ GP each): worn by caster and target for the duration, not consumed.
  "Warding Bond": mat("Platinum Rings", "A pair of platinum rings worth 50+ GP each. Warding Bond's material component (not consumed).", { cost: 50 }),
  // Conjuration
  "Flaming Sphere": mat("Ball of Wax", "Flaming Sphere's material component."),
  "Web": mat("Bit of Spiderweb", "Web's material component."),
  // Divination
  "Augury": mat("Divinatory Tokens", "Specially marked sticks, bones or cards worth 25+ GP. Augury's material component (not consumed).", { cost: 25 }),
  "Detect Thoughts": mat("Copper Piece", "1 Copper Piece. Detect Thoughts's material component.", { coinCp: 1 }),
  "Locate Animals or Plants": mat("Bloodhound Fur", "Locate Animals or Plants's material component."),
  "Locate Object": mat("Forked Twig", "Locate Object's material component."),
  "See Invisibility": mat("Pinch of Talc", "See Invisibility's material component."),
  // Enchantment
  "Animal Messenger": mat("Morsel of Food", "Animal Messenger's material component."),
  "Hold Person": mat("Straight Piece of Iron", "Hold Person's material component."),
  "Suggestion": mat("Drop of Honey", "Suggestion's material component."),
  // Evocation
  "Continual Flame": mat("Ruby Dust", "Ruby dust worth 50+ GP. Consumed by Continual Flame.", { cost: 50, consumed: true }),
  "Darkness": mat("Bat Fur and Coal", "Bat fur and a piece of coal. Darkness's material component."),
  "Flame Blade": mat("Sumac Leaf", "Flame Blade's material component."),
  "Gust of Wind": mat("Legume Seed", "Gust of Wind's material component."),
  "Melf's Acid Arrow": mat("Powdered Rhubarb Leaf", "Melf's Acid Arrow's material component."),
  "Moonbeam": mat("Moonseed Leaf", "Moonbeam's material component."),
  "Shatter": mat("Chip of Mica", "Shatter's material component."),
  // Illusion
  "Invisibility": mat("Eyelash in Gum Arabic", "Invisibility's material component."),
  "Magic Mouth": mat("Jade Dust", "Jade dust worth 10+ GP. Consumed by Magic Mouth.", { cost: 10, consumed: true }),
  "Nystul's Magic Aura": mat("Square of Silk", "A small square of silk. Nystul's Magic Aura's material component."),
  "Phantasmal Force": mat("Bit of Fleece", "Phantasmal Force's material component."),
  // Necromancy
  // Paid from the purse (coinCp): 2 Copper Pieces, consumed.
  "Gentle Repose": mat("Copper Pieces", "2 Copper Pieces. Consumed by Gentle Repose.", { consumed: true, coinCp: 2 }),
  // Transmutation
  "Barkskin": mat("Oak Bark", "A handful of oak bark. Barkskin's material component."),
  "Darkvision": mat("Dried Carrot", "Darkvision's material component."),
  "Dragon's Breath": mat("Hot Pepper", "Dragon's Breath's material component."),
  "Enhance Ability": mat("Fur or a Feather", "Enhance Ability's material component."),
  "Enlarge/Reduce": mat("Powdered Iron", "A pinch of powdered iron. Enlarge/Reduce's material component."),
  "Heat Metal": mat("Iron and a Flame", "A piece of iron and a flame. Heat Metal's material component."),
  "Levitate": mat("Metal Spring", "Levitate's material component."),
  "Rope Trick": mat("Segment of Rope", "Rope Trick's material component."),
  "Spider Climb": mat("Bitumen and a Spider", "A drop of bitumen and a spider. Spider Climb's material component."),
  "Spike Growth": mat("Seven Thorns", "Spike Growth's material component."),
  // Level 2, outside the SRD (the catalogue's other books)
  "Aganazzar's Scorcher": mat("Red Dragon's Scale", "Aganazzar's Scorcher's material component."),
  "Borrowed Knowledge": mat("Book", "A book worth 25+ GP. Borrowed Knowledge's material component (not consumed).", { cost: 25 }),
  "Cloud of Daggers": mat("Sliver of Glass", "Cloud of Daggers's material component."),
  "Cordon of Arrows": mat("Arrows or Bolts", "Four or more arrows or bolts. Cordon of Arrows's material component."),
  "Death Armor": mat("Onyx", "An onyx worth 50+ GP. Consumed by Death Armor.", { cost: 50, consumed: true }),
  "Deryan's Helpful Homunculi": mat("Powdered Gemstones", "Powdered gemstones worth 100+ GP. Consumed by Deryan's Helpful Homunculi (Artisan's Tools needed too).", { cost: 100, consumed: true }),
  "Dust Devil": mat("Pinch of Dust", "Dust Devil's material component."),
  "Fortune's Favor": mat("Pearl", "A white pearl worth 100+ GP. Consumed by Fortune's Favor.", { cost: 100, consumed: true }),
  "Homunculus Servant": mat("Gem", "A gem worth 100+ GP. Homunculus Servant's material component (not consumed).", { cost: 100 }),
  "Immovable Object": mat("Gold Dust", "Gold dust worth 25+ GP. Consumed by Immovable Object.", { cost: 25, consumed: true }),
  // The CSV's "M (a coin), R (2 gp...)" parses as a 2 GP coin.
  "Jim's Glowing Coin": mat("Coin", "A coin. Jim's Glowing Coin's material component.", { cost: 2 }),
  "Maximilian's Earthen Grasp": mat("Miniature Clay Hand", "A miniature hand sculpted from clay. Maximilian's Earthen Grasp's material component."),
  "Nathair's Mischief": mat("Apple Pie Crust", "A piece of crust from an apple pie. Nathair's Mischief's material component."),
  "Rime's Binding Ice": mat("Vial of Meltwater", "Rime's Binding Ice's material component."),
  "Snilloc's Snowball Swarm": mat("Piece of Ice", "A piece of ice or a small white rock chip. Snilloc's Snowball Swarm's material component."),
  "Spray of Cards": mat("Deck of Cards", "Spray of Cards's material component."),
  "Summon Beast": mat("Gilded Acorn", "A feather, tuft of fur and fish tail inside a gilded acorn worth 200+ GP. Summon Beast's material component (not consumed).", { cost: 200 }),
  "Warp Sense": mat("Razorvine Leaf", "Warp Sense's material component."),
  "Wither and Bloom": mat("Withered Vine Loop", "A withered vine twisted into a loop. Wither and Bloom's material component."),

  // ── Level 3 ──
  "Animate Dead": mat("Blood, Flesh and Bone Dust", "A drop of blood, a piece of flesh and a pinch of bone dust. Animate Dead's material component."),
  "Antagonize": mat("Rogue Playing Card", "A playing card depicting a rogue. Antagonize's material component."),
  "Catnap": mat("Pinch of Sand", "A pinch of sand. Catnap's material component."),
  "Clairvoyance": mat("Jeweled Horn or Glass Eye", "A focus worth 100+ GP: a jeweled horn for hearing or a glass eye for seeing. Clairvoyance's material component (not consumed).", { cost: 100 }),
  "Conjure Barrage": mat("Weapon to Copy", "A Melee or Ranged weapon worth at least 1 CP. Conjure Barrage's material component."),
  "Conjure Constructs": mat("Brass Cog", "Conjure Constructs's material component."),
  "Erupting Earth": mat("Piece of Obsidian", "Erupting Earth's material component."),
  "Fear": mat("White Feather", "Fear's material component."),
  "Feign Death": mat("Graveyard Dirt", "A pinch of graveyard dirt. Feign Death's material component."),
  "Fireball": mat("Bat Guano and Sulfur", "A ball of bat guano and sulfur. Fireball's material component."),
  "Fly": mat("Feather", "Fly's material component."),
  "Gaseous Form": mat("Bit of Gauze", "Gaseous Form's material component."),
  "Glyph of Warding": mat("Powdered Diamond", "Powdered diamond worth 200+ GP. Consumed by Glyph of Warding.", { cost: 200, consumed: true }),
  "Haste": mat("Licorice Root", "A shaving of licorice root. Haste's material component."),
  "Hunger of Hadar": mat("Pickled Tentacle", "Hunger of Hadar's material component."),
  "Hypnotic Pattern": mat("Pinch of Confetti", "Hypnotic Pattern's material component."),
  "Incite Greed": mat("Gem", "A gem worth 50+ GP. Incite Greed's material component (not consumed).", { cost: 50 }),
  "Laeral's Silver Lance": mat("Silver Pin", "A silver pin worth 250+ GP. Laeral's Silver Lance's material component (not consumed).", { cost: 250 }),
  "Leomund's Tiny Hut": mat("Crystal Bead", "Leomund's Tiny Hut's material component."),
  "Lightning Bolt": mat("Fur and a Crystal Rod", "A bit of fur and a crystal rod. Lightning Bolt's material component."),
  "Magic Circle": mat("Powdered Silver", "Salt and powdered silver worth 100+ GP. Consumed by Magic Circle.", { cost: 100, consumed: true }),
  "Major Image": mat("Bit of Fleece", "Major Image's material component."),
  "Melf's Minute Meteors": mat("Niter and Sulfur Bead", "Niter, sulfur and pine tar formed into a bead. Melf's Minute Meteors's material component."),
  "Nondetection": mat("Diamond Dust", "A pinch of diamond dust worth 25+ GP. Consumed by Nondetection.", { cost: 25, consumed: true }),
  "Revivify": mat("Diamond", "A diamond worth 300+ GP. Consumed by Revivify.", { cost: 300, consumed: true }),
  "Sending": mat("Copper Wire", "Sending's material component."),
  "Sleet Storm": mat("Miniature Umbrella", "Sleet Storm's material component."),
  "Slow": mat("Drop of Molasses", "Slow's material component."),
  "Speak with Dead": mat("Incense", "Burning incense. Speak with Dead's material component."),
  "Spirit Guardians": mat("Prayer Scroll", "Spirit Guardians's material component."),
  "Stinking Cloud": mat("Rotten Egg", "Stinking Cloud's material component."),
  "Summon Fey": mat("Gilded Flower", "A gilded flower worth 300+ GP. Summon Fey's material component (not consumed).", { cost: 300 }),
  "Summon Lesser Demons": mat("Vial of Blood", "A vial of blood from a humanoid killed within the past 24 hours. Summon Lesser Demons's material component."),
  "Summon Shadowspawn": mat("Tear-Filled Gem", "Tears inside a gem worth 300+ GP. Summon Shadowspawn's material component (not consumed).", { cost: 300 }),
  "Summon Undead": mat("Gilded Skull", "A gilded skull worth 300+ GP. Summon Undead's material component (not consumed).", { cost: 300 }),
  "Syluné's Viper": mat("Snake Fang", "Syluné's Viper's material component."),
  "Tidal Wave": mat("Drop of Water", "Tidal Wave's material component."),
  "Tongues": mat("Miniature Ziggurat", "Tongues's material component."),
  "Wall of Sand": mat("Handful of Sand", "Wall of Sand's material component."),
  "Wall of Water": mat("Drop of Water", "Wall of Water's material component."),
  "Water Breathing": mat("Short Reed", "Water Breathing's material component."),
  "Water Walk": mat("Piece of Cork", "Water Walk's material component."),
  "Wind Wall": mat("Fan and a Feather", "Wind Wall's material component."),  // ── Level 4 ──
  "Arcane Eye": mat("Bat Fur", "A bit of bat fur. Arcane Eye's material component."),
  "Banishment": mat("Pentacle", "Banishment's material component."),
  "Confusion": mat("Three Nut Shells", "Confusion's material component."),
  "Control Water": mat("Water and Dust", "A mixture of water and dust. Control Water's material component."),
  "Divination": mat("Incense", "Incense worth 25+ GP. Consumed by Divination.", { cost: 25, consumed: true }),
  "Doomtide": mat("Soot and a Dried Eel", "Doomtide's material component."),
  "Evard's Black Tentacles": mat("Tentacle", "Evard's Black Tentacles's material component."),
  "Fire Shield": mat("Phosphorus or a Firefly", "A bit of phosphorus or a firefly. Fire Shield's material component."),
  "Freedom of Movement": mat("Leather Strap", "Freedom of Movement's material component."),
  "Gate Seal": mat("Broken Portal Key", "A broken portal key. Consumed by Gate Seal.", { consumed: true }),
  "Gravity Sinkhole": mat("Black Marble", "Gravity Sinkhole's material component."),
  "Hallucinatory Terrain": mat("Mushroom", "Hallucinatory Terrain's material component."),
  "Ice Storm": mat("Mitten", "Ice Storm's material component."),
  "Leomund's Secret Chest": mat("Rare Chest and Replica", "A chest of rare materials worth 5,000+ GP and its Tiny replica worth 50+ GP. Leomund's Secret Chest's material component (not consumed).", { cost: 5000 }),
  "Locate Creature": mat("Bloodhound Fur", "Fur from a bloodhound. Locate Creature's material component."),
  "Mordenkainen's Faithful Hound": mat("Silver Whistle", "Mordenkainen's Faithful Hound's material component."),
  "Mordenkainen's Private Sanctum": mat("Sheet of Lead", "A thin sheet of lead. Mordenkainen's Private Sanctum's material component."),
  "Otiluke's Resilient Sphere": mat("Glass Sphere", "Otiluke's Resilient Sphere's material component."),
  "Polymorph": mat("Caterpillar Cocoon", "Polymorph's material component."),
  "Shadow of Moil": mat("Gem-Encased Undead Eyeball", "An undead eyeball encased in a gem worth 150+ GP. Shadow of Moil's material component (not consumed).", { cost: 150 }),
  "Spirit of Death": mat("Gilded Playing Card", "A gilded playing card worth 400+ GP depicting an avatar of death. Spirit of Death's material component (not consumed).", { cost: 400 }),
  "Stone Shape": mat("Soft Clay", "Stone Shape's material component."),
  "Stoneskin": mat("Diamond Dust", "Diamond dust worth 100+ GP. Consumed by Stoneskin.", { cost: 100, consumed: true }),
  "Summon Aberration": mat("Platinum-Inlaid Vial", "A pickled tentacle and an eyeball in a platinum-inlaid vial worth 400+ GP. Summon Aberration's material component (not consumed).", { cost: 400 }),
  "Summon Construct": mat("Lockbox", "A lockbox worth 400+ GP. Summon Construct's material component (not consumed).", { cost: 400 }),
  "Summon Elemental": mat("Gold-Inlaid Vial", "Air, a pebble, ash and water inside a gold-inlaid vial worth 400+ GP. Summon Elemental's material component (not consumed).", { cost: 400 }),
  "Summon Greater Demon": mat("Vial of Blood", "A vial of blood from a humanoid killed within the past 24 hours. Summon Greater Demon's material component."),
  "Vitriolic Sphere": mat("Drop of Bile", "Vitriolic Sphere's material component."),
  "Wall of Fire": mat("Piece of Charcoal", "Wall of Fire's material component."),
  "Watery Sphere": mat("Droplet of Water", "Watery Sphere's material component."),
  // ── Level 5 ──
  "Alustriel's Mooncloak": mat("Moonstone", "A moonstone worth 50+ GP. Alustriel's Mooncloak's material component (not consumed).", { cost: 50 }),
  "Awaken": mat("Agate", "An agate worth 1,000+ GP. Consumed by Awaken.", { cost: 1000, consumed: true }),
  "Bigby's Hand": mat("Eggshell and a Glove", "Bigby's Hand's material component."),
  "Commune": mat("Incense", "Burning incense. Commune's material component."),
  "Cone of Cold": mat("Crystal Cone", "A small crystal or glass cone. Cone of Cold's material component."),
  "Conjure Volley": mat("Weapon to Copy", "A Melee or Ranged weapon worth at least 1 CP. Conjure Volley's material component."),
  "Create Spelljamming Helm": mat("Crystal Rod", "A crystal rod worth 5,000+ GP. Consumed by Create Spelljamming Helm.", { cost: 5000, consumed: true }),
  "Creation": mat("Paintbrush", "Creation's material component."),
  "Dawn": mat("Sunburst Pendant", "A sunburst pendant worth 100+ GP. Dawn's material component (not consumed).", { cost: 100 }),
  "Dispel Evil and Good": mat("Powdered Silver and Iron", "Dispel Evil and Good's material component."),
  "Dream": mat("Handful of Sand", "Dream's material component."),
  "Flame Strike": mat("Pinch of Sulfur", "Flame Strike's material component."),
  "Greater Restoration": mat("Diamond Dust", "Diamond dust worth 100+ GP. Consumed by Greater Restoration.", { cost: 100, consumed: true }),
  "Hallow": mat("Holy Incense", "Incense worth 1,000+ GP. Consumed by Hallow.", { cost: 1000, consumed: true }),
  "Hold Monster": mat("Straight Piece of Iron", "Hold Monster's material component."),
  "Infernal Calling": mat("Ruby", "A ruby worth 999+ GP. Infernal Calling's material component (not consumed).", { cost: 999 }),
  "Insect Plague": mat("Locust", "Insect Plague's material component."),
  "Jallarzi's Storm of Radiance": mat("Pinch of Phosphorus", "Jallarzi's Storm of Radiance's material component."),
  "Legend Lore": mat("Incense and Ivory Strips", "Incense worth 250+ GP and four ivory strips worth 50+ GP each. Consumed by Legend Lore.", { cost: 250, consumed: true }),
  "Maelstrom": mat("Paper Funnel", "Paper or leaf in the shape of a funnel. Maelstrom's material component."),
  "Negative Energy Flood": mat("Broken Bone and Black Silk", "Negative Energy Flood's material component."),
  "Passwall": mat("Sesame Seeds", "A pinch of sesame seeds. Passwall's material component."),
  "Planar Binding": mat("Jewel", "A jewel worth 1,000+ GP. Consumed by Planar Binding.", { cost: 1000, consumed: true }),
  "Raise Dead": mat("Diamond", "A diamond worth 500+ GP. Consumed by Raise Dead.", { cost: 500, consumed: true }),
  "Rary's Telepathic Bond": mat("Two Eggs", "Rary's Telepathic Bond's material component."),
  "Reincarnate": mat("Rare Oils", "Rare oils worth 1,000+ GP. Consumed by Reincarnate.", { cost: 1000, consumed: true }),
  "Scrying": mat("Scrying Focus", "A focus worth 1,000+ GP — a crystal ball, mirror or water-filled font. Scrying's material component (not consumed).", { cost: 1000 }),
  "Songal's Elemental Suffusion": mat("Pearl", "A pearl worth 100+ GP. Songal's Elemental Suffusion's material component (not consumed).", { cost: 100 }),
  "Steel Wind Strike": mat("Melee Weapon", "A Melee weapon worth 1+ SP. Steel Wind Strike's material component."),
  "Summon Celestial": mat("Reliquary", "A reliquary worth 500+ GP. Summon Celestial's material component (not consumed).", { cost: 500 }),
  "Summon Dragon": mat("Dragon-Engraved Object", "An object engraved with a dragon, worth 500+ GP. Summon Dragon's material component (not consumed).", { cost: 500 }),
  "Swift Quiver": mat("Quiver", "A Quiver worth 1+ GP. Swift Quiver's material component (not consumed).", { cost: 1 }),
  "Teleportation Circle": mat("Rare Inks", "Rare inks worth 50+ GP. Consumed by Teleportation Circle.", { cost: 50, consumed: true }),
  "Transmute Rock": mat("Clay and Water", "Transmute Rock's material component."),
  "Wall of Force": mat("Shard of Glass", "Wall of Force's material component."),
  "Wall of Light": mat("Hand Mirror", "Wall of Light's material component."),
  "Wall of Stone": mat("Cube of Granite", "Wall of Stone's material component."),
  "Yolande's Regal Presence": mat("Miniature Tiara", "Yolande's Regal Presence's material component."),
  // ── Level 6 ──
  "Chain Lightning": mat("Three Silver Pins", "Chain Lightning's material component."),
  "Circle of Death": mat("Black Pearl Powder", "The powder of a crushed black pearl worth 500+ GP. Circle of Death's material component (not consumed).", { cost: 500 }),
  "Contingency": mat("Gem-Encrusted Statuette", "A gem-encrusted statuette of the caster worth 1,500+ GP. Contingency's material component (not consumed).", { cost: 1500 }),
  "Create Homunculus": mat("Jewel-Encrusted Dagger", "Clay, ash and mandrake root (consumed) and a jewel-encrusted dagger worth 1,000+ GP. Create Homunculus's material component.", { cost: 1000, consumed: true }),
  "Create Undead": mat("Black Onyx", "A black onyx stone worth 150+ GP for each corpse. Create Undead's material component (not consumed).", { cost: 150 }),
  "Disintegrate": mat("Lodestone and Dust", "Disintegrate's material component."),
  "Drawmij's Instant Summons": mat("Sapphire", "A sapphire worth 1,000+ GP. Drawmij's Instant Summons's material component.", { cost: 1000 }),
  "Druid Grove": mat("Golden-Sickle Mistletoe", "Mistletoe harvested with a golden sickle under a full moon. Consumed by Druid Grove.", { consumed: true }),
  "Elminster's Effulgent Spheres": mat("Opal", "An opal worth 1,000+ GP. Elminster's Effulgent Spheres's material component (not consumed).", { cost: 1000 }),
  "Find the Path": mat("Divination Tools", "A set of divination tools (cards or runes) worth 100+ GP. Find the Path's material component (not consumed).", { cost: 100 }),
  "Fizban's Platinum Shield": mat("Platinum-Plated Dragon Scale", "A platinum-plated dragon scale worth 500+ GP. Fizban's Platinum Shield's material component (not consumed).", { cost: 500 }),
  "Flesh to Stone": mat("Cockatrice Feather", "Flesh to Stone's material component."),
  "Forbiddance": mat("Fine Ruby Dust", "Ruby dust worth 1,000+ GP. Forbiddance's material component (not consumed).", { cost: 1000 }),
  "Globe of Invulnerability": mat("Glass Bead", "Globe of Invulnerability's material component."),
  "Gravity Fissure": mat("Iron Filings", "A fistful of iron filings. Gravity Fissure's material component."),
  "Guards and Wards": mat("Silver Rod", "A silver rod worth 10+ GP. Guards and Wards's material component (not consumed).", { cost: 10 }),
  "Heroes' Feast": mat("Gem-Encrusted Bowl", "A gem-encrusted bowl worth 1,000+ GP. Consumed by Heroes' Feast.", { cost: 1000, consumed: true }),
  "Magic Jar": mat("Soul Vessel", "A gem, crystal or reliquary worth 500+ GP. Magic Jar's material component (not consumed).", { cost: 500 }),
  "Mass Suggestion": mat("Snake's Tongue", "Mass Suggestion's material component."),
  "Move Earth": mat("Miniature Shovel", "Move Earth's material component."),
  "Otiluke's Freezing Sphere": mat("Miniature Crystal Sphere", "Otiluke's Freezing Sphere's material component."),
  "Programmed Illusion": mat("Jade Dust", "Jade dust worth 25+ GP. Programmed Illusion's material component (not consumed).", { cost: 25 }),
  "Soul Cage": mat("Silver Cage", "A tiny silver cage worth 100+ GP. Soul Cage's material component (not consumed).", { cost: 100 }),
  "Summon Fiend": mat("Bloody Vial", "A bloody vial worth 600+ GP. Summon Fiend's material component (not consumed).", { cost: 600 }),
  "Sunbeam": mat("Magnifying Glass", "Sunbeam's material component."),
  "Tasha's Bubbling Cauldron": mat("Gilded Ladle", "A gilded ladle worth 500+ GP. Tasha's Bubbling Cauldron's material component."),
  "Tasha's Otherworldly Guise": mat("Outer-Planes Symbol", "An object engraved with a symbol of the Outer Planes, worth 500+ GP. Tasha's Otherworldly Guise's material component (not consumed).", { cost: 500 }),
  "Tenser's Transformation": mat("Bull Hairs", "A few hairs from a bull. Tenser's Transformation's material component."),
  "True Seeing": mat("Mushroom Powder", "Mushroom powder worth 25+ GP. Consumed by True Seeing.", { cost: 25, consumed: true }),
  "Wall of Ice": mat("Piece of Quartz", "Wall of Ice's material component."),
  "Wall of Thorns": mat("Handful of Thorns", "Wall of Thorns's material component."),
  "Wind Walk": mat("Candle", "Wind Walk's material component."),
  // ── Level 7 ──
  "Create Magen": mat("Quicksilver, Doll and Crystal Rod", "A vial of quicksilver worth 500 GP and a life-sized doll (consumed) and a crystal rod worth 1,500+ GP. Create Magen's material component.", { cost: 500, consumed: true }),
  "Delayed Blast Fireball": mat("Bat Guano and Sulfur", "A ball of bat guano and sulfur. Delayed Blast Fireball's material component."),
  "Draconic Transformation": mat("Dragon Statuette", "A statuette of a dragon worth 500+ GP. Draconic Transformation's material component (not consumed).", { cost: 500 }),
  "Dream of the Blue Veil": mat("Token of the Destination World", "A magic item or willing creature from the destination world. Dream of the Blue Veil's material component."),
  "Forcecage": mat("Pure Ruby Dust", "Ruby dust worth 1,500+ GP. Consumed by Forcecage.", { cost: 1500, consumed: true }),
  "Mordenkainen's Magnificent Mansion": mat("Miniature Door", "A miniature door worth 15+ GP. Mordenkainen's Magnificent Mansion's material component (not consumed).", { cost: 15 }),
  "Mordenkainen's Sword": mat("Miniature Sword", "A miniature sword worth 250+ GP. Mordenkainen's Sword's material component (not consumed).", { cost: 250 }),
  "Plane Shift": mat("Forked Metal Rod", "A forked metal rod worth 250+ GP, attuned to a plane. Plane Shift's material component (not consumed).", { cost: 250 }),
  "Project Image": mat("Statuette of the Caster", "A statuette of the caster worth 5+ GP. Project Image's material component (not consumed).", { cost: 5 }),
  "Regenerate": mat("Prayer Wheel", "Regenerate's material component."),
  "Resurrection": mat("Flawless Diamond", "A diamond worth 1,000+ GP. Consumed by Resurrection.", { cost: 1000, consumed: true }),
  "Reverse Gravity": mat("Lodestone and Iron Filings", "Reverse Gravity's material component."),
  "Sequester": mat("Gem Dust", "Gem dust worth 5,000+ GP. Consumed by Sequester.", { cost: 5000, consumed: true }),
  "Simulacrum": mat("Powdered Ruby", "Powdered ruby worth 1,500+ GP. Consumed by Simulacrum.", { cost: 1500, consumed: true }),
  "Symbol": mat("Fine Powdered Diamond", "Powdered diamond worth 1,000+ GP. Consumed by Symbol.", { cost: 1000, consumed: true }),
  "Temple of the Gods": mat("Holy Symbol", "A holy symbol worth 5+ GP. Temple of the Gods's material component (not consumed).", { cost: 5 }),
  "Tether Essence": mat("Platinum Cord", "A spool of platinum cord worth 250+ GP. Consumed by Tether Essence.", { cost: 250, consumed: true }),
  "Whirlwind": mat("Piece of Straw", "Whirlwind's material component."),
  // ── Level 8 ──
  "Abi-Dalzim's Horrid Wilting": mat("Bit of Sponge", "Abi-Dalzim's Horrid Wilting's material component."),
  "Antimagic Field": mat("Iron Filings", "Antimagic Field's material component."),
  "Antipathy/Sympathy": mat("Vinegar and Honey", "A mix of vinegar and honey. Antipathy/Sympathy's material component."),
  "Befuddlement": mat("Empty Key Ring", "A key ring with no keys. Befuddlement's material component."),
  "Clone": mat("Clone Diamond and Vessel", "A diamond worth 1,000+ GP (consumed) and a sealable vessel worth 2,000+ GP. Clone's material component.", { cost: 1000, consumed: true }),
  "Control Weather": mat("Incense", "Burning incense. Control Weather's material component."),
  "Dark Star": mat("Onyx Shard and Blood", "A shard of onyx and a drop of the caster's blood. Consumed by Dark Star.", { consumed: true }),
  "Earthquake": mat("Fractured Rock", "Earthquake's material component."),
  "Holy Aura": mat("Holy Reliquary", "A reliquary worth 1,000+ GP. Holy Aura's material component (not consumed).", { cost: 1000 }),
  "Maddening Darkness": mat("Pitch and Mercury", "A drop of pitch mixed with a drop of mercury. Maddening Darkness's material component."),
  "Mighty Fortress": mat("Diamond", "A diamond worth 500+ GP. Consumed by Mighty Fortress.", { cost: 500, consumed: true }),
  "Reality Break": mat("Crystal Prism", "Reality Break's material component."),
  "Sunburst": mat("Piece of Sunstone", "Sunburst's material component."),
  "Telepathy": mat("Linked Silver Rings", "A pair of linked silver rings. Telepathy's material component."),
  // ── Level 9 ──
  "Astral Projection": mat("Jacinth and Silver Bar", "For each target, a jacinth worth 1,000+ GP and a silver bar worth 100+ GP. Consumed by Astral Projection.", { cost: 1000, consumed: true }),
  "Foresight": mat("Hummingbird Feather", "Foresight's material component."),
  "Gate": mat("Gate Diamond", "A diamond worth 5,000+ GP. Gate's material component (not consumed).", { cost: 5000 }),
  "Imprisonment": mat("Statuette of the Target", "A statuette of the target worth 5,000+ GP. Imprisonment's material component (not consumed).", { cost: 5000 }),
  "Invulnerability": mat("Adamantine Piece", "A small piece of adamantine worth 500+ GP. Consumed by Invulnerability.", { cost: 500, consumed: true }),
  "Mass Polymorph": mat("Caterpillar Cocoon", "Mass Polymorph's material component."),
  "Ravenous Void": mat("Nine-Pointed Iron Star", "Ravenous Void's material component."),
  "Shapechange": mat("Jade Circlet", "A jade circlet worth 1,500+ GP. Shapechange's material component (not consumed).", { cost: 1500 }),
  "Time Ravage": mat("Diamond-Dust Hourglass", "An hourglass filled with diamond dust worth 5,000+ GP. Consumed by Time Ravage.", { cost: 5000, consumed: true }),
  "True Polymorph": mat("Mercury, Gum Arabic and Smoke", "A drop of mercury, a dollop of gum arabic and a wisp of smoke. True Polymorph's material component."),
  "True Resurrection": mat("Diamonds", "Diamonds worth 25,000+ GP. Consumed by True Resurrection.", { cost: 25000, consumed: true }),
};

/** RAW hard requirement: a focus can't stand in for a material that has a cost or is consumed. */
export function materialIsHardRequired(m: SpellMaterial): boolean {
  return m.consumed || (m.cost ?? 0) > 0;
}

/** Name match plus the "worth N+ GP" floor. An item with no cost set (DM/AI-given) is trusted to be worth enough — same leniency Revivify's Diamond check has. */
function satisfies(item: Item, m: SpellMaterial): boolean {
  return item.quantity > 0 && item.name.toLowerCase() === m.name.toLowerCase() && (item.cost ?? m.cost ?? 0) >= (m.cost ?? 0);
}

type CasterView = Pick<Character, "inventory" | "equipment" | "conditions"> & Partial<Pick<Character, "spellSources" | "wildShape" | CurrencyDenomination>>;

/** A coin-paid material (coinCp) the purse covers. */
export const coinsCover = (char: Partial<Pick<Character, CurrencyDenomination>>, m: SpellMaterial) => !!m.coinCp && purseCp(char) >= m.coinCp;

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
  if (inventory.some(i => satisfies(i, material)) || coinsCover(char, material)) return null;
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
  const burnt = burn(inventory);
  return done ? burnt : inventory; // nothing of it carried (a coin-paid one: the purse pays)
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
