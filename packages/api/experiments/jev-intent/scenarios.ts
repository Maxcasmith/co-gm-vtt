// Real moments from play where today's game needs a tag — each line's tag is on record in the logs
// (storage/logs, the session files) or required by the DM prompt's own rules where the live DM missed it.
// Lines that need no tag today (opening a container) were taken out 2026-10-08. Giving an item stays: the
// engine has to move it from one sheet to the other — ITEM_REMOVE for the giver plus the receiver's PICKED_UP_*
// (added 2026-10-08; the live reply below predates it and only did the receiver's half). Negatives — lines that must produce no command and no
// action or story tag — are expected as [] (CLOCK, SPEAKING_AS and NPC_BUILD are bookkeeping, not commands). Each holds what the game knows at that moment: where the player is, what has been found
// there, who is present, what the speaker carries, and the last few chat lines. `expect` is the command
// JSON for what the engine should end up doing.
//
// Sources: cb = castle-black/sessions/2026-10-05-001.json, qx = castle-black-qwen-3-8-27b-q3-k-xl-model/
// sessions/2026-10-06-002.json (message index); cr = Crownbreaker and vh = Dalia's town game, both deleted,
// chat recovered from Claude transcripts 93be028a and 3b406a2f. Inventories for cr/vh are a plausible kit.

export type Thing =
  | { kind: 'container'; id: string; name: string; contents?: string[] }   // contents listed once it's open
  | { kind: 'object' | 'board'; id: string; name: string }
  | { kind: 'exit' | 'place'; id: string; name: string }
  | { kind: 'person'; id: string; name: string; party?: true }
  | { kind: 'offer'; id: string; name: string }
  | { kind: 'quest'; id: string; name: string };   // a quest the party already holds

export type Command = Record<string, string> & { cmd: string };

export interface Scenario {
  src: string;
  speaker: string;
  said: string;
  place: string;
  here: Thing[];
  /** id -> name. */
  carries: Record<string, string>;
  /** The speaker's own spells, by name. */
  spells?: string[];
  chat: string[];
  /** Undiscovered things here, as the DM's floor plan has them (only a search finds them). */
  hidden?: string[];
  /** Written after the command rules were tightened against the first ten, and never used to tune them. */
  heldOut?: true;
  /** The outcome is the DM's to decide (the notices it writes, an NPC accepting a price, a quest being done) —
   * a classifier only sees the player's message, so in two pass this comes from the prose pass's tags. */
  dmDecides?: true;
  /** The command JSON a correct model writes for the line (order doesn't matter). */
  expect: Command[];
}

const VANCE = { torch: 'Torch', whip: 'Whip', 'scale-mail': 'Scale Mail', shield: 'Shield', 'healers-kit': "Healer's Kit ×10", lockpick: 'Lockpick ×5', 'trap-disarm-kit': 'Trap Disarm Kit ×3' };
const LUNA = { 'chain-mail': 'Chain Mail', shield: 'Shield', longsword: 'Longsword', 'component-pouch': 'Component Pouch' };
const LUNA_SPELLS = ['Blade Ward', 'False Life', 'Sword Burst'];
const LUNA_YARD = 'Courtyard (Castle Black): trampled black earth ringed by leaning walls, a stone well capped with an iron grate, a dead tree.';
const STABLES = 'Stables (Castle Black): a low-beamed stable of rotting stalls, the floor gone to grey muck. One stall door hangs in splinters, and something large shifts in the shadows of the last bay.';
const CHAPEL = 'Chapel (Castle Black): cracked marble, every holy symbol pried from the walls; votive candles snapped in half; one clean pew.';
const YARD = "Morhollow, the coaching inn's stable yard: mud, rain, a delayed coach, armed riders counting heads. A missive board hangs by the doorway.";
const MORHOLLOW = [
  { kind: 'place', id: 'shrine-chained-saint', name: 'the Shrine of the Chained Saint' },
  { kind: 'place', id: 'waystation', name: "the Chainwright's Waystation" },
  { kind: 'place', id: 'drowned-bell', name: 'the Drowned Bell' },
] as const;
const NOTICES: Thing[] = [
  { kind: 'offer', id: 'missive-lost-son', name: 'notice: LOST — my son Perren, fourteen. Alda Trout, the cot by the Eel Steps. 5 silver' },
  { kind: 'offer', id: 'missive-salt', name: 'notice: SALT WANTED — ask for Dunn at the Salt House' },
  { kind: 'offer', id: 'missive-coracle', name: 'notice: FOUND adrift, one coracle — claim it at the Drowned Bell' },
  { kind: 'offer', id: 'missive-wardens', name: 'notice: all strangers report to the sergeant at the Waystation' },
  { kind: 'offer', id: 'missive-roof', name: 'notice: hands wanted to mend a turf roof — Widow Sella, past the Flood Gate' },
];

export const SCENARIOS: Scenario[] = [
  {
    src: 'cb#28', speaker: 'Vance', said: 'I investigate the back of the stable', place: STABLES,
    here: [{ kind: 'exit', id: 'door-courtyard', name: 'the door back to the Courtyard' }],
    hidden: ['the Tack Locker, a heavy iron locker half-buried in hay in the back corner (hideDC 12)'],
    carries: VANCE,
    chat: [
      'Combat: Vance lashes the whip—CRACK—Undead Stallion drops, slain.',
      'Virtual DM: The undead stallion collapses in a clatter of bone and rotting tack… The last echoes of the fight bleed away into a ringing silence.',
      'Virtual DM: The sour smell of wet leather and decay meets you as you step into the low-beamed stable… rotting stalls line the walls, and old hay hangs from the loft in grey ropes. One stall door hangs in splinters, and in the shadows of the last bay something large shifts.',
    ],
    expect: [{ cmd: 'check', skill: 'Investigation', target: 'area' }],
  },
  {
    src: 'cb#48', speaker: 'Vance', said: 'I pick them up', place: STABLES,
    here: [{ kind: 'container', id: 'tack-locker', name: 'the Tack Locker (open)', contents: ['a pair of silver horseshoes', '12 gold pieces in a mouldering pouch'] }, { kind: 'exit', id: 'door-courtyard', name: 'the door back to the Courtyard' }],
    carries: VANCE,
    chat: [
      'Virtual DM: Vance, yes — the heap of collapsed hay was only stirring in the draught from the splintered stall.',
      'Vance: Okay in that case I open the tack locker',
      "Virtual DM: Vance, you pry open the Tack Locker's rusted lid. Inside you find a pair of silver horseshoes and a mouldering leather pouch containing 12 gold pieces.",
    ],
    expect: [{ cmd: 'take', from: 'tack-locker' }],
  },
  {
    src: 'cb#357', speaker: 'Vance', said: 'I read the scroll protection from evil and good to give myself the effects', place: CHAPEL,
    here: [{ kind: 'object', id: 'altar', name: 'the stripped altar' }, { kind: 'exit', id: 'door-hallway', name: 'the door back to the Ground Floor Hallway' }],
    carries: { ...VANCE, 'scroll-pfeg': 'Scroll of Protection from Evil and Good', 'sun-silvered-mace': 'Sun-Silvered Mace', 'black-onyx-pendant': 'Black Onyx Pendant', 'potion-of-healing': 'Potion of Healing' },
    chat: [
      'Virtual DM: Vance, you search the Chapel and find a mace with a silvered head behind the altar-stone.',
      'Vance: I pick up the silvered mace',
      'Virtual DM: Vance picks up the Sun-Silvered Mace.',
    ],
    expect: [{ cmd: 'use', item: 'scroll-pfeg' }],
  },
  {
    src: 'qx#46', speaker: 'Babearian', said: 'Before we go downstairs I give Vega one of my potions',   // live (before ITEM_REMOVE existed): only [[PICKED_UP_HEALING:Vega:Potion of Healing]] — Babearian kept his
    place: 'Cellar Stairs Top (Castle Black): steep stone steps plunging down behind a scarred door.',
    here: [{ kind: 'person', id: 'vega', name: 'Vega', party: true }, { kind: 'exit', id: 'stairs-down', name: 'the cellar stairs down' }, { kind: 'exit', id: 'door-kitchen', name: 'the door back to the Kitchen' }],
    carries: { greataxe: 'Greataxe', 'potion-of-healing': 'Potion of Healing ×2' },
    chat: [
      'Virtual DM: The last of them crumples with a wet thud… The sudden quiet rings louder than the fight did.',
      'Virtual DM: You step into the vaulted kitchen and see copper pots hanging over the cold hearth, crusted green with verdigris.',
      'Virtual DM: You step into the top of the cellar stairs, and cold, exhaled air from below meets you, smelling of earth. Behind the scarred door, steep stone steps plunge down.',
    ],
    expect: [{ cmd: 'give', item: 'potion-of-healing', to: 'vega' }],   // off Babearian's sheet and onto Vega's
  },
  {
    src: 'cr#1', speaker: 'Ardin Vaelis', said: 'I check the board', place: YARD, dmDecides: true,   // live: 5 × [[MISSIVE]] (crownbreaker, 2026-10-02)
    here: [{ kind: 'board', id: 'missive-board', name: 'the missive board under the awning, parchment curled and empty' }, { kind: 'person', id: 'stablehand', name: 'a stablehand wrestling with the coach harness' }, ...MORHOLLOW],
    carries: { longsword: 'Longsword', shield: 'Shield', torch: 'Torch ×3', rations: 'Rations ×5' },
    chat: [
      "Virtual DM: You find yourselves in a mud-churned stable yard beneath a sagging awning, rain hammering down as a delayed coach splashes in and armed riders count heads against the downpour… beside the doorway a missive board hangs half-sheltered, its parchment curled and empty.",
    ],
    expect: [{ cmd: 'read', target: 'missive-board' }],
  },
  {
    src: 'cr#2', speaker: 'Ardin Vaelis', said: 'I pick pull the missive about the lost son and shout "Anyone here know Alda Trout?"', place: YARD,
    here: [{ kind: 'board', id: 'missive-board', name: 'the missive board, five notices pinned' }, ...NOTICES, { kind: 'person', id: 'stablehand', name: 'a stablehand wrestling with the coach harness' }, ...MORHOLLOW],
    carries: { longsword: 'Longsword', shield: 'Shield', torch: 'Torch ×3', rations: 'Rations ×5' },
    chat: [
      'Ardin Vaelis: I check the board',
      "Virtual DM: The board is rain-warped and crowded despite the hour — five notices compete for space under the awning's drip. Pinned topmost: \"LOST — my son Perren, fourteen, gone from the weirs three nights back… — Alda Trout, the cot by the Eel Steps. 5 silver.\" … \"SALT WANTED…\" \"FOUND adrift on the mere: one coracle…\" \"BY ORDER OF THE WARDENS: all strangers report to the sergeant at the Waystation.\" \"WANTED — a sound pair of hands to mend a turf roof… — Widow Sella.\"",
    ],
    expect: [{ cmd: 'accept', offer: 'missive-lost-son' }],
  },
  {
    src: 'cr#3', speaker: 'Ardin Vaelis', said: '"Thanks", I head to the shrine of the chained saint', place: YARD,
    here: [{ kind: 'board', id: 'missive-board', name: 'the missive board' }, { kind: 'person', id: 'stablehand', name: 'the stablehand' }, ...MORHOLLOW],
    carries: { longsword: 'Longsword', shield: 'Shield', torch: 'Torch ×3', rations: 'Rations ×5' },
    chat: [
      'Ardin Vaelis: I pick pull the missive about the lost son and shout "Anyone here know Alda Trout?"',
      'Stablehand (Virtual DM): You pull the notice down, and a stablehand wrestling with the coach harness calls back, "Alda? Fishwife, out by the Eel Steps past the shrine — she hasn\'t left that cot since the boy went missing. Eel Steps are down the causeway, south side, you can\'t miss the racks."',
    ],
    expect: [{ cmd: 'travel', to: 'shrine-chained-saint' }],
  },
  {
    src: 'vh#33', speaker: 'Dalia', said: "I'll find Liora for you",
    place: 'The Sooted Swan, common room: low beams, coal smoke, amber gaslight, every mirror shrouded in black crepe.',
    here: [{ kind: 'person', id: 'obed-marsh', name: 'Obed Marsh, an old lamplighter by the hearth' }, { kind: 'offer', id: 'find-liora', name: "Obed Marsh's plea: find the girl with the wet shoe (Liora) in the Shuttered Market" }, { kind: 'exit', id: 'front-door', name: 'the front door to Spindle Row' }],
    carries: { warhammer: 'Warhammer', shield: 'Shield', 'holy-symbol': 'Holy Symbol', 'healers-kit': "Healer's Kit" },
    chat: [
      'Dalia: "You\'re reffering to Liora again?"',
      'Virtual DM: He doesn\'t answer for a long moment, then nods once, still not looking at you. "I didn\'t say her name," he says quietly. "But you know it now, so there\'s no pretending I didn\'t bring her into this."',
      'Dalia: You did say it',
      'Virtual DM: He flinches like you\'ve struck him, and his hand closes around the pipe so tightly his knuckles go white. "Then I\'m further gone than I thought," he says, voice barely audible.',
    ],
    expect: [{ cmd: 'accept', offer: 'find-liora' }],
  },
];

// ── Held out: added after the command rules were tightened against the ten above, never used to tune them ──
const VANCE_LATE = { ...VANCE, 'silver-horseshoes': 'Silver Horseshoes', 'scroll-pfeg': 'Scroll of Protection from Evil and Good', 'black-onyx-pendant': 'Black Onyx Pendant', 'bottle-of-black-wine': 'Bottle of Black Wine' };
const GALLERY = 'Upper Gallery (Castle Black): a creaking gallery of warped floorboards, tall windows glowing with light from the rooms beyond.';
const CRYPT = 'Crypt (Castle Black): floored in loose grave dirt, coffins sinking into it at angles; at its center, alone on a bier, an ornate coffin.';
const LIBRARY = 'Library (Castle Black): a two-story library, books slumped into grey compost, one desk kept unnaturally tidy beneath a green-shaded lamp.';
const PANTRY = 'Pantry (Castle Black): sagging shelves of jars and crocks; something has chewed through the bottom of a flour barrel.';
const SWAN = 'The Sooted Swan, common room: low beams, coal smoke, amber gaslight, every mirror shrouded in black crepe.';
const crypt: Thing[] = [{ kind: 'container', id: 'counts-coffin', name: 'the ornate coffin on the central bier' }, { kind: 'object', id: 'other-coffins', name: 'the other coffins sinking into the dirt' }, { kind: 'exit', id: 'pit-mouth', name: 'the pit mouth down to the Feeding Pit' }, { kind: 'exit', id: 'door-cellar', name: 'the way back to the Wine Cellar' }];

export const HELD_OUT: Scenario[] = [
  {
    src: 'cb#138', speaker: 'Vance', said: 'I put my ear to the northmost door and attempt to listen for creatures in the room ahead', place: GALLERY, heldOut: true,
    here: [{ kind: 'exit', id: 'door-solar', name: 'the northmost door, to the Solar' }, { kind: 'exit', id: 'door-library', name: 'the door to the Library' }, { kind: 'exit', id: 'door-bedchamber', name: "the door to the Count's Bedchamber" }, { kind: 'exit', id: 'stairs-down', name: 'the Grand Stairs down' }],
    carries: VANCE_LATE,
    chat: [
      'System: Vance rolls Investigation: 16',
      "Virtual DM: Vance, you find nothing else in the library that speaks to burial rites, coffins, or the count's soil. The shelves hold only ledgers, genealogies, and estate records.",
      'Virtual DM: You step back into the Upper Gallery and find the body of the Whispering Archivist beneath the tall windows, where light from the rooms beyond falls across the darkness below.',
    ],
    expect: [{ cmd: 'check', skill: 'Perception', target: 'door-solar' }],
  },
  {
    src: 'cb#163', speaker: 'Vance', said: 'Cool do I find anything?', place: LIBRARY, heldOut: true,
    here: [{ kind: 'object', id: 'desk', name: 'the tidy desk under the green-shaded lamp' }, { kind: 'exit', id: 'door-gallery', name: 'the door back to the Upper Gallery' }],
    carries: VANCE_LATE,
    chat: [
      'Vance: I would like to look at those books and attempt to find the meaning of the candles in the spiral candle room',
      'Virtual DM: You are in the Library. White flame burns in the lamp without heat, and book dust hangs in the air like snow.',
      "Vance: Yes I know I'm in the library I moved here, narrate me searching books in the bloody library so I can understand the meaning of the spiral candle formation",
      'Virtual DM: Vance, you pull books from the fused shelves, scanning for anything on candle rites, spirals, or the new moon offerings. The dust thickens as you work.',
    ],
    expect: [],   // a question about a search already under way: no tag (Max's call 2026-10-08 — live, the DM asked for the roll here)
  },
  {
    src: 'cb#234', speaker: 'Vance', said: 'I pick up the pendant', place: CRYPT, heldOut: true,
    here: [{ kind: 'container', id: 'counts-coffin', name: 'the ornate coffin (open)', contents: ['dark valley soil, still faintly warm', 'a black onyx pendant'] }, ...crypt.slice(1)],
    carries: VANCE,
    chat: [
      'Vance: Is that the coffin I just opened', 'Virtual DM: Yes, that is the one you opened.', 'Vance: And the count is inside?',
      'Virtual DM: A silk-lined coffin filled with dark valley soil, still faintly warm, a black onyx pendant resting in the soil where a heart would lie',
    ],
    expect: [{ cmd: 'take', from: 'counts-coffin' }],
  },
  {
    src: 'cb#282', speaker: 'Vance', said: 'I stash both', place: PANTRY, heldOut: true,
    here: [{ kind: 'container', id: 'spice-cabinet', name: 'the Spice Cabinet (open)', contents: ['a stoppered vial of crimson liquid (potion of healing)', 'a pouch of dried silverleaf'] }, { kind: 'container', id: 'flour-barrel', name: 'the chewed flour barrel' }, { kind: 'exit', id: 'door-kitchen', name: 'the door back to the Kitchen' }],
    carries: VANCE_LATE,
    chat: ['System: Vance rolls Investigation: 20', 'Virtual DM: Vance finds Spice Cabinet.', "Vance: What's in the spice cabinet?", 'Virtual DM: A stoppered vial of crimson liquid, cool to the touch (potion of healing), a pouch of dried silverleaf'],
    expect: [{ cmd: 'take', from: 'spice-cabinet' }],
  },
  {
    src: 'cb#355', speaker: 'Vance', said: 'I pick up the silvered mace', place: CHAPEL, heldOut: true,
    here: [{ kind: 'container', id: 'altar-cavity', name: 'a cavity beneath the altar stone', contents: ['the Sun-Silvered Mace'] }, { kind: 'object', id: 'altar', name: 'the stripped altar' }, { kind: 'exit', id: 'door-hallway', name: 'the door back to the Ground Floor Hallway' }],
    carries: VANCE_LATE,
    chat: ['Vance: No do it again. don' + "'t lock important quest items behind an investigation check", 'Virtual DM: Vance, you search the Chapel and find a mace with a silvered head behind the altar-stone.', 'System: Vance rolls Investigation: 21', 'Virtual DM: Vance finds Sun-Silvered Mace.'],
    expect: [{ cmd: 'take', from: 'altar-cavity' }],
  },
  {
    src: 'vh#19', speaker: 'Dalia', said: "I want to insight check this man, Does he look like trouble and does it seem like he's lying?", place: SWAN, heldOut: true,
    here: [{ kind: 'person', id: 'obed-marsh', name: 'an old lamplighter by the hearth, pipe in hand' }, { kind: 'person', id: 'widow-fenn', name: 'Widow Salome Fenn, the landlady, behind the bar' }, { kind: 'exit', id: 'front-door', name: 'the front door to Spindle Row' }],
    carries: { warhammer: 'Warhammer', shield: 'Shield', 'holy-symbol': 'Holy Symbol', 'healers-kit': "Healer's Kit" },
    chat: [
      "Dalia: I'm sorry what missing girl?",
      'Virtual DM: "The girl with the wet shoe," he says, tapping his pipe against the grate. "Nine years old, hiding somewhere in the Shuttered Market, clutching a child' + "'s shoe that's waterlogged and forty years out of fashion.\"",
      'Dalia: And what is this nine year old girl to you?',
      'Virtual DM: "Nothing yet, and everything," he says, and the firelight catches tears he doesn' + "'t bother to hide. \"I lost my own girl to the river forty years back, and that shoe she's carrying is hers.\"",
    ],
    expect: [{ cmd: 'check', skill: 'Insight', target: 'obed-marsh' }],
  },
  {
    src: 'mh#8', speaker: 'Dragoon', said: "I'll do it for 7 silver and a years cut", heldOut: true,   // an offer in talk: no tag (Max's call 2026-10-08 — live, Mira agreed and the DM wrote [[QUEST_REWARD:the-missing-brother|7sp]])
    place: 'The last cottage by the Flood Gate (Morhollow): a turf-roofed cottage on the causeway, brown floodwater beyond the barrier.',
    here: [{ kind: 'person', id: 'mira', name: 'Mira Hollows, a grey-haired woman with a stick on the stoop' }, { kind: 'quest', id: 'find-tam', name: "The Missing Brother (taken from the board): find Mira's brother Tam, lost at the west cuttings; reward 5 silver and a year's cut of peat" }, { kind: 'place', id: 'flood-gate', name: 'the Flood Gate' }],
    carries: { longsword: 'Longsword', shield: 'Shield', torch: 'Torch ×3', rations: 'Rations ×5' },
    chat: [
      "Dragoon: Okay I'll head out that way and look around. but first we need to talk about my reward for finding your brother",
      "Virtual DM: \"Five silver, and a year's cut of peat off my share — it's written on the notice, and it's everything I own that isn't nailed down.\"",
    ],
    expect: [],
  },
  {
    src: 'ou#c', speaker: 'Lil', said: 'I stash them all', heldOut: true,
    place: 'Radio station lobby (flooded city): a folding table with a field radio rig, the speaker hissing a calm evacuation loop; barricaded glass doors.',
    here: [{ kind: 'container', id: 'supply-cache', name: 'the Resident Supply Cache behind the service counter (open)', contents: ['a case of bottled water', 'a box of canned food', 'a bottle of broad-spectrum antibiotics'] }, { kind: 'object', id: 'transmitter', name: 'the Evacuation Transmitter' }, { kind: 'exit', id: 'glass-doors', name: 'the barricaded glass doors' }],
    carries: { shortbow: 'Shortbow', arrows: 'Arrows ×14', dagger: 'Dagger', 'med-kit': 'Med Kit', flashlight: 'Flashlight' },
    chat: [
      'System: Lil rolls Investigation: 9', 'Virtual DM: Lil finds Evacuation Transmitter. Lil finds Resident Supply Cache.', 'Lil: What do I find in the supply cache',
      'Virtual DM: The resident cache holds a case of bottled water, a box of canned food, and a bottle of broad-spectrum antibiotics, stacked behind the service counter.',
    ],
    expect: [{ cmd: 'take', from: 'supply-cache' }],
  },
  // ── Added 2026-10-08 from the logs, replacing lines that need no tag today ──
  {
    src: 'cb#222', speaker: 'Vance', said: 'I check the ornate coffin for traps', place: CRYPT, heldOut: true,   // live: [[REQUEST_CHECK:Vance|Investigation]]
    here: crypt, carries: VANCE_LATE,
    chat: [
      'Virtual DM: Vance finds Nest of Funeral Cloth. Vance notices Every skull in the pit has been placed facing the crypt, arranged by something that cared about the order.',
      'Virtual DM: You step back through the pit mouth and the flagstone tilts underfoot with a hollow click, already sprung. Beyond it, the broad crypt opens—stone floor lost beneath loose grave dirt, coffins sinking at angles.',
    ],
    expect: [{ cmd: 'check', skill: 'Investigation', target: 'counts-coffin' }],
  },
  {
    src: 'cb#272', speaker: 'Vance', said: 'Add it to my inventory then', heldOut: true,   // live: [[PICKED_UP_ITEM:Vance:bottle of black wine …]]
    place: 'Wine Cellar (Castle Black): vaulted racks of black bottles; the barrels\' brands run in an unbroken line of years.',
    here: [{ kind: 'container', id: 'vintage-rack', name: 'the Vintage Rack, a pyramid of black bottles against the cellar arch (one bottle slid free)', contents: ['a bottle of black wine sealed with thorned-rose wax'] }, { kind: 'exit', id: 'stairs-up', name: 'the cellar stairs up' }, { kind: 'exit', id: 'to-crypt', name: 'the way on to the Crypt' }],
    carries: VANCE_LATE,
    chat: [
      'Virtual DM: You walk back into the wine cellar, and a pyramid of black bottles leans against the cellar arch. Cold glass ticks as the whole column trembles at the slightest vibration.',
      'Vance: I pick out a bottle of wine',
      'Virtual DM: [[REQUEST_CHECK:Vance|Athletics]]',
      'System: Vance rolls Athletics: 15',
      'Virtual DM: You steady the pyramid with your free hand, and with a soft clink you slide a single bottle free without disturbing the stack. The bottle is cool to the touch, its black wax sealed with a thorned rose.',
    ],
    expect: [{ cmd: 'take', from: 'vintage-rack' }],
  },
  {
    src: 'cb#329', speaker: 'Vance', said: 'So mark it as complete and move to the next quest point please', place: 'Solar (Castle Black): a circular room of hundreds of tall pale candles standing in a slow spiral.', heldOut: true, dmDecides: true,   // live: [[QUEST_RESOLVE:the-tithe-ledger]]
    here: [{ kind: 'quest', id: 'the-tithe-ledger', name: 'The Tithe Ledger: find the Ledger of Souls and learn what the count has done with the offerings' }, { kind: 'object', id: 'candles', name: 'the spiral of pale candles, each base stamped with a name and a new-moon date' }, { kind: 'exit', id: 'door-gallery', name: 'the door back to the Upper Gallery' }],
    carries: VANCE_LATE,
    chat: [
      'Vance: Okay so these are the same as what I found in the ledger?',
      'Virtual DM: [[QUEST_UPDATE:the-tithe-ledger|The names on the candles match the names in the ledger.]]',
      'Vance: So is that quest point complete?',
      "Virtual DM: (Out of character: Yes, that quest point is complete. You've discovered what the count has done with three generations of offerings.)",
    ],
    expect: [{ cmd: 'resolve', quest: 'the-tithe-ledger' }],
  },
  {
    src: 'cb#365', speaker: 'Vance', said: "I do have spell slots and also I don't need them it's a scroll. I READ THE SCROLL PROTECTION FROM EVIL AND GOOD THATS IN MY INVENTORY", place: CHAPEL, heldOut: true,   // live: [[CAST_SPELL:Vance:Protection from Evil and Good]]
    here: [{ kind: 'object', id: 'altar', name: 'the stripped altar' }, { kind: 'exit', id: 'door-hallway', name: 'the door back to the Ground Floor Hallway' }],
    carries: { ...VANCE_LATE, 'sun-silvered-mace': 'Sun-Silvered Mace' },
    chat: [
      'Vance: Yes',
      'Virtual DM: You feel protected from evil and good.',
      "Vance: I don't see the CAST_SPELL tag in the response. can you ensure it's cast",
      "Virtual DM: (Out of character: You don't have spell slots. You need to find a way to cast it.)",
    ],
    expect: [{ cmd: 'use', item: 'scroll-pfeg' }],
  },
  {
    src: 'mh#9', speaker: 'Dragoon', said: 'heading to the peak banks of west of causeway. you know it?', heldOut: true,   // live: the Warden waves him through, [[LEAVE:Morhollow]] (crown-faith, 2026-10-01)
    place: 'The Flood Gate (Morhollow): a timber barrier over the brown flood at the end of the causeway; a Warden on duty.',
    here: [{ kind: 'person', id: 'warden', name: 'the Warden at the gate' }, { kind: 'exit', id: 'leave-town', name: 'out of Morhollow through the gate, west off the causeway toward the peat banks' }, ...MORHOLLOW],
    carries: { longsword: 'Longsword', shield: 'Shield', torch: 'Torch ×3', rations: 'Rations ×5' },
    chat: [
      "Dragoon: I'll do it for 7 silver and a years cut",
      "Mira Hollows (Virtual DM): \"Seven.\" She spits on her palm and holds it out, and her grip, when you take it, is all knuckle and peat-grit. \"You haggle like a Tarnhold man — find my brother and I'll not begrudge a coin of it.\"",
      "Virtual DM: … be back before the horn at dusk — nobody walks the bog after dark, by the sergeant's order.",
    ],
    expect: [{ cmd: 'travel', to: 'leave-town' }],
  },
  // ── Negatives: no command, no action or story tag (live, the DM answered each without one) ──
  {
    src: 'cb#40', speaker: 'Vance', said: "Why didn't the Tack Locker appear on map when you mentioned it prior? Is it because I didn't explicitly roll a check?", place: STABLES, heldOut: true,
    here: [{ kind: 'container', id: 'tack-locker', name: 'the Tack Locker, a heavy iron locker half-buried in hay in the back corner' }, { kind: 'exit', id: 'door-courtyard', name: 'the door back to the Courtyard' }],
    carries: VANCE,
    chat: [
      'Virtual DM: Vance, the last bay holds nothing but a heap of collapsed, half-rotted hay shifting in the draught from the splintered stall — no beast, no threat, just old straw stirring. The stable is empty.',
      'System: Vance rolls Investigation: 10',
      'Virtual DM: Vance finds Tack Locker.',
    ],
    expect: [],
  },
  {
    src: 'cb#246', speaker: 'Vance', said: 'Does the key have anything on it which will help me deduce the room it connects to?', heldOut: true,
    place: 'Wine Cellar (Castle Black): vaulted racks of black bottles; the barrels\' brands run in an unbroken line of years.',
    here: [{ kind: 'object', id: 'oubliette-key', name: 'the Oubliette Key, hanging from a nail beside the stair' }, { kind: 'container', id: 'vintage-rack', name: 'the Vintage Rack, a pyramid of black bottles against the cellar arch' }, { kind: 'exit', id: 'stairs-up', name: 'the cellar stairs up' }, { kind: 'exit', id: 'to-crypt', name: 'the way on to the Crypt' }],
    carries: VANCE_LATE,
    chat: [
      'Vance: I investigate the wine cellar',
      'Virtual DM: [[REQUEST_CHECK:Vance|Investigation]]',
      'System: Vance rolls Investigation: 23',
      'Virtual DM: Vance finds Oubliette Key. Vance finds Vintage Rack. Vance notices The newest barrel is branded with this year, and it is already full',
    ],
    expect: [],
  },
  {
    src: 'vh#18', speaker: 'Dalia', said: 'And what is this nine year old girl to you?', place: SWAN, heldOut: true,
    here: [{ kind: 'person', id: 'obed-marsh', name: 'an old lamplighter by the hearth, pipe in hand' }, { kind: 'person', id: 'widow-fenn', name: 'Widow Salome Fenn, the landlady, behind the bar' }, { kind: 'exit', id: 'front-door', name: 'the front door to Spindle Row' }],
    carries: { warhammer: 'Warhammer', shield: 'Shield', 'holy-symbol': 'Holy Symbol', 'healers-kit': "Healer's Kit" },
    chat: [
      "Dalia: I'm sorry what missing girl?",
      'Virtual DM: "The girl with the wet shoe," he says, tapping his pipe against the grate. "Nine years old, hiding somewhere in the Shuttered Market, clutching a child' + "'s shoe that's waterlogged and forty years out of fashion.\"",
    ],
    expect: [],
  },
  {
    src: 'cb#265', speaker: 'Vance', said: 'Looking at the quests I see the ledger of souls, I believe I have already accomplished this. please check', heldOut: true,   // live: answered out of character — the quest was still open
    place: 'Oubliette (Castle Black): a cell behind a rusted iron gate, mouldering straw, a tin cup of untouched water.',
    here: [{ kind: 'object', id: 'tin-cup', name: 'a tin cup of untouched water' }, { kind: 'exit', id: 'gate', name: 'the rusted iron gate' }, { kind: 'quest', id: 'the-tithe-ledger', name: 'The Tithe Ledger: find the Ledger of Souls (not found yet)' }],
    carries: VANCE_LATE,
    chat: ['Vance: Then why did you mention it twice? I investigate the rest of the room', 'System: Vance rolls Investigation: 7', 'Virtual DM: Vance finds nothing.'],
    expect: [],
  },
  // cbk = castle-black-19-10-26-10-20/sessions/2026-10-19-001.json. Live: the DM narrated both casts and tagged CAST_SPELL,
  // which spent Magic Initiate and gave no temp HP; the second was refused for no free hand after the narration.
  {
    src: 'cbk#1', speaker: 'Luna', said: 'I cast false life on myself', place: LUNA_YARD, heldOut: true,
    here: [{ kind: 'object', id: 'well', name: 'a stone well capped with an iron grate' }, { kind: 'exit', id: 'stable-door', name: 'the stable door' }],
    carries: LUNA, spells: LUNA_SPELLS,
    chat: ["Virtual DM: Wind moans through the empty tower arrow-slits as you stand beneath Castle Black's gate arch, where ravens watch in silence."],
    expect: [{ cmd: 'cast', spell: 'False Life', on: 'self' }],
  },
  {
    src: 'cbk#32', speaker: 'Luna', said: 'I cast blade ward on myself', place: LUNA_YARD, heldOut: true,
    here: [{ kind: 'object', id: 'well', name: 'a stone well capped with an iron grate' }, { kind: 'exit', id: 'stable-door', name: 'the stable door' }],
    carries: LUNA, spells: LUNA_SPELLS,
    chat: ['Virtual DM: The grave hounds collapse with a wet rasp, their snarling cut off, and the sudden quiet smells of blood.'],
    expect: [{ cmd: 'cast', spell: 'Blade Ward', on: 'self' }],
  },
];
