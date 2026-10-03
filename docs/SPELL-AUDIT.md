# Spell audit — how to wire a batch of spells and prove they work

The flow used to audit every cantrip (2026-10-02). Use it for any batch: a school, a level, a
class list. It is written so a fresh chat can follow it with no other context.

**The one rule behind all of it:** a field in a type, or a line in an override JSON, is not
"wired". A spell is wired only when something in the engine *reads* it and a runnable check shows
the outcome happens. (The bug that started this: Sleep applied the Incapacitated label, but
nothing stopped the zombies moving and acting, because conditions were only labels.)

## Starter prompt (paste into a fresh chat)

> Audit the **<school / level / list>** spells in this repo using `docs/SPELL-AUDIT.md`. For each
> spell: break the 2024 text into mechanical clauses, trace every clause to the real code that
> consumes it, then sweep every way the spell can be invoked (step 3b), reuse an existing system if it works end to end, and build the missing system
> (modular, data-driven) if not. Research rules online where the repo doesn't have them. Then wire
> the override, add a check per spell to its level/school file under `packages/api/src/spells/`, run the sweep, and
> update the docs. Don't commit. Work in batches and show me the findings table before building
> anything large.

## Read first (in this order)

1. `packages/api/storage/spells/CLAUDE-README.md` — the per-spell checklist and, in §4.11, **every
   engine system that already exists** and which spells use it. Check here before building.
2. `CLAUDE-README.md` (repo root) — behaviour that is intentional; don't re-flag it.
3. `ADD-IT-TO-THE-LATERBASE.md` — known deferred tradeoffs. Add an entry when you defer a real risk.
4. `packages/shared/src/types/spells.ts` — `SpellCombatMeta`, `EffectSpec`, `HookSpec`, `HookType`.
5. Root `CLAUDE.md` — project rules (2024 PHB rules, no inline styles, absolute imports, grep before
   creating files, no half-migrations, never git add/commit/push).

2024 PHB is the source of truth. `Spells.csv` mixes sources; prefer the PHB'24 row.

## The flow

### 1. Pull the batch
Print each spell's CSV row (`packages/api/storage/spells/Spells.csv`: casting time, range,
duration, components, text, higher levels) next to its override entry
(`packages/api/storage/spells/overrides/<level>-<school>.json`). Read every `todo` — they are the
previous author's list of gaps, and some are stale.

### 2. Decompose into clauses
For each spell list every mechanical clause: each roll, save, condition, movement, duration,
scaling step, restriction, "once per turn", "creature of your choice", "ends if…". Prose and
flavour are not clauses.

### 3. Trace every clause to its consumer
Mark each clause COVERED / PARTIAL / MISSING **only after reading the code that uses it**.
- A hook type that registers but is never queried is PARTIAL.
- A condition that is applied but never enforced is PARTIAL (check turn loop, movement, attacks).
- Check *both* sides: a player casting it and an enemy it lands on; a player target and a creature target.
- Check each path the effect travels: weapon attack, spell attack, save branch, creature AI, opportunity attack.
- Read the real handler (`packages/api/src/socketHandlers/combat.ts`, `combat/runtime/*`,
  `combat/stateEngine/*`). Code changes between sessions — don't trust remembered line numbers.

Present the result as a table: `spell | clause | system | status | evidence (file:line)`, grouped
by missing system, not by spell. Several spells needing the same thing is one system to build.

### 3b. Entry-point sweep (every spell, before building)
Tracing a clause along the path the spell is *designed* to travel proves nothing about the other ways a
player can invoke it (Absorb Elements passed every reaction-offer check while its sheet Cast button fired it
free, because the client read it as a bundled smite). For every spell:
1. **List every entry point** and run the spell through each: the sheet Cast button, the combat hotbar, a
   reaction offer, a bundled weapon swing, an AI party member's turn, the AI GM's `[[CAST_SPELL]]` tag, and
   exploration (outside a fight).
2. **Read the real client gate and the server handler each one reaches** (`castBlocked`, `castSpell`,
   `isBundledSmite`, `hasSpellChoices` and the pickers in `characterSheet/`, then the `combat:*` handler).
   Write down which one a click lands in and whether that is the spell's intended path.
3. **Classifier check.** The client routes by field patterns, so read the routing explicitly for any spell
   that is Self-range, has damage with no save, has a `reactionTrigger`, has `damageTypeOptions`, or has a
   `weaponDamageTypeOptions`/`modeOptions`/`commandOptions`. A spell matching a pattern it isn't meant for is
   the bug. Do the same for every flag you add.
4. **A negative check per wrong entry point**: cast by hand when it shouldn't be possible = nothing happens
   and nothing is spent; the picker shows only choices the rules give; the action economy (action, bonus
   action, reaction, slot) is charged exactly once and by the right resource.
Put the result in the findings table as an "entry points" column.

### 4. Research what the repo doesn't say
If a rule isn't in the code or the docs (Burning, Cover, Prone were all like this), search for the
2024 text and write down the exact wording you relied on. Flag it as an assumption in the report.

### 5. Build missing systems — modular
A system must:
- live in its own module with a small interface, not inside a handler or a spell;
- be **data-driven** — the spell declares a field or hook spec; no `if (spell.name === …)`;
- keep the *mechanism* (timed state, forced movement, hazards) apart from the *D&D rule* (what
  Prone does), because the D&D rules will later move into a shippable engines folder (see the Laterbase);
- reuse an existing system rather than create a parallel one (grep first);
- migrate **every** consumer in the same pass (no half-migrations). When you add a shared helper,
  move all the call sites onto it.
Tell the user what you are about to build in one short paragraph if it is large.

Dungeon/combat is the practical version; exploration is narrative. A spell reaches exploration
through `explorationCastable` and a `gameTime` hook; nothing rolls or ticks outside a fight.

### 6. Wire the spell
Fill the override entry (see the per-spell checklist in the spells README §2). Remove or rewrite
the `todo` so it names only what is genuinely still missing. The override files are hand-formatted
(some inline objects, some expanded), so don't re-dump a whole file: change one entry at a time
(a small script that finds the `"Spell Name": {` block, edits it, and re-serialises only that
block keeps the diff small) and run `json.loads` on the result.

### 7. Prove it works
- **Pure rule?** Add a small `*.selfcheck.ts` next to it (see `cover.selfcheck.ts`,
  `forcedMovement.selfcheck.ts`).
- **Everything else:** add a `check(...)` to the file for the spell's level and school in `packages/api/src/spells/` (`level1/necromancy.spell.test.ts`, `cantrips/evocation.spell.test.ts`, …; helpers and the fixture are in `spells/fixture.ts`). It
  casts the real override into a real fight over sockets with pinned dice. Assert the *outcome*
  (HP, position, condition, hook, action spent), include a negative case, and prove a fix by showing
  the check would have failed before it.
- Run: `cd packages/api && pnpm test:spells` (all files, one at a time), or one file / one spell: `npx vitest run src/spells/level1/hex.spell.test.ts`, `npx vitest run -t "Hex"` (`-t` is a regex on the test name; `VERBOSE=1` shows the server log; `pnpm test:spells:verbose` lists every check). A failure names the file, the school and the spell.
  (`ONLY="Sleep"` runs matching checks, `VERBOSE=1` shows the server log).

### 8. Sweep and typecheck
- API: `cd packages/api && npx tsc --noEmit -p . | grep -v TS5097` — the count should not rise
  (it has a baseline of pre-existing errors; compare, don't expect zero).
- Client: `cd packages/client && npx tsc -p tsconfig.app.json --noEmit` (`-p .` checks nothing).
- All selfchecks: loop `find src -name "*.selfcheck.ts"` with `LLM_STUB=1 npx tsx <file>`. Any
  failure: re-run it on a clean checkout of HEAD before blaming your change (use a throwaway
  `git worktree`, symlink `node_modules`).

### 9. Document
- New system → a row in `packages/api/storage/spells/CLAUDE-README.md` §4.11 (what, where, fields, which spells).
- Deliberate simplification → `CLAUDE-README.md` (repo root), under a dated heading.
- Deferred real risk → `ADD-IT-TO-THE-LATERBASE.md` (what was accepted, why, what triggers a revisit).
- Say plainly in the final report what is verified, what is only type-checked (client UI), and the
  assumptions to check.

## Pitfalls we hit (save yourself the time)

- **`packages/shared` is consumed from `dist/`.** After editing anything in `packages/shared/src`,
  run `npx tsc` in `packages/shared`, or the API and tests silently use the old code.
- **Never `git stash`** — the owner has old stashes. To compare against HEAD, use a throwaway
  `git worktree` and remove it afterwards. Never `git add/commit/push`.
- **Test leakage.** A failed `check` skips its teardown and poisons the next one (a leaked fight, a
  condition left on the stored character, a timer from `runEnemyAI` firing later against a reused
  creature id). The harness drops leftover fights on failure; still use unique ids for anything
  that runs a turn loop, wait ~1.5s after `runEnemyAI`, and clear conditions you left on the
  character (`updateCharacter(... conditions: [])`).
- **Renaming a hook kind** (e.g. `grantDisadvantageSelf` → `…Weapon`) breaks tests that name it —
  grep the selfchecks when you change one.
- **Selfchecks that write a campaign** sometimes exit 1 with `ENOTEMPTY` on cleanup although every
  assertion passed. Read the output for "all assertions passed" before declaring a failure; then
  `rm -rf packages/api/storage/campaigns/__selfcheck-*`.
- **Known baseline failures** that are not yours (verify on HEAD): `worldMap.selfcheck.ts`,
  `dungeon/describeDungeonGroundTruth.selfcheck.ts`, and a flaky Revivify check in
  `partyGroups.integration.selfcheck.ts`.
- **Dice are pinned** with `Math.random`: `0` means every d20 is 1 and every die is 1; `0.999` means
  every die is its max (a d20 of 20 — a crit). `0.5` gives mid values. Pick per test.
- **Don't trust the override's old `todo`s or the README's "not implemented" lines** — several were
  stale (e.g. a size field and a light-radius system had since been added). Re-check against the code.
- **A follow-up swing needs `f.aria.refillResources()`** — a cast spends the Action, and a swing refused for no Action leaves `swings.at(-1)` pointing at the *previous* test's result (a false 'normal' roll, not a failure to swing). Assert `swings.length` grew.
- **Padded slot counts:** `spellSlotsUsed` may be `[]`; compare through the `slotsUsed()` helper, not the raw array.
- **Socket events arrive late.** A `combat:roll` / `chat:message` emitted by an engine call you `await` directly (a hook's end-of-turn save) reaches the test socket a moment later: `await sleep(300)` before asserting on what the socket heard. Engine state (HP, conditions, hooks) needs no wait.
- **Kill a creature through `applyDamageToCreature`**, not `creature.currentHp = 0`: `isDead()` is the `Dead` effect, set only by taking damage.
- **A creature's turn timer outlives its fight.** `advanceTurn`/`emitTurn` schedule `runEnemyAI` 800 ms later; after a test that advances turns, `sleep(1500)` after `teardown()` or the next fight's creature with the same id walks and attacks from a stale timer.
- **Pin a *sequence* of dice with `withSeq([...])`** when a test needs a roll and then a different reroll (Silvery Barbs): each `Math.random()` takes the next value, 0.5 after that.
- **The server trusts the client's list of creatures in an area.** In a test, send exactly the creatures the template would cover; an extra id is processed as if it were inside.
- **Component materials:** the fixture needs the costed one too (Bless wants a Holy Symbol worth 5+ GP; an Arcane Focus doesn't stand in), or the cast is refused before anything happens and every assertion reads an unchanged world.
- **Client behaviour can't be run here.** Say which UI changes are type-checked only.

## State of the work (2026-10-02)

- **Every cantrip is audited and wired** (evocation, necromancy, abjuration, transmutation,
  conjuration, enchantment, divination, illusion), with checks under `src/spells/cantrips/`.
- **Level 1 evocation (16 spells) audited 2026-10-02**: checks in `src/spells/level1/evocation.spell.test.ts` (upcast asserted per spell); systems in the spells README §4.12.
- **Level 1 abjuration (13 spells) audited 2026-10-02** — spells README §4.13.
- **Level 1 enchantment (12 spells) audited 2026-10-03** — spells README §4.14; checks in `src/spells/level1/enchantment.spell.test.ts`.
- **Level 1 conjuration (11 spells) audited 2026-10-03** — spells README §4.14 rows; checks in `src/spells/level1/conjuration.spell.test.ts`.
- **Level 1 transmutation (10 spells) audited 2026-10-03** — spells README §4.15; checks in `src/spells/level1/transmutation.spell.test.ts`.
- **Level 1 illusion (5 spells) audited 2026-10-03** (run first of the reverse order Max asked for) — spells README §4.16; checks in `src/spells/level1/illusion.spell.test.ts`.
- **Level 1 necromancy (5 spells) audited 2026-10-03** — spells README §4.17; checks in `src/spells/level1/necromancy.spell.test.ts`.
- **Level 1 divination (9 spells) audited 2026-10-03** — spells README §4.18; checks in `src/spells/level1/divination.spell.test.ts`.
- **Every level-1 school is now audited.**
- **Level 1 spells** had a review on 2026-09-27 (spells README §6 lists their gaps) but have *not*
  had this clause-by-clause trace; the Sleep bug was one the review missed. They are the natural next batch.
- **Levels 2–9** need `SPELL_MATERIALS` entries and the component gates lifted from level 1 only
  (spells README §3 and §8), plus whatever new systems their clauses need.
- Known engine gaps to expect to build against: object targeting for weapon attacks and saves, cover
  in the AI's target scoring, a per-creature target picker ("creatures of your choice"), and
  summoned-creature control. Check the Laterbase before assuming any of them is new.
- **Two selfcheck runs at once corrupt each other.** They share one campaign slug (`__selfcheck-cantrips__`) and one port range; run exactly one at a time (`rm -rf storage/campaigns/__selfcheck-*` first if one was killed). A mutation runner counts as a run.
- **`weak` (the fixture's creature stats) is one shared object.** Mutating `f.z.z1.creature.stats.dex = 20` changes every creature in every later check; assign a copy (`stats = { ...weak, dex: 20 }`).
- **A spell cast mid-fight can reach a different handler than the same spell outside one.** Goodberry (Touch) and Tenser's Floating Disk (30 ft) did nothing in a fight because only Self-range spells took the cast-on-yourself branch; `castsOnSelf` (shared) now decides for the client and the server. Check each entry point's handler, not just the one the spell was designed around.
- **A token key is not a character id.** A player's token is their *name* (`token:move`, `Dungeon.positions`); `followsId`, hazard owners and anything compared with `tokenId` must use it.
- **A hook's own `matches` does not stop a pre-roll query.** Advantage is decided before the d20 by `hookAttackModeSources`, which looks hooks up by *kind*; a `weaponOnly` flag inside `GrantAdvantageHook.matches` only governs consumption. A weapon-only Advantage needs its own kind (`grantAdvantageSelfWeapon`), or a spell attack gets the Advantage and never spends it.
- **A player's HP lags in storage.** `applyDamageToPlayer` writes the character with `void updateCharacter(...)`; assert on the `Participant.currentHp`, not on `getCharacter(...).currentHp`, straight after the damage.
- **A spent spell leaves its expiry timer behind.** A hook that unregisters itself (`consumeOnUse`) keeps its `RoundExpiryHook` (no `kind`) until the round passes, so `hasHookFromSource` stays true; ask for a hook with a `kind`, or `hasHookOwnedBy(id, 'damageResistance')`.
- **Cube geometry takes a cell corner.** `inArea` tests cell centres (`gx + 0.5`) against the origin as given: send `originGx: 5.5` for "the middle of cell 5" or the cube sits half a cell off.
- **A cast outside a fight does nothing unless `explorationCastable`** (it returns without a refusal), and the exploration branch only buffs the caster unless the spell has a range and targets.
- **The Entangle "natural 1" check can flake in a full run** (an AI escape timer); it passes alone and on a rerun. Run it with `ONLY="Entangle: a Restrained"` before calling it a regression.
- **The fixture wizard has 1st to 3rd-level slots only**; a "9th-level slot" test is refused at the slot spend and every assertion reads an unchanged world.
- **A spell can be silently dropped for lack of one field on the context.** `registerSpellHooks` returns null for a spec whose data it lacks (an `illusionTag` without `ctx.dc`), with no log. The in-fight self-cast branch passed no `dc`, so Disguise Self tagged nobody. When a hook is "not there", check what `hookFromSpec` needs from `ctx`.
- **Tearing down by spell name also tears down the new cast.** `breakConcentration` clears the old cast's hazards and images by `(caster, spellName)`; placed before the old one is broken, a recast loses its own new image. Break first, then place.
- **A swing result in a check can be stale.** `swings.at(-1)` is whatever arrived last; a spell cast that spent your Action and an attack that therefore never happened leave the previous swing in place. `swings.length = 0` first, and `refillResources()` before each cast and swing.
- **A wall is total cover in this fixture.** To test a line-of-sight rule, call the pure function with a wall set; the creature won't attack through it at all.
- **`resetSlots()` clears the Concentrating condition on the sheet but not the hooks the old cast registered.** Break concentration (`breakConcentration`) before resetting, or a later cast on the same target stacks on a leftover hook.
- **`postChat(cid, msg, [casterId])` is the caster's whole chat track, not a private message.** Nothing in the engine whispers to one player; a result meant for one investigator or caster is also seen by their party (a roll card event to their own socket is private). Do not call it "private".
- **A mutation runner writes next to the cwd.** Run `python3 …/mutateN.py` from the scratchpad or check `git status` afterwards for strays (`mutation_results*.json`), and delete a killed sweep's `storage/__selfcheck-*` folders.
- **The spell suite is vitest, one file per level and school** (`packages/api/src/spells/`, config `vitest.config.ts`). Each file boots its own server, campaign and socket (`bootFixture`), so files run one at a time (`fileParallelism: false`); two at once would still fight over ports and memory. Checks inside a file run in order and share state: a check that needs something another check leaves behind is a bug (the Fire Bolt crate and statue checks were; each now builds its own). `fixture.ts` holds the wizard, the dungeon, `fight()`, `check()` (a vitest `it`) and every helper, so a new helper goes there, exported.
- **Old `ONLY=`/`results` harness and the one-process `tsx` run are gone.** A mutation runner now runs `npx vitest run -t "<regex>"` instead of `ONLY=<regex> npx tsx …`.
- **Ritual, condition and other cross-school checks live beside the school files** (`src/spells/rituals.spell.test.ts`, `conditions.spell.test.ts`); a new system that spans schools gets its own file there, not a place inside one school.
- **Spell range is now refused by the server**, so a check that casts a Touch or ranged spell has to stand within range: the fixture puts Aria at (2,5), one cell is 5 ft, and Snare/Alarm style point casts must be adjacent (3,5). A cast beyond range is refused with `combat:attack:blocked`; read it from the `blocked` collector in `fixture.ts` (`blocked.length = 0` first). A locked-on Witch Bolt arc is the exception: its own branch ends the spell on a bad range instead of refusing.
- **A check can set a condition with `updateCharacter` but a rule that reads it may not see it.** Invisible on a *player* is tracked in memory (`trackInvisible`), set only by `applyCondition` / `clearCondition`; use those in a check, not a direct sheet write. A creature's conditions are live on the participant.
- **Mutation runners are in the scratchpad and all use vitest.** `vt.py` (`run_vitest(rx)`) finds the spell files whose titles match the regex and runs `npx vitest run -t`; `mutate3`–`mutate6` call it, `mutate7`, `mutate8` and `mutate9` (Invisible sight, targeting, AI, Opportunity Attacks) call vitest directly. They write their results next to themselves, not to the cwd.
- **Client behaviour can be checked in a real browser without a harness package.** Headless Chromium from the Playwright cache plus a ~30-line Chrome DevTools Protocol script (Node's built-in WebSocket) can `import('/src/canvas/drawScene.ts')` or mount `Canvas` / `CombatDock` from the running Vite server (take `react` and `react-dom` from `performance.getEntriesByType('resource')` so the app's own copy is used), dispatch the app's events and read pixels or the events that come back. Used for Invisible drawing, the Study button and Silent Image click-to-move. Never `pkill -f chromium` (it matches your own command line): `ps aux | grep "[c]hromium-1243" | awk '{print $2}' | xargs -r kill`.
