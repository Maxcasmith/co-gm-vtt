// Clear before clever (Max, 2026-10-29): the first rule of every word a player reads — room text, NPC speech, clues,
// quests, narration. Ambiguous prose breaks immersion more than anything; players must know at once who does what, to
// whom, and where. Shared by every prompt that writes player-facing text, so it reads the same everywhere.
//
// The worst offender has a name: the place-as-object verb — a verb that needs prey, a target or a preposition, given a
// room instead ("<creature> hunts the <room>", "stalks the halls", "lurks the stair"). Nobody speaks like that, and
// nobody can tell what it means. `placeAsObject` finds it, so generation can reject it instead of only asking.
// Its cousin, the impossible action (an object given a verb it can't do — it watches, remembers, grieves), is only asked
// against: no word pattern can tell it from plain English. Max, 2026-10-29: a reduction is better than nothing.

/** The rule, for prompts. General on purpose — no test case in it (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS"). */
export const CLEAR_PROSE = `Clear before clever: every line must say plainly who does what, to whom, and where, so a player understands it at once. Ambiguous or merely atmospheric wording is the worst mistake you can make. Never give a place as the object of a verb that needs prey, a target or a preposition ("<creature> hunts the <room>", "<creature> stalks the <place>", "<creature> lurks the <stair>") — no one talks like that and no one knows what it means. Say what it does and where: "<creature> lies in wait in the <room> and attacks anyone who comes through". Every sentence must be something a player could picture happening: a thing only does what it physically can (<an object> can't remember, watch, grieve or answer; <a sound> can't glow) — if it can't be pictured, say plainly what happens instead. When a line moves from one person to another, name the person — never a "he" or "she" a player could pin on the wrong one. No figures of speech a player has to work out: "she hates being called that", not "she'll have your ears for it". Everyone talks in plain, modern, everyday English, the way people talk today: contractions, short sentences, saying what they mean. Never old-fashioned or ornate wording ("aye", "'tis", "mayhap", "ere"), proverbs, poetic comparisons ("cold as the grave") or grand speeches. The world's own things keep their names; only real-world things that don't exist there (phones, cars) stay out.`;

// The lighting system (Max, 2026-11-06): how every reply players read is structured — not a room technique, a response
// format. Shared by every prompt whose text reaches the adventure log, so the rig reads the same everywhere. Kept
// general on purpose: no case from a test or a game in it (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
export const LIGHTING = `Light every reply like a stage. Four lights, each with one job:
- Spotlight: the focal point — where the players' attention must go. The main thing they can act on or answer to: an answer, a question, a threat, a door. It can be a single word.
- Fill: context at a glance — where we are, who or what is meant, what is at stake. Never the focus, but it leaves nothing vague: a player should never have to ask "what do you mean?".
- Edge: depth — tension, drama, mood. In speech it is the manner more than the words: how they say it (a pause, a glance away, clipped words), never small talk about something else. Shown through a concrete detail, never an abstract quality or a stock phrase ("the weight of", "the air is thick with"), and never a hint at something left unsaid.
- Practical: a small thing players could pick at, ask about or keep in mind. Never the focus.
Turn on only the lights a reply needs, and name only what those lights need: never run through everything you know about a place, a person or a moment.
Showing a place: the spotlight goes on the one thing there most worth the players' attention — a person they could talk to, a threat, something out of place — never on the place as a whole — and the reply opens on it. The place itself is fill: one clause. Everything else waits until a player looks for it. A long sentence strung together with commas and semicolons is a list, and a list is too long. Asked a plain question, "Yes." is a reply with the spotlight alone, and that contrast draws the eye. Whatever lights you use, use them in this way. Shorter beats longer: no walls of text.
Speech is held to the same: a person says what they mean, or plainly refuses to say it — never a hint, a riddle, a tease or a line that only makes sense to someone who already knows the secret.
Before you answer, silently check each line in your thinking (never write the check out): could a player tell at a glance what every <person>, <object>, <place>, <threat> and <stake> it names refers to? A line that names something the players can't place, or hints at it without saying it, has no fill — add the context in plain words, or cut the line. Be clear, not clever.
The lights are how you build a reply, never words in it: no "spotlight", "fill", "edge" or "practical" in what players read.`;

// A reply that names the lights themselves ("the spotlight falls on…") — the rig leaking into the prose. Plain-English
// "practical" (a practical man) and "fill" (fill a cup) are left alone; only the rig's own phrasings are caught.
const LIGHT_LEAK = /\b(?:spotlights?|spotlit|spot-lit|fill light|edge light|practicals)\b|(?:^|\n)[\s*•-]*\**(?:spotlight|fill|edge|practicals?)\**\s*[:—–-]/gi;

/** Each place a reply names a light, as written. */
export function lightLeak(text: string): string[] {
  return [...text.matchAll(LIGHT_LEAK)].map(m => m[0]);
}

// Verbs that never take a place as their object in plain English (hunting, stalking or lurking a place is not a thing).
const VERBS = 'hunt|hunts|hunting|stalk|stalks|stalking|prowl|prowls|prowling|lurk|lurks|lurking|creep|creeps|creeping|slither|slithers|slithering|skulk|skulks|skulking|brood|broods|brooding|stir|stirs';
// What a place is called in a dungeon or a town, any case ("the Cloister"). Not any capitalised word: "hunts the Pale
// Count" is plain English.
const PLACES = 'room|rooms|hall|halls|corridor|corridors|passage|passages|tunnel|tunnels|chamber|chambers|crypt|crypts|cellar|cellars|cloister|cloisters|stair|stairs|stairway|vault|vaults|cave|caves|cavern|caverns|tower|keep|ruin|ruins|streets|alleys|woods|forest|marsh|depths|dark|shadows|deep|wing|gallery|nave|undercroft|catacombs|sewers|docks|halls';
const PATTERN = new RegExp(`\\b(${VERBS})\\s+(?:the|these|those|its|their|this|that)\\s+(?:[a-z'-]+\\s+){0,2}?(${PLACES})\\b`, 'gi');

/** Each place-as-object phrase in `text` ("hunts the cloister", "stalks these halls"), as written. */
export function placeAsObject(text: string): string[] {
  return [...text.matchAll(PATTERN)].map(m => m[0]);
}
