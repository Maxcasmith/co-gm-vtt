# Questlines — spec and build plan

Status (2026-11-11): **stages 1–5 built** — every quest in a questline, goals, the checker, failure, the hand-in, plot
hooks and loose ends as questlines, dungeon strands as questlines; the five test suites (`experiments/questlines/`,
reports in `reports/`) and the tuning pass on them. Latest 20b scores: follow-up 97% (fallout seeded 97%), next-quest
quality 96%, variance 89%, questline start 96%, strand goals 96%. Pass lines (agreed 2026-11-11, `experiments/questlines/thresholds.json`): follow-up 90%, quality 88%, variance 80%, start 88%, strands 88%. Words are defined in `docs/GLOSSARY.md`.

One system for everything the party sets out to do, from a favour to a whole dungeon's story. It replaces three
that do the same job differently today: quest plans' stages (`quests/`), plot arcs (`plotArcs.ts`) and dungeon
threads (`shared/src/types/threads.ts`).

## 1. The model

- A **questline** is a purpose, measured by its **goals**. Every quest belongs to one, even a one-off favour.
- A **quest** is one task towards it, with its own goals, smaller in scope.
- Goals are set when the questline starts and are never rewritten. Quests come and go; goals don't.
- A questline has a **resolver**: the NPC (or place, or thing) that can finally close it — usually the giver.
- Payment is not a goal. It is what the resolver gives when the questline is handed in.

### States

| Questline | Means |
|---|---|
| `dormant` | Exists; nobody has taken any of its quests yet. Has no goals yet. |
| `active` | Taken. Goals written. |
| `complete` | Every goal is met. The job is done; it hasn't been handed in. |
| `resolved` | Handed in to its resolver, who paid. |
| `lost` | A goal can never be met now. |

A complete questline whose resolver is dead or gone stays `complete`. Nothing failed — there's just nobody to pay.
A questline with no resolver (the party's own purpose) goes straight from `complete` to `resolved`.

| Quest | Means |
|---|---|
| `undiscovered` / `open` | As today. |
| `resolved` | Its goals are met. |
| `failed` | It ended without its goals met (`[[QUEST_FAIL]]`, or walking out of its dungeon). |

| Goal | Means |
|---|---|
| `open` | Not true yet, and still could be. |
| `met` | True now — however it came about. |
| `blocked` | Can never be true now. |

### What happens when a quest ends

Whenever a quest resolves or fails, a background Planning-VDM call — the **checker** — reads how it actually ended
and marks every goal of its questline `met`, `open` or `blocked`, quoting the play as evidence. The engine checks
the answer and then:

1. A questline goal is **blocked** → the questline is **lost**. Its fallout can seed a new questline (a loose end).
2. Every questline goal is **met** → the questline is **complete**. The narrator is told to send the party to the
   resolver; handing in there resolves it and pays.
3. Otherwise → the checker writes the **next quest** from how play went — or, if this quest failed, its
   **replacement** — towards the open goals. It opens straight away: the party is already on the questline.

A failed quest only loses the questline when it blocks a goal. Otherwise it's replaced and play goes on.

## 2. Writing goals

This is where the system succeeds or fails, so the rules are strict and engine-checked:

- **A state of the world, never an action.** "The vampire is destroyed", not "the party kills the vampire". Then
  any way it comes true counts — a rival hunter's stake included.
- **Broad enough that every honest route counts.** "The relic is back in the chapel", not "the party carries the
  relic up the north stair".
- **Checkable from play.** Someone reading the chat could say whether it's true.
- **Questline goals: 1–3. Quest goals: 1–3**, each a step towards a questline goal.
- **No payment, no hand-in, no reporting back** — those are the resolver's.

Engine checks (each a gap sent back for a retry): a goal that names the party or a hero as its subject; a goal
written as an instruction (a verb first); a goal about money or reporting; more than 3; a quest goal that repeats a
questline goal word for word.

## 3. The cases (these become scripted selfchecks, one per row)

Questline "Rid the town of the vampire" — G1 "the vampire is destroyed". Resolver: the reeve.

| # | What happened | G1 | Engine does |
|---|---|---|---|
| 1 | Quest "Find the lair" resolves | open | Next quest written from play ("Destroy the vampire in its lair") |
| 2 | Quest "Destroy the vampire" resolves | met | Questline complete; narrator sends the party to the reeve |
| 3 | Party hands in to the reeve | met | Resolved; reward and XP paid |
| 4 | Quest "Destroy the vampire" fails: the party fled, it lives | open | Replacement quest towards G1 ("Find something that can hurt it") |
| 5 | A rival hunter destroys the vampire while the party is elsewhere | met | Complete; hand-in to the reeve |
| 6 | Quest "Question the informant" fails: the informant fled | open | Replacement quest (another way to find the lair) |
| 7 | G1 met, then the reeve dies before hand-in | met | Stays complete; no pay; nothing lost |

Questline "Bring the miller's daughter home" — G1 "the miller's daughter is home alive".

| # | What happened | G1 | Engine does |
|---|---|---|---|
| 8 | Quest "Storm the camp" fails: the bandits killed her | blocked | Questline lost; fallout → loose end |
| 9 | Quest "Storm the camp" fails: they moved her to another camp | open | Replacement quest ("Find where they took her") |

At write time:

| # | Written | Engine does |
|---|---|---|
| 10 | "The party kills the vampire" | Sent back: write it as a state ("the vampire is destroyed") |
| 11 | "Get paid by the reeve" | Sent back: payment is the resolver's, not a goal |

## 4. Data

```ts
// shared/src/types/questlines.ts
type GoalStatus = 'open' | 'met' | 'blocked';
interface QuestGoal {
  id: string;
  text: string;                 // a state of the world
  status: GoalStatus;
  condition?: FactCondition;    // in a dungeon: met by the engine on a matching fact, as milestones are today
  evidence?: string;            // why it was marked met or blocked
  at?: number;                  // world time it was marked
}
interface Questline {
  id: string;
  name: string;
  status: 'dormant' | 'active' | 'complete' | 'resolved' | 'lost';
  goals: QuestGoal[];           // empty while dormant
  questIds: string[];           // in order
  resolver?: { kind: 'npc' | 'place'; id: string };
  reward?: Quest['reward'];     // haggled by QUEST_REWARD, paid on hand-in (moves off Quest)
  source: 'generated' | 'plot-hook' | 'loose-end' | 'dungeon';
  hook?: { plotHookId: string; outline: string[] };    // a plot hook's beats, as guidance for each next quest
  parentQuestId?: string;       // a dungeon's questline opened by a campaign quest the party carried in
  outcome?: string;             // how it ended, one sentence
  dungeon?: DungeonStoryNotes;  // premise, stakes, leads, opening, ask, truths — a thread's story fields
}
// Quest gains: questlineId: string; goals: QuestGoal[]; status adds 'failed'.
// Quest loses: threadId, condition (now a goal's condition), reward (now the questline's).
```

**Where it's stored.** World questlines: `questlines/<id>.json` in the campaign, beside `quests/` (campaign data,
not MySQL). A dungeon's questlines live inside its dungeon file (`Dungeon.questlines`, replacing `Dungeon.threads`):
the engine changes them on every fact, in the hottest loop in the game, and a saved adventure resets them with the
dungeon. Same type, same functions, two homes.

**Every quest has a questline.** `upsertQuests` is the one door every quest goes through: a quest arriving without a
`questlineId` gets a dormant one-quest questline there (resolver: its `relatedNpc`). The ~15 places that create
quests don't change.

## 5. How today's systems map in

**Quest plans** (`quests/`). The plan stays: it's the design of one quest (truth, leads, twist, hard choice,
site). The truth pass also writes the quest's goals and, for a dormant questline, the questline's goals and its
resolver. `resolution.next` and the outcome's rename go away — the hand-in is the closing step, and a next quest is
the checker's. `goTo` (the problem carries on elsewhere) becomes the checker's next quest, with its site.

**Size** stays on a quest (it sets leads, twist, dungeon, XP share, pay cap), but comes from the quest's goals, not a
dice roll: the truth pass says what its goals need — a scene, a trail, or a dangerous place — and that is the size.

**Plot arcs** become questlines with `source: 'plot-hook'`. The hook's beats stop being written up front: they're an
outline the checker follows when it writes each next quest, bent by how play went. `plotArcs.ts` and
`plot-arcs.json` go.

**Loose ends** become dormant questlines with `source: 'loose-end'`.

**Dungeon threads** become dungeon questlines:

| Thread today | Becomes |
|---|---|
| `DungeonThread` name, status, outcome | `Questline` (`source: 'dungeon'`) |
| a milestone that is an **end** ("the Count is destroyed") | a questline goal |
| a milestone that is a **means** ("the dawn-mace reaches the crypt") | not written ahead. Quests and their goals are written in play, from how the party actually goes about it (Max, 2026-11-09: people handle quests in every way; anything written ahead goes stale fast) |
| a creature that `appears` on a milestone; a trigger on a milestone | keys on a fact condition instead (`when`), written by the generator as it writes the room |
| a beat (`Quest` with `threadId` + `condition`) | a `Quest` in that questline, written by the Director, with goals; its condition is its goal's |
| a strand surfacing (a lead found) | the engine opens a quest towards the questline's first open goal; the Director sharpens it |
| `THREAD_RESOLVE` / `MILESTONE` / `MILESTONE_LOST` | the Director marks goals met / blocked; the engine decides the state |
| `MILESTONE_ADD` | gone — a quest that can't go on fails, and the checker replaces it |
| `THREAD_CHANGE` (the answer opens a new question) | questline complete + a new dormant questline |
| `campaignQuestId` | `parentQuestId`: when it closes, that campaign quest resolves or fails, and the checker runs on it |

The dungeon generator (`manifestStages.ts` skeleton) writes each strand's goals (ends) only — never its ways forward.
What the place does when something happens (a creature arriving, a trigger) is a fact condition on that reaction.

**Leaving a dungeon mid-questline** (any dungeon): its questlines' open goals are blocked, so they're lost, and the
dungeon's resolution shows as it does today (the Congrats screen and epilogue for a crawl). A campaign quest that
brought the party in fails with it, and the checker runs on its world questline as for any failed quest.

**XP** is paid when each quest resolves (by its size, as `questXp` does today), so a questline that can never be
handed in still rewards the quests inside it. Coin and the giver's memory come at the hand-in.

**Saved adventures from before this** are not converted (Max: new only). They move to `storage/backups/`. Castle
Black's dungeon is kept as a test fixture in the new shape, converted by hand, for the selfchecks that read it.

## 6. Decisions (Max, 2026-11-09)

1. Ways forward are never written ahead — quests and their goals come from play (Section 5).
2. XP per quest; coin at hand-in.
3. At most 6 quests in a questline; at the cap the checker must decide complete or lost.
4. Leaving a dungeon mid-questline blocks its open goals; the resolution shows as today.
5. New only: old saved adventures aren't converted.

## 7. Build plan

Four stages, one effort. After each, the full test baseline runs (`packages/api` selfchecks with `LLM_STUB=1`, the
shared ones run from `packages/api`, and `vitest run`); the stage isn't done until everything that passed before
still passes. Baseline before any change (2026-11-09): **179/182 selfchecks pass** (the 22 in `packages/shared` run from
`packages/api`); **vitest 46 files, 411 tests pass** (~19 min). Already failing before this work, and not this
work's to fix: `auth.integration` (level-up refusal: "Some choices are still missing" where an XP refusal was
expected), `shops/trade` (an assertion on `{ mine: 25000, theirs: 0 }`), `worldMap.integration`.

1. **The model, world side.** Types; storage; the `upsertQuests` door; the conversion of existing campaign quests;
   quest plans writing goals, resolver and size; the reward on the questline and the hand-in (`QUEST_RESOLVE` becomes
   "this quest is done"; a new hand-in path pays); plot arcs and loose ends ported; quest log grouped by questline,
   showing each quest's goals and a failed section. Cases 3, 7, 10, 11 as selfchecks.
2. **Ending a quest.** `[[QUEST_FAIL:id|what happened]]`; the checker; next and replacement quests; the cap. Cases
   1, 2, 4, 5, 6, 8, 9 as selfchecks.
3. **Dungeons.** Threads → dungeon questlines across the generator, facts, the Director, toolkit, adaptation,
   climax, epilogue, saved-adventure reset, `dungeon_gen`, the end of a dungeon; the saved-adventure conversion.
4. **The test suites**, on local gpt-oss-20b, over fixed scenarios (several quests across shapes and sizes, each
   played several ways), each run several times for consistency: how often a next quest comes and whether it should;
   the next quest's quality (a checklist, Section 8); whether it changes with how the last one was played (and whether
   the checker read the play right); how often questlines start; consistency (pass rate, worst score, spread per
   scenario).
5. **Tuning on the suites.** The checker's met/blocked confirmation (`quests/checker.ts askChecker`) now asks the
   model plain facts and lets the engine decide: for met — true now? does the goal say something *stays* as it is? is
   the threat gone for good? (a "stays" goal is met only with the threat gone); for blocked — what does the goal need,
   and is it dead, destroyed or gone for good? A goal the confirmation rejects is held open for the rest of that check,
   so the checker only has to write the next quest. A quest goal the checker leaves out reads from how the quest ended;
   a next-quest goal that breaks the goal rules is dropped while one good one is left; "known to <someone>" loses the
   "to …" (`quests/goalRules.ts readGoal`). The next quest names the people and places already in play and keeps one
   purpose.

## 8. Quality checklist

Finished with sources in `docs/QUEST-QUALITY.md` (stage 4). The draft it grew from:

From Max's quest framework, puzzle principles and clear-prose rule: one goal per quest, serving a questline goal;
follows from what actually happened in play; never a chore or a fetch-then-fetch chain; stakes the party can see;
a hard choice with real costs; written plainly (no place-as-object verbs); goals as states; nothing repeated from the
last quest; uses people and places already in play before inventing new ones.
