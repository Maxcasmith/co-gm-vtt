import { CLASS_SAVING_THROWS as CLASS_SAVING_THROWS_SHARED } from "shared";
import { CLASS_PROGRESSION, isSpellcaster, spellPicks } from "shared";

export const STAT_NAMES = ["STR", "DEX", "CON", "INT", "WIS", "CHA"] as const;
export type StatName = (typeof STAT_NAMES)[number];

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;

export const POINT_BUY_BUDGET = 27;
export const POINT_BUY_MIN = 8;
export const POINT_BUY_MAX = 15;
export const POINT_BUY_COSTS: Record<number, number> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 7,
  15: 9,
};

// ── Species ───────────────────────────────────────────────────────────────────


// TODO: Max isn't happy with the current wording of SPECIES_BLURBS, SPECIES_PLAIN_PERKS,
// CLASS_BLURBS, and CLASS_PLAIN_PERKS below — revisit and rewrite these later.
export const SPECIES_BLURBS: Record<string, string> = {
  Aasimar:
    "Aasimar carry a spark of celestial power in their blood, quite literally touched by something otherworldly and divine.",
  Dragonborn:
    "Dragonborn are the descendants of dragons, proud and honor-bound, and yes, they can breathe elemental energy just like the real thing.",
  Dwarf:
    "Dwarves are stout, hardy, and built to outlast pretty much anything — mountains, poison, you name it.",
  Elf: "Elves are graceful, long-lived, and come in a few distinct flavors, each with their own trick up their sleeve.",
  Gnome:
    "Gnomes are small, clever, and endlessly curious, with a natural knack for magic and mischief.",
  Goliath:
    "Goliaths are towering mountain-dwellers built for extremes, all raw physical presence and endurance.",
  Halfling:
    "Halflings are small, lucky, and easy to underestimate — which usually works out just fine for them.",
  Human:
    "Humans don't get a flashy gimmick, they just adapt to anything and pick up an extra edge wherever they need it.",
  Orc: "Orcs are relentless and hard to put down, channeling their endurance into short bursts of unstoppable action.",
  Tiefling:
    "Tieflings carry a bit of fiendish or otherworldly blood, and it shows up as a handful of useful innate magic.",
};

// Plain-English perk summaries for beginners — no rules jargon (no "long rest", "saving throw", etc).
// Keep separate from SPECIES_FEATURES below, which stays rules-accurate for the character sheet.
export const SPECIES_PLAIN_PERKS: Record<string, string[]> = {
  Aasimar: [
    "You're naturally resistant to negative-energy and radiant damage.",
    "You can see in the dark.",
    "You can heal a creature by touch once a day.",
    "You know a simple spell that creates light.",
    "At higher levels, you can transform temporarily to unleash a burst of holy power.",
  ],
  Dragonborn: [
    "You can see in the dark.",
    "You pick a damage type — fire, poison, lightning, take your pick — tied to your draconic bloodline.",
    "You can unleash a breath weapon that hits a wide area with that damage type, a few times a day.",
    "You're naturally resistant to that same damage type.",
  ],
  Dwarf: [
    "You can see in the dark, further than most.",
    "You're highly resistant to poison, including being poisoned outright.",
    "You get a small pool of extra hit points that grows as you level up.",
    "You can sense vibrations through stone to detect what's nearby.",
  ],
  Elf: [
    "You can see in the dark.",
    "You're hard to charm or magically manipulate.",
    "You're naturally sharp — pick one of reading people, noticing things, or finding your way.",
    "You don't sleep the normal way, you rest in a short meditative trance instead.",
  ],
  Gnome: [
    "You can see in the dark.",
    "You're naturally resistant to having your mind magically controlled or read.",
  ],
  Goliath: [
    "You inherit a unique power from a legendary giant bloodline.",
    "At higher levels, you can grow to a larger size for a short time.",
    "You can carry and lift far more than your size would suggest.",
  ],
  Halfling: [
    "You're hard to frighten.",
    "You can slip past larger creatures without any trouble.",
    "Whenever you roll the worst possible result, you get to try again.",
    "You can duck out of sight behind allies or objects bigger than you.",
  ],
  Human: [
    "You start each day with a bit of good luck you can call on when it matters.",
    "You get an extra skill to be good at.",
    "You get an extra special ability, an Origin feat of your choice.",
  ],
  Orc: [
    "You can burst into a sprint and shrug off a bit of extra damage while doing it, a few times a day.",
    "You can see in the dark, further than most.",
    "Once a day, you can survive a hit that would otherwise knock you out.",
  ],
  Tiefling: [
    "You can see in the dark.",
    "You pick a fiendish bloodline that grants resistance to a damage type.",
    "You learn a few innate spells tied to that bloodline as you level up.",
  ],
};

export interface SpeciesFeature {
  name: string;
  description: string;
}

export const SPECIES_FEATURES: Record<string, SpeciesFeature[]> = {
  Aasimar: [
    {
      name: "Celestial Resistance",
      description: "You have Resistance to Necrotic and Radiant damage.",
    },
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 60 feet as if it were bright light, and in darkness as if it were dim light.",
    },
    {
      name: "Healing Hands",
      description:
        "As a Magic action, you touch a creature and roll a number of d4s equal to your Proficiency Bonus. The creature regains a number of Hit Points equal to the total rolled. Once you use this trait, you can't use it again until you finish a Long Rest.",
    },
    {
      name: "Light Bearer",
      description:
        "You know the Light cantrip. Charisma is your spellcasting ability for it.",
    },
    {
      name: "Celestial Revelation",
      description:
        "When you reach character level 3, you can transform as a Bonus Action into one of Heavenly Wings, Inner Radiance, or Necrotic Shroud (chosen each time) for 1 minute. Once on each of your turns, you can deal extra damage equal to your Proficiency Bonus to one target you damage with an attack or spell — Necrotic for Necrotic Shroud, Radiant otherwise. Once per Long Rest.",
    },
  ],
  Dragonborn: [
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 60 feet as if it were bright light.",
    },
    {
      name: "Draconic Ancestry",
      description:
        "Choose a dragon within your lineage — it sets your damage type. Chromatic: Black (acid), Blue (lightning), Green (poison), Red (fire), White (cold). Gem: Amethyst (force), Crystal (radiant), Emerald (psychic), Sapphire (thunder), Topaz (necrotic). Metallic: Brass (fire), Bronze (lightning), Copper (acid), Gold (fire), Silver (cold).",
    },
    {
      name: "Breath Weapon",
      description:
        "When you take the Attack action, you can replace one attack with an exhalation of magical energy in a 15-foot cone or 30-foot line. Each creature in that area must make a Dexterity saving throw (DC = 8 + CON modifier + proficiency bonus). A creature takes 1d10 damage of your ancestry's type on a failed save, or half as much on a success; this rises to 2d10 at 5th level, 3d10 at 11th, and 4d10 at 17th. You can use it a number of times equal to your Proficiency Bonus, regaining all uses on a Long Rest.",
    },
    {
      name: "Damage Resistance",
      description:
        "You have Resistance to the damage type associated with your Draconic Ancestry.",
    },
  ],
  Chromatic: [
    {
      name: "Chromatic Warding",
      description:
        "Starting at 5th level, as an action you can channel your draconic power to grant yourself immunity to the damage type of your Chromatic Ancestry for 10 minutes, once per Long Rest.",
    },
  ],
  Gem: [
    {
      name: "Psionic Mind",
      description:
        "You can send telepathic messages to any creature you can see within 30 feet. The creature doesn't need to share a language, but must be able to understand at least one language.",
    },
    {
      name: "Gem Flight",
      description:
        "Starting at 5th level, as a Bonus Action you sprout spectral wings and gain a Fly Speed equal to your Speed for 1 minute, once per Long Rest.",
    },
  ],
  Metallic: [
    {
      name: "Metallic Breath Weapon",
      description:
        "When you use your Breath Weapon, you can use this alternate form: creatures must succeed on a Constitution saving throw or become Incapacitated (Enervating Breath) or Frightened (Repulsion Breath) until the start of your next turn.",
    },
  ],
  Dwarf: [
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 120 feet as if it were bright light.",
    },
    {
      name: "Dwarven Resilience",
      description:
        "You have Advantage on saving throws against the Poisoned condition, and you have Resistance to Poison damage.",
    },
    {
      name: "Dwarven Toughness",
      description:
        "Your hit point maximum increases by 1, and it increases by 1 again whenever you gain a level.",
    },
    {
      name: "Stonecunning",
      description:
        "As a Bonus Action you gain Tremorsense of 60 feet for 10 minutes, detecting vibrations in stone. You can use this trait a number of times equal to your Proficiency Bonus per Long Rest.",
    },
  ],
  Elf: [
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 60 feet as if it were bright light.",
    },
    {
      name: "Fey Ancestry",
      description:
        "You have Advantage on saving throws you make to avoid or end the Charmed condition.",
    },
    {
      name: "Keen Senses",
      description:
        "You have proficiency in the Insight, Perception, or Survival skill (your choice).",
    },
    {
      name: "Trance",
      description:
        "You don't need to sleep, and magic can't put you to sleep. You can finish a Long Rest in 4 hours if you spend those hours in a trancelike meditation, during which you retain consciousness.",
    },
  ],
  Drow: [
    {
      name: "Superior Darkvision",
      description: "Your Darkvision has a range of 120 feet.",
    },
    {
      name: "Drow Magic",
      description:
        "You know the Dancing Lights cantrip. At 3rd level you learn Faerie Fire, and at 5th level Darkness. Each can be cast once per Long Rest without a spell slot, or with any spell slots you have.",
    },
  ],
  "High Elf": [
    {
      name: "High Elf Magic",
      description:
        "You know the Prestidigitation cantrip. Whenever you finish a Long Rest, you can replace it with a different Wizard cantrip. At 3rd level you learn Detect Magic, and at 5th level Misty Step. Each can be cast once per Long Rest without a spell slot, or with any spell slots you have.",
    },
  ],
  "Wood Elf": [
    { name: "Fleet of Foot", description: "Your Speed increases to 35 feet." },
    {
      name: "Wood Elf Magic",
      description:
        "You know the Druidcraft cantrip. At 3rd level you learn Longstrider, and at 5th level Pass without Trace. Each can be cast once per Long Rest without a spell slot, or with any spell slots you have.",
    },
  ],
  Gnome: [
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 60 feet as if it were bright light.",
    },
    {
      name: "Gnomish Cunning",
      description:
        "You have Advantage on Intelligence, Wisdom, and Charisma saving throws.",
    },
  ],
  "Forest Gnome": [
    {
      name: "Forest Gnome Magic",
      description:
        "You know the Minor Illusion cantrip. You always have Speak with Animals prepared, and can cast it without a spell slot a number of times equal to your Proficiency Bonus per Long Rest.",
    },
  ],
  "Rock Gnome": [
    {
      name: "Rock Gnome Magic",
      description:
        "You know the Mending and Prestidigitation cantrips. You can spend 10 minutes casting Prestidigitation to create a Tiny clockwork device (AC 5, 1 HP) that produces one of Prestidigitation's effects when activated. You can have up to three at a time, and each falls apart after 8 hours.",
    },
  ],
  Goliath: [
    {
      name: "Giant Ancestry",
      description:
        "You are descended from giants. Choose one benefit: Cloud's Jaunt (Bonus Action teleport up to 30 feet), Fire's Burn (+1d10 Fire damage on a hit), Frost's Chill (+1d6 Cold damage on a hit and the target's Speed drops by 10 feet), Hill's Tumble (knock a Large or smaller target Prone on a hit), Stone's Endurance (Reaction when you take damage: reduce it by 1d12 + your Constitution modifier), or Storm's Thunder (Reaction when a creature within 60 feet damages you: it takes 1d8 Thunder damage). You can use it a number of times equal to your Proficiency Bonus, regaining all uses on a Long Rest.",
    },
    {
      name: "Large Form",
      description:
        "Starting at character level 5, as a Bonus Action you can become Large for 10 minutes, if you're in a big enough space. While Large, you have Advantage on Strength checks and your Speed increases by 10 feet. Once per Long Rest.",
    },
    {
      name: "Powerful Build",
      description:
        "You have Advantage on any ability check you make to end the Grappled condition. You also count as one size larger when determining your carrying capacity.",
    },
  ],
  Halfling: [
    {
      name: "Brave",
      description:
        "You have Advantage on saving throws you make to avoid or end the Frightened condition.",
    },
    {
      name: "Halfling Nimbleness",
      description:
        "You can move through the space of any creature that is of a size larger than yours.",
    },
    {
      name: "Luck",
      description:
        "When you roll a 1 on the d20 of a D20 Test, you can reroll the die, and you must use the new roll.",
    },
    {
      name: "Naturally Stealthy",
      description:
        "You can attempt to Hide even when obscured only by a creature that is at least one size larger than you.",
    },
  ],
  Human: [
    {
      name: "Resourceful",
      description:
        "You gain Heroic Inspiration whenever you finish a Long Rest.",
    },
    {
      name: "Skillful",
      description: "You gain proficiency in one skill of your choice.",
    },
    {
      name: "Versatile",
      description: "You gain an Origin feat of your choice.",
    },
  ],
  Orc: [
    {
      name: "Adrenaline Rush",
      description:
        "You can take the Dash action as a Bonus Action. When you do, you gain a number of Temporary Hit Points equal to your Proficiency Bonus. You can use this trait a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Short or Long Rest.",
    },
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 120 feet as if it were bright light.",
    },
    {
      name: "Relentless Endurance",
      description:
        "When you are reduced to 0 Hit Points but not killed outright, you can drop to 1 Hit Point instead, once per Long Rest.",
    },
  ],
  Tiefling: [
    {
      name: "Darkvision",
      description:
        "You can see in dim light within 60 feet as if it were bright light.",
    },
    {
      name: "Fiendish Legacy",
      description:
        "You have a supernatural connection to one of three fiendish realms. Choose Abyssal, Chthonic, or Infernal to determine your resistance and innate spells. Each legacy spell can be cast once per Long Rest without a spell slot, or with any spell slots you have.",
    },
    {
      name: "Otherworldly Presence",
      description: "You know the Thaumaturgy cantrip.",
    },
  ],
  Abyssal: [
    {
      name: "Abyssal Legacy",
      description:
        "You have Resistance to Poison damage, and you know the Poison Spray cantrip. At 3rd level you learn Ray of Sickness, and at 5th level Hold Person.",
    },
  ],
  Chthonic: [
    {
      name: "Chthonic Legacy",
      description:
        "You have Resistance to Necrotic damage, and you know the Chill Touch cantrip. At 3rd level you learn False Life, and at 5th level Ray of Enfeeblement.",
    },
  ],
  Infernal: [
    {
      name: "Infernal Legacy",
      description:
        "You have Resistance to Fire damage, and you know the Fire Bolt cantrip. At 3rd level you learn Hellish Rebuke, and at 5th level Darkness.",
    },
  ],
};

/**
 * Cantrips a species/lineage grants (2024 PHB), keyed by lineage when the species has one.
 * Auto-learned when the lineage is picked (SpeciesTab), under their own `label` pool in the
 * Spells step. `cantrips` are the defaults; with `forClass` any cantrip from that class list can
 * replace them (High Elf), otherwise the defaults are the only eligible picks. Tiefling's
 * Otherworldly Presence (Thaumaturgy) is folded into each legacy.
 */
export const SPECIES_SPELL_GRANTS: Record<
  string,
  { label: string; cantrips: string[]; forClass?: string }
> = {
  Aasimar: { label: "Aasimar", cantrips: ["Light"] },
  "High Elf": {
    label: "High Elf (Wizard)",
    cantrips: ["Prestidigitation"],
    forClass: "Wizard",
  },
  Drow: { label: "Drow", cantrips: ["Dancing Lights"] },
  "Wood Elf": { label: "Wood Elf", cantrips: ["Druidcraft"] },
  "Forest Gnome": { label: "Forest Gnome", cantrips: ["Minor Illusion"] },
  "Rock Gnome": {
    label: "Rock Gnome",
    cantrips: ["Mending", "Prestidigitation"],
  },
  Abyssal: {
    label: "Abyssal Tiefling",
    cantrips: ["Poison Spray", "Thaumaturgy"],
  },
  Chthonic: {
    label: "Chthonic Tiefling",
    cantrips: ["Chill Touch", "Thaumaturgy"],
  },
  Infernal: {
    label: "Infernal Tiefling",
    cantrips: ["Fire Bolt", "Thaumaturgy"],
  },
};

export function speciesSpellGrant(species: string, subspecies: string) {
  return SPECIES_SPELL_GRANTS[subspecies] ?? SPECIES_SPELL_GRANTS[species];
}

// ── Backgrounds ───────────────────────────────────────────────────────────────

export const BACKGROUND_ASI: Record<string, StatName[]> = {
  Acolyte: ["INT", "WIS", "CHA"],
  Artisan: ["STR", "DEX", "INT"],
  Charlatan: ["DEX", "CON", "CHA"],
  Criminal: ["DEX", "CON", "INT"],
  Entertainer: ["STR", "DEX", "CHA"],
  Farmer: ["STR", "CON", "WIS"],
  Guard: ["STR", "INT", "CHA"],
  Guide: ["DEX", "CON", "WIS"],
  Hermit: ["CON", "INT", "WIS"],
  Merchant: ["CON", "INT", "CHA"],
  Noble: ["STR", "INT", "CHA"],
  Sage: ["CON", "INT", "WIS"],
  Sailor: ["STR", "DEX", "CON"],
  Scribe: ["DEX", "INT", "WIS"],
  Soldier: ["STR", "DEX", "CON"],
  Wayfarer: ["DEX", "WIS", "CHA"],
  Lycanthrope: ["STR", "DEX", "CON"],
  "Witch Hunter": ["DEX", "INT", "WIS"],
};

export interface BackgroundFeat {
  name: string;
  description: string;
}

// ── Classes ───────────────────────────────────────────────────────────────────

export const CLASS_BLURBS: Record<string, string> = {
  Artificer:
    "You're the inventor, the mad scientist, the tinkerer. Nobody can keep you away from your toys — and nobody should, because your toys are awesome. Build to your heart's content, then flatten your enemies with it.",
  Barbarian:
    "You're the one on the front line who strikes terror into your enemies — the one-person army people tell tales about on cold nights. In a straight fight you're second to none. Your fury makes empires cower, kings fall, and shopkeepers suddenly discover wildly generous discounts.",
  Bard: "Bards aren't just singers. You're a debater, a poet, a dancer, a rousing speaker — and a little bit good at everything else too. You may never be the master of any one skill, but where everyone else falls flat, you won't.",
  Cleric:
    "You're the faithful hand of a higher power. When the party is bloodied and the darkness closes in, you're the one still standing in the light — mending wounds, shielding friends, and reminding the wicked exactly whose attention they've earned.",
  Druid:
    "You're the voice of the wild. Storms, roots, beasts and blossoms all answer when you call. Cities and kingdoms come and go; you speak for the things that were here first and will be here long after.",
  Fighter:
    "You're the master of arms. Sword, axe, bow or shield — hand you anything and you'll make it look easy. No tricks, no gimmicks, just raw skill honed through a thousand battles, and the stubborn refusal to go down first.",
  Monk: "You're living proof that the body is the finest weapon there is. Through discipline and focus you move faster, strike harder and endure more than anyone has a right to. Who needs a sword when you've got two perfectly good fists?",
  Paladin:
    "You're a knight bound by a sacred oath, and that oath burns inside you. Clad in steel and carrying divine fire, you stand between the innocent and the darkness — and the darkness learns to fear you.",
  Ranger:
    "You're the hunter at the edge of the map. The wilds are your home, every track tells you a story, and whatever's out there in the trees, you've probably already found it — and it probably didn't see you coming.",
  Rogue:
    "You're the professional. Whatever your trade — thief, spy, scout, smooth talker — you're the best in the business, and the better you get, the harder it is for you to fail at it. Eventually, you just don't. And when a fight does break out? You make sure it's over before the other side knows it started.",
  Sorcerer:
    "Magic isn't something you learned — it's something you are. It runs in your blood, raw and restless, and you've learned to shape it on instinct. Nobody taught you this, and nobody can quite predict what you'll do with it.",
  Warlock:
    "You made a deal with something vast and otherworldly, and now its power is yours to wield. The fine print? Let's not worry about the fine print. Mysterious, dangerous and just a little bit sinister — you wear it well.",
  Wizard:
    "You're the scholar of the arcane. Where others were born lucky or made bargains, you earned your power through study, sweat and late nights over dusty tomes. The result? You've got a spell for almost everything — and you know it.",
};

// Plain-English perk summaries for beginners — no rules jargon (no "long rest", "spell slot", etc).
// Keep separate from CLASS_FEATURES below, which stays rules-accurate for the character sheet.
export const CLASS_PLAIN_PERKS: Record<string, string[]> = {
  Artificer: [
    "You're the best there is at crafting magical items, weapons and armor.",
    "You've got a real spark for magic, even if you're not the most gifted spellcaster around.",
    "You're incredibly versatile — you can build a great damage dealer, tank, healer or support. Maybe not all at once, though: pick one and do it brilliantly.",
  ],
  Barbarian: [
    "You thrive in the thick of the fight, soaking up punishment and staying on your feet. Big hits come in, small hits are what's left.",
    "You have more natural health than any other class.",
  ],
  Bard: [
    "You're equal parts infuriating to your foes and inspiring to your allies — lifting friends up and dragging enemies down as you see fit.",
    "You cast spells with the best of them, though your magic leans toward controlling the battlefield and supporting the party.",
    "You're naturally good at just about every skill there is.",
  ],
  Cleric: [
    "You're the heart of the party — few can match you at keeping everyone alive and fighting.",
    "Your divine magic is broad and powerful, from protective blessings to holy wrath.",
    "You can hold your own on the front line or stay back as a pillar of support — your faith, your call.",
  ],
  Druid: [
    "Nature itself is your weapon — you can heal, shape the battlefield and unleash the elements.",
    "You're one of the most adaptable characters in the game, able to fight, scout or support depending on what the moment needs.",
    "You're at home in the wild places of the world, and the wild is at home with you.",
  ],
  Fighter: [
    "You're the most reliable warrior there is — any weapon, any armor, no problem.",
    "You hit more often and keep fighting longer than almost anyone else.",
    "Easy to learn, hard to kill, and always useful.",
  ],
  Monk: [
    "You're blindingly fast and incredibly mobile — nowhere on the battlefield is out of reach.",
    "You land a flurry of blows every turn, wearing enemies down with speed and precision.",
    "No spells and no heavy gear — just raw skill, discipline and focus.",
  ],
  Paladin: [
    "You blend heavy-armored combat with divine magic, making you a fearsome front-line warrior.",
    "You can protect and heal your allies just as well as you can punish your enemies.",
    "Your oath shapes who you are, giving you a clear purpose and powers to match.",
  ],
  Ranger: [
    "You're a skilled hunter, deadly at range or up close.",
    "You blend weapon skill with a touch of nature magic, giving you tricks other warriors don't have.",
    "Out in the wild, tracking, exploring and surviving, you're in your element.",
  ],
  Rogue: [
    "You're the master of skills — pick the things you want to be great at and you'll become better at them than anyone else in the party.",
    "The more you level, the less you fail. In time, your best skills become near-impossible to get wrong.",
    "You win with cunning and precision rather than brute strength, and when you catch an enemy off guard, you hit devastatingly hard.",
  ],
  Sorcerer: [
    "You're a natural-born spellcaster with raw, explosive power.",
    "You bend and shape your magic in ways no other class can.",
    "You know fewer spells than some, but you get more out of every one.",
  ],
  Warlock: [
    "Your power comes from a mysterious otherworldly patron, and it shapes everything you can do.",
    "Your magic is focused and hard-hitting — fewer spells, but you'll be casting them often.",
    "You're highly customisable, letting you build a character that's dark, dangerous and uniquely yours.",
  ],
  Wizard: [
    "You know more spells than anyone, with an answer for almost every problem.",
    "You're the most versatile spellcaster in the game, able to adapt your magic to whatever the day brings.",
    "Fragile up close, but devastating when given room to work.",
  ],
};

// Beginner-friendly ability-score guidance per class — plain language, no jargon. stats should begin with capital letters Charisma, Strength, etc
export const CLASS_ATTRIBUTE_ADVICE: Record<string, string> = {
  Artificer:
    "Intelligence is your main stat here, it drives your spell attacks and all your infusions, so that's the one to prioritize. After that I like Constitution — you'll often be right in the middle of things fiddling with gadgets while stuff is trying to hit you, and Artificers can wear armor anyway, so a lower Dexterity isn't the end of the world. Honestly though, Artificers are hard to build wrong, just make cool gadgets and beat the game.",
  Barbarian:
    "Many people like to play Barbarians with Strength and a greataxe — big number, big damage, definitely viable. If this is you, boost that Strength, enter Rage, and get on in there. I myself like to put my highest stat in Constitution. Barbarians have the highest natural health pool in the game, and strengthening this and getting in the thick of the fight gives my party members the space they need to do the real damage. Either playstyle, you can't go wrong, just remember to RAAAAGE!",
  Bard: "Whilst there's absolutely potential for a well-built battle Bard, and when you get it right it feels so right, Bards naturally excel at everything outside combat. You'll find that as your party advances, you're the one consistently scoring high on skill checks, and you always seem to have a spell for every occasion. Charisma powers a Bard's spells — I'd live and die by this stat, the higher the better. Pick a handful of out-of-combat spells, then round that out with a solid core of in-combat spells you can use to control the battlefield, support your allies, and make your enemies regret showing up. Bards aren't built to trade blows, so stay back out of melee and let your spells and support do the work. Once your Charisma is sorted, turn your attention to whichever skills you want to excel at most.",
  Cleric:
    "Wisdom is your bread and butter here, it drives your spellcasting so don't skimp on it. Where you go next depends on how you want to play: pick Protector and you're basically a holy Fighter, so pour some points into Strength or Constitution and get in there swinging your mace. Pick Thaumaturge and you're leaning more into being a walking miracle machine, so Constitution and a bit of Dexterity will serve you better hanging back and keeping everyone alive.",
  Druid:
    "Wisdom drives everything for a Druid — your spells, your Wild Shape, all of it — so that's your first pick every time. After that I always put my next points into Constitution. You'll be spending a lot of time as a bear or a wolf poking things with your face, and that Constitution score carries over even while you're transformed, so it keeps you standing longer.",
  Fighter:
    "Honestly, Fighters are hard to mess up. Pick Strength if you're swinging something heavy and wearing plate, or Dexterity if you'd rather be quick with a bow or a rapier — either one works. Whichever you go with, don't neglect Constitution, more hit points just means more turns where you get to keep hitting things, and that's the whole point of a Fighter.",
  Monk: "Congratulations, you picked right! For Monks you want two things: Dexterity and Wisdom. Focus on Dexterity first, as this doesn't just make you harder to hit, it also makes you hit harder! After that, max out that Wisdom, as this drives many monk abilities. Monks are very good at doing multiple smaller bites of damage that add up fast. You will almost always do damage as a Monk on your turn. Also, drop the armor, you ARE the armor. That's not just a funny line — Monks Wisdom also makes them harder to hit whilst they aren't wearing armor.",
  Paladin:
    "I heard someone say 'Paladins make the best tanks.' That's said for a reason — Paladins get the benefit of being able to wear heavy armor and wield a shield, and they have high health pools and healing magic and auras which come from their Charisma. I'd invest equally between Charisma, Strength, and Constitution. When in battle, get in your foe's face and introduce them to Mr. Divine Smite.",
  Ranger:
    "Dexterity first — whether you're loosing arrows or dual-wielding, it's doing most of the work for your attacks and your Armor Class. Wisdom comes next, it powers your spells and all your tracking and survival tricks. Get those two in a good spot and you'll be just as happy picking off enemies from a treeline as you are finding your way through one.",
  Rogue:
    "Think of your Rogue as a professional. What problems are they very good at solving? As you progress with a Rogue, you'll gradually find it harder and harder to lose at your chosen profession — eventually impossible. I would review the skills at the bottom and decide which ones I want to be the best at, my highest stats go there. If you'd like your expertise to be fighting, then Dexterity is the winner here, no contest. Rogues excel at delivering one brutal strike that has the potential to delete enemies, but they only get one shot to do it. Focus on giving yourself as many chances to get that off as you can (dual-wield, hide, play dirty), and don't ignore the 'Opportunity Attack' rule.",
  Sorcerer:
    "Charisma is everything for a Sorcerer, it's where all your power comes from, so that's your first and biggest investment. You won't have much health early on though, so I'd put my next points into Constitution and maybe a little Dexterity — that way you can actually stick around long enough to use all that power. Stay at the back, let your spells do the talking.",
  Warlock:
    "Warlocks are very customizable, two well-constructed Warlocks can look absolutely nothing alike. Their only constant is they all have good Charisma — it's used to power their spells' accuracy and potency. Warlocks benefit from being able to use Charisma for most of their problems, so after that I'd personally invest in Dexterity and hang back with long-term battlefield-control spells, this makes you harder to hit. Though it's not uncommon for people to invest in Constitution for the health increase and send their Warlock into the fray (just make sure you have 'Pact of the Blade' selected in your invocations).",
  Wizard:
    "A good Wizard is neither early nor late... but they are smart! Wizards require Intelligence for their spells' accuracy and potency. Many people also like to invest in their Constitution score, as this gives them more health to survive attacks (Wizards don't get that much health). I personally like to invest in Dexterity over Constitution, as the best way to take a punch is not to take one at all. Keep to the back line, especially during early levels. Don't worry, the Barbarian can take the punishment — you're at your most valuable at a distance.",
};

// Auto-build's ability order per class — highest score first. Fighter swaps to the Dexterity order with Archery.
export const CLASS_ABILITY_PRIORITY: Record<string, StatName[]> = {
  Artificer: ["INT", "CON", "DEX", "WIS", "STR", "CHA"],
  Barbarian: ["STR", "CON", "DEX", "WIS", "CHA", "INT"],
  Bard: ["CHA", "DEX", "CON", "WIS", "INT", "STR"],
  Cleric: ["WIS", "CON", "STR", "DEX", "CHA", "INT"],
  Druid: ["WIS", "CON", "DEX", "INT", "CHA", "STR"],
  Fighter: ["STR", "CON", "DEX", "WIS", "INT", "CHA"],
  Monk: ["DEX", "WIS", "CON", "STR", "INT", "CHA"],
  Paladin: ["STR", "CHA", "CON", "WIS", "DEX", "INT"],
  Ranger: ["DEX", "WIS", "CON", "STR", "INT", "CHA"],
  Rogue: ["DEX", "CON", "WIS", "CHA", "INT", "STR"],
  Sorcerer: ["CHA", "CON", "DEX", "WIS", "INT", "STR"],
  Warlock: ["CHA", "CON", "DEX", "WIS", "INT", "STR"],
  Wizard: ["INT", "CON", "DEX", "WIS", "CHA", "STR"],
};
export const DEX_FIGHTER_PRIORITY: StatName[] = ["DEX", "CON", "WIS", "STR", "INT", "CHA"];

// Class features live in the 2024 class tables (classProgression.ts); level 1 is what creation shows.

// Sourced from shared (server needs the same table for spell save resolution);
// re-cased to uppercase here since StatName/STAT_NAMES are uppercase throughout this file.
export const CLASS_SAVING_THROWS: Record<string, [StatName, StatName]> =
  Object.fromEntries(
    Object.entries(CLASS_SAVING_THROWS_SHARED).map(([cls, [a, b]]) => [
      cls,
      [a.toUpperCase(), b.toUpperCase()] as [StatName, StatName],
    ]),
  );

// ── Skills ────────────────────────────────────────────────────────────────────

export interface Skill {
  name: string;
  stat: StatName;
}

export const SKILLS: Skill[] = [
  { name: "Athletics", stat: "STR" },
  { name: "Acrobatics", stat: "DEX" },
  { name: "Sleight of Hand", stat: "DEX" },
  { name: "Stealth", stat: "DEX" },
  { name: "Arcana", stat: "INT" },
  { name: "History", stat: "INT" },
  { name: "Investigation", stat: "INT" },
  { name: "Nature", stat: "INT" },
  { name: "Religion", stat: "INT" },
  { name: "Animal Handling", stat: "WIS" },
  { name: "Insight", stat: "WIS" },
  { name: "Medicine", stat: "WIS" },
  { name: "Perception", stat: "WIS" },
  { name: "Survival", stat: "WIS" },
  { name: "Deception", stat: "CHA" },
  { name: "Intimidation", stat: "CHA" },
  { name: "Performance", stat: "CHA" },
  { name: "Persuasion", stat: "CHA" },
];

export const BACKGROUND_SKILLS: Record<string, string[]> = {
  Acolyte: ["Insight", "Religion"],
  Artisan: ["Investigation", "Persuasion"],
  Charlatan: ["Deception", "Sleight of Hand"],
  Criminal: ["Sleight of Hand", "Stealth"],
  Entertainer: ["Acrobatics", "Performance"],
  Farmer: ["Animal Handling", "Nature"],
  Guard: ["Athletics", "Perception"],
  Guide: ["Athletics", "Survival"],
  Hermit: ["Medicine", "Religion"],
  Merchant: ["Animal Handling", "Persuasion"],
  Noble: ["History", "Persuasion"],
  Sage: ["Arcana", "History"],
  Sailor: ["Acrobatics", "Perception"],
  Scribe: ["Investigation", "Perception"],
  Soldier: ["Athletics", "Intimidation"],
  Wayfarer: ["Insight", "Stealth"],
};

// ── Tools (2024 PHB) — shared so the server's Thieves' Tools rolls read the same grants ──

export type { Tool } from "shared";
export {
  ARTISANS_TOOLS, GAMING_SETS, MUSICAL_INSTRUMENTS, TOOLS, BACKGROUND_TOOLS, BACKGROUND_TOOL_CHOICE,
  CLASS_TOOLS, CLASS_TOOL_CHOICE, FEAT_PICKS,
} from "shared";

// ── Origin Feats (Human Versatile + chooseable) ───────────────────────────────

export const ORIGIN_FEAT_DETAILS: Record<string, BackgroundFeat> = {
  Alert: {
    name: "Alert",
    description:
      "You can add your Proficiency Bonus to Initiative rolls. Immediately after you roll Initiative, you can swap it with a willing ally's in the same combat (neither of you can be Incapacitated).",
  },
  Crafter: {
    name: "Crafter",
    description:
      "You gain proficiency with three Artisan's Tools of your choice, receive a 20% discount when purchasing nonmagical items, and can craft one item from the Fast Crafting table when you finish a Long Rest (if you're proficient with the tool it requires). The item lasts until you finish another Long Rest, then falls apart.",
  },
  Healer: {
    name: "Healer",
    description:
      "As a Utilize action, expend a use of a Healer's Kit to tend a creature within 5 feet. That creature spends one of its Hit Point Dice, which you roll — it regains HP equal to the roll plus your Proficiency Bonus. Any die rolled to restore HP this way or with a spell can be rerolled once if it comes up 1.",
  },
  Lucky: {
    name: "Lucky",
    description:
      "You have a number of Luck Points equal to your Proficiency Bonus. Spend one when you roll a d20 for a D20 Test to give yourself Advantage on it, or when a creature makes an attack roll against you to impose Disadvantage on it. Luck Points refresh on a Long Rest.",
  },
  "Magic Initiate (Cleric)": {
    name: "Magic Initiate (Cleric)",
    description:
      "You learn two Cleric cantrips and one 1st-level Cleric spell, castable once per Long Rest without a spell slot. Wisdom is your spellcasting ability.",
  },
  "Magic Initiate (Druid)": {
    name: "Magic Initiate (Druid)",
    description:
      "You learn two Druid cantrips and one 1st-level Druid spell, castable once per Long Rest without a spell slot. Wisdom is your spellcasting ability.",
  },
  "Magic Initiate (Wizard)": {
    name: "Magic Initiate (Wizard)",
    description:
      "You learn two Wizard cantrips and one 1st-level Wizard spell, castable once per Long Rest without a spell slot. Intelligence is your spellcasting ability.",
  },
  Musician: {
    name: "Musician",
    description:
      "You gain proficiency with three Musical Instruments. As you finish a Short or Long Rest, you can play one and give Heroic Inspiration to a number of allies who hear it equal to your Proficiency Bonus.",
  },
  "Savage Attacker": {
    name: "Savage Attacker",
    description:
      "Once per turn when you hit with a weapon, roll the damage dice twice and use either total.",
  },
  Skilled: {
    name: "Skilled",
    description:
      "You gain proficiency in any combination of three skills or tools of your choice.",
  },
  Spellbreaker: {
    name: "Spellbreaker",
    description:
      "You gain a +1 bonus to saving throws against spell attacks and effects. (This also applies to rerolls)",
  },
  "Tavern Brawler": {
    name: "Tavern Brawler",
    description:
      "Your unarmed strikes deal 1d4 + STR bludgeoning damage instead of the normal amount, and the damage die can be rerolled once if it comes up 1. You're proficient with improvised weapons. Once per turn, when you hit with an unarmed strike as part of the Attack action, you can also push the target 5 feet away.",
  },
  "Cursed Blood": {
    name: "Cursed Blood",
    description:
      "You begin play afflicted with lycanthropy. (Effects to be defined.)",
  },
  Tough: {
    name: "Tough",
    description:
      "Your hit point maximum increases by 2 for every character level you have, and increases by 2 again each time you gain a level.",
  },
};

export { BACKGROUND_FEAT } from "shared";

// ── Spell allowances at level 1 ───────────────────────────────────────────────
// cantrips: cantrips known; spells: level 1 spells prepared (Wizard: spellbook) — read from the
// 2024 class tables. Classes without Spellcasting at level 1 (Barbarian, Fighter, Monk, Rogue) aren't listed.
export interface SpellAllowance {
  cantrips: number;
  spells: number;
  spellLevels: number[];
}

export const CLASS_SPELL_ALLOWANCE: Record<string, SpellAllowance> =
  Object.fromEntries(
    Object.keys(CLASS_PROGRESSION)
      .filter(isSpellcaster)
      .map((cls) => {
        const { cantrips, spells } = spellPicks(cls, 0, 1);
        return [cls, { cantrips, spells, spellLevels: [1] }];
      }),
  );

export { FEAT_SPELL_GRANTS } from "shared";
