# Glossary

The words we use for the game's story systems, and what each one is in the code. When a word here and a word in
the code disagree, this page says so. Written 2026-11-09; keep it current when a system is renamed or added.

## Questlines and quests

**Questline** — a run of quests towards an overarching purpose, measured by its **goals**. Agreed model (Max,
2026-11-09; built for the world, dungeon threads next — see *Known gaps*):

- Every questline has an array of **goals**, set hard when it starts and never rewritten. They are how its success is
  established: a questline with no goals has no reason to exist.
- Each **quest** in it serves one of those goals.
- When a quest ends, its goals are checked. Any unmet: the next quest is written from how this one actually went.
  All met: the questline is **won** and closes — no next quest.
- When a quest **fails**, the question is whether that failure directly blocks a goal. If it does, the questline is
  **lost**. If it doesn't, the failed quest is **replaced** with a new one towards the same goals.
- A questline can be one quest long (a favour) or many. Its length comes from its goals, not a dice roll.

**Quest** — one task towards a questline's goal, shown in the quest log: a name written as a task and a sentence
(`Quest` in `shared/src/types/world.ts`). Status is `undiscovered` (exists, party doesn't know), `open` (taken),
or `resolved` (done). A quest from a dungeon thread carries `threadId` / `sourceDungeonId`. Each taken quest gets a
**quest plan** (below) — the design of that one quest.

**Goal** — something that must be true for a questline to be won ("the vampire is dead", "the giver has paid").
Met, still open, or **blocked** (can no longer be met — the questline is lost).

How the three existing systems map onto it today:

| | Questline | Its quests | Its goals |
|---|---|---|---|
| **World questline** (built) | `Questline` in `questlines/` | its quests, each with a **quest plan** | its `goals` |
| **Dungeon strand** | `DungeonQuestline`, in its dungeon file | its quests, written in play by the Director | its `goals`, met by a fact or judged |

## Quest plans (`packages/api/src/quests/`)

**Quest plan** — the Planning VDM's DM-only design for one quest, written the moment the party takes it
(`QuestPlan`, `planTypes.ts`; stored in `quest-plans/<id>.json`, never sent to the client). A five-room dungeon
played across the world map, with the dungeon as its climax.

**Goals pass** — the first call when a quest is taken (`goalsPrompt` / `checkGoals`): its shape, what reaching it
needs, its goals, and — for a questline just starting — the questline's name and goals.

**Size** — `small` (a favour, a scene or two, no leads), `medium` (something hidden, found through leads, no
dungeon), `large` (the leads end at a site, which is a dungeon). From what the quest's goals need — a scene, a trail,
a dangerous place (`sizeFor`); a quest tied to a wilderness site is always large.

**Shape** — what kind of quest it is: hunt, rescue, recover, escort, mystery, defend, settle (`QUEST_SHAPES`).
One goal each. Picked in the goals pass.

**Truth** — what really happened behind the quest (for escort and defend: what really waits ahead). Everything
else in the plan is written from it. DM eyes only.

**Giver** — the NPC who asked. **Giver believes** — what they think is going on: wrong or incomplete, never the
answer.

**Hook** — something in town the party can see for themselves that shows something is wrong.

**Lead** — one way to the answer: a **trace** (something left behind), a **witness** (someone who saw part of it),
or an **informant** (someone who knows more, and wants something for it or hides something). Any one lead is enough
to move on.

**Twist** — rolled for half of medium and large quests: someone the party trusts (the giver, or a lead) is not what
they seem. Comes with a **clue** the party can find first.

**Setback** / **hard choice** — the dilemma once the truth is in the party's hands: two or three options, each with
a real cost.

**Site** — where a large quest comes to a head: a dungeon.

**Stage** — where the party is in a plan: `investigation` (following leads) → `climax` (the site is known). Small
quests start at `resolution`: the task is in front of them.

**Checker** — whenever a quest resolves or fails (`QUEST_RESOLVE`, `QUEST_FAIL`, its dungeon over), a background
call reads how it went and marks every goal met, open or blocked (`quests/checker.ts`). The engine then decides:
lost, complete, or the **next quest** (a failed one's **replacement**) — at a new site when play moved on there.
At most `MAX_QUESTS_PER_QUESTLINE` (6) quests, then it must be settled.

**Hand-in** — a complete questline, its resolver in the scene, closed with `QUEST_HANDIN`: the coin, the giver's and
town's memory (**remembered**), the loose end (`progress.ts handIn`). **XP** is paid per quest, when it resolves.

**Loose end** — something left unfinished by the quest that can become a later one. Added at the hand-in as a
dormant questline (`source: 'loose-end'`) with one undiscovered quest. One marked `needsVillainFree` only appears if
the villain got away. A lost questline's **fallout** seeds one the same way.

## Plot hooks and arcs

**Plot hook** — a hand-written story outline in the shared pool (`storage/plot-hooks.json`, admin routes), tidied
by a model into tags, structural requirements and **beats**.

**Plot-hook questline** — a plot hook running in one campaign (`source: 'plot-hook'`). Its first beat is the first
quest; the rest is the **outline** the checker follows when it writes each next quest, bent by how play went. (Plot
arcs, which wrote every beat up front, were removed 2026-11-09.)

## Dungeons (`docs/DUNGEON-TOOLKIT.md`)

**Strand** — one part of a dungeon's story ("Rescue the miller's daughter") — a questline (`DungeonQuestline`) kept in
the dungeon file, with its premise, stakes, leads and goals. Never shown to players; they see its quests. The dungeon
ends when every strand is closed. (The generator's prompts still call them threads — the model's word.)

**Goal** (in a dungeon) — what must be true for a strand to be settled, met by the engine when its fact comes, or
judged by the Director (`GOAL`); blocked when it can never be (`BLOCKED`), which loses the strand. Ways forward are
never written ahead (Max, 2026-11-09). Before 2026-11-10 these were **milestones**.

**Beat** — a strand's quest the Director writes in play (`BEAT`): its goal is the fact that completes it.

**Fact** — something that happened in a dungeon, only ever appended (`DungeonFact`).

**Director** — the Playing-VDM pass that reacts to a dungeon's facts: next quest, goals met or blocked, `CARRY_ON`.

## Other

**Planning VDM / Playing VDM** — the VDM's two roles: generation in the background, and live improv at the table
(`docs/VDM-ROLES.md`).

**Missive** — a notice on a town's board; taking one turns it into an open quest (`missives.ts`).

**RUMOR** — the tag that lights a hidden place on the party's map when someone tells them where it is.

## Known gaps

None outstanding against the questline model (docs/QUESTLINES.md) as of 2026-11-10.
