import { PLOT_HOOK_TAGS, GENRE_SETTINGS, GENRE_TONES, GENRE_SETTING_DESCRIPTIONS, GENRE_TONE_DESCRIPTIONS, PASSING_PLACES, SEARCH_PLACES, playable, enabledSourceSet } from 'shared';
import { CLEAR_PROSE } from './clearProse.ts';
import { PARTY_JOB } from './quests/planPrompts.ts';

type CampaignType = 'campaign' | 'one-shot' | 'dungeon-crawl';

// ── Shared lore instruction ───────────────────────────────────────────────────
// Appended to both prompts. Tells the model to honour named IPs when present
// without assuming every campaign is based on one.
const LORE_INSTRUCTION = `Read each tag for HOW it references something:
- "Set in X" / "in the world of X" / a bare setting or historical era (e.g. "Medieval", "Feudal Japan"): the campaign takes place there. Use X's established lore, proper nouns, and named locations — real names and details, not generic substitutes.
- "Inspired by X" / "like X" / "in the style of X": X is a creative influence ONLY. Borrow its premise archetype, genre, mood, pacing, and kind of threat or scenario (e.g. an isolated village with a creeping rural horror, not its literal castle). Do NOT use X's character names, place names, factions, or plot events — invent original names and places that carry the same feel.
Only draw on a named IP when a tag names it. A genre, era, or tone tag (e.g. "grim fantasy", "war of five kingdoms") is NOT a reference to any particular franchise — never import characters, houses, places, or plot from a famous work just because the tags resemble it; invent original names instead.
For original or custom worlds, apply the same level of specificity using invented names and concrete details.`;

/** Player-chosen gender and appearance as prompt lines (each on its own line, leading newline) — empty when neither is set. */
export function looksLines(c: { gender?: string | undefined; appearance?: string | undefined }): string {
  return [
    c.gender && `Gender: ${c.gender === 'Other' ? 'Other (use they/them)' : c.gender}`,
    c.appearance?.trim() && `Appearance: ${c.appearance.trim()}`,
  ].filter(Boolean).map(l => `\n${l}`).join('');
}

export function buildBackstoryCheckPrompt(
  worldLore: string,
  concept: { name: string; species: string; background: string; characterClass: string; backstory: string; gender?: string | undefined; appearance?: string | undefined },
): string {
  return `You are a tabletop RPG session-zero advisor. Judge how well a player's character concept fits the TONE AND FEEL of the world below.

GM-ONLY WORLD LORE (the player has not seen this and must not learn it from you):
${worldLore || '(no world lore has been established yet — score based on internal consistency and genre fit only)'}

CHARACTER CONCEPT:
Name: ${concept.name || '(unnamed)'}
Species: ${concept.species || '(unspecified)'}${looksLines(concept)}
Background: ${concept.background || '(unspecified)'}
Class: ${concept.characterClass || '(unspecified)'}
Backstory: ${concept.backstory || '(none written yet)'}

Use the lore only to understand the world's genre, mood, register, technology/magic level, and cultures. Judge fit on:
- Tone and feel: does the backstory read like it belongs in this kind of world (its mood, its register, the kind of horror/wonder/grit it trades in)?
- Contradictions: does anything the player invented flatly contradict how the world works (e.g. a sunlit harbour city in a world with no sea)? Invented people, places, cults, gods, and history are GOOD — players adding lore is encouraged as long as it complements the world.
- Scale: is this a starting character, not already a legend or the world's saviour?
Do NOT penalise a backstory for not mentioning the world's factions, places, NPCs, or events. A backstory with no world references that matches the tone should score 70+.

Hard rules for everything you write (verdict, issues, suggestions):
- Never use a proper noun from the world lore.
- Never mention, hint at, or allude to the world's factions, NPCs, locations, history, secrets, or current events.
- Suggestions are about tone, framing, and hook strength (e.g. "lean the cult's language toward cold bureaucracy rather than fire-and-brimstone"), never about wiring the character into specific lore.

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "score": number (0-100, integer, how well the concept fits the world's tone and feel),
  "verdict": "string — one sentence summary of the fit",
  "issues": ["string — a tonal mismatch or contradiction, if any"],
  "suggestions": ["string — a concrete tone/framing change that would raise the score"]
}

If the concept already fits well, return an empty issues array and 1-2 small flavour suggestions rather than forcing problems that aren't there.`;
}

// The wizard's own pickers (shared playable()) — constrains the model to options the player can immediately
// pick from the tiles. Outside development, only the SRD subset: Artificer, Aasimar and Gem dragonborn exist but
// are hidden from players. Skills mirror the client's SKILLS list (client character-creation/srd.ts).
// SRD content only, whatever sources are on: this text sits in a cached prompt prefix.
const { classes: CONCEPT_CLASSES, species: CONCEPT_SPECIES, subspecies: CONCEPT_SUBSPECIES } = playable(enabledSourceSet([]));
const CONCEPT_SKILLS = ['Athletics', 'Acrobatics', 'Sleight of Hand', 'Stealth', 'Arcana', 'History', 'Investigation', 'Nature', 'Religion', 'Animal Handling', 'Insight', 'Medicine', 'Perception', 'Survival', 'Deception', 'Intimidation', 'Performance', 'Persuasion'];
// Classes whose Spellcasting feature is actually active at character level 1 in 2024 rules. Rogue
// (Arcane Trickster) and Fighter (Eldritch Knight) only gain spells at level 3 via subclass, and
// Barbarian/Monk never get spells at all — so none of those satisfy a "casts spells from level 1"
// requirement, however tempting the flavor fit.
const CONCEPT_LEVEL_ONE_CASTERS = ['Bard', 'Cleric', 'Druid', 'Paladin', 'Ranger', 'Sorcerer', 'Warlock', 'Wizard'];

export function buildCharacterConceptPrompt(concept: string): string {
  return `You are a tabletop RPG session-zero advisor helping a total beginner turn a character fantasy into an actual D&D 2024 (5.5e) character build.

PLAYER'S CONCEPT (their own words):
${concept}

Step 1 — before choosing anything, list out any explicit HARD mechanical requirements the player stated (e.g. "spells from level 1", "must dual-wield", "must wear heavy armor"). Every one of the 3 builds below must satisfy every hard requirement using rules and features that actually apply AT CHARACTER LEVEL 1 — a subclass feature gained later (e.g. Rogue's Arcane Trickster or Fighter's Eldritch Knight, both level 3) does NOT satisfy a "from level 1" requirement. If the concept requires casting spells from level 1, only choose from these classes, which are the only ones with an active Spellcasting feature at level 1: ${CONCEPT_LEVEL_ONE_CASTERS.join(', ')}.

Then suggest exactly 3 distinct, concrete builds that could bring this concept to life. Each build must use only real D&D 2024 options so the player can pick it straight from the character creator:
- class: exactly one of: ${CONCEPT_CLASSES.join(', ')}
- species: exactly one of: ${CONCEPT_SPECIES.join(', ')}
- subspecies: required and must be exactly one of that species's lineages if it has any (${Object.entries(CONCEPT_SUBSPECIES).map(([sp, subs]) => `${sp}: ${subs.join('/')}`).join('; ')}); otherwise null. Never credit a trait that only one lineage grants (e.g. a bonus cantrip, a specific resistance) to the species in general — name the exact lineage that grants it and put it here.
- skills: 2-4 from: ${CONCEPT_SKILLS.join(', ')}
- spells: 2-4 real D&D 2024 spell names that fit the class and concept (empty array if the class/build has no spells, e.g. a non-caster Fighter or Barbarian build)

Write for someone who has never played D&D before — plain English, no unexplained jargon. "reason" must justify BOTH the class AND the species/lineage choice specifically against this concept (not generic flavor text, not just restating the concept) — if a species is arbitrary and isn't earning its place (no trait, culture, or flavor reason tying it to the concept), pick Human instead of a random exotic species.

Make the 3 builds meaningfully different from each other (different class, or same class played a very different way) so the player has a real choice.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "summary": "string — one warm sentence reflecting back what kind of character they're imagining",
  "options": [
    { "class": "string", "species": "string", "subspecies": "string or null", "skills": ["string"], "spells": ["string"], "reason": "string" }
  ]
}`;
}

export const BACKSTORY_HOOKS = ['tragedy', 'mystery', 'ambition', 'schooling or training'] as const;

// Shared by generate + rewrite. The world lore is GM-only — backstories set the character's
// starting point in the world's tone, and the VDM ties them into specifics later in play.
const BACKSTORY_CONTENT_RULES = `Structure:
- First: who the character was before the event that set them on their path — home, people, daily life, what they cared about.
- Then: the event that is still unresolved, or the reason that called them to adventure.

Rules:
- The world lore is GM-only. Use it only to match the world's tone, mood, register, and technology/magic level. Never use its proper nouns, and never mention its factions, NPCs, locations, history, secrets, or current events.
- Invent the character's own people, places, and history freely — these are open threads the GM will later tie into the world.
- Anything about where they are headed next stays light and vague. This is where their story begins, not ends.
- End on an open thread: an unanswered question, a person still out there, a promise not yet kept.
- A starting adventurer, not a legend — no world-saving deeds, no famous names.
- No headers, no bullet points, no markdown, no preamble — return only the backstory text itself.`;

export function buildBackstoryGeneratePrompt(
  worldLore: string,
  concept: { name: string; species: string; background: string; characterClass: string; gender?: string | undefined; appearance?: string | undefined },
  hook: typeof BACKSTORY_HOOKS[number],
): string {
  return `You are a tabletop RPG writer. Write a short character backstory that fits the tone and feel of the world below.

GM-ONLY WORLD LORE:
${worldLore || '(no world lore has been established yet — invent grounded, genre-appropriate details)'}

CHARACTER CONCEPT:
Name: ${concept.name || '(unnamed — invent a fitting name)'}
Species: ${concept.species || '(unspecified — pick one that fits the world)'}${looksLines(concept)}
Background: ${concept.background || '(unspecified — pick one that fits the world)'}
Class: ${concept.characterClass || '(unspecified — pick one that fits the world)'}

The event that sets them on their path is built on this hook: ${hook}.

${BACKSTORY_CONTENT_RULES}

Write EXACTLY 2 paragraphs of prose — paragraph 1 is who they were before, paragraph 2 is the unresolved event or call to adventure.`;
}

export function buildBackstoryRewritePrompt(
  worldLore: string,
  concept: { name: string; species: string; background: string; characterClass: string; backstory: string; gender?: string | undefined; appearance?: string | undefined },
  suggestions: string[],
): string {
  return `You are a tabletop RPG editor. Rewrite a player's character backstory so it better fits the tone and feel of the world below, applying the suggestions given.

GM-ONLY WORLD LORE:
${worldLore || '(no world lore has been established yet — keep the tone genre-appropriate)'}

CHARACTER CONCEPT:
Name: ${concept.name || '(unnamed)'}
Species: ${concept.species || '(unspecified)'}${looksLines(concept)}
Background: ${concept.background || '(unspecified)'}
Class: ${concept.characterClass || '(unspecified)'}

PLAYER'S BACKSTORY:
${concept.backstory}

SUGGESTIONS TO APPLY:
${suggestions.map(s => `- ${s}`).join('\n')}

This is the player's story. Keep EVERY piece of player information and every plot point — all named people, places, events, relationships, and motivations they wrote. Do not drop, replace, or contradict any of them. Condense wording and adjust tone and framing only; where a suggestion would require removing player content, reframe that content instead. Names the player wrote themselves stay, even if they also appear in the lore — just don't add any new ones from it.

${BACKSTORY_CONTENT_RULES}

Write between 2 and 4 paragraphs of prose.`;
}

export function buildBackstoryExtractPrompt(
  worldLore: string,
  character: { name: string; species: string; background: string; class: string; backstory?: string; gender?: string | undefined; appearance?: string | undefined },
  anchors: string,
): string {
  return `You are a tabletop RPG world-builder. A new player character has just joined the campaign. Read their backstory and extract concrete world content from it, so the character feels like they already belong in this world rather than being bolted on.

WORLD LORE (current):
${worldLore || '(no world lore established yet)'}

PLACES THAT EXIST (slug — name, with the town it is in):
${anchors}

NEW PARTY MEMBER:
Name: ${character.name}
Species: ${character.species}${looksLines(character)}
Background: ${character.background}
Class: ${character.class}
Backstory: ${character.backstory || '(none provided)'}

Extract everything the backstory actually introduces — and lean towards more, not fewer: nothing it names or clearly implies should be missed, and nothing unrelated should be invented. Be exhaustive about people.
- NPCs: every person, companion, rival, mentor, relative or animal it names or implies. A named group (a coven, a crew, a family) is one NPC per member — three hags are three NPCs, each with their own name, look and manner — never a single NPC standing in for the group.
- Places: where each NPC can be found. Prefer one of the PLACES THAT EXIST (by slug) when it fits. When the backstory implies somewhere that doesn't exist yet — a hag's bog hut, a hometown, a ferryman's teahouse — invent it in "locations", grounded and specific to the world lore. A new place that belongs inside an existing town gives that town's slug in "inTown"; one out in the wilds leaves it null. Every NPC must have a place: an existing slug or the name of one of your new locations.
- Standing conditions: debts, bindings, oaths and curses that are not a single task ("the hags can summon him at will") are NOT quests. Record them as the NPC's "holdOnCharacter" — what they can do, when, and what a typical summons asks. The DM will turn one into a concrete quest in play.
- Quests: only concrete, completable asks with a target and a stake ("the hags want an aboleth named Mu'hmm killed", "find the brother who vanished at the weirs"). Name the NPC the quest hangs off. If the backstory contains none, return no quests — do not manufacture one.
If the backstory is empty or too thin to extract anything, return empty arrays.

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "npcs": [
    { "name": "string", "role": "string — their relation to the character, e.g. 'niece', 'hunting hound', 'estranged mentor'", "race": "string — a species with lineages names the lineage too, e.g. 'Wood Elf'", "gender": "Male or Female", "occupation": "string", "personality": "string — 2-3 specific traits", "motivation": "string", "secret": "string, or empty if none", "factionAffiliation": "string or null", "place": "an existing slug, or the name of one of your locations", "holdOnCharacter": "string, or empty" }
  ],
  "locations": [
    { "name": "string", "description": "string — grounded, specific, consistent with the world lore's tone and geography", "inTown": "existing town slug, or null" }
  ],
  "quests": [
    { "id": "kebab-slug", "name": "string — short, player-facing", "description": "string — 1-2 sentences, what the party knows or is being asked to do", "npc": "name of the NPC it hangs off" }
  ]
}`;
}

// Classifies a new campaign into the fixed setting/tone sets that key the reusable tile art (see
// dungeon/genreTiles.ts). Only ever used for tile lookup — never shapes story or narration.
export function buildGenreClassificationPrompt(tags: string[]): string {
  const settings = GENRE_SETTINGS.map(s => `- ${s}: ${GENRE_SETTING_DESCRIPTIONS[s]}`).join('\n');
  const tones = GENRE_TONES.map(t => `- ${t}: ${GENRE_TONE_DESCRIPTIONS[t]}`).join('\n');
  return `Classify a tabletop RPG world by what its locations physically look like, so matching floor art can be reused. Campaign tags: ${tags.join(', ')}

SETTING (the era and technology the floors and walls come from):
${settings}

TONE (how those surfaces are treated):
${tones}

Rules:
- Judge by what the world described by the tags is actually like, never by matching words — a tag like "Brothers Grim" does not make a world grim.
- grim vs horror: if the main threat is people or circumstance, grim. If it is something unnatural or monstrous, horror.
- War or conflict alone is not grim — grim needs actual grit, bleakness, or hardship. A heroic war with knights and dragons is standard.
- Named IPs, films, games, and historical eras count: place them where their real look belongs.
- You must choose from the lists above. If nothing fits well, pick the closest and say so in fit/fitNote.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "setting": "one of: ${GENRE_SETTINGS.join('|')}",
  "tone": "one of: ${GENRE_TONES.join('|')}",
  "fit": "good or poor — poor if the closest options are a stretch",
  "fitNote": "string — only when fit is poor: one line on what the world's look needs that no option covers"
}`;
}

export function buildConceptsPrompt(tags: string[], type: CampaignType): string {
  if (type === 'one-shot') {
    return `${CLEAR_PROSE}

You are a tabletop RPG designer. Generate exactly 3 distinct one-shot adventure concepts inspired by these tags: ${tags.join(', ')}.

Each concept must be self-contained — playable and resolvable in a single 3–4 hour session. Name the setting and its central conflict or tension — what's wrong, who's driving it. Avoid vague atmosphere — be concrete about the conflict. Do NOT reveal the inciting event, plot twists, or how the session resolves — that's for players to discover at the table, not a spoiler on a concept card.

${LORE_INSTRUCTION}

Return ONLY a JSON array — no markdown, no explanation:
[
  { "name": "string — punchy title that signals the tone", "description": "string — 2 sentences: the setting and its central conflict — enough to hook a player, not what happens or how it resolves" },
  { "name": "...", "description": "..." },
  { "name": "...", "description": "..." }
]`;
  }

  return `You are a world-building expert for tabletop RPGs. Generate exactly 3 distinct sandbox world concepts inspired by these tags: ${tags.join(', ')}.

Each concept is pure world-building: the setting itself — its tone, genre, geography, culture, and atmosphere. What kind of place this is, what it looks and feels like to stand in it.

${LORE_INSTRUCTION}

Return ONLY a JSON array — no markdown, no explanation:
[
  { "name": "string — title that signals the world's tone and genre", "description": "string — 2 sentences of pure world-building: the setting, its atmosphere, and defining flavour" },
  { "name": "...", "description": "..." },
  { "name": "...", "description": "..." }
]`;
}

/** One-shots only — a campaign world is built in passes (buildWorldSeedPrompt and friends). */
export function buildWorldGenPrompt(tags: string[], conceptName: string, conceptDescription: string): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG designer. Build a tight, self-contained one-shot adventure setting based on this concept.

Concept: "${conceptName}" — ${conceptDescription}
Tags: ${tags.join(', ')}

${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "world": {
    "name": "string",
    "overview": "string — 1 paragraph: what this world is, what is actively breaking down, and why today specifically is the moment everything changes. Use proper nouns.",
    "history": "string — 2–3 specific named events (with actors and consequences) that explain how the crisis came to be",
    "currentState": "string — the inciting incident: name exactly what just happened, where, and to whom. This is the trigger that pulls players in.",
    "hooks": ["string — a concrete situation players could stumble into in the first hour", "string — another hook", "string — a third hook"],
    "countdown": "string — one bad outcome that will occur within a day or two of in-game time unless players intervene; name who is driving it and what the consequence is"
  },
  "geography": {
    "regions": [
      { "name": "string", "description": "string", "keyLocations": [{ "name": "string", "description": "string" }] }
    ],
    "startingLocation": { "name": "string — a specific named place, not 'abandoned warehouse'", "description": "string — reference notes on the place, not a narrated scene. Two short parts, each on its own line: 'Arrival:' the specific room or spot the party first stands in and only what is directly perceivable from there; 'Elsewhere here:' other rooms, floors, and what is going on behind closed doors — kept separate so the DM reveals them only when the party goes there. Grounded in the world's specifics. Session 1 opens at the Arrival spot." }
  },
  "factions": [
    { "name": "string", "description": "string", "goals": "string", "methods": "string" }
  ],
  "npcs": [
    {
      "name": "string", "role": "string", "race": "string — a species with lineages names the lineage too, e.g. 'Wood Elf'", "gender": "Male or Female", "occupation": "string",
      "personality": "string — 2–3 specific traits that would visibly show up at the table",
      "motivation": "string — what they want and the personal reason behind it",
      "secret": "string — a piece of hidden information that, if revealed to players, would directly alter another NPC's behaviour or a faction's plans",
      "factionAffiliation": "string or null",
      "crossFactionTie": "string or null — a named relationship or tension with someone outside their own faction"
    }
  ],
  "scenario": {
    "objective": "string — the clear, concrete goal players must achieve to end the session successfully",
    "climax": "string — the specific confrontation or revelation that ends the adventure",
    "resolution": "string — what a successful outcome looks like and what one thing is deliberately left open"
  },
  "acts": [
    { "act": 1, "conditions": ["string — concrete, observable story event that must occur to advance (e.g. 'The villain's identity revealed to the players')"] },
    { "act": 2, "conditions": ["string — final act completion condition"] }
  ],
  "initialQuests": [
    { "id": "kebab-slug", "name": "Quest Name", "description": "string — 1-2 sentences, player-facing, what the party knows or is being asked to do" }
  ],
  "startingTime": "HH:MM — the in-world time when play begins (e.g. '09:00' for morning, '20:30' for evening)"
}

Requirements: 4–6 factions, 8–12 NPCs. Keep scope tight — one location cluster, one central conflict, one session. Every element should directly serve the scenario objective. Do NOT pad with backstory that has no bearing on the session. initialQuests: 4–8 hooks the DM will surface during play.

This document is for the DM's eyes only — climax, resolution, and secrets are meant to be discovered at the table, not disclosed to players ahead of play.`;
}

// ── Layered campaign world generation (worldGen.ts) ──────────────────────────────────────────────
// Planning VDM (docs/VDM-ROLES.md). Pass 1 builds the frame — regions, their factions, every
// settlement and wilderness site with a short brief — then seeds the starting settlement while the
// players wait. Pass 2 (background) works out how each place actually runs. Pass 3 (background)
// seeds every other settlement from that lore. Later passes only add places INSIDE a settlement —
// a new hex would reshape the terrain under the players (terrain is derived from placed places).

/** Where session one opens — picked server-side, one per campaign. Left to the model, it's a
 * tavern with a widow nearly every time. Genre-neutral: the model dresses it for the world. */
export const STARTING_SCENES = [
  'a caravan or transport yard at first light, as a convoy is being loaded',
  'the steps of a temple or shrine during a crowded festival',
  'a customs hall or checkpoint at a busy harbour or gate',
  'a guard post at the edge of town, as a patrol comes back short-handed',
  'an auction or market-day sale that turns heated',
  'a ferry, barge or crossing, midway across',
  'a wake or funeral gathering for someone locally important',
  'a debtors\' court or public hearing in session',
  'a workshop, forge or mill during a rush order',
  'a hiring hall or notice board where work is posted',
  'a bathhouse, public well or laundry where gossip flows',
  'a crowded coaching inn\'s stable yard as a delayed coach finally arrives',
] as const;

const PLACE_TYPE_RULE = `"type" is exactly one of: ${PASSING_PLACES.join(', ')} (seen by anyone passing nearby) or ${SEARCH_PLACES.join(', ')} (hidden — only found by searching that very spot).`;
const TERRAIN_RULE = `"terrain": the ground it sits on — plains | hills | forest | bog | mountain | desert. "water": "coast" (on the sea), "river" (beside a river), "lake", or null.`;
const HINT_RULE = `"hint": where it lies from the region's heart as a compass direction and a distance in leagues (1 league = 3 miles), e.g. "north-east, 4 leagues". Keep everything within 10 leagues of the heart, spread around it, never two places on the same spot. The capital's hint is "heart".`;
const NPC_SHAPE = `{
          "name": "string", "role": "string", "race": "string — a species with lineages names the lineage too, e.g. 'Wood Elf'", "gender": "Male or Female", "occupation": "string",
          "personality": "string — 2–3 traits that visibly show up at the table",
          "motivation": "string — what they want and the personal reason behind it",
          "secret": "string — hidden information that, if revealed, would change another NPC's behaviour or a faction's plans",
          "factionAffiliation": "string or null — exact faction name",
          "crossFactionTie": "string or null — a named relationship, debt or tension with someone outside their faction",
          "quest": { "id": "kebab-slug", "name": "Quest Name", "description": "1–2 sentences, player-facing — what this NPC asks, offers, or lets slip" },
          "castRole": "string or null — only when casting a role from a CAST list"
        }`;

const REGION_SHAPE = `{
      "name": "string",
      "description": "string — 2–3 sentences: the land, its people, what it is known for",
      "grid": { "col": 0, "row": 0 },
      "terrain": "plains | hills | forest | bog | mountain | desert — the region's dominant ground",
      "water": "coast | river | lake | null",
      "known": true,
      "capital": "string — name of the region's capital city",
      "faction": { "name": "string", "description": "string", "goals": "string — what they are actively doing right now", "methods": "string" },
      "tension": "string — one live grievance, rivalry or dependency with a named neighbouring region"
    }`;
const GRID_RULE = `"grid" places the region on a map grid 5 columns wide (col 0 = west, 4 = east) and as many rows as needed (row 0 = north). Neighbours on the grid border each other; no two regions share a cell. Make the layout match the descriptions (coasts on the edges, mountain ranges forming borders).`;

/** Pass 1, first call: the world, the one region play begins in, and the town the party starts in —
 * sealed for now, so nobody leaves until pass 1.5 has laid out the rest of the world. */
/** A continent's region grid as the prompts see it (worldMap.ts continentCells / cellsText). */
export interface CellsBrief {
  /** The listed cells, one per line. */
  text: string;
  /** The start cell, as listed. */
  start: string;
}

/** The rule placing regions on a continent's cells. */
const cellRule = (cells: CellsBrief) => `Write exactly one region for each cell below, in the order listed, its "grid" copied from that cell. The land is already there, so each region fits its own cell: a coast cell has a sea shore and an inland cell has none, and the cell's ground is what the region is mostly made of. Cells next to each other border each other.\nCELLS (col, row — col 0 is west, row 0 is north):\n${cells.text}`;

export function buildWorldSeedPrompt(tags: string[], conceptName: string, conceptDescription: string, world?: { continentCount: number; cells: { start: string } }): string {
  return `${CLEAR_PROSE}

You are a master world-builder for tabletop RPGs, founding a sandbox world. Right now you set the world, the one region play begins in, and the town the party starts in; later passes lay out every other region around them, so names, conflicts and geography must be specific and consistent.

Concept: "${conceptName}" — ${conceptDescription}
Tags: ${tags.join(', ')}

The concept above is flavour only — it names no conflict. Invent the specific central conflict, tension, and stakes now, from scratch, consistent with that flavour.

${LORE_INSTRUCTION}

${NEEDS_RULE}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "world": {
    "name": "string",
    "overview": "string — 2–3 paragraphs: what this world is (specific proper nouns), what is breaking down or in conflict right now, and why this is an interesting moment for outsiders to arrive",
    "currentState": "string — the immediate pressure: one concrete thing happening now that players will meet in their first session. Name the actors and stakes. For each one who wants something, the two sizes of need above as separate sentences: what they ask for now (amount, by when), then what would fix it for good, by its own name, and who can grant that.",
    "hooks": ["string — a situation players could stumble into", "string — another, with a named person or place", "string — a third that cuts across faction lines"]
  },
  "region": ${REGION_SHAPE},
  "town": {
    "name": "string",
    "type": "town | village | hamlet | fort | castle",
    "terrain": "plains | hills | forest | bog | mountain | desert",
    "hint": "string",
    "brief": {
      "character": "string — one sentence: what the place is like and what it is for",
      "defences": "string — how it is protected, and by whom",
      "economy": "string — what it makes, sells, needs and who it trades with",
      "tension": "string — the local trouble right now, naming people or groups",
      "notable": ["string — a named place of note and one line on it", "string", "string"]
    },
    "seal": "string — one line: why nobody may leave the town right now (e.g. the gates are shut on a lord's orders while a thief is hunted). It must fit the town and lift on its own within a day or two."
  },
  "startingTime": "HH:MM — the in-world time play begins"
}

Requirements:
- "region" is the one region play begins in, with exactly one faction — the power that runs it or contests it — and one capital. ${world ? `Its "grid" is ${world.cells.start} — write it to fit that land. It lies on one of ${world.continentCount} continents; the others are across the sea.` : GRID_RULE}
- "town" is a town of that region, not its capital, and inland — no coast, no lake. ${HINT_RULE}
- Factions must have conflicting goals that create drama without anyone forcing it.
- Do NOT generate a plot — generate world state. The players will make the story.`;
}

/** Pass 1.5, first call: every other region, laid out around the starting region. */
export function buildRegionsFramePrompt(worldSummary: string, start: { name: string; description: string; grid?: unknown; tension: string }, regionCount: number, cells?: CellsBrief): string {
  return `${CLEAR_PROSE}

You are a master world-builder for tabletop RPGs, laying out the skeleton of a sandbox world. Play has already begun in one region; now set every other region around it. Later passes flesh out every place — here you set the frame they all hang on.

WORLD:
${worldSummary}

ALREADY ESTABLISHED — the region play begins in (do not repeat it):
${start.name} at grid ${JSON.stringify(start.grid)} — ${start.description}
Tension: ${start.tension}

Every region, faction, person or place the world or that region names must keep its name — make them real regions and factions here where they fit.

${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "regions": [
    ${REGION_SHAPE}
  ]
}

Requirements:
- Exactly ${regionCount} regions, none of them ${start.name}. Each has exactly one faction and one capital.
- ${cells ? cellRule(cells) : GRID_RULE}
- ${start.name} already holds its cell; place the others around it.
- "known": true for regions everyone has heard of — almost always true.
- Factions must have conflicting goals that create drama without anyone forcing it. Every faction pursuable on its own.
- Do NOT generate a plot — generate world state. The players will make the story.`;
}

/** Pass 1, right after the seed: every continent's name and hook — the first is the one play
 * begins on. Its own small call, so a long seed reply never has to carry it. */
export function buildContinentsPrompt(worldSummary: string, startRegion: string, continentCount: number): string {
  return `${CLEAR_PROSE}

You are a master world-builder for tabletop RPGs. The world below has ${continentCount} continents, oceans apart. Name each and give it a hook.

WORLD:
${worldSummary}

Play begins in ${startRegion}, a region of the first continent.

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{ "continents": [{ "name": "string", "hook": "string — one or two sentences" }] }

Requirements:
- Exactly ${continentCount} continents. A continent is a whole landmass holding many regions, peoples and powers — name each as a land, never as one city, region or faction. No continent's name may reuse the world's name or ${startRegion}'s, or any word of either.
- The first is the one play begins on, and must fit what the world says of where play begins.
- Each hook says what sets that land apart from the others — who lives there, what rules or threatens it, a defining event in its past — specific enough that a traveller could decide whether to sail there. Keep them distinct from each other and true to the world's overview.`;
}

/** A continent the party is sailing to (continentGen.ts), first call: every region on it. The world
 * and the continent's hook are fixed; this sets the frame later calls flesh out, like the first
 * continent's. */
export function buildContinentFramePrompt(worldSummary: string, continent: { name: string; hook: string }, regionCount: number, cells: CellsBrief): string {
  return `${CLEAR_PROSE}

You are a master world-builder for tabletop RPGs, laying out the skeleton of a continent across the sea from where play began. Travellers are on their way here now. Later passes flesh out every place — here you set the frame they all hang on.

WORLD:
${worldSummary}

THIS CONTINENT: ${continent.name} — ${continent.hook}
Everything here must fit that hook: it is what this land is known for abroad.

${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "regions": [
    ${REGION_SHAPE}
  ]
}

Requirements:
- Exactly ${regionCount} regions. Each has exactly one faction and one capital.
- ${cellRule(cells)}
- "tension" names another region of THIS continent.
- "known": true for regions everyone on this continent has heard of — almost always true.
- Factions must have conflicting goals that create drama without anyone forcing it. Every faction pursuable on its own.
- Do NOT generate a plot — generate world state. The players will make the story.`;
}

/** "3–6", or "1" when the range is a single number — prompt sizes come from worldGen.ts's SIZES. */
const span = ([lo, hi]: readonly [number, number]) => (lo === hi ? `${lo}` : `${lo}–${hi}`);

/** The sealed starting town's rule: everything its first quests ask can be done without leaving.
 * The seal lifts on its own once pass 1.5 maps the world, but what this writes is kept for good — so
 * the seal stays out of it, or the live DM keeps the gates shut from the lore after they open. */
const sealRule = (seal: string) => `- The town is sealed: ${seal} Nobody may leave for now, so every quest here must be completable inside the town — or in a cellar, crypt, sewer or ruin under or within it. No quest may send the party anywhere outside the walls.\n- The seal is brief and lifts on its own within a day: it only limits where the quests go. Never write it into anything else — no description, background, design, scene or NPC treats the town as sealed, the roads as closed, or anyone as kept from leaving.\n`;

/** Pass 1.5, one call per region: its settlements and wilderness sites, each with a brief the later
 * passes build on. */
export function buildRegionSettlementsPrompt(
  worldSummary: string,
  region: { name: string; description: string; capital: string; faction: string; tension: string },
  neighbours: string[],
  townCount: number,
  withLesserCity: boolean,
  /** Settlements the region already has (the starting town) — kept, never repeated. */
  existing: string[] = [],
  siteCount: readonly [number, number] = [3, 6],
  /** Its cell's land (continent campaigns): coast or inland, and its ground. */
  land?: { coast: boolean; ground: string },
): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder filling in one region of a sandbox world. Everything here is a short planning brief — later passes will flesh each place out, so give them specific, usable material, not prose.

WORLD:
${worldSummary}

REGION: ${region.name} — ${region.description}
Faction: ${region.faction}
Capital: ${region.capital}
Tension: ${region.tension}
Neighbouring regions: ${neighbours.join(', ') || 'none'}
${land ? `Its land: ${land.ground}, ${land.coast ? 'on the sea coast — at least one settlement here is a port (type "port", water "coast")' : 'inland — nothing here is on a sea coast (water is never "coast")'}.\n` : ''}${existing.length ? `Already established in this region (do not list or rename them): ${existing.join('; ')}\n` : ''}
${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "settlements": [
    {
      "name": "string",
      "tier": "capital | city | town",
      "type": "city | town | village | hamlet | port | fort | castle",
      "hint": "string",
      "terrain": "string", "water": "coast | river | lake | null",
      "known": false,
      "brief": {
        "character": "string — one sentence: what the place is like and what it is for",
        "defences": "string — how it is protected, and by whom",
        "economy": "string — what it makes, sells, needs and who it trades with",
        "tension": "string — the local trouble right now, naming people or groups",
        "notable": ["string — a named place of note and one line on it", "string", "string"]
      }
    }
  ],
  "sites": [
    { "name": "string", "type": "string", "hint": "string", "terrain": "string", "water": "coast | river | lake | null", "brief": "string — one line: what is there and why it matters" }
  ]
}

Requirements:
- Settlements: the capital "${region.capital}" (tier "capital", known true)${withLesserCity ? ', one lesser city (tier "city" — a real city, but clearly smaller and less important than the capital)' : ''}, and exactly ${townCount} towns (tier "town"; type town, village, hamlet, port, fort or castle as fits).
- Sites: ${span(siteCount)} wilderness place${siteCount[1] === 1 ? '' : 's'} (ruins, shrines, mines, towers, lairs…). At least one must be a hidden type (${SEARCH_PLACES.join(', ')}).
- ${PLACE_TYPE_RULE}
- ${TERRAIN_RULE} Match the region's land — a mountain hold is "mountain", a fen village is "bog".
- ${HINT_RULE}
- Names must be new — never reuse a region, capital or faction name above for a different place.`;
}

export interface SettlementSeedContext {
  worldSummary: string;
  region: string;
  faction: string;
  settlement: { name: string; tier: string; brief: string };
  /** Pass 3: the settlement's pass-2 background — how it runs. */
  background?: string;
  /** Names already used nearby, so nothing is duplicated. */
  existingNames: string[];
  locationCount: number;
  /** Pass 1 only: the scene session one opens on (a STARTING_SCENES entry). */
  startingScene?: string;
  /** Pass 1 only: why the starting town is sealed — its quests stay inside the walls. */
  seal?: string;
  /** NPCs at each location; 1–2 unless a test world asks for fewer. */
  npcsPerLocation?: readonly [number, number];
  /** Pass 3: secret-holders pass 2 worked out, to be cast as NPCs here. */
  cast?: Array<{ role: string; knows: string; quest: { name: string; description: string } }>;
}

/** Passes 1 and 3: one settlement's places of note, each with the NPCs found there — every NPC
 * carries a quest. Pass 1 also picks the spot session one opens on. */
export function buildSettlementSeedPrompt(ctx: SettlementSeedContext): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder stocking one settlement with its places of note and people, as reference notes the live game master will improvise from. Enough to run a scene at each place — not narration.

WORLD:
${ctx.worldSummary}

REGION: ${ctx.region}
Faction: ${ctx.faction}
SETTLEMENT: ${ctx.settlement.name} (${ctx.settlement.tier})
${ctx.settlement.brief}
${ctx.background ? `\nDESIGN, SECRETS AND HOW IT RUNS (build on this — it is established; the people and places you create should express its theme):\n${ctx.background}\n` : ''}${ctx.cast?.length ? `\nCAST — create exactly one NPC for each role below, at a fitting location. Put what they know in "secret", set "castRole" to the role exactly as written, and use the given quest as theirs:\n${ctx.cast.map(c => `- ${c.role}: ${c.knows} — quest "${c.quest.name}": ${c.quest.description}`).join('\n')}\n` : ''}
Names already in use nearby (do not reuse): ${ctx.existingNames.join(', ') || 'none'}

${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "locations": [
    {
      "name": "string",
      "kind": "string — inn, tavern, temple, market, smithy, guildhall, barracks, docks, manor, shop, workshop, square…",
      "description": "string — what a visitor sees: what is here, who runs it, one concrete detail the party notices",
      "hidden": "string — what goes on out of sight (back rooms, schemes, what the staff know) — the game master reveals it only when the party digs",
      "npcs": [
        ${NPC_SHAPE}
      ]
    }
  ],
  "missiveBoard": "string — exactly one of the location names above: where the town's missive board (public notices, help wanted) hangs"${ctx.startingScene ? `,
  "startingLocation": {
    "name": "string — exactly one of the location names above",
    "description": "string — two short parts, each on its own line: 'Arrival:' the spot the party first stands in and only what is perceivable from there; 'Elsewhere here:' other rooms and what goes on behind closed doors"
  }` : ''}
}

Requirements:
- Exactly ${ctx.locationCount} locations — the places a visitor would hear about: somewhere to sleep, somewhere to drink, worship, trade, the seat of power, and what makes this place itself. Use the brief's notable places.
- ${span(ctx.npcsPerLocation ?? [1, 2])} NPC${(ctx.npcsPerLocation ?? [1, 2])[1] === 1 ? '' : 's'} per location, each tied to it${ctx.cast?.length ? ' (the CAST count toward this; give every other NPC "castRole": null)' : ''}. EVERY NPC has a quest — a hook they would offer, need help with, or let slip. Quests vary in size and tone (favours, mysteries, dangers, feuds); several should touch the faction or the local tension. ${PARTY_JOB}
- Quest ids are unique kebab-case slugs.
- "missiveBoard" goes wherever this town would post public notices — a square, an inn, a shop, the seat of power.
${ctx.startingScene ? `- Session one opens at ${ctx.startingScene}. One location must be that place; name it in "startingLocation". Avoid the cliché of a tavern with a widow.\n` : ''}${ctx.seal ? sealRule(ctx.seal) : ''}- Every name is new. Everything is consistent with the world, region, faction and brief above.`;
}

const DESIGN_RULE = `Write design notes the way a game master writes them for themselves — the authorial intent, not flavour text. Why does this place deserve to exist in THIS world? What role does it play in the world's central conflict, and what would change if it fell? What question or theme does it embody (e.g. "can you profit from a war and stay innocent of it?")? What was it, what is it now, where is it heading if nobody intervenes? What should players feel or realise by the time they leave, and how does it contrast with its neighbours? Look for the truth under the surface — a place that seems simple should turn out to have more to it, something both the party and the world's villains could discover over time.`;

// Two sizes of need (Max, 2026-11-06): a claimant's ask and the real fix written as one blurred "need" left the live DM
// arguing one against the other in a single reply. Shared by the seed and both lore passes.
const NEEDS_RULE = `Two sizes of need. When someone needs something, give it a size: what they ask for now — the stopgap, with an amount and a deadline — and, if it differs, what would really fix it, and who could grant that. Write them as two separate things with two different names, never one word for both, and say which one they ask the party for when they meet (e.g. a ferry crew asks travellers for two new ropes to keep crossing this week; only a rebuilt landing ends the delays, and the toll lord holds the money for it).`;

// The line shape is what makes a model split the two sizes — the rule alone didn't (experiments/world-gen/needs.ts).
const WHO_WANTS_WHAT = `**Who wants what** (one line per claimant, as the two sizes of need above: \\"<who> asks the party for <the stopgap: amount, by when>. Fixed for good only by <the fix, its own name: the one the world or region above already gives, if it gives one> — which <who> can grant.\\")`;

/** Pass 2, one call per region: its design intent and how it runs. Settlements get their own call
 * (buildSettlementLorePrompt) with this as context. */
export function buildRegionLorePrompt(
  worldSummary: string,
  region: { name: string; description: string; faction: string; tension: string },
  neighbours: string[],
  settlements: Array<{ name: string; tier: string; terrain?: string; water?: string; brief: string }>,
  sites: Array<{ name: string; brief: string }>,
): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world designer working out one region of a sandbox world — why it matters to the story, and how it really works. The live game master will use this to improvise consistent answers to "why", "how" and "who benefits", and to steer the tone of play.

WORLD:
${worldSummary}

REGION: ${region.name} — ${region.description}
Faction: ${region.faction}
Tension: ${region.tension}
Neighbouring regions: ${neighbours.join(', ') || 'none'}

SETTLEMENTS:
${settlements.map(s => `- ${s.name} (${s.tier}; ${[s.terrain, s.water].filter(Boolean).join(', ') || 'open ground'}): ${s.brief}`).join('\n')}

SITES:
${sites.map(s => `- ${s.name}: ${s.brief}`).join('\n') || '- none'}

${DESIGN_RULE}

${NEEDS_RULE}

Then reason about consequences, so the logistics follow from the design. If a city is carved into a mountain: is it a stronghold? What can't it grow, so what must it import, from whom, by which route, and who controls that route? How does the faction use the land? Who profits and who is squeezed?

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "design": "string — markdown, no top heading, sections **Why it's here**, **Theme**, **Its story**, **What players should come away with**, **Contrast with neighbours**, ${WHO_WANTS_WHAT}",
  "background": "string — markdown, no heading: terrain and what it means for travel and war; the faction's hold and how it uses the land; the economy (exports, imports, currency of power); trade and supply routes to named neighbours; logistics chokepoints; what would break the region"
}

Stay consistent with every brief; deepen, don't contradict.`;
}

/** Pass 2 (pass 1 for the starting town), one call per settlement: design intent first, then the
 * secrets under it — each held by named roles with a quest apiece — then the logistics that follow.
 * Stocking the settlement later casts those roles as NPCs. */
export function buildSettlementLorePrompt(
  worldSummary: string,
  region: { name: string; faction: string; lore: string },
  settlement: { name: string; tier: string; terrain?: string; water?: string; brief: string },
  neighbours: string[],
  seal?: string,
  sizes: { secrets: readonly [number, number]; holders: readonly [number, number]; additions: readonly [number, number] } = { secrets: [1, 3], holders: [3, 6], additions: [0, 2] },
): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world designer working out one settlement of a sandbox world: why it is in this world, what is really going on there, who knows it, and how the place runs. The live game master improvises from this; later passes create the settlement's people from it.

WORLD:
${worldSummary}

REGION: ${region.name} — ${region.faction}
${region.lore}

SETTLEMENT: ${settlement.name} (${settlement.tier}; ${[settlement.terrain, settlement.water].filter(Boolean).join(', ') || 'open ground'})
${settlement.brief}

Other settlements in the region: ${neighbours.join(', ') || 'none'}

${DESIGN_RULE}

${NEEDS_RULE}

Then the secrets: ${span(sizes.secrets)} hidden truth${sizes.secrets[1] === 1 ? '' : 's'} under the surface of this place (a failing resource, a buried crime, a quiet deal, a false creed). A secret only works at the table if particular people hold it for their own reasons, so for each one name ${span(sizes.holders)} holders across different levels of knowledge — someone who knows everything and hides it, someone who suspects, an outsider who worked it out, someone unaware who will be hurt by it — so the party can reach it by more than one road. Each holder offers the party a quest that leads toward the secret or tests the theme. ${PARTY_JOB}

Then the logistics, following from the design and the secrets.

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "design": "string — markdown, no top heading, sections **Why it's here**, **Theme**, **Its story**, **What players should come away with**, **Contrast with neighbours**, ${WHO_WANTS_WHAT}, **How it shows up at the table** (scenes, dilemmas, NPC types — never have an NPC explain the theme)",
  "secrets": [
    {
      "secret": "string — the hidden truth, stated plainly for the game master",
      "holders": [
        {
          "role": "string — who holds it, as a role (e.g. 'head of the Mine-Council', 'foreman of the deepest seam')",
          "knowledge": "knows | suspects | outsider | unaware",
          "knows": "string — exactly what they know or believe",
          "silence": "string — why they keep quiet, and what they are doing about it",
          "talks": "string — what would make them talk (or, if unaware, how it will hurt them)",
          "quest": { "id": "kebab-slug", "name": "Quest Name", "description": "1–2 sentences, player-facing — what they ask of the party" }
        }
      ]
    }
  ],
  "background": "string — markdown, no heading: defence and why it works; food, water and supply; what it trades, with whom, by what route; who really holds power; how the faction uses this place; one pressure point",
  "additions": [
    { "location": { "name": "string", "kind": "string", "description": "string — what a visitor sees", "hidden": "string — what goes on out of sight" }, "npcs": [${NPC_SHAPE}] }
  ]
}

Requirements:
- "additions": ${span(sizes.additions)} places and people the logistics REQUIRE and the brief lacks (a toll house on the only pass, a caravan master). Every NPC has a quest. ${PARTY_JOB}
${seal ? sealRule(seal) : ''}- Stay consistent with the brief and the region; deepen, don't contradict.`;
}

/** Pass 2, last call: the world's history, its countdown, how the regions trade, and story acts. */
export function buildWorldLorePrompt(worldSummary: string, regions: Array<{ name: string; faction: string; lore: string }>): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world designer tying a sandbox world's regions together into one history and one economy.

WORLD:
${worldSummary}

REGIONS (how each runs):
${regions.map(r => `### ${r.name} — ${r.faction}\n${r.lore}`).join('\n\n')}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "history": "string — 3–5 named events (actors, places, consequences) that explain how the world reached its current state, consistent with every region above",
  "tradeRoutes": ["string — one route per line: from, to, goods, the road or sea lane, and who controls or threatens it"],
  "countdown": "string — one bad outcome within a week of in-game time unless someone intervenes: who drives it, how far along, what happens if it succeeds",
  "acts": [
    { "act": 1, "conditions": ["string — a concrete, observable event signalling the opening arc is complete"] },
    { "act": 2, "conditions": ["string — the escalation's turning point has occurred"] },
    { "act": 3, "conditions": ["string — the climax is resolved"] }
  ]
}

Requirements: 6–12 trade routes covering every region. Acts describe world pressure building, not a plot the players must follow.`;
}

/** Pass 3, one call per region: what each wilderness site actually holds. */
export function buildSiteSeedPrompt(worldSummary: string, region: string, regionLore: string, sites: Array<{ name: string; type?: string; brief: string }>): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder writing reference notes for the wilderness sites of one region, for the live game master to improvise from.

WORLD:
${worldSummary}

REGION: ${region}
${regionLore}

SITES:
${sites.map(s => `- ${s.name}${s.type ? ` (${s.type})` : ''}: ${s.brief}`).join('\n')}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "sites": [
    {
      "name": "string — exactly as listed",
      "description": "string — what a visitor sees on arrival",
      "hidden": "string — what is really here (inhabitants, dangers, treasure, secrets) and how it ties to the region",
      "quest": { "id": "kebab-slug", "name": "Quest Name", "description": "1–2 sentences, player-facing" }
    }
  ]
}

Requirements: every site listed, each with a quest someone nearby would give or the site itself would suggest. ${PARTY_JOB}`;
}

// Dungeon crawl: no world, no factions, no NPC roster — the dungeon itself is the content.
// Just a title (not the raw tag list) and enough premise for the DM to open the scene.
// The title is the user's own, fixed at the client's rename step before any of this runs — so it's
// stated here rather than invented. Asking the model to name the adventure too was pure waste: the
// route overwrote whatever it returned with the user's name immediately (see routes/campaigns.ts),
// and the premise was composed to fit a title that then got swapped out from under it.
export function buildDungeonCrawlPremisePrompt(tags: string[], title: string): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG designer. Based on these tags: ${tags.join(', ')} — write the premise for why a party of adventurers is about to enter this dungeon crawl.

The adventure is already titled "${title}" — do not rename it or suggest another title. Write the premise so it fits that title.

${LORE_INSTRUCTION}

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "premise": "string — a single paragraph (3-5 sentences) covering who sent them or why they're going, what they're after or expect to find, and the tone/atmosphere the tags imply. Do not describe the dungeon's layout or contents — that's generated separately. Do not invent named NPCs, factions, or a wider world — this is scene-setting for the trip in, nothing more."
}`;
}

// Runs AFTER buildDungeonCrawlPremisePrompt (that title/premise stay as the short campaign-record
// blurb, untouched) and BEFORE the dungeon itself is generated. This is a separate, longer, more
// dramatic piece with a different job: read in full by the player in the game lobby before they
// ever click in, AND handed to the dungeon manifest as story context so the rooms/threats/loot the
// generator invents actually serve this specific scenario instead of just the bare genre tags.
export function buildDungeonScenarioSynopsisPrompt(tags: string[], title: string, shortPremise: string): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG scenario writer opening a dungeon-crawl session. Write the scenario synopsis a player reads before the game begins — the "why are we here, what's actually going on" text.

Adventure title: "${title}"
Short premise (already established, do not contradict it — expand on it): ${shortPremise}
Tags: ${tags.join(', ')}

${LORE_INSTRUCTION}

Write it like the back-of-the-book blurb for this scenario, not a story recap — a short, punchy scene-setter that tells the reader where they are and why, then gets out of the way. Second person plural, present tense — "you" and "your". Ground it in the concrete state of the world and the concrete reason the party is here, but keep it general: describe the situation, not a specific remembered event, conversation, or named bystander who supposedly caused it (no invented trucker, informant, dying stranger, or similar one-off character — that reads as recapping something that "already happened," which is exactly what this isn't). Vivid is good, purple is fine in small doses, but every sentence needs a concrete fact underneath it, not just mood. End on the tension that pulls play forward, not a resolved feeling.

Do not name, class, or background any player character, companion, or specific NPC — the party doesn't exist yet and decides who they are at character creation, not here. Do not describe the dungeon's rooms or layout — that's generated separately, from this text. Do not invent a wider world, factions, or lore beyond this one scenario.

Keep it short and easy to read: 3-4 short paragraphs, plain grammar, no run-ons. Trim anything that isn't setting or stakes.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "synopsis": "string — 3-4 short paragraphs, second person plural, present tense. Read in full by players before the game starts and also used to guide the dungeon's design, so it must be concrete about the situation, not just atmosphere — but it should read like jacket-copy flavor text, not a recap of events that already happened to this specific party.",
  "startingTime": "string — HH:MM, 24-hour: the hour the party stands at the way in, as the premise and your synopsis tell it (dusk 19:00, midnight 00:00, dawn 06:00). The game clock starts here, so it must match every time-of-day word you wrote. No time in the story → pick the one the scene implies."
}`;
}

/** The lore a dungeon is built from and played by: why the place exists, who built it, what happened there, and a
 * handful of named people, relics and events. Written before the dungeon so its rooms, clues and story name real
 * things — the narrator's "never invent lore" then has a pool to draw on (Max, 2026-10-18). Light on purpose: just
 * enough to go off. Markdown, read whole by later prompts. */
const LORE_SHAPE = `Write it as markdown and nothing else — no fences, no preamble:
## The site
2-4 sentences: what this place is, who made it and why, what happened to it, and how it stands now.
## Lore
A list, one entry per line: "- **Name** — what or who it is, and its part in this place's story." Each entry one or two short sentences.

Concrete and plain: names, places, dates or eras, deeds. Nothing about the party or what they'll do — this is the world before they arrive.
Every person has a personal name, never only a role: whoever the scenario puts here now (a captive, a missing child, a rival) is an entry too — "**Elsa Varn** — the miller's daughter, …", never "**The Miller's Daughter**".`;

export function buildDungeonLorePrompt(tags: string[], title: string, premise: string, synopsis: string): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder. Before a dungeon crawl is built, write the lore it stands on: the history its rooms, clues and inhabitants will be drawn from.

Adventure title: "${title}"
Premise: ${premise}
Scenario: ${synopsis}
Tags: ${tags.join(', ')}

${LORE_INSTRUCTION}

Stay inside this scenario: everything here is about this place and those tied to it. Never contradict the premise or the scenario. 8-12 lore entries: the people who built, ruled, fell in or haunt it (named), the relics and weapons that matter here (named, with what they are), the events that made it what it is, and any order, faith or family behind them.

${LORE_SHAPE}`;
}

/** A dungeon inside a campaign: lore that justifies the site from the campaign's own (effects.ts). It never invents
 * the wider world — only what this place is and why it's here. */
export function buildSiteLorePrompt(name: string, dungeonType: string, worldDigest: string, recentChat: string): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder. The party is about to enter "${name}" (${dungeonType}). Write the lore of this one site, from the campaign's world below.

## The campaign's world (established — never contradict it)
${worldDigest || '(nothing written yet)'}

## What led here (recent play)
${recentChat || '(none)'}

Build only on what's established: the site belongs to a people, faith, faction, war or era named above wherever one fits. Invent only this place's own story — who made it, why it's here, why it's abandoned or what holds it now — and at most 5 lore entries, each tied to this site. Never invent a new nation, faction, god or world event.

${LORE_SHAPE}`;
}

// Fully replaces the manifest's own free-form goal invention (the same "already decided" opening quest manifest.ts
// takes for mid-campaign dungeon entry — see fetchManifest's `opening`) — deliberately ONE goal; the manifest call
// decides what completes it and writes every thread around it, so a fresh dungeon-crawl campaign opens on a single
// strong thread pulled straight from the scenario instead of several disconnected hooks.
export function buildDungeonScenarioGoalPrompt(synopsis: string, dungeonType: string, existingIds: string[]): string {
  const existingIdList = existingIds.join(', ') || 'none';
  return `${CLEAR_PROSE}

You are generating the single goal that gives this tabletop RPG dungeon crawl (genre: ${dungeonType}) a reason to exist beyond "explore it."

Scenario synopsis (the party's situation right now — the goal must follow directly from this, not invent a new thread):
${synopsis}

Generate exactly ONE concrete, player-facing goal — what the party is here to find, stop, rescue, or retrieve. It must be the single strongest, most direct throughline the synopsis already implies, not a generic "explore the dungeon", "defeat the boss", or "find the exit" (those are tracked separately by the game itself).
Use a kebab-case ID not in this list: ${existingIdList}

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{ "id": "kebab-slug", "name": "Short, evocative quest title (2-6 words) — not a restatement of the description, a proper name for it, e.g. 'The Missing Cartographer', 'Silence the Ritual'.", "description": "2-3 short bullet points, one per line, each starting with '- ' — concrete, distinct beats of ONLY this opening objective. This opens the story; the dungeon itself grows the rest around it as the party plays — never describe the final confrontation, the escape, or how the whole thing ultimately resolves. Say only what the party needs to find or do first. This becomes the dungeon's design brief, so name what's being sought/stopped/rescued." }`;
}

// ── Plot hook pool (admin-authored, normalized here into a reusable skeleton) ─────────────────────
// This runs once, at authoring time, when the admin submits or edits raw arc text in the Plot Hooks
// resource tab. It is NOT the reflavor step — reflavor (turning the skeleton back into a concrete,
// campaign-specific quest, with a freshly invented vehicle) happens later, per-campaign, in
// session-processor's plot hook candidate prompt. This prompt's only job is stripping a hand-written
// arc down to its reusable skeleton, so that later step always starts from the same clean shape.
export function buildPlotHookNormalizePrompt(rawText: string): string {
  return `You are a tabletop RPG story analyst. An admin has written a plot arc they think is compelling and want reused across many future campaigns, in many different genres. Your job is to abstract it into a reusable SKELETON — never to summarize or rewrite it as prose.

RAW ARC (as written by the admin):
${rawText}

The skeleton must be stripped of every concrete noun — no character names, no faction names, no place names, no specific monster or threat type. Keep only each beat's narrative FUNCTION — what role it plays in the arc — so the exact same skeleton could later be reflavored into a completely different genre and be unrecognizable on the surface while telling structurally the same story.

Example of the level of abstraction required: a "rats infesting the basement, the mayor wants them exterminated" arc does NOT get stored as "clear out the rats" — it gets stored as a beat like "an authority figure asks the party to exterminate a low-status pest/threat living beneath a settlement", because that same beat could later become a ratfolk uprising, a fungal outbreak, or a horde of graveyard revenants depending on the campaign it's reflavored into. Do the same level of abstraction for every beat below.

Tags: choose ONLY from this fixed list — ${PLOT_HOOK_TAGS.join(', ')}. Include a tag only if it is central to the arc's actual dramatic engine, never for a theme the arc merely brushes past. When in doubt, leave it out — a false tag on this device means it gets selected for campaigns it doesn't actually fit. Never invent a tag outside this list, and never include a genre/setting tag (fantasy, horror, sci-fi, etc.) — genre is decided per-campaign at reflavor time, not stored here.

structuralRequirements: short plain-English phrases naming the entity roles this arc needs to exist (e.g. "an authority figure or faction the party can trust or oppose", "a settlement or community at risk") — roles, never named entities.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "title": "string — short admin-facing label for this arc, 2-6 words, describing its shape not its flavor (e.g. 'Trusted Protector Turns Persecutor')",
  "tags": ["string — zero or more, only from the fixed list above"],
  "structuralRequirements": ["string — a needed entity role, as plain English"],
  "beats": [
    { "order": 1, "function": "string — this beat's narrative function only, no concrete nouns" }
  ]
}`;
}
