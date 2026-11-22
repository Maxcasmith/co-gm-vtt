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
- A session starts with `session:start` (`socketHandlers/session.ts:18`); the DM is done when `dm:thinking` goes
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
2. Session end (`session:end`, hydration, recap) runs by default, since it's free on 20b. `END=0` skips it.
3. Image generation (`config.image.*` — tilesets, bestiary portraits, prop images are on today, `gpt-image-2`) and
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
__autoplay-<adv>-<stamp>)` → write the bot character → in-process server on port 0 → connect → `session:start` →
loop TURNS: wait for `dm:thinking` false (timeout 180 s, logged as a finding) → a check asked of the bot gets
`roll:check` / `roll:save` → else `chat:message` with `nextLine` → on a fight starting: phase 2 records it and stops
the run. Then `session:end` (unless `END=0`), the auditor, the judge; delete the scratch campaign unless `KEEP=1`.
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
