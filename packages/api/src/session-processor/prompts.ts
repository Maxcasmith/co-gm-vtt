import { PLOT_HOOK_TAGS } from 'shared';
import type { Goal } from 'shared';
import { buildNarrationPrompt, withGameResults, withWorldChanges, withTurnNote } from './promptsNarration.ts';
import { buildDungeonNarrationPrompt } from './promptsDungeon.ts';

// ── Prompt cache order — read before adding anything to the two DM narrators ─────────────────────────────────────
// buildNarrationPrompt (open world) and buildDungeonNarrationPrompt run every player turn at ~7-20k tokens. Kimi, OpenAI
// and DeepSeek bill the longest prefix a call shares with an earlier one at ~10% (their prompt cache), so where text
// goes decides what it costs: everything after the first character that differs from last turn is billed in full.
// Each narrator is laid out in tiers, most stable first:
//   1. Fixed rules — the same every turn and, for the dungeon, every dungeon. Plain text, no interpolation.
//   2. Per-campaign / per-dungeon constants (the dungeon's name and lore file).
//   3. Sections a mode or fact switches (`when(...)`): fight/calm, conversation, someone died, a locked door. Put the
//      one that flips most often (the conversation's) last.
//   4. Live state, last: entity notes, character sheets, quests, the story's truths, an NPC's mood, inventory, the floor
//      plan — then what the turn appends (withGameResults, withWorldChanges, withTurnNote).
// Adding something:
// - A new rule → tier 1 if it always applies, tier 3 inside a `when` if a mode needs it. Never interpolate a live value
//   (a name, a count, a score) into rule text — give the value its own line in tier 4 and have the rule point to it.
// - New game state → tier 4. Refer to it from the rules as "below".
// - Anything per-turn goes at the end, appended — never rewrite earlier text (withGameResults still does; see it).
// - prompts.selfcheck.ts asserts the shared prefixes; extend it with the new section.

export type EntityType = 'npc' | 'faction' | 'location' | 'character' | 'nemesis';

/** slug + a short content summary, enough for the triage prompt to recognize the same entity under a different name — a bare slug list gives it nothing to match against. */
export interface ExistingEntitySummary { slug: string; summary: string }

function buildRelationshipsYaml(characters: string[]): string {
  const entries = characters.length > 0
    ? characters.map(c => `  - character: ${c}\n    score: 50\n    note: Neutral — no significant interaction yet`).join('\n')
    : `  - character: <player character name>\n    score: 50\n    note: Neutral — no significant interaction yet`;
  return `relationships:\n${entries}`;
}

function getSchema(type: EntityType, characters: string[]): string {
  const rels = buildRelationshipsYaml(characters);
  switch (type) {
    case 'npc': return `---
type: npc
name: <Full Name>
location: <Where they operate>
beliefs:
  - <core belief>
secrets:
  - <secret they hold>
connections:
  - entity: <slug>
    type: <npc|faction|location>
    nature: <relationship descriptor>
    secret: <true|false>
last_updated: <YYYY-MM-DD>
---

<Prose bio — 2-3 sentences on personality and role>

## Session Notes
- <date>: <what happened involving this NPC>

## DM Notes
<Identity links e.g. "True name unknown to players", cross-refs e.g. "Same entity as [[slug]]", planned reveals, player knowledge state>`;

    case 'faction': return `---
type: faction
name: <Faction Name>
goal: <primary objective>
known_to_players: <true|false>
members:
  - entity: <slug>
    type: <npc|character>
    role: <their role>
    secret: <true|false>
connections:
  - entity: <slug>
    type: <faction|location>
    nature: <relationship descriptor>
${rels}
last_updated: <YYYY-MM-DD>
---

<Prose description — goals, methods, reach>

## Session Notes
- <date>: <what happened involving this faction>

## DM Notes
<Identity links, player knowledge state, planned reveals>`;

    case 'location': return `---
type: location
name: <Location Name>
region: <broader region>
factions_present:
  - entity: <slug>
    nature: <controls|infiltrating|allied>
    known_to_players: <true|false>
connections:
  - entity: <slug>
    type: <npc|faction|location>
    nature: <relationship descriptor>
player_visits:
  - date: <YYYY-MM-DD>
    events: <what happened>
last_updated: <YYYY-MM-DD>
---

<Prose description — atmosphere, key features>

## Session Notes
- <date>: <what happened at this location>

## DM Notes
<Sub-locations, hidden areas, things players haven't discovered yet>`;

    case 'character': return `---
type: character
character: <Character Name>
goals:
  - id: <kebab-slug>
    description: <what they want>
    status: <active|completed|failed>
    progress: <n/total>
    unknowing_progress:
      - <something they did this session that advanced this goal without knowing>
last_updated: <YYYY-MM-DD>
---

## Notes
<Any other character observations>

## DM Notes
<Narrative hooks relevant to this character — upcoming reveals, hidden connections>`;

    case 'nemesis': return `---
type: nemesis
name: <Name>
boundTo: <"party" or a specific character name>
status: <active|retired>
deathCount: <n>
connections:
  - entity: <slug>
    type: <npc|faction|location>
    nature: <relationship descriptor>
last_updated: <YYYY-MM-DD>
---

<Prose bio — what made them memorable, any visible lasting consequence (scars, injuries) from past encounters>

## Session Notes
- <date>: <what happened involving this nemesis>

## DM Notes
<Planned hooks — a grudge, a faction they might rally, how they might return next>`;
  }
}

export function buildTriagePrompt(
  chatLog: string,
  existingEntities: Record<EntityType, ExistingEntitySummary[]>,
): string {
  const entityList = (Object.entries(existingEntities) as [EntityType, ExistingEntitySummary[]][])
    .flatMap(([type, entities]) => entities.map(e => `  - ${e.slug} (${type})${e.summary ? ` — ${e.summary}` : ''}`))
    .join('\n') || '  (none yet)';

  return `You are a session analyst for a tabletop RPG campaign.

Read the session chat log below and identify every entity (NPC, faction, location, or player character goal) that was meaningfully touched — mentioned, interacted with, or implicated — during this session.

Existing entity files:
${entityList}

Session log:
${chatLog}

Respond with ONLY valid YAML in this exact format — no prose, no markdown fences:

touched:
  - slug: <kebab-case-slug>
    type: <npc|faction|location|character|nemesis>
    reason: "<one sentence>"
new:
  - slug: <kebab-case-slug>
    type: <npc|faction|location|character|nemesis>
    reason: "<one sentence — only list entities not in the existing list above>"

If there are no touched or new entities for a category, output an empty list (touched: [] or new: []).
Important: if something in the log seems to match an existing entity by description (even if called by a slightly different name), use the existing slug — do not create a duplicate.`;
}

export function buildNpcDigestPrompt(npcName: string, participants: string[], transcript: string, prior: string | null): string {
  return `You keep a non-player character's memory for a tabletop RPG. ${npcName} just finished a conversation beat with ${participants.join(', ') || 'the party'}.

Recent chat (it may include other scenes — only use what involved ${npcName}):
${transcript}

${prior ? `Memory of this same conversation so far (extend it, keep what still matters, return the whole updated summary):
${prior}

` : ''}Write what ${npcName} would remember, as a condensed summary of the whole conversation: what was asked and answered, what was revealed, any promise, threat, deal or change in attitude. 2-5 sentences, past tense, plain facts, no dialogue copied verbatim.
- Only what was said or done in front of ${npcName} counts. Never include anything ${npcName} could not have seen or heard, such as other characters' private thoughts, rolls or DM-only information.
- Only the people present (${participants.join(', ') || 'the party'}) took part; do not credit others.

Return ONLY valid JSON, no fences: {"summary": "<text>"}`;
}

export function buildSessionNotesPrompt(chatLog: string): string {
  return `You are the Virtual DM reviewing a tabletop RPG session that just ended.

Read the session chat log below and pull out the handful of facts a player would want jotted down for later — new leads, promises made, items found, names or places worth remembering, unresolved threads. Skip small talk and mechanics-only lines (dice rolls, HP totals).

Session log:
${chatLog}

Respond with ONLY valid YAML in this exact format — no prose, no markdown fences:

notes:
  - "<one note-worthy fact, one sentence>"

If nothing is worth noting, output notes: []`;
}

/** Session-end triage rewrites only an entity's notes part (entities/<type>/<slug>/notes.md) —
 * the rest of the entity (generated profile, world-pass background) is read-only context here, so
 * background passes and triage never overwrite each other. */
export function buildResolvePrompt(
  type: EntityType,
  slug: string,
  entityContext: string | null,
  currentNotes: string | null,
  chatExcerpts: string,
  characters: string[],
  today: string,
  /** Set when the log never names this entity word for word and `chatExcerpts` is the session itself: why the session
   * analyst picked it out (entitySummaries.ts excerpts). */
  pickedOutFor?: string,
): string {
  const schema = getSchema(type, characters);
  const events = pickedOutFor
    ? `This ${type} took part in the session but the log never calls it "${slug.replace(/-/g, ' ')}" word for word. The session analyst picked it out because: ${pickedOutFor}
Find its part in the session below and write only what concerns it:
${chatExcerpts}`
    : chatExcerpts || '(no direct mentions — this entity was implicated by a connected entity)';

  return `You maintain a campaign knowledge base for a tabletop RPG. Today: ${today}.

STEP 1 — Read the session events (do NOT copy these into your output):
${events}

${entityContext ? `STEP 2a — Everything already on file for this ${type} (read-only context — do NOT repeat it in your output):
${entityContext}

` : ''}STEP 2 — ${currentNotes ? `Update the tracking notes for ${type} "${slug}"` : `Write the tracking notes for ${type} "${slug}" using this schema`}:
${currentNotes ?? schema}

STEP 3 — Write the updated tracking notes following these rules:
- Raw markdown only. No code fences. No backticks.
- YAML frontmatter between --- markers, then prose, then ## Session Notes, then ## DM Notes.
- Fold any loose bullets (## Observed / ## Scene Notes jotted during play) into Session Notes or DM Notes — don't keep those headings.
${type === 'npc'
    ? `- Do NOT write relationship scores or a per-conversation log: this NPC's relationships.md and interactions.md are kept live during play and shown above as read-only context. Drop any \`relationships:\` block from the frontmatter.
- Your job for an NPC is to STRENGTHEN what's on file: fill gaps the live notes had no time for — beliefs, secrets, connections, goals and motives implied by the events, DM Notes — and fold in anything from the session the live tags missed. Never invent facts the events and context don't support.`
    : `- Relationships: every party member must have an entry — ${characters.length > 0 ? characters.join(', ') : 'see schema'}. Default score 50, note "Neutral — no significant interaction yet". Update score and note based on session events.`}
- If the context has a ## Current State section, end your notes with one, updated to how things stand at the end of these events (it's the live scene/whereabouts the narrator reads next session).
- If ## DM Notes is missing from an existing file, add it at the end. Use it to record: true identity if unknown to players (e.g. "True name: Elyan — players know her only as the tortured soul"), links to related entities using [[slug]] notation, and any planned reveals or narrative hooks.
- Session notes: summarise what happened in your own words. Do NOT copy chat text verbatim. Do NOT include any headings or text from these instructions.
- last_updated: ${today}

STEP 4 — After the file content write this exact line: ===CASCADE===
Then write only the cascade YAML. If nothing to cascade: write cascade: []

Start your output now (begin with ---):
`;
}

// Grows a campaign's WorldMeta.storyTags from actual play — closed-set classification against the
// same fixed taxonomy a plot hook is tagged from (see shared/plotHooks.ts), so pool eligibility can
// eventually filter on what this campaign has PROVEN to be about, not just what it was tagged at
// creation. Only asks about tags not already on the campaign — a confirmed theme doesn't need
// re-litigating every session, and it keeps this call cheap and closed-set rather than open-ended.
export function buildStoryTagsPrompt(chatLog: string, candidateTags: readonly string[] = PLOT_HOOK_TAGS): string {
  return `You are classifying a tabletop RPG session's themes against a fixed list, for a system that matches future story content to what this campaign has actually proven to be about.

Session log:
${chatLog}

Candidate themes (choose only from this list, do not invent others):
${candidateTags.join(', ')}

For each theme that was a genuine, substantial driver of this session's events — not a single line of dialogue, a passing mention, or something merely adjacent — include it below with a confidence score. A theme belongs here only if you could point to real events in this session that were ABOUT it. When in doubt, leave it out; a false positive here means future sessions get matched against a theme this campaign was never really about.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "tags": [
    { "tag": "one of the candidate themes above", "confidence": number (0-100), "evidence": "one sentence citing what actually happened this session" }
  ]
}
If nothing this session clearly earns a theme from the list, return { "tags": [] }.`;
}

export function buildGoalReviewPrompt(goals: Goal[], chatLog: string): string {
  const goalList = goals
    .map(g => `  - id: ${g.id}\n    tier: ${g.tier}\n    description: "${g.description}"`)
    .join('\n');

  return `You are the Virtual DM reviewing a tabletop RPG session that just ended, checking on the party's personal goals (separate from the campaign's main plot).

Each player-set goal below must be concrete and measurable enough to build a real quest from — "I want to break into the thieves' den to steal back my ancestral weapon" is usable, "I want to be stronger" is not. For each goal, decide exactly one of:
- It's fine as written — do nothing.
- It's too vague to act on — flag it with one sentence of concrete, actionable feedback the player can revise it with (do not invent a whole new goal for them).
- Events in this session's log clearly made it impossible to ever accomplish (not just harder) — mark it failed. Be strict: only mark failed on unambiguous in-fiction proof (the target was destroyed, the person died, the window irreversibly closed), never because a session simply ended without progress. Goals are never retried once failed, so when you fail one, also decide its consequence: one sentence describing what concretely changes in the world now (a door closes, someone else claims the prize, a relationship sours) — this is on you as the VDM, the player never pre-declares it.

Then, for goals that ARE concrete and still active, propose 0 or more new quest hooks the VDM can run next session that intersect a goal with a real NPC/faction conflict already active in this campaign (don't invent a hook to a goal already actively being pursued as an open quest). One quest may serve more than one player's goal if they naturally intersect. Ground every quest in specifics: who's involved, what they want, where it happens.

Active player goals:
${goalList || '  (none)'}

Session log:
${chatLog}

Respond with ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "goalUpdates": [
    { "goalId": "<id from the list above>", "action": "vague", "feedback": "<one sentence, concrete>" },
    { "goalId": "<id from the list above>", "action": "failed", "consequence": "<one sentence: what concretely changes in the world now>" }
  ],
  "quests": [
    {
      "goalIds": ["<one or more ids from the list above>"],
      "name": "<short quest title>",
      "description": "<what's going on and why it matters, 2-4 sentences>",
      "relatedNpc": "<NPC name this hook comes from, if any>",
      "relatedLocation": "<location name this unfolds at, if any>"
    }
  ]
}
Only include a goal in goalUpdates when it's vague or newly failed — omit goals that are fine or already resolved. If nothing needs flagging and no quest is warranted, return { "goalUpdates": [], "quests": [] }.`;
}

export { MULTI_PLAYER_TURN, buildNarrationPrompt, CHECK_TIMING_DOC, withGameResults, hailWorldLine, withWorldChanges, withTurnNote, withLanguages, withSpells, withGiverNote, PLAYER_INPUT_DOC, HERO_ABILITIES_DOC, CURRENCY_TAG_DOC, ITEMS_CHANGE_HANDS_DOC, REVIVIFY_TAG_DOC, DUNGEON_COMBAT, DUNGEON_EXPLORATION_COMBAT, buildDMSystemPrompt, NO_FACTS } from './promptsNarration.ts';
export type { DmMode, DmFacts } from './promptsNarration.ts';
export { buildDungeonNarrationPrompt, buildDmBriefPrompt, buildSessionQuestsPrompt, buildPlotHookCandidatePrompt, buildDungeonQuestPrompt, buildRecapPrompt, buildSplitBranchSummaryPrompt, buildDungeonEpiloguePrompt, buildDungeonRecapPrompt, buildArrivalOpeningPrompt, withoutNames } from './promptsDungeon.ts';
export type { ArrivalOpening } from './promptsDungeon.ts';
