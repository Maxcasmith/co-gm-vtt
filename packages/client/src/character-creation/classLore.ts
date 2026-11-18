/** Well-known characters per class, shown as "Popular <Class>s" on the Class tab: "Name - Source". */
export const POPULAR_CHARACTERS: Record<string, string[]> = {
  Artificer: ['Tony Stark - Marvel', 'Edward Elric - Fullmetal Alchemist', 'Emmett "Doc" Brown - Back to the Future'],
  Barbarian: ['Conan - Conan the Barbarian', 'Tormund Giantsbane - Game of Thrones', 'Kratos - God of War'],
  Bard: ['Jaskier - The Witcher', 'Eddie Munson - Stranger Things', 'Orpheus - Greek Mythology'],
  Cleric: ['Friar Tuck - Robin Hood', 'Shepherd Book - Firefly', 'Aerith Gainsborough - Final Fantasy VII'],
  Druid: ['Radagast the Brown - The Hobbit', 'Poison Ivy - Batman', 'San - Princess Mononoke'],
  Fighter: ['Aragorn - The Lord of the Rings', 'Brienne of Tarth - Game of Thrones', 'Maximus - Gladiator'],
  Monk: ['Shang-Chi - Marvel', 'Mr. Miyagi - The Karate Kid', 'Po - Kung Fu Panda'],
  Paladin: ['Uther the Lightbringer - Warcraft', 'Captain America - Marvel', 'Sir Galahad - Arthurian Legend'],
  Ranger: ['Geralt of Rivia - The Witcher', 'Legolas - The Lord of the Rings', 'Katniss Everdeen - The Hunger Games'],
  Rogue: ['Arya Stark - Game of Thrones', 'Han Solo - Star Wars', 'Locke Lamora - The Lies of Locke Lamora'],
  Sorcerer: ['Elsa - Frozen', 'Wanda Maximoff - Marvel', 'Yennefer of Vengerberg - The Witcher'],
  Warlock: ['John Constantine - Hellblazer', 'Faust - Faust', "Gul'dan - Warcraft"],
  Wizard: ['Gandalf - The Lord of the Rings', 'Hermione Granger - Harry Potter', 'Raistlin Majere - Dragonlance'],
};

/** Spell-picking advice per spellcasting class, shown on the Spells tab. */
export const CLASS_SPELL_ADVICE: Record<string, string[]> = {
  Artificer: [
    'You prepare only a few spells, and your real power is your tinkering. Pick spells that support the party and your gadgets rather than ones that try to out-blast a Wizard.',
    'Cantrips are your steady damage, so take one reliable attack cantrip. For your spells, buffs and utility that last a while get the most out of each slot.',
  ],
  Bard: [
    'You can do a bit of everything, and you refill your slots on a long rest. Aim for a mix: one or two ways to help allies, one way to control or charm enemies, and a damaging cantrip.',
    'Hold concentration spells for when they will change the fight. Bardic Inspiration already supports the party for free, so spend your slots on what it cannot do.',
  ],
  Cleric: [
    'You prepare spells from the whole Cleric list, so think about what the party is missing. Healing is great, but a healing word at the right moment beats a big heal after someone is already down.',
    'Pick one or two concentration buffs or protections and a reliable attack cantrip. Your armor and weapons let you stay in the fight, so you do not need to hide behind your spells.',
  ],
  Druid: [
    'You prepare spells from the whole Druid list, and you also get Wild Shape. Pick spells that do not overlap with what you can do as a beast: control, healing and nature utility are all strong.',
    'Many of your best spells need concentration, so pick one or two good ones rather than several. Control spells that keep enemies in place or split them up fight for the whole party.',
  ],
  Paladin: [
    'You have few slots, and your Divine Smite already spends them on damage. Think about which spells you will use instead of smiting, such as healing or a protection.',
    'Spells that help you stay alive and lead the front line are the best fit. You do not need to learn a spell for every situation, so keep it simple.',
  ],
  Ranger: [
    'Spellcasting is a support to your weapons and exploration, so you only need a few slots. Spells that boost your attacks or help you track, hide and move are the best fit.',
    'Several of your best spells need concentration, so pick one at most to rely on. You always have Hunter\'s Mark prepared, so there is no need to take it here.',
  ],
  Sorcerer: [
    'You have more slots and fewer spells than a Wizard, and you cannot swap spells easily. Pick spells that you will be happy to cast over and over, and that stay useful as you level up.',
    'Take a strong damage cantrip and choose spells that work on their own, since you will use them in almost every fight. Spells that scale with higher slots give you more for each slot.',
  ],
  Warlock: [
    'As a Warlock you have only a couple of spell slots at any one time, so use your spells wisely. You get them back on a short rest, so you can rely on them more often than other casters do.',
    'Because you have so few slots, pick spells that last a long time and stay good as you level. Concentration spells that control the battlefield last several rounds, which is more value for each slot you spend.',
    'Your Eldritch Blast cantrip is your main attack and costs nothing, so take it first.',
  ],
  Wizard: [
    'Your spellbook starts with a handful of spells and grows as you find more. You prepare a few each day, so choose spells that cover the widest range of problems: one for damage, one for control and one for utility.',
    'Rituals are free to cast from your spellbook, so spells with the Ritual tag cost you nothing to keep. Save your slots for fights, and your cantrips for everything else.',
  ],
};

/** Shown instead of the class advice when the class itself has no spellcasting but a Magic Initiate feat does. */
export const MAGIC_INITIATE_ADVICE = [
  'Your spells come from the Magic Initiate feat. You get a couple of cantrips and one 1st-level spell, and you can cast that spell once for free each long rest.',
  'Since you do not have spell slots of your own, pick spells that are useful every time you use them. A good cantrip or a spell that helps outside of combat will serve you well.',
];

/** Shown when the only spells come from a species or lineage. */
export const LINEAGE_SPELL_ADVICE = [
  'Your species gives you a few cantrips. They cost nothing to cast and cannot run out, so pick the ones you will actually use.',
];
