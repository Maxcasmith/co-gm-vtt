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

## World events (`packages/api/src/storyEvents/`)

**World event** — something scheduled to happen in the world, tied to the world rather than a quest (one may name the
quest it belongs to, `linkedQuest`). It has **triggers** and **effects**, and is `PENDING` in `events.json` until it
fires (`DEPLOYED`) or is stopped (`CANCELLED`); then it moves to `events-archive.json`. Stamped when written (real and
world time) and when it fired.

**Trigger** — one way an event fires; every condition in it must hold at once, and an event fires when ANY of its
triggers does: `world_time_reached`, `world_time_before`, `entered_area`, `in_area`, `event_deployed`, `quest_status`,
`party_level_reached`.

**Effect** — what firing does, in order: `notes:add` (a line on a place's or person's notes, stamped "Day 2, 1:00 AM —"),
`notes:strike` (that line struck once it's no longer so), `quest:update`, `quest:fail`, `events:cancel`, `events:add`,
`consequence`.

**Window** — a time span written as a pair of events: at its start a note of what is there; at its end that note struck,
a note of what it did, and the consequence call. Stopping it in play cancels the end event (`EVENT_CANCEL`).

**Area** — an invisible cluster of hexes around a place: on its town grid (the place's building and `radius` steps out
from its door; being inside the place counts) or on the world map (its hex and `radius` rings).

**Consequence call** — the Planning VDM's answer when a window ends unopposed: the quest goes on (the loss logged, the
stakes raised, a daily window written again for the next day) or the chance is gone and the quest fails.

**Wait** — the classifier's `wait` command: the game moves the clock to the time asked, stopping at the next event due
where the group stands.

**Event figures** — the quest's people a window has standing outside a town place while it goes on (`figures:add`,
removed by its end's `figures:remove`), drawn as NPC tokens by the place (`eventFigures.ts`). People to notice, not a
marker: nothing says an event is there.

**EVENT_ADD / EVENT_CANCEL / EVENT_LEARNED** — the Playing VDM's tags: schedule a note for a time ("come back at noon"),
cancel events the party stopped, and record that the party found out when one happens (the quest log's "When").

## Points of interest (`packages/api/src/pointOfInterest.ts`, `townMap.ts`)

**Point of interest (POI)** — a small thing to explore on the town map or the world map: a well, a bell on a post, a
wayside shrine, a spring. Worth a short scene and a little reward, not a session — though one can carry a quest (a
sick child and a well). Stored as `MapLocation.poi` (its marker), never in the place's .md, which session end
rewrites. New campaigns only (from 2026-11-27).
- **Which places are one:** in a town, one small call when the place is made (world gen, SCENE_BUILD, a quest plan's
  in-town lead, a RUMOR heard in town) asks whether it's a building or a thing standing in the open
  (`poiMarks`). A RUMOR's call also says whether the place is in that town at all (`rumoredInTown`). No answer means a
  building.
- **On the town map** it gets a small spot at a street's edge, nearest a junction (`claimSpot`), instead of a house —
  still an entry in `TownMap.buildings`, flagged `poi`, so zones, directions and events find it like any building.
- **On the world map** they're **landmarks** — wonders and oddities, larger than life and free-form, nothing like a
  town's well. World generation seeds 3–5 per region (`seedPois`, worldGen.ts), each near one of its settlements or
  sites; about one in three has a **trouble** and a quest waiting undiscovered. No marker kinds: every one is drawn
  with the same standard landmark marker (`poi` is stored as `other` only to say it is one).
- **Found** by a rumor (the narrator's RUMOR, directions) or by proximity — on the world map from the next hex, in a
  town by walking within 3 grid hexes (`passedPois`, townZones.ts). The map flashes it and pans to it.
- **Its content** (`poiContent.ts`): what draws the eye, what looking closer finds, and its reward — written once, on
  the rumor that reveals it (from the chat that mentioned it) or when the narrator first needs it. The game rolls the
  reward: coin (3d6 sp per party level), a small item, or a clue to a hidden place nearby. The entity's `poi` part,
  DM eyes only; marked found the first time the narrator pays it out.

**POI marker** — its icon (`client/src/townMap/poiMarker.ts`): in a town `well`, `bell`, `shrine` or `other`; on the
world map one standard landmark marker. Drawn only once the place is known.

## Known gaps

None outstanding against the questline model (docs/QUESTLINES.md) as of 2026-11-10.
