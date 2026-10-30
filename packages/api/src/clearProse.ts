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
export const CLEAR_PROSE = `Clear before clever: every line must say plainly who does what, to whom, and where, so a player understands it at once. Ambiguous or merely atmospheric wording is the worst mistake you can make. Never give a place as the object of a verb that needs prey, a target or a preposition ("<creature> hunts the <room>", "<creature> stalks the <place>", "<creature> lurks the <stair>") — no one talks like that and no one knows what it means. Say what it does and where: "<creature> lies in wait in the <room> and attacks anyone who comes through". Every sentence must be something a player could picture happening: a thing only does what it physically can (<an object> can't remember, watch, grieve or answer; <a sound> can't glow) — if it can't be pictured, say plainly what happens instead.`;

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
