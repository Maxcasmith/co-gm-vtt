# Co-GM games

A second kind of game, picked on the first step of the create journey (**Full AI** / **Co-GM**). In a co-GM game a
human GM runs the table and uses as much or as little AI as they like. Full-AI games are unchanged: a game with no
`WorldMeta.mode` is full AI, and none of the code below runs for it.

Decided with Max, 2026-12-03. Built in chunks; chunk 1 (this foundation) and chunk 2a (running fights by hand) are
done. Next: 2b an arena editor (layers of painted tiles and props, image upload as a prop, an AI helper), 2c a boss
builder (the party's boss point pool spent by hand). Later chunks: world/lore/faction/NPC editors, tile editors for
towns, dungeons and the world map (each with an AI generate-from-prompt the GM can edit), storyboards/plot
hooks/puzzles per game, and a Discord bot (local speech-to-text, transcript posted at triage time).

## The game

- `WorldMeta.mode: 'co-gm'` and `WorldMeta.gm: { ai: Record<AiGroup, boolean>; vdmTagged: boolean }`
  (`shared/src/types/world.ts`).
- Made by `POST /api/campaigns/co-gm` (`api/src/coGm/createRoute.ts`): a name and the starting switches. It writes
  an **empty world** (meta + empty manifest), with no prompts, no generation and no model call, so it needs no credits.
  The GM builds the world from inside the game (editors, later chunks).
- **The GM is the owner** (`api/src/coGm/owner.ts`): on SaaS the signed-in account that made it (`ownerUserId`); on
  desktop the host machine (loopback), the same rule as Start/End Session (`gameOwner.ts`).

## AI switches

Every AI feature belongs to one of 9 groups (`shared/src/types/aiGroups.ts`, `AI_GROUP_OF`): Narration, Combat
Narration, World Building, Dungeons, Session Notes (triage), Recaps, Voices, Images, Character Helpers. A new co-GM
game starts with every group off, which makes it a plain VTT. `aiAllowed(meta, feature)` is the rule: full AI is always
allowed; co-GM is allowed while the VDM is tagged in, or while the feature's group is on.

**Tag VDM**: `gm.vdmTagged = true` makes the game play exactly like a full-AI game. Tagging out restores `gm.ai`
as it was, because tagging never writes the switches.

## The gate (`api/src/coGm/gate.ts`)

- `hasFeatureProvider`, `getFeatureProvider` and `imageFeatureOn` (`providers/index.ts`) read the game from the call's
  usage tags (`usage.ts`, set per socket handler and per `/api/campaigns/:id` request) and check `aiAllowed` against
  an in-memory copy of co-GM games' settings (`coGm/gateCache.ts`). The copy is loaded at boot (`primeGate`) and
  kept current by `writeWorldMeta`.
- When blocked, `hasFeatureProvider` and `imageFeatureOn` say false, and `getFeatureProvider` hands out a provider
  that **refuses** every call with `AiOffError` (it doesn't throw when built), so the eager fallback pattern
  `getFeatureProviderOr(…, getFeatureProvider(…))` takes its caller's own failed-call path. `logError` ignores
  `AiOffError`: a refusal is the switch working, not an error.
- **Backstop:** every call re-reads the game's `world.json` before it reaches the model, so a provider taken before
  the GM switched a group off, or a game the cache missed, still can't call the model.
- Live paths that skip up front, so nothing waits on a DM that isn't coming: `dispatchDMResponse` / `continueScene`
  (no DM turn, no "thinking"), the session-start recap, session-end triage (the chat log is still archived),
  `ensureSessionQuests`, and per-hit combat flavour.

## The GM's seat

- Socket handshake `{ campaignId, gm: true }` (`socketHandlers/index.ts`). Proven by `gmSeat`; the login cookie is read
  from the handshake with `cookie-parser`. An expired SaaS login is refused with `TOKEN_EXPIRED` (the client refreshes
  and retries once). The client sends the cookie (`withCredentials`) on the web only, like `sessionControl.ts`; the
  socket server shares the HTTP API's `corsOptions` (`presentation/authCookies.ts`), so an `AUTH_ORIGINS` site gets
  credentialed CORS and every other origin keeps the open `*`. On the web the play client's origin must be listed in
  `AUTH_ORIGINS`, or the browser drops the GM's handshake.
- The GM socket registers **no player handlers**. It sits in the campaign room and in every player socket's own room
  (`socketHandlers/gm.ts`, `gmFollow` on each player join), so it hears campaign-wide, split-track, fight and private
  emits with no change where they're sent. On sitting down it gets the full chat log (every track, minus the
  bracket-wrapped narrator notes players never see either: `partyGroups.ts` `isDmContext`), the session state and
  `gm:state`.
- Its handlers run tagged with the game (`requestScope.ts` `scopeSocketHandlers`, as a player socket's are), so
  anything GM-started that reaches a model call (a won fight's aftermath, Auto's combat lines) passes the co-GM gate
  like any other. Untagged, it passed as a full-AI game's.
- Events: `gm:say` (a line to the table as `GM_SENDER` = "Game Master", through `postChat`; `isDmSender` counts it, so
  a tagged-in VDM reads it as narration), `gm:tag`, `gm:ai`. Each change is written to `world.json` and broadcast as
  `gm:state`; players get `gm:state` on joining a co-GM game.
- Client: `/:campaignId/gm` (`client/src/coGm/GmGamePage.tsx`, `GmBar.tsx`). The lobby shows **Join as GM** to the
  owner of a co-GM game. Players' clients mute narration while Voices is off and the VDM isn't tagged in
  (`narration.ts` `setGameVoices`).

## Running fights (chunk 2a)

- **Start:** `gm:fight:start { picks }` (`coGm/fight.ts` `startGmFight`). Each pick is a catalogue template
  (`"<type>/<size>/<slug>"`, numbered "Grave Walker 1, 2…" when there are several) or a quick role baseline (not
  Boss), up to 30 creatures. It opens a fresh battle room through `testBattle/fight.ts` `startPickedFight` (the
  same path as the test battle) with every connected player not already fighting. No model call.
  `GET /api/campaigns/:id/gm/creatures` lists the picker (GM only, `coGm/gmRoutes.ts`).
- **Creature turns are the GM's** (`coGm/creatureTurn.ts`): `emitTurn` (`combat/runtime/lifecycle.ts`) hands a
  creature's turn to `offerGmTurn` when `gmRunsCreature` (co-GM, VDM not tagged in, a non-player with no owner).
  The turn starts as the engine's would (recharges roll, legendary points come back), then waits. The GM is told
  `gm:turn { id, name, movementLeftFt, actionUsed, swingsLeft, recharging }` (null when nothing waits).
  - `gm:creature:move { id, gx, gy }`: walks it there through `walkParticipant` (opportunity attacks and reactions
    as any walk), each step 5 ft off its movement. The cell must be open floor nobody stands on.
  - `gm:creature:attack { id, attack, targetId }`: one swing. The first spends its action and leaves its
    multiattack's other swings. Range is the attack's (melee 5 ft).
  - `gm:creature:action { id, actionId, targetId }`: a special action (area, heal, buff, debuff, summon). Spends the
    action; a recharge one is spent until a d6 brings it back.
  - `gm:creature:auto { id }`: engine tactics play the rest of the turn. `gm:turn:end` ends it.
  - Tagging the VDM in hands every waiting turn to the engine.
- **End:** `gm:fight:end { how }`: `won` (a full-AI victory, `claimVictory`: every enemy still standing counts as
  beaten, XP for each; refused only while a side that turned on the party is still fighting), `fled` (no XP),
  `off` (called off: no XP, no win).
- **Table tools** (`coGm/table.ts`): `gm:xp { characterIds, amount }` (`grantXp`), `gm:check { player, skill, type }`
  (a "Game Master" line with `checkRequests` and no DC; the player's roll reaches the GM as `roll:result` and the GM says
  how it went; with a human GM at the table, `gateCache.ts` `humanGmAtTable`, `rollDcs.ts` infers no DC for a check or
  save that didn't name one, so no roll reads "success" or "failure" on its own),
  `gm:give { player, item?, gold? }` (an item off the shops' full list, `GET /gm/items`, or gold, through
  `applyEffects`).
- **An API restart** drops the running session and the in-memory fight state. A fight brought back from its save has
  no turn order until its players rejoin (older behaviour, not 2a's); calling it off still reaches every player by
  name (`pendingPlayerNames`).
- A request the server won't do comes back as `gm:refused { reason }` (`GmRefusal`); a bug is logged and the GM gets
  a generic reason.
- **Sitting down mid-fight** (`sendGmFight`): the GM gets the battle map, every position, `combat:state`,
  `encounter:ready`, the turn order and the waiting `gm:turn`.
- **Client** (`client/src/coGm/`): `GmMap` is the player's `Canvas` with the `gm` prop (`canvasPress.ts` `GmPress`):
  no token of its own, so no fog; the waiting creature is draggable (its drop is `gm:creature:move`); a click on any
  other token picks the target. `useGmFight` holds the fight from the socket. `StartFightPicker`,
  `GmCreatureSheet`, `GmFightEnd`, `RequestCheck`, `GiveItem`, `AwardXp` are the side panel.

## Tests

`api/src/coGm/*.test.ts` (gate, quiet off paths over real sockets, create route, GM seat, GM events, a player
joining an empty world, GM fights, GM creature turns, the table tools) and `client/src/coGm/*.test.tsx`,
`canvasPress.gm.test.ts`, `create-campaign/CreateCampaignPage.test.tsx`,
`GameLobbyPage.coGm.test.tsx`, `narration.coGm.test.ts`.

Deferred items: the Laterbase entries "Co-GM chunk 1: what's simplified for now" and "Co-GM chunk 2a".
