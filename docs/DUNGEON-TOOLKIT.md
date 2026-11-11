# Dungeon Director toolkit — spike (2026-10-09)

Lists every command the **Director** (the isolated Playing-VDM pass that decides how a dungeon reacts) can issue,
and every **fact** the engine records that milestone and beat conditions are written in.

**Built (2026-10-09):** facts in `api/src/dungeon/facts.ts`, commands in `api/src/dungeon/toolkit.ts`, the Director
in `api/src/session-processor/director.ts`, and types in `shared/src/types/threads.ts`. `LIGHT` is the one command
still to build. What's deliberately simple is listed in the Laterbase under "Dungeon threads: what the Director
doesn't do yet".

Shape rules for every command:
- JSON, one object per command, `{"cmd": "...", ...}` — the classifier's format (`actionClassifier.ts`),
  never a `[[TAG]]`. The schema is built per call from the scene, so every id is an enum of ids that
  exist right now (same as `classifierSchema`). An unknown id = the command is dropped, logged.
- Ids only, never names — entities, rooms, doors, threads, milestones, players (players by name,
  the way `dungeon.positions` keys them).
- Every handler returns one plain past-tense line for the narrator's "Game results"
  (`withGameResults`, option A — one reply at the table). It never posts chat itself.
- Geometry is fixed: no cell edits, no new rooms. Blocking is done with doors and props only.

## Part 1 — Facts (what the engine records)

A fact is `{ kind, ids…, at: worldTimeSecs }`, appended to `Dungeon.facts`. Facts are only ever
added, never removed, so a condition can be checked against them in any order — that is the fix for
"found the coffin before its stage opened". Conditions in goals, quests and held creatures are written in this
vocabulary. (Since 2026-11-10 a dungeon's strands are questlines — docs/QUESTLINES.md: their goals were milestones.)

| Fact kind | Recorded at (existing call site) | Notes |
|---|---|---|
| `room_entered` `{roomId, by}` | `dungeon/runtime.ts:64` `checkDungeonProximity` (today's `enter_room` trigger) | Recorded once per room per player — not every step (fixes the Laterbase "checked on every step" read). |
| `entity_discovered` `{entityId}` | `runtime.ts:77`, `:126` (spawn), `:219` (search reveal) | Any entity type. |
| `loot_taken` `{lootId, by}` | `actions.ts` `take` | Contents moved; container now empty. |
| `item_held` `{item, by}` | `effects.ts` `inventory_add` (both two-pass and DM paths) | `item` = name, matched loosely like `ITEM_REMOVE` (exact, then partial). Also sets `loot_taken` when the name matches a line of a loot's `contents` — **removes that line** (fixes the DM-path "pendant still in the coffin"). |
| `item_gone` `{item, from}` | `effects.ts` `item_remove`, `inventory.ts` `resolvePlayerItemUse` | Destroyed, drunk, given away — the Director reads the chat for which. |
| `creature_dead` `{entityId, boss?}` | `combat/runtime/damage.ts:292` (today only the boss) | Every creature, `boss: true` on the `isBoss` one. |
| `creature_stance` `{entityId, stance}` | morale `leaveFight` (`combat/parley.ts`), `applyParley`, toolkit `STANCE` | `fled` / `surrendered` / `party` / `hostile`. |
| `happened` `{text, involves[]}` | the Director's `RECORD` | Something the engine can't see. Every fact also gets an `account` (`accountForTurn`): the turn's words and how it was told. |
| `npc_joined` `{entityId, owner}` / `npc_left` `{entityId}` | `recruit.ts` `joinParty` / `LEAVE`, `PARTY_LEAVE`; walking out with an ally who joined here (`leaveDungeon`) | `npc_left` is "gone from the dungeon" — run off, or escorted out as an ally. |
| `trap_sprung` `{trapId, by, saved?}` | `combat/runtime/traps.ts` `checkTrapAt` | Also wakes the Director (Part 3). |
| `door_state` `{doorId, state}` | `toggleDoor`, `unlockDoorNear`, toolkit `DOOR` | |
| `room_changed` `{roomId, detail}` | `[[ROOM_DETAIL]]` / `addDetailWhereStanding` | The "smashed the coffin" kind of change. |
| `player_dead` `{name}` | `deathSaves.ts` `markPlayerDead` | So a death can become a strand's outcome. |
| `party_exit` `{by}` | `effects.ts:373` `dungeon_exit` | Ends the dungeon (Step 8). |
| `goal_met` `{questlineId, goalId, evidence}` | toolkit `GOAL`; the engine, for a goal its fact met | A goal can wait on another (`{fact: goal_met, goalId}`) — see below. |

**Two kinds of goal.** Some are mechanical and the engine marks them itself from a condition
(`creature_dead: count`, `npc_left: millers-daughter`) — and blocks them when the condition can never come
(`neverMet`: she died, so she can never walk out). Others are knowledge or intent — "the pendant's secret is known" —
which no event can see. Those carry no condition and are marked by the Director's `GOAL` command, which must quote its
evidence (the chat line or fact), or `BLOCKED` when they can never be. Both land as the same fact. Every goal of a
strand met completes it; one blocked loses it (`facts.ts settleGoals`).

**Conditions** (goals, quests and held creatures): one fact pattern, or `all`/`any` of them.
`{ "fact": "item_gone", "item": "black onyx pendant" }`,
`{ "any": [ { "fact": "creature_dead", "entityId": "…count" }, { "fact": "npc_left", "entityId": "…count" } ] }`.

**Leads** (`DungeonQuestline.leads`, 2026-10-10): conditions on facts as well, written by the manifest. Each names
something placed that tells of a strand before it's reached: a diary in the library, a portrait, a captive's words.
When the facts meet a lead, its note goes into the strand's open quest, and so does each goal met
(`facts.ts` `noteInQuestLog`). A strand with no open quest gets one, which is how a hidden strand surfaces. The party
hears of the mace before they lift it.

## Part 2 — Commands (what the Director can do)

### World — dungeon, out of a fight (v1)

| Command | Does | Reuses | Gap |
|---|---|---|---|
| `DOOR {doorId, state: open\|closed\|locked\|sealed}` | Freezer trap locks the door behind you. | `door.doorState`, `saveDungeon`/`broadcastDungeon` as in `toggleDoor` | `sealed` is new: locked with no key and no pick — opens only by a later `DOOR` (the seal trap's escape, a lever found). Locking a door that has no `requiresKeyId` = `sealed` (a lock with no key is never shipped, `dungeon/index.ts`). |
| `SPAWN {roomId, near?: playerName\|entityId, count?, stance?, held?: entityId \| concept}` | Pale Attendants come looking. | `findFreeCell` + `pendingSpawnEntity` (placer.ts), then the `creatures_spawned` event (aggro + discovery, `runtime.ts` `checkSpawnAggro`) | Either a creature held back for this dungeon (`held`), or a **concept** `{name, creatureType, size, targetCr, role, appearance}` — `role` is always one of `ENEMY_ROLES` (Infantry, Brute, Cavalry, Artillery, Conjurer, Commander, Healer, Ranged; `shared/src/types/combat.ts:92`). Concepts go through `resolveCreatures` (`dungeon/creatureResolve.ts:201`), which reuses a catalogue template from the concept's type/size slot — renamed and tweaked, sharing its portrait — or commissions a new stat block and records it as a template. That is a model call, so a concept `SPAWN` is the one command that isn't instant: the line for the narrator goes out once the block resolves. |
| `MOVE {entityId, roomId}` | The Count withdraws to the Great Hall. | `findFreeCell` | Instant, out of sight only — never moves something a player can currently see (checked with `hasLineOfSight`). |
| `STANCE {entityId, stance: hostile\|party\|surrendered\|fled}` | The daughter is on your side; the thrall breaks. | `entity.surrendered`, `statBlock.side`, `onPartySide`; `hostile` runs the spawn-aggro check | `fled` removes it from the map (like morale's `leaveFight`). |
| `LEAVE {entityId}` | She runs for the gate; the Count flees the castle. | entity removed, `broadcastDungeon` | Records `npc_left`. |
| `REVEAL {entityId}` | A hidden niche opens when the altar is scrubbed. | `entity.discovered = true` (as `checkDungeonHiddenReveal`) | — |
| `LOOT {lootId?, roomId?, contents[]}` | The daughter presses a locket into your hand; the Count's chest now holds his journal. | loot entity + `contents` (`placer.ts`) | New loot entity when no `lootId`; appends to an existing one otherwise. |
| `TRAP {roomId, near?, kind: damage\|seal, save?, effect}` / `DISARM {trapId}` | The pyramid of bottles is re-stacked; the attendants rig the stairs. | `trapEffectFor` (placer.ts), trap entity removal | Arming = a hidden trap entity in a room. |
| `BLOCK {roomId, near, what}` / `CLEAR {entityId}` | Rubble falls across the hall. | a prop entity with `cover: 'total'` (`propBlocksMovement`, `objects.ts:77`) | No sprite art: shown with the generic prop marker until `props.ts` furnishes it. |
| `DETAIL {roomId, text}` | The candles in the solar have gone out. | `addRoomDetail` (`narrateEvents.ts:28`) | Told on the next walk-in, like `[[ROOM_DETAIL]]`. |
| `LIGHT {roomId, level: dark\|dim\|bright}` | The soul-candles gutter out. | `dungeon.lightSources` / `recomputeLightSources` (`environment.ts:40`) | Per-room light has no field today; `lightSources` keyed by cell is the nearest. **Kept, deferred:** built after the threads work is finished (Max, 2026-10-09). |

### Story

| Command | Does |
|---|---|
| `GOAL {questlineId, goalId, evidence}` | Marks a judged goal met (Part 1). |
| `BLOCKED {questlineId, goalId, why}` | A goal that can never be met now — its strand is lost. The engine blocks the provable ones itself. Never for one that has only become harder. |
| `BEAT {questlineId, name, description, condition, replaces?}` | Writes the strand's next quest (Step 6) — or, replacing one that can't go on, another way at the same goals. `condition` uses only ids that exist, or that a `SPAWN`/`LOOT`/`REVEAL` in the same reply creates; it is the quest's goal, and the engine completes it. |
| `RECORD {text, involves[]}` | Records a `happened` fact — something the engine can't see ("Gunthor drank the molten mace and lived"). Pivotal: it triggers the adaptation pass (`docs/ADAPTIVE-DUNGEON.md`). |
| `MARK {who, name, effect}` | A lasting change on a player character (`Character.marks`, shown in every prompt's character summary). Not enforced mechanically. Explore and conversation toolkits. |
| `DAMAGE {who, amount, type, lethal?}` | Hurts a player out of a fight (the molten silver going down). Floors at 1 HP — never kills, except `lethal: true` while a deadly puzzle is unsolved (2026-10-29): dead outright. Explore toolkit. |
| `CONDITION {who, condition, remove?}` | A condition the story puts on (or lifts from) a player — fumes that blind, a dread that frightens. Never Concentrating or Flying. Explore toolkit. |
| `PUZZLE_BYPASS {layerId, how, by}` | A reasonable way past an unsolved puzzle layer the game didn't settle. Always works, recorded as solved "alternative". The silver-bullet checklist, its log and the ward are orphaned for a trial (`SILVER_BULLETS_ON = false`, `puzzleBypass.ts`). Applies the layer's effect (`dungeon/puzzle.ts`). Explore toolkit. |

### In a fight (later — not v1)
`SPAWN` (reinforcements), `STANCE fled`, `DOOR` (doors slam mid-fight). The same handlers;
only the trigger list and the allowed set change. Out of scope until the explore set works.

### Conversation (built 2026-10-09)
While the group is talking with someone (`TrackScene.conversation`, the same state the open world uses — the dungeon
narrator now has `CONVERSATION:ENTER`/`LEAVE`), the Director gets the people toolkit instead: `PARTY_LEAVE`,
`STANCE`, `LEAVE`, `LOOT`, `DETAIL` and the story commands (`director.ts` `TOOLKITS`). Joining is not a Director tool:
a player asks, and the recruiting rules decide (`recruit.ts`, CLAUDE-README "Recruiting").

| Command | Does | Notes |
|---|---|---|
| `PARTY_LEAVE {allyId}` | She stays with her family at the village gate. | Also in the explore toolkit. Allies stay until this (Max). The open-world narrator has the same as a tag, `[[PARTY_LEAVE:Name]]`. |

Allies who joined in a dungeon walk out with their owner: `leaveDungeon` records `npc_left` for each, so an
"escorted out" milestone is met, and they stay in the party. A civilian (the `Civilian` role — `roleTemplates.json`)
fights as one directive: an enemy within 10ft → disengage and run.

### Phase toolkits (2026-10-30)

A dungeon with phases (`dungeon/phase.ts`) offers the Director its state's toolkit plus the current phase's own
(`director.ts` `PHASE_TOOLS`, `toolkitOf`), with a short general brief per phase. A conversation never gets the room's
tools (`ROOM`, `EXIT`, `PUZZLE_BYPASS`). A dungeon from before phases keeps `PUZZLE_BYPASS` in its explore set.

| Phase | Its own commands |
|---|---|
| entrance | `PASSAGE {entityId, why}` — the guardian lets them by (hostility 0, a `happened` fact); `HINT {who, how}`; `PUZZLE_BYPASS` |
| challenge | `HINT`, `PUZZLE_BYPASS`, `CLIMAX {why}` |
| setback | `ROOM {roomId, light?, tint?, air?}` (`dungeon/roomLook.ts`, shared with boss setbacks); `EXIT {roomId, how}` (`room.wayOut` — leaving routes to it, `exitRoute.ts`); `CLIMAX` |
| climax | none — the compiled climax runs (`dungeon/climax.ts`) |
| reward | `CARRY_ON {questlineId, outcome, evidence, next}` — completes the strand and opens `next` as a questline of the world's, its first quest planned like any other |

`ROOM` and `HINT` have a 10-minute cooldown (`pacing.ts`). The setback trigger may use `ROOM` and `EXIT` too
(`story.ts`); no other trigger may.

### Open world (later)
NPC attitude, quest offer, rumour — reuse the handler map shape, not the dungeon handlers.

## Part 3 — When the Director runs

Not every turn. It wakes on:
- a player turn whose engine half recorded a new fact (after `twoPassAction`, `session.ts:371`);
- an engine event with no player message: `trap_sprung`, `creature_dead` (boss, or a creature a
  strand names), `npc_left`, `party_exit`, a goal met or blocked, a quest completed by its fact;
- a DM-path turn that recorded facts through `effects.ts` (pickups, `ITEM_REMOVE`, `ROOM_DETAIL`).

It reads: every strand (hidden ones too) with its goals met, open and blocked, the open quests, the facts
since its last run, the speaker's room and who's in it, and the last few chat lines. It answers with
zero or more commands — "nothing changes" is the common answer.

## Part 4 — Open edges found in the spike

1. **Destroying an item** has no classifier command; it arrives as the DM's `ITEM_REMOVE` (or not at
   all — Castle Black's pendant). The `item_gone` fact covers it once the tag is emitted; whether the
   narrator reliably emits it is a prompt check, not a toolkit one.
2. **`use` on non-consumables** (two-pass) burned the item — a key or a torch. Fixed ahead of Step 1:
   `resolvePlayerItemUse` only ever uses up consumables, and the classifier's `use` offers only them.
3. **Knowledge goals** depend on the Director reading chat well. Evidence-quoting keeps it
   honest; a wrong mark costs a quest, not the game.
4. **Light** has no per-room field (see `LIGHT`). Kept; built after the threads work.
