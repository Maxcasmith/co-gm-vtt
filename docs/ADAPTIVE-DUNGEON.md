# Adaptive dungeon story (built 2026-10-10)

**Problem.** Threads written as tasks ("save her", "find the weapon") don't connect, so one ending can't ripple into
another. And facts store outcomes only ("the mace is gone"), so the VDM can't adapt to *how* something happened
("Gunthor melted it in the hearth and drank it").

**Idea.** A dungeon's story is built in layers. The bottom layers are fixed canon; the top layers are the VDM's to
bend. When something important happens, an **adaptation pass** follows what changed through the layers and bends the
dungeon to match.

## The layers

| Layer | What it is | Changes in play? |
|---|---|---|
| **Core** | The one central force and the situation it has made. | Never: the story that is respected. |
| **Truths** | How this world works, as short statements linked to each other and to assets and forces ("souls burn in the candles", "the candles feed the Count", "the dawn burns his kind"). Hidden until learned. | Only by discovery, or by play transforming them ("the dawn's light now lives in Gunthor"). |
| **Forces** | Who wants what, and how they act on it (the Count, the daughter, the attendants). | Wants persist; their plans adapt. |
| **Assets** | Things and places that matter, each with a **nature** (what it *is*, not what it unlocks) and the truths it touches. | Can be moved, destroyed or transformed; a transformation carries the nature with it. |
| **Questions** | What the story asks, abstractly ("Will she live?", "Will the tithe end?"). These replace task-shaped threads. | Each must be answered; how is open. A question may be reframed when the world changes; it is never deleted. |
| **Beats** | The quest-log entries, concrete and current. | Always: written live. |

**Facts** keep their structured outcome (for the engine) plus an **account**: the specifics, in a sentence or two,
taken from the turn that caused them. The Director can also `RECORD` a story fact the engine can't see.

## The adaptation pass
`session-processor/adaptation.ts` (model slot "Dungeon Adaptation"). It runs when a goal is met, a strand closes
(not by abandoning), or a fact is **pivotal** (`isPivotal`: a story asset taken or gone, a force's entity
killed/gone/turned, a `RECORD`ed happening). Three focused calls with the engine doing the bookkeeping between them,
because a small model forgets and skips what it has to find for itself:

1. **TRACE** (forced schema): for each asset or force the facts touched, what form it's in and where its *nature* now
   lives ("melted and drunk" → "Gunthor's veins"), and the change as one new truth.
2. **The engine applies it**: asset holder/form, a force's room (only when the trace names a real room — and then
   its token MOVEs too), the new truth linked to everything it touched. Then it **walks** the links from what was
   touched to every truth, force, asset and thread they reach.
3. **RIPPLE** (forced schema): one pointed question per node the walk reached, with the path that reached it.
4. **BEND** (forced schema): each touched force's new intent *and* the command it acts with now; threads reframed in
   the new terms; world commands. Names resolve to ids in `toToolkit`; commands run through the Director's toolkit.

**What the engine refuses, from testing on gpt-oss-20b** (each one happened):
- **Answering threads.** 20b closed the priest's thread when the mace was merely picked up, and the tithe when the
  ledger burned. Adaptation only *reframes* (`DungeonThread.ask`); the Director settles threads (Max) and reads the
  reframed ask.
- **Beats.** 20b wrote beats completed by the wrong events (the coffin's death; the Count's death to complete "Li
  whispers the name"). The Director posts beats each turn from the ask instead.
- **Recruiting or removing forces.** It turned an attendant to the party's side because the mace was drunk, and
  had the daughter "flee" off the map mid-rescue. `STANCE party` is dropped (everyone joins by the rules,
  `recruit.ts`); `LEAVE`/`STANCE fled` on a force is dropped.
- **Missed marks.** It traced the mace into "Gunthor's veins" and still never wrote the `MARK`. An asset that left a
  hand and whose nature the trace put into a player marks them, by the engine.
- **Filler acts.** Told "'none' only for a force that truly waits", it had the *dead* faithful open the chapel's doors.
  Now a force that can't act yet answers "none" — never a filler command.
- **Forces nobody asked.** Walking links only, the Count was never asked about his tithe being killed in his own
  cellar. Every force is now asked whether — and how — it would learn of the change, and every pass sees who is on
  the map and where, and where the party stands ("MOVE attendants to various chambers" had nobody real to send).
- **Marks from prose.** "Nature in: Cress's hands → bier" marked Cress for breaking the pendant. A mark now needs the
  trace's explicit "taken into their body" answer, or that prose plus a recorded happening naming the same player.
- **Names**: 20b writes "Sun‑Silvered" with U+2011 and adds or drops "the" — every name match goes through `norm`.

**Rules that keep it honest:** the core never changes; nothing contradicts a fact (the trace is applied before the
bend sees it); every change is logged with its cause (`story.changes`); no question is left unanswerable.

## Milestones that can no longer happen
A strand's goals can become impossible (the daughter killed: she'll never walk out). The engine blocks the ones a fact
proves (`neverMet` in `dungeon/facts.ts`: something only the living do, asked of the dead; dying, asked of one who
left), the strand is lost, and the Director wakes. The Director judges the rest with `BLOCKED`. The scene shows them
as `[✗]`. A lost strand is never reopened — its goals were what it was for (docs/QUESTLINES.md). A quest that can't go
on while its strand's goals still can is replaced with a new `BEAT`: the mace drunk leaves "the dawn's light has struck
the Count" open, and the next quest is another way at it, through Gunthor. (Before 2026-11-10 this was milestones,
`MILESTONE_LOST` and `MILESTONE_ADD`; tested then: daughter killed → rescue settled 3/3; mace drunk → priest open 3/3.)

## Authored triggers
`DungeonStory.triggers`: "when this happens, that acts" — a fact condition and toolkit commands, written by the story
pass (or by hand). `recordFact` fires each once when its condition is met (`story_triggers` event; session.ts runs
the commands and wakes the Director so the narrator tells it). 20b skipped these when they were rules in a prompt, so
the engine owns them. Castle Black: the pendant leaving a hand raises the Count in the Great Hall; the mace taken up
sends an attendant to the chapel; the ledger read makes the daughter's candle smoke.

## Where the story reaches
- **Accounts**: after a turn's effects land, `accountForTurn` writes `Speaker: "what they said" — how it was told` onto
  every fact that turn recorded.
- **Director**: the scene shows the core, the forces' current intents, the things that matter and where their nature
  is, the last three changes, and each thread's reframed ask.
- **Narrator**: "What is true here (DM eyes only)" — the truths (hidden ones revealed only by a finding or a
  knowledge roll of 15+) and the assets' natures.
- **Epilogue**: the facts' accounts ("How it went") and the story's changes ("How the castle changed").
- **Characters**: `marks` show in the character summary every prompt reads. Marks aren't enforced mechanically.
- **Planning**: `dungeon/story.ts` writes the story after a dungeon is placed (streamed, model slot "Dungeon Story").
  It fails soft: a dungeon with no story still has threads, the Director and facts; only adaptation needs it.
- **Saved adventures**: saving a campaign as an adventure resets the story (`adventures/storage.ts`): changes
  cleared, play-made truths dropped, triggers unfired, forces and assets back home, reframed asks dropped.

## Files
| File | What |
|---|---|
| `shared/src/types/threads.ts` | `DungeonStory`, `StoryTruth`/`Force`/`Asset`/`Trigger`/`Change`, `RecordedFact.account`, `happened` facts, `RECORD`/`MARK`/`DAMAGE` |
| `api/src/dungeon/story.ts` | Planning story pass: prompt, `parseStory` (names → ids), `writeDungeonStory` |
| `api/src/dungeon/facts.ts` | triggers fired in `recordFact`; `accountForTurn` |
| `api/src/session-processor/adaptation.ts` | TRACE/RIPPLE/BEND, `walk`, `toToolkit`, `isPivotal`, `adaptDungeon` |
| `api/src/session.ts` | when adaptation runs: queued per dungeon, deferred while a turn is in flight, then the Director wakes |
| `api/src/session-processor/adaptation.selfcheck.ts` | engine side on a scripted provider (no model) |
| `api/experiments/adaptive-dungeon/adapt.ts` | harness: Castle Black, real `recordFact` + `adaptDungeon` on a local model; `story` runs the story pass |

## Results (gpt-oss-20b, local)
`experiments/adaptive-dungeon/results.openai_gpt-oss-20b.md` (five scenarios × 3) and `story.openai_gpt-oss-20b.md`.
About 30–55s per adaptation on 20b; it runs between turns, never blocking one.

Across 15 adaptation runs: authored triggers fired every time (the Count rose in the Great Hall 3/3); no thread was
answered, nobody joined or vanished; the daughter's token followed her 3/3; Gunthor was marked 3/3 for drinking the
mace and 0/3 for merely picking it up. Story pass (×2 per change): core, truths and forces sensible; 20b prefixes ids
(`thread_rescue`) and writes invalid command shapes, so the parser matches loosely and the prompt spells each shape out.
