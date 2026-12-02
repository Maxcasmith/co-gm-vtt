Before diagnosing a gameplay/session issue as a bug, check `CLAUDE-README.md` in this repo
root first — it tracks confirmed-intentional behavior and already-reviewed subsystems so they
don't get re-flagged.

The VDM has two roles — Planning VDM (generation + post-session hydration) and Playing VDM
(live improv). See `docs/VDM-ROLES.md` before designing any VDM-side system.

Story-system vocabulary (questline, quest plan, stage, thread, beat, milestone, loose end…): `docs/GLOSSARY.md`.

Credit estimates shown to players ("about N messages or M campaigns" per pack): `docs/CREDIT-MATH.md`. Whenever cost
changes — model routing, a prompt growing or shrinking, a new model call, prices, the markup — redo the math and update
it there and in `shared/src/types/credits.ts`. Player text stays "approximate averages" and never names the markup.

Model choice, prices and benchmark scores per provider: `docs/MODEL-CHOICE.md`. Check its "Last researched" date
before researching models again — under a month old, use it.

Before adding to or reordering the DM narrator prompts (`buildNarrationPrompt`, `buildDungeonNarrationPrompt` in
`packages/api/src/session-processor/prompts.ts`), read "Prompt cache order" at the top of that file: stable text first,
live game state last, or every turn pays full price for everything after the change.

Before building any class or subclass feature (a level pass, a new homebrew/PHB subclass), read `docs/CLASS-DEV.md` —
the feature loop, and the feature-keyed plug points (`hasFeature`) subclasses use instead of name checks.

Before building or fixing any spell (overrides, hooks, V/S/M components, a new spell level),
read `packages/api/storage/spells/CLAUDE-README.md` — it maps every system a spell touches and
which level-1 spells already use each one.

When a new combat capability is added or changed (a new hook, condition, damage path, summon, or anything a level 2+
spell brings in), check whether boss setbacks should be able to use it too: their vocabulary is
`packages/api/src/combat/setbackCommands.ts` (`readCommands` + `applySetback`) and the commands prompt in
`packages/api/src/dungeon/bossKit.ts` (`setbackCommandsPrompt`, `SETBACK_CAN`). Add it there in the same pass and
re-run `experiments/boss-gen/setback-pool.ts` on the local model. If it changes how much damage a hero deals (Extra Attack,
a feature's bonus dice, a spell above cantrips), count it in `measureHero` (`packages/api/src/dungeon/bossBudget.ts`)
too and re-run `experiments/boss-build/calibrate.ts` and `src/dungeon/encounterBudget.selfcheck.ts` — bosses and every
dungeon fight are bought against that, and fall behind the party otherwise.

# DON'T OVERTRAIN THE PROMPTS (hard rule)

Every model prompt in this repo must stay general — it runs against every campaign, arena, boss, encounter and hero,
not the one we happen to be testing. Never put the case in front of you into a prompt: no names, lines, items, props
or moves from a test run, a probe fixture or Max's own play (the Pale Count, Castle Black, Gia, "the plinth is stone",
"Light doesn't blind"). Examples in a prompt must be neutral and must not match any probe case. When a model gets one
case wrong, fix it with a general rule, an engine-side check, or a validator — never by naming that case. Before
adding a line to any prompt, ask: would this line read the same for a dragon in a swamp? If not, it's overtrained.
Known past offenders, removed 2026-10-21: the Boss role's example action "Grave Chill" (copied onto every boss), the
loot example quoting the Count's own blade, judge examples lifted from the probe.

# Research Before Asking

Whenever a question comes up (SCOPING open questions included), research codebase first —
grep, read files — before asking Max. If answer found, mark resolved with file:line source.
If research surfaces new questions, loop: research those too. Keep looping until either no
questions left, or hit ones genuinely unanswerable from the codebase (design decision, external
system, missing spec). Only surface that remaining set to Max. Never skip research to ask
straight away.

# Laterbase

`ADD-IT-TO-THE-LATERBASE.md` in this repo root tracks known, deliberately-deferred pitfalls —
places where we accepted a real tradeoff now (cost, latency, scale ceiling, data-loss risk, etc.)
instead of building the full fix, on the understanding we'd revisit once real data shows it's
actually needed. Check it alongside `CLAUDE-README.md` when diagnosing a "could this get worse
over time" style concern — it may already be a known, tracked one.

Keep it current automatically, without being asked each time:
- When a decision is made to defer a real, identified risk instead of fixing it now, add an entry
  (what was accepted, why, what would trigger revisiting it) — don't just fix-and-move-on.
- When work in this repo touches something already tracked there (the entity size in the NPC/
  faction entry, the chat-log shape in the NoSQL entry, etc.), update that entry's progress log
  with the date and what changed — growing, shrinking, mitigated, or made worse.
- When a tracked pitfall's trigger condition is actually hit (e.g. an entity file grows into the
  tens of KB, a NoSQL migration starts), flag it to Max explicitly — don't silently start building
  the deferred fix without confirming it's time.

# Rules Ruleset

This project implements D&D **2024 rules (5.5e / "One D&D")**, not the 2014 (5e) rules. When
implementing or fixing any rules logic (spellcasting, class features, slot progression, feats,
species traits, etc.), use the 2024 PHB as the source of truth even if it contradicts older
memorized 2014 mechanics. Known deltas that have bitten this codebase before:

- Paladin/Ranger get their Spellcasting feature at **level 1** in 2024 (2014 had it at level 2).
  Half-caster slot progression for Paladin/Ranger rounds level **up** (same as Artificer), not down.

If unsure whether a rule differs between 2014 and 2024, check `packages/client/src/character-creation/srd.ts`
(class feature tables) for the version already encoded there before assuming 2014 behavior, and
flag the assumption if it can't be confirmed from the codebase.

# File size (hard rule)

Source files must stay under 1000 lines. When a file crosses it, split by responsibility into sibling modules
(keep the original path as a thin re-export/barrel if many importers depend on it). Applies to .ts/.tsx/.css;
pure data tables are split by section.
