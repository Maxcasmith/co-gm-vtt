# Autoplay — plan and status

**Status (2026-11-22): built, all three phases.** Approved by Max with the recommended answers; sample characters are
his four creator files in `packages/api/experiments/autoplay/characters/`. Limits are tracked in the Laterbase
("Autoplay: a weak player, a noisy judge, heuristic detectors").

Run from `packages/api`:
- Audit a played session: `npx tsx experiments/autoplay/audit.ts <campaign> [session-id|live]`
- Detector selfcheck: `npx tsx experiments/autoplay/detectors.selfcheck.ts`
- Bot run (local 20b must be up): `npx tsx experiments/autoplay/play.ts` — env `ADVENTURE`, `CHAR`, `PERSONA`, `TURNS`,
  `END`, `JUDGE`, `KEEP`, `TURN_TIMEOUT`, `LOCAL_MODEL` (header of `play.ts`)
- Plumbing dry run, no models: `LLM_STUB=1 TURNS=4 npx tsx experiments/autoplay/play.ts`

Reports: `packages/api/storage/autoplay/<audit-…|run-…>/report.md`. Triage in `storage/autoplay/known.json`: set a
signature's status to `intentional` and it is listed under "Already known" instead of raised again; `fixed` re-raises it
as a regression if it ever fires again.

---

A background playtester: a bot plays a throwaway copy of an adventure against the real game, and an auditor reads
every session (bot or human) and flags issues. Nothing here is built yet.

## SCOPING

**Restatement.** Build three things, in order. (1) An auditor that reads any finished session (chat log, day log,
entities) and writes a findings report, with no model calls. (2) A bot player that copies a saved adventure into a
scratch campaign, starts a real session in-process, and plays N turns out of combat with the local 20b writing the
player's lines, then hands the result to the auditor plus a 20b judge for creative issues. (3) Combat play for the bot
through combat chat, so runs don't stop at the first fight.

**Resolved by research**
- Driving a real server over sockets with fixture characters already works: `src/partyGroups.integration.selfcheck.ts`
  (`httpServer.listen(0)`, `registerSocketHandlers`, `issueToken`, `socket.io-client`).
- A session starts with `POST /api/campaigns/:id/session/start` (`sessionStart.ts`); the DM is done when `dm:thinking` goes
  false; players talk with `chat:message` and roll with `roll:check` / `roll:save` (`socketHandlers/rolls.ts`).
- A scratch copy of an adventure is one call, no LLM: `copyAdventureToCampaign` (`adventures/storage.ts:264`).
- Swapping a feature's model for one process without writing config exists: `experiments/dm-model.ts`
  `overrideDmModel` (same trick for the other features).
- In a fight, a player's chat line on their turn is already read by `session-processor/combatClassifier.ts`, so the
  bot can fight by typing, plus `combat:turn:end`.
- Narration today is `deepseek/deepseek-flash` (43 calls in the 2026-11-22 session); the classifier and small JSON
  jobs ran on local 20b (325 calls). Planning VDM (session end, hydration) is `openai/gpt-6.1-sol`.

**Decided**
1. Narrator and every other model feature run on local 20b (`custom` / `openai/gpt-oss-20b`, `localhost:8008`) —
   Max, 2026-11-22: a strong, consistent game on 20b carries over to paid models. Findings that are 20b quirks are
   in scope: fix them with general rules, engine checks or validators, never per-case prompt lines.
   A paid model runs only when named in env (`DM=…`, `overrideDmModel` pattern).
2. Session end (`POST …/session/end`, hydration, recap) runs by default, since it's free on 20b. `END=0` skips it.
3. Image generation (image workflows — tilesets, bestiary portraits, prop images are on today, `gpt-image-2`) and
   TTS are forced off for the run, in memory, never in `config.json`.

**Open questions for Max**
4. Bot character: copy a real party member (e.g. Ifrit from veyr-c2) or keep a small fixture roster per class?
   Recommendation: copy one by `CHAR=<campaign>/<id>`, falling back to a fixture.
5. Where reports live: `packages/api/storage/autoplay/<run>/` (gitignored like other storage) with a
   `known.json` ledger so the same finding isn't raised every run. OK?
6. Should the auditor also run by itself after every real session (a hook in `endSession`), or stay a command you run?
   Recommendation: command first; hook once the false-positive rate is known.

**Done looks like**
- `npx tsx experiments/autoplay/audit.ts veyr-c2` flags at least five of the issues found by hand in the 2026-11-22
  session, with no model calls, in seconds.
- `npx tsx experiments/autoplay/play.ts` runs 40 turns unattended on a scratch copy of `veyr`, writes
  `report.md` + `findings.jsonl`, and leaves nothing outside its scratch campaign but log lines.
- After phase 3 the same run survives a fight and keeps playing.

## PLANNING — blueprint

All new files under `packages/api/experiments/autoplay/` unless named. Every prompt (persona, judge) follows the
"don't overtrain" rule: no names, places or lines from any campaign or probe.

### Phase 1 — auditor (no LLM)

**1.1 `experiments/autoplay/findings.ts`** — CREATING. The `Finding` type (`detector`, `severity` bug|risk|judge,
`msgIndex`, `signature`, `summary`, `evidence`), the report writer (`findings.jsonl` + `report.md`), and the
`known.json` ledger (signature → open | intentional | fixed; a known signature is listed, not raised).
Out of scope: any UI. Accept: unit-free; used by 1.3.

**1.2 `experiments/autoplay/detectors.ts`** — CREATING. Pure functions `(ctx) => Finding[]`, ctx = chat log,
day-log lines in the session's time window, NPC/location entities, quests. First set:
- `unappliedTag` — a `[[TAG` in DM text with no matching `[tag] apply` / `[tag] <TAG>:` log line (the QUEST_ADD miss).
- `droppedEffect` — `[tag] DROPPED …` lines.
- `errorLine` — `[ERROR` lines in the window (e.g. `npcMemory:digest`).
- `timeWithoutEvent` — an NPC line naming a clock time or day-part ("by noon", "at sunrise", "by eight") with no
  `EVENT_ADD` in the same or next DM reply. Severity risk.
- `nameBeforeIntro` — an NPC's first or last name in DM narration before any player-visible line introduced it.
- `rosterNameClash` — two NPCs sharing a first or last name, or a narrated incidental with a roster NPC's name.
- `deadlineLapsed` — an undiscovered quest whose stated time passed during the session.
- `boardNotMentioned` — the first description of a place with a `## Missive Board` section doesn't mention it.
Pattern: log parsing matches the formats in `tag-processor.ts` / `logger.ts` exactly. Out of scope: judging prose.
Accept: 1.4 passes.

**1.3 `experiments/autoplay/audit.ts`** — CREATING. CLI: `audit.ts <campaign> [session-id]` (default latest),
loads ctx from storage, runs every detector, writes the report to `storage/autoplay/audit-<campaign>-<session>/`.
Accept: run on veyr-c2 2026-11-22-001 flags ≥5 of the hand-found issues.

**1.4 `experiments/autoplay/detectors.selfcheck.ts`** — CREATING. Small inline fixtures (neutral names, not veyr's):
each detector fires on its bad case and stays silent on a clean one. Accept: `tsx …selfcheck.ts` prints OK.

### Phase 2 — bot player, out of combat

**2.1 `experiments/autoplay/personas.ts`** — CREATING. 4–6 general personas (curious investigator, haggler,
hostile threatener, confused newcomer who asks OOC, quest-taker who says yes to everything, wanderer), each a
short instruction. Accept: read through for overtraining.

**2.2 `experiments/autoplay/bot.ts`** — CREATING. `nextLine(chat, sheet, persona)` → one player line from the
local 20b (`BOT_URL`, `BOT_MODEL`, same transport as `experiments/town-explore/run.ts`). Out of scope: combat.
Accept: 10 lines for a canned scene read as a player, never as the DM.

**2.3 `experiments/autoplay/play.ts`** — CREATING. **HARD** (timing: `dm:thinking`, `dmBatchWindowSeconds`, check
prompts arriving after the reply; recommend Opus for this step). Flow: `copyAdventureToCampaign(ADVENTURE,
__autoplay-<adv>-<stamp>)` → write the bot character → in-process server on port 0 → connect → `POST …/session/start` →
loop TURNS: wait for `dm:thinking` false (timeout 180 s, logged as a finding) → a check asked of the bot gets
`roll:check` / `roll:save` → else `chat:message` with `nextLine` → on a fight starting: phase 2 records it and stops
the run. Then `POST …/session/end` (unless `END=0`), the auditor, the judge; delete the scratch campaign unless `KEEP=1`.
Every workflow's model list is rewritten in memory to the local 20b and image/TTS flags off (one
`localOnly()` beside `experiments/dm-model.ts`, same store-read override); a run refuses to start if any feature would
still reach a paid provider.
Accept: 40 turns unattended, report written, no writes outside the scratch campaign.

**2.4 `experiments/autoplay/judge.ts`** — CREATING. Local 20b reads windows of ~6 turns and returns findings
(severity judge) for: a reply that doesn't answer the player, the player needing OOC help, an NPC using knowledge the
party never gave it, a promise in prose with no matching tag. JSON out through `parseLlmJson`. Accept: on the
veyr-c2 session it flags the cellar-hatch reply (msg 26) or the bells confusion (msgs 56–58); false positives are
counted in the report, not hidden.

### Phase 3 — combat

**3.1 `bot.ts` + `play.ts`** — MUTATING. On `combat:turn` for the bot's token: ask the bot for one combat line
("I cast Fire Bolt at the nearest enemy") from its sheet and the visible enemies, send it as chat, then
`combat:turn:end` when the turn has nothing left. Reactions: decline by timeout. Death or wipe ends the run with a
finding. **HARD** (turn/reaction state; recommend Opus). Accept: a run through the veyr opening fight finishes.

**3.2 detectors** — MUTATING. Combat checks from the chat: a condition applied with no cause in the same turn,
a fight where allies narrated as present never acted, a combat line naming a spell the character doesn't have.

### Laterbase

Add an entry when phase 2 lands: the bot is a weak player (finds mechanical breaks, misses taste), the judge is
noisy, and every run is on 20b, so a finding may not reproduce on the paid chain (and vice versa).

---

# Phase 4 — scenario suite, backups, dungeon-quest loop (blueprint, 2026-11-23, awaiting Max's approval)

## Scoping (approved 2026-11-23)

Scripted e2e scenarios on 20b. Each gives the bot a goal and checks the chain that should follow — classifier
command → narrator tag → effect applied → end state — naming the link that broke and whether it's a **game** or
**harness** problem. Game bugs are fixed at the root; critical paths also get a **backup** so a missed tag can't break
the game. Then the same scenario re-runs, the bot steered down that path, until it passes **3 runs in a row**.
Plus one dungeon-quest loop: collect → haggle → investigate to the site → world-map travel → stubbed dungeon → back →
reward paid, quest passed.

Decided (Max: "use your recommendations"):
- The dungeon copy of Veyr is a **fixture under `experiments/autoplay/fixtures/`**, never a saved adventure in the UI.
- **Consistent = 3 passes in a row** per scenario, after its fix, with the bot steered down that path.
- **I fix game bugs and add backups on my own** under the repo rules (no overtrained prompts, engine checks before
  prompt lines, nothing committed), checking in after each scenario group passes; I stop only for design calls.
- **Backup order:** EVENT_ADD → QUEST_ADD/MISSIVE_TAKE → QUEST_HANDIN + payout → RUMOR → QUEST_REWARD.

## The loop

Run scenario → read the report and the transcript → label each finding game or harness (no invented findings) →
fix game bugs at the root (+ backup where the path is critical), harness bugs in the runner → re-run the same
scenario, same character, same seed adventure → 3 passes in a row → next scenario. Each fix and its re-runs go in
the Laterbase autoplay log.

## Blueprint

All new files under `packages/api/experiments/autoplay/` unless a `src/` path is named.

**4.1 `findings.ts` — MUTATING.** `Finding.source: 'game' | 'harness'`. Detectors and the judge set `game`; runner
crashes, bot loops and timeouts the bot caused set `harness`. The report groups by source. Out of scope: re-labelling
old ledger entries. Accept: the report shows two sections; the selfcheck asserts a detector finding is `game`.

**4.2 `bot.ts` — MUTATING.** Loop limit: when the bot's last 3 lines ask the same thing (word overlap ≥ 0.6, the
`repeatedReply` measure) the next prompt says that approach failed and to drop it; a 4th repeat is a `harness`
finding and the step moves on. Accept: a canned 4-line repeat in a selfcheck trips it.

**4.3 `scenarios/types.ts` — CREATING.** `Scenario { name, adventure, char, persona?, setup?(cid), steps: Step[] }`;
`Step { goal (one instruction to the bot), maxTurns, done(view), expect: Expectation[] }`;
`Expectation { name, chain: Link[] }`; `Link { stage: 'classifier' | 'tag' | 'apply' | 'state' | 'event', test(view) }`.
`View` = the live chat, the day-log lines since the run began, and storage reads (quests, `events.json`, the world map,
the character). An expectation reports the first link that failed. Pattern: the detectors' log parsing. Accept: types
compile; one scenario uses every stage.

**4.4 `play.ts` → `runner.ts` + thin `play.ts` — MUTATING (split).** The socket/bot loop moves into `runner.ts`
(`runGame(opts)`), used by free play (`play.ts`, as today) and scenarios. Scenario mode puts the current step's goal
in the bot's prompt, checks `done` after each settled DM reply, and moves on at `done` or `maxTurns` (a miss is a
failed expectation). **HARD** (turn timing already bit twice) — recommend Opus. Accept: free play behaves as before
(stub dry run); a stub scenario walks its steps.

**4.5 Scenarios — CREATING**, one file each under `scenarios/`, rotating the four sample characters:
- `board-read` — read the board → `read` command → overlay sent; narration never calls the board empty or quotes it.
- `missive-take` — take a notice → `accept` (or MISSIVE_TAKE) → quest open once, poster created.
- `find-poster` — ask around for the poster → RUMOR → address revealed → walk there → talk → the poster's own reply.
- `job-in-talk` — an NPC offers work, the bot agrees → quest open once (QUEST_ADD or accept), giver = that NPC.
- `haggle` — push the fee → QUEST_REWARD applied, amount moved, capped at `canPay`; no CURRENCY_ADD on a promise.
- `hand-in` — `setup` seeds a resolved quest with an agreed reward → the bot reports back to the giver →
  QUEST_HANDIN → coin paid equals the reward, once.
- `meet-at-time` — an NPC sets a time ("come back at midnight") → EVENT_ADD pending → the bot waits (`wait`) → the
  event is DEPLOYED at that time.
- `directions` — ask the way to a named person → `directions` → the answer names the right town and street.
- `recruit` — ask someone to come along → `recruit` → roll → ally joined or refused by the rules.
- `items` — give a named item, use a potion → `give` / `use` → inventories change; nothing unnamed moves.

**4.6 `suite.ts` — CREATING.** Runs chosen scenarios × `REPEAT` (default 3), writes
`storage/autoplay/suite-<stamp>/summary.md`: per scenario, per expectation, pass/fail per run, first broken link.
Accept: a stub suite run writes it.

**4.7 Backups — MUTATING `src/`, each with a selfcheck.** Built when its scenario first fails without one, in the
agreed order. **HARD** (design per path) — recommend Opus. Shapes proposed (each confirmed in the loop, not assumed):
- *EVENT_ADD*: a fixed time in an NPC's quoted speech with no EVENT_ADD that reply → one narrow extraction pass (the
  `repairMissedPickup` pattern in `tag-processor.ts`) that returns an EVENT_ADD or nothing.
- *QUEST_ADD / MISSIVE_TAKE*: the player agreed to work offered in the reply before, and no quest opened → a narrow
  pass that names the job or nothing.
- *QUEST_HANDIN*: talking with the resolver of a resolved questline whose reward isn't paid → the engine hands it in.
  No model.
- *RUMOR*: DM narration names a concealed map place → the engine reveals it. No model.
- *QUEST_REWARD*: the giver's quoted speech names a coin sum for an open quest and no QUEST_REWARD → a narrow pass.

**4.8 Known game bugs from runs 1–5 — MUTATING `src/` as each scenario reaches them:** the narrator calling the board
empty and reading notices out; Perception rolled for a physical struggle and the DM asking out of character what the
roll was for; the DM repeating an out-of-character question. Root-caused when their scenario fails, not guessed now.

**4.9 Dungeon-quest loop — CREATING.** **HARD** (fixture + travel + stub) — recommend Opus.
- `fixtures/buildVeyrDungeons.ts`: copies `veyr`, opens two of its quests, runs the real planner on 20b until each
  plan has a `site` (retry, then fail loudly), puts the quests back to undiscovered, and snapshots the campaign (no
  cover art) into `fixtures/veyr-dungeons/`. Run once; the scenario copies the snapshot, so every run starts the same.
- Dungeon stub (`src/effects.ts`, the existing `AUTOPLAY_NO_FIGHTS` branch): a DUNGEON_GEN at an open quest's plan
  site ends that quest through the real `onDungeonEnded` with a one-strand stand-in dungeon, so hand-in and pay run
  the real path.
- Travel helper (runner): leave town through chat, then `map:travel` along `findRoute` (shared `worldMap.ts`) from
  the group's hex to the revealed site, and back.
- `scenarios/dungeon-quest.ts`: the 7 steps as expectations — quest open; reward set by haggling; site revealed by a
  RUMOR from a lead; arrived at the site hex; dungeon stub ran and the quest resolved; back with the giver; reward paid
  once and questline resolved.

**4.10 Docs — MUTATING.** This file's status block, the Laterbase autoplay entry, `CLAUDE-README.md` only if Max
confirms something intended along the way.

Out of scope: fights and real dungeons (stubbed by design), the judge's accuracy, multi-player parties.

## Run log 2026-11-25

Round 2 (`suite-20261125-031308`): haggle 1/1; meet-at-time (wait refused mid-talk, no CONVERSATION:LEAVE), recruit
("You're coming with me" before any talk), items (gift read as a grab), dungeon-quest (bot talked to a lurker in the
opening, never went to Candle Court — player flake), find-poster (bot went to the wrong poster; the address made up a
building) failed. Round 3 (`suite-20261125-050213`): haggle, items pass; recruit (a failed move took the recruit with it), meet-at-time (no wait for "I'll wait … at 19:30"), dungeon-quest (bot drifted again), find-poster (walk to Candle Court missed) failed. Fixes in the Laterbase autoplay entries for 2026-11-25. Round 4 (`suite-20261125-064105`): 0/6 — a harness race (event repair landing after the check) plus give/use/recruit/notice/arrival/rumor misses, fixed per the Laterbase entry. Round 5 (`suite-20261125-084353`): find-poster passes; up-front pay, waiting with no time said, unlisted residents and a poster-named notice fixed. Round 6 (`suite-20261125-102637`): haggle, recruit, find-poster pass; meeting someone who is already here fixed. Round 7 (`suite-20261125-114948`): recruit, items pass; made-up accept ids, stray notice takes and recruits, and half-said wait hours fixed. Round 8 running.

**Classifier probe** (`experiments/classifier-probe/`, 2026-11-25): the lines autoplay caught the classifier or its backups
getting wrong (`cases.ts`, one line per finding), run through the game's own `classifyAction` RUNS times each on the local
model — minutes, against an autoplay round's 1h40 for one try of each. `STUB=1` answers "other" every time: what the
backups alone catch (22/22 on first build). Run it after any classifier or backup change; add each new autoplay finding
as a case. Autoplay stays the wiring check (races, scene lists, effect order), run `REPEAT=3` at the end rather than a
round after every fix. Building it found the backups' early returns (the first backup to fire on an "other" turn ate
the rest — now `force()` lets them add up) and a deal in talk finding both the giver's job and their notice.

Probe on 20b, 5 runs: pass 1 17/22 cases (91/110 runs) — "I'll take this cellar myself" took the job 5/5 (COMMITS
"take this"), a board read beside a notice take ended the turn without the take 5/5, "Deal" took the giver's notice
2/5, the classifier's own wait to 08:30 blocked the backup's 20:30 3/5. Fixed; pass 2 23/23 (115/115). Seen, passing,
not fixed: "toward the gate" left town 1/5 (walk-past); "I thank him and head for …" adds a stray talk beside the travel.
Round 8 stopped after haggle; final check: `REPEAT=3` of the six scenarios. Final `REPEAT=3` (`suite-20261125-135809`): 5/18 — the town
places shown on the map but never heard of were missing from the classifier scene (find-poster), plus more wait
phrasings; fixed. Re-run of find-poster + meet-at-time: 0/3 each, on narration and the bot's own wording (Laterbase
2026-11-25 entries). Next: a narrator probe in the same shape as the classifier probe — fixed context, one player line,
N samples, check the tags — for the misses the classifier can't reach (an informant naming the site, coin with the
first offer, QUEST_ADD late, arrival told in prose with no move).

**Narrator probe** (`experiments/narrator-probe/`, 2026-11-25): `getDMResponse` on a copy of the veyr-dungeons fixture,
set up per case, tags read and never applied. First run on 20b, 5 runs: 7/20. informant-names-site 0/5 — Oren names
Splitcap Cave every time but never tags RUMOR (the game's `heardOf` backup would catch it in play; the probe doesn't run
the after-reply backups yet); ask-is-not-agree 2/5 — coin paid at the offer once, the quest opened on a question twice;
quest-on-agree 4/5; evening-time 1/5 — the time is said ("the guards leave at ten") with no EVENT_ADD (the
missed-event repair would run in play). Next: run the game's after-reply backups (session.ts — heardOf,
repairMissedEvent, rewardFromSpeech) in the probe too and report both rates, the narrator's alone and with them. Done
(`asTheGameTakesIt`), with three game fixes for what the first run found, not yet run on 20b: an event hour for today
that has passed and is still ahead as its pm hour is the pm hour (`meantHour`, storyEvents/tags.ts — "06:30" said at
17:00 is 18:30); a line that only asks about a job opens no quest whatever the narration tags (`onlyAsks`, applied in
session.ts); coin from someone whose job isn't open yet is an advance on their planned job (`coinFromGiver` looks at
their undiscovered jobs with set pay when none is open). Second run on 20b: narrator alone 7/20 (unchanged — no prompt was touched), with
the game's handling 19/20, 3/4 cases every run. Left: quest-on-agree 4/5, the narrator's — in play the classifier
takes the deal, and its backup now reads "fifteen gold it is" too (classifier-probe deal cases 20/20).

## Next run (paused 2026-11-24)

Game is playable: every touched selfcheck passes and the new backups are type-clean. Not yet re-proven on 20b:

1. Selfcheck the `COMMITS` QUEST_ADD backup in `actions.integration.selfcheck.ts` ("I'll take thirty gold" / "deal"
   accept; "I'll need more details" / "I'll think about it" don't).
2. Harness: the recruit step's `done` must wait for the System roll/verdict line; the meet-at-time wait goal must tell
   the bot to end the conversation first (wait is out of the schema mid-talk by design).
3. Re-run the failing scenarios, then loop fix → re-run until each is 3/3:
   `REPEAT=1 npx tsx experiments/autoplay/suite.ts haggle meet-at-time recruit items dungeon-quest find-poster`
   (from `packages/api`, 20b on localhost:8008, always as a background job — never `&`).
4. Watch in dungeon-quest: the party not reaching Candle Court (now covered by `arrivedAt`), and the DM inventing a
   keeper there.
5. RUMOR backup (narration names a concealed place → reveal it) — last of the planned backups.
6. Unfixed narrator misses: board called empty / notices read aloud; Perception for a physical struggle; OOC questions.
