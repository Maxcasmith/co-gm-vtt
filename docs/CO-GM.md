# Co-GM games

A second kind of game, picked on the first step of the create journey (**Full AI** / **Co-GM**). In a co-GM game a
human GM runs the table and uses as much or as little AI as they like. Full-AI games are unchanged: a game with no
`WorldMeta.mode` is full AI, and none of the code below runs for it.

Decided with Max, 2026-12-03. Built in chunks; chunk 1 (this foundation), chunk 2a (running fights by hand), chunk 2b
(the arena editor), chunk 2c (the boss builder), chunk 3 (the world editors, the players' codex and the GM's magic
items), chunk 4a (the world map editor), chunk 4b (towns drawn by hand), chunk 4c (scenes), chunk 5a (the catalog of
plot hooks and puzzles), chunk 5b (the storyboard builder) and the Discord bot (chunk 7, below) are done.

## The game

- `WorldMeta.mode: 'co-gm'` and `WorldMeta.gm: { ai: Record<AiGroup, boolean>; aiOff?: AiArea[]; vdmTagged: boolean }`
  (`shared/src/types/world.ts`).
- Made by `POST /api/campaigns/co-gm` (`api/src/coGm/createRoute.ts`): a name and the starting sections and areas. It writes
  an **empty world** (meta + empty manifest), with no prompts, no generation and no model call, so it needs no credits.
  The GM builds the world from inside the game (editors, later chunks).
- **The GM is the owner** (`api/src/coGm/owner.ts`): on SaaS the signed-in account that made it (`ownerUserId`); on
  desktop the host machine (loopback), the same rule as Start/End Session (`gameOwner.ts`).

## AI sections and areas

The GM's AI is 9 **sections** (`AiGroup`, `shared/src/types/aiGroups.ts`): Narration, Combat Narration, World Building,
Dungeons, Session Notes (triage), Recaps, Voices, Images, Character Helpers. Each holds **areas** (`AiArea`, `AI_AREAS`,
Max 2026-12-17), e.g. World Building's NPCs, Factions, Places, Quests and Plot Hooks. An area's AI runs while both its
section and it are on. A new co-GM game starts with every section off, which makes it a plain VTT, and every area on.

- **Saved apart:** `gm.ai` is the sections; `gm.aiOff` lists the areas switched off (missing: none, as in games made before
  areas). Flipping a section never writes `aiOff`, so its areas come back as they were.
- **The rule** is `aiAllowed(meta, feature, area?)`: full AI is always allowed; co-GM while the VDM is tagged in, or while
  the section and area are on. Each feature has an area of its own (`AI_AREA_OF`; a new feature fails the type check until
  it's given one). Where several areas share one model, the call names its area: world writing (by the editor that asked,
  so a faction's "Write Its People" is Factions), combat narration (blows, boss moments, aftermath), scenes and
  encounters (both can use the dungeon model), NPC memories.
- **A new AI call**: if its feature's own area isn't the switch the GM would look for, pass `area` to every one of
  `aiOnFor`, `hasFeatureProvider`, `getFeatureProvider` and `getFeatureProviderOr`, the fallback's provider too.
- **The switches** (`coGm/AiSections.tsx`) are in the **AI** window, and the create journey's AI step. Names are shared
  (`AI_AREA_NAMES`: the server's "AI is off for …" uses them); descriptions are the client's (`aiGroupLabels.ts`).

**Tag VDM**: `gm.vdmTagged = true` makes the game play exactly like a full-AI game. Tagging out restores `gm.ai` and
`gm.aiOff` as they were, because tagging never writes them.

## The gate (`api/src/coGm/gate.ts`)

- `hasFeatureProvider`, `getFeatureProvider` and `imageFeatureOn` (`providers/index.ts`) read the game from the call's
  usage tags (`usage.ts`, set per socket handler and per `/api/campaigns/:id` request) and check `aiAllowed` against
  an in-memory copy of co-GM games' settings (`coGm/gateCache.ts`). The copy is loaded at boot (`primeGate`) and
  kept current by `writeWorldMeta`.
- When blocked, `hasFeatureProvider` and `imageFeatureOn` say false, and `getFeatureProvider` hands out a provider
  that **refuses** every call with `AiOffError` (it doesn't throw when built), so a caller takes its own failed-call
  path. `getFeatureProviderOr` refuses too: its fallback is for a feature with no model assigned, never for one the GM
  switched off (Max, 2026-12-17; before, the dungeon Director ran on the narrator's model with Dungeons off). `logError` ignores
  `AiOffError`: a refusal is the switch working, not an error.
- **Backstop:** every call re-reads the game's `world.json` before it reaches the model, so a provider taken before
  the GM switched an area off, or a game the cache missed, still can't call the model.
- Live paths that skip up front, so nothing waits on a DM that isn't coming: `dispatchDMResponse` / `continueScene`
  (no DM turn, no "thinking"), the session-start recap, session-end triage (the chat log is still archived),
  `ensureSessionQuests`, and per-hit combat flavour.

## The GM's seat

- **Lobby login** (`coGm/gmLogin.ts`, client `coGm/gmLogin.ts`): a co-GM game's lobby lists **Game Master** first in
  the Character select, beside the heroes (picked by default while the party is empty), with the password field. The
  password is the owner's account password — the game's `ownerUserId` account on SaaS, the license owner's (the admin
  password) on desktop. `POST /api/campaigns/:id/gm/login` trades it for a token; only its hash is kept, in the game's
  `gm.json` (never in `party/`, so nothing that lists heroes sees the GM; left out of saved adventures). A new login
  replaces the last. The client keeps it under `vtt-gm-login:<id>` and sends it as `gmToken` in the socket handshake and
  `x-gm-token` on every GM-only request (`gmFetch.ts`, `boardApi.ts`, the storyboard music field). It seats the GM from
  any machine. A refused GM socket drops the saved token, so the lobby asks again.
- Socket handshake `{ campaignId, gm: true, gmToken? }` (`socketHandlers/index.ts`). Proven by `gmSeat`: the lobby
  token first, else (as before the lobby login) the login cookie is read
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
  a tagged-in VDM reads it as narration), `gm:tag`, `gm:ai` (a section), `gm:ai:area` (an area). Each change is written to `world.json` and broadcast as
  `gm:state`; players get `gm:state` on joining a co-GM game.
- Client: `/:campaignId/gm` (`client/src/coGm/GmGamePage.tsx`, `GmBar.tsx`), reached from the lobby's Game Master
  login. Players' clients mute narration while Voices is off and the VDM isn't tagged in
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
  `gm:give { player, item?, coins? }` (an item off the shops' full list, `GET /gm/items`, or `coins` — any of
  platinum, gold, electrum, silver, bronze, each a whole number — through `applyEffects`).
- **An API restart** drops the running session and the in-memory fight state. A fight brought back from its save has
  no turn order until its players rejoin (older behaviour, not 2a's); calling it off still reaches every player by
  name (`pendingPlayerNames`).
- A request the server won't do comes back as `gm:refused { reason }` (`GmRefusal`); a bug is logged and the GM gets
  a generic reason.
- **Sitting down mid-fight** (`sendGmFight`): the GM gets the battle map, every position, `combat:state`,
  `encounter:ready`, the turn order and the waiting `gm:turn`.
- **Client** (`client/src/coGm/`): `GmMap` is the player's `Canvas` with the `gm` prop (`canvasPress.ts` `GmPress`):
  no token of its own, so no fog; the waiting creature is draggable (its drop is `gm:creature:move`); a click on any
  other token picks the target. `useGmFight` holds the fight from the socket. `RunEncounter` (see Encounter Design),
  `GmCreatureSheet`, `GmFightEnd`, `RequestCheck`, `GiveItem`, `AwardXp` are the side panel.

## The arena editor (chunk 2b)

Any map the GM has on screen (the table's, or a saved arena) can be edited live, mid-fight too.

- **Data** (`shared/src/types/arena.ts`): a map's `layers` hold painted tiles (`"gx,gy"` to `{ theme, material }`,
  theme = tileset folder, '' = the map's own). Layers draw bottom to top; the top tile wins. **There are no wall
  tiles: a cell with no tile on any layer is a wall.** Items carry `layerId` and, when placed in the editor,
  `transform { x, y, w, h, rot }` in cells (fractions and any angle allowed).
- **What the rules read** (`shared/src/arenaCompile.ts` `compileArena`): `cells` (floor where any layer has a tile),
  one room over the whole map if it has none, and each transformed item's grid footprint (`coveredCells`: every cell
  its turned box covers at least halfway). Cover lives on the item (props carry `cover`; solid = three-quarters or
  total).
- **Edits** (`coGm/arenaEdit.ts`): `gm:arena:edit { mapId, ops }`. Ops: paint, erase, place, update, remove, layer
  add/update/move/remove, light add/remove, illumination, resize, rename. The batch runs on a copy, is compiled, and
  is refused whole if anyone would stand in a wall or a solid prop. A live map is saved and broadcast (players get the
  filtered map; the GM's room gets everything, hidden traps included); a library arena is saved and sent back as
  `gm:arena`. A map with no layers gets the `base` layer, holding its floor, on its first edit. Locked layers refuse
  edits; a hidden layer is hidden on the GM's map only (players still see it).
- **Placeable:** props, the GM's uploaded images, lights, doors, traps, loot and stairs (stairs link to a saved arena).
  Art must come from `/api/props/` or the game's own uploads.
- **Library** (`storageArenas.ts`, `gm-arenas/<id>.json` in the game's folder, creatures and positions stripped):
  `gm:arena:new/open/save/delete`, `gm:arenas` (the list after each change), `GET /gm/arenas`. A fight can start on
  one: `gm:fight:start { picks, arenaId }`; enemies and players are placed only on standable cells (`standable`,
  `dungeon/placer.ts`).
- **Uploads** (`coGm/arenaRoutes.ts`): `POST /gm/uploads` (PNG, JPEG or WebP up to 10 MB, kept as WebP in the
  game's `uploads/`), `GET /gm/uploads`; `GET /gm/palette` lists every catalogued prop.
- **AI helpers** (`coGm/arenaAi.ts`, each behind the GM's switches):
  - `gm:arena:ai:build { brief, width, height }` (Dungeons): one `arenaBrief` call reads the ground, sky and light
    from the GM's description (the same terrain fields an open-world fight's encounter call writes), the map is
    floored wall to wall, then furnished by the dungeon prop passes (`furnishArena`). Saved to the library.
  - `gm:arena:ai:dress { mapId, brief }` (Dungeons): furnishes a map's first room around everyone standing on it,
    as one edit.
  - `gm:arena:ai:prop { noun, description, category, width, height }` (Images): draws the prop into the game's
    setting and sends it back as `gm:prop`, in the GM's hand to place.
  - Probe: `api/experiments/arena-gen/brief-pool.ts` (local model).
- **Client** (`client/src/coGm/`): the **Scenes** window holds the editor's tools — the Table window only plays, with
  its scene picker. While Scenes is showing, the Game window's map is the one edited (the table's, or the library scene
  open) (see Windows below); the Scenes window is `ArenaEditor` (tools, `ArenaPalette`, `ArenaItemPanel`,
  `ArenaLayers`, lighting, `ArenaAiHelpers`, `ArenaLibrary`). Its tools are the World Map's square icon buttons with
  tooltips (`gm-icon-tools`, five to a row, shrinking in a narrow window); each layer row is its name, a gap, then
  icon utilities with tooltips (hide 👁/◌, lock 🔓/🔒, raise, lower, remove) a little apart (Max, 2026-12-11). With no scene open (none in the
  library, the table on none) the Scenes window shows `PickStart` (kind `scene`): a name box and New Scene,
  then a filter and the game's scenes in their folders (the folder tree cut to scenes, `gmTreeModel.ts` `onlyKind`;
  folders collapse, all open while filtering), a click opening one; Context has no
  tools then (Max, 2026-12-12). Presses on the map go to `useArenaEditor`
  (`arenaPress.ts` gestures, `arenaGeometry.ts` maths); `ArenaPreview` draws the drag and the selection with the
  Canvas's camera (`GmPress.cameraRef`). Rendering: `canvas/drawProps.ts` (a transformed prop fills its box at any
  angle), `canvas/groundCache.ts` `layeredTile`.
- **Snap to grid** (Max, 2026-12-17): a checkbox under the Scenes tools, off to start, held per game (`useHeld`
  `scenes:snap`). With it on, a prop or image is drawn over whole cells, moved with its edges on grid lines (size kept),
  resized to a grid line (a cell at least) and turned in 15° steps; at an angle that isn't a quarter turn, a move snaps
  its centre to half cells and a resize its sides to whole cells. Holding Shift is freehand, and can change mid-drag.
  Props already placed stay put until dragged (`arenaGeometry.ts` `snapBoxFromDrag`, `snapTransform`).
- **No set size** (`arenaFit.ts` `fitArena`, Max 2026-12-06): New Scene makes a 0×0 scene. A paint or erase batch sizes the
  map to what's on it (tiles, items, lights, hazards, tokens), up to 100 a side: painting past an edge grows it, an
  erase that empties an edge trims it. Growing left or up (or trimming the left or top edge) shifts everything on the
  map; `Dungeon.shifted` adds the shifts up and every Canvas showing the map moves its camera by the change
  (`useCanvasPointerControls`), so nothing moves on screen. During a fight on that map the left and top edges hold
  still — painting that way is refused, and they aren't trimmed — since combat keeps cells of its own. Other tools
  (lights, doors…) still need a cell on the map. The AI builder keeps its size.
- **Undo** (`arenaEdit.ts` `undoArena`, `gm:arena:undo { mapId }`): Ctrl+Z in the Scenes tab puts the map back as it
  stood before its last edit, up to 50 deep, kept in memory per map like the town map's. A live map's play since that
  edit (a door opened) goes back with it.

## The boss builder (chunk 2c)

The GM builds bosses the way the VDM does (`dungeon/bossBudget.ts`, `dungeon/bossKit.ts`), but does the buying and
the writing. Since Encounter Design (below) a boss is a creature in an encounter with "Is boss" ticked; the boss
library and its routes stay, and "Start from a saved boss" loads one into the encounter.

- **Price** (`coGm/bossPrice.ts`, `POST /gm/bosses/price { draft }`): the pool of the whole party or one current group
  (`GET /gm/bosses/parties`), plus what its weakness refunds, against what the GM bought (`GmBossDraft.bought`, one
  count per brick). **A score, never a limit**: no brick is capped (the caps in `BRICKS` are for the VDM's automatic
  buy only), and `left` just goes negative ("Over by N"). Its numbers follow from what's bought (`toNumbers`); its
  pieces are fitted through `fitToPurchase` (the VDM's milestone refit runs through it too): the first of each piece
  the purchase pays for are used, extras kept spare (`build.spare`), and `missing` says what's bought but unwritten.
  **Price is the only thing that reprices**: selling a brick or removing a piece changes the draft only.
- **Library** (`storageBosses.ts`, `gm-bosses/<id>.json` in the game's folder; `coGm/bossRoutes.ts`): `GET/POST
  /gm/bosses`, `GET/DELETE /gm/bosses/:id`. Saved exactly as sent. A pick `{ bossId, count: 1 }` still puts a
  fresh copy (new id) in a fight; the seat's UI no longer sends one.
- **AI helpers** (`coGm/bossAi.ts`, `POST /gm/bosses/ai { draft, part, idea?, index? }`, Encounters and Bosses area,
  `dungeonGeneration` provider): one part a call through the VDM's own boss calls, no prompt changes — `concept`
  (`writeBossConcept`, from the GM's idea), `stats` (`writeStats`), `actions` / `setpieces` / `setbacks` / `lair`
  (`writePieces`, only what's bought and still unwritten; lair needs the GM's room description), a setback's commands
  from the GM's own words (`setbacks` with `index`, `setbackCommandsFor`), `loot` (`writeLoot`), `parts`
  (`writeHolds`). Returns the draft's boss with that part added; nothing is repriced. No portrait yet.
- **In the fight** (`coGm/bossControls.ts`, `GmBossControls`):
  - Setbacks fire at the HP share the GM set (`Setback.atHp`), else an even split as in full AI
    (`combat/setback.ts`). `gm:boss:setback { id }` fires the next one now, any time.
  - Set pieces: the GM's sheet shows them (`GmCreatureTurn.setPieces`, `readied`, `setPieceRest`); `gm:creature:setpiece
    { id, name }` readies one from where it stands (`readyBattlefieldAction`), free, one at a time, never while they
    rest. It lands at the start of its next turn, GM-run turns included (`offerGmTurn` runs `startBossTurn`); a turn
    the GM ends counts toward the rest (`restBattlefield`).
  - Legendary and lair actions run as in full AI. `gm:creature:legendary { id, option, targetId }` queues strike, cast
    or move on a hero for after the current turn (`queueLegendary`, `Creature.legendary.queued`); one it can't do
    then falls back to the engine's pick.
  - No clues in GM games: clues come from the GM's narration.

## Encounter Design

The seat's "Encounter Design" tab (it was Combat). Out of a fight its main area is `EncounterDesign`, in two columns;
while a fight runs it is the table's map with the fight controls beside it.

- **Purses, in threat points** (`dungeon/encounterBudget.ts`, the same currency full-AI rooms are bought in): points are
  a share of the party's HP (`expectEncounter`), scaled to the party's pool (`threatPoints`). The **encounter purse** is
  the pool times the difficulty's multiplier (`DIFFICULTY`: Easy, Medium, Hard, Deadly — the engine's low, moderate,
  high, deadly; Hard is 1). Each **unit purse** is that body as it comes (its rank, unit type and template, nothing
  bought) against this party, times `UNIT_PURSE.headroom` times the same multiplier: a body with nothing bought is
  never over it; Easy leaves it about nothing to spend, Hard about 2.4 times itself. It follows the party, so one body's purse is as roomy against a lone
  hero as against six. A unit's spend is one body's threat (`unitThreat`); the encounter's is the whole fight's (`fightThreat`),
  which counts action economy: twelve of a body threaten far more than twelve times one. Full-AI rooms record
  `RoomEncounter.points { budget, spent }` from the same purses; their shop spends a body's upgrades out of its own
  purse before the fight's. A boss is priced from the boss pool times the multiplier (`priceDraft(..., scale)`).
  Every purse is a score, never a limit: the encounter's shows "Over by N", a creature's is one number, what's left, going negative; nothing stops.
- **Data** (`shared/src/types/gmEncounter.ts`): `GmEncounter { id, name, difficulty, party, units }`; a `GmUnit` is one
  kind of creature and how many — `rank`, `role` (unit type), `base` (its block as written: name, look, token picture,
  attacks, actions), `written` and `attackWeights` (below), `upgrades` (its bought steps; its written actions count as bought) and, for a boss, `boss`
  (bricks bought and weakness; always one of it). Saved in `gm-encounters/<id>.json` (`storageEncounters.ts`).
- **Attacks: fitted or written** (every creature, bosses included). An attack has its own to-hit and deals one or more
  typed lines of dice (`damage`/`damageType`, then `extra`; `shared/src/rules/attackDamage.ts`). *Fitted* (AI-made,
  pre-made, older saves): the engine sets to-hit, dice and attacks a turn from the budget (`fitAttacks`), splitting a
  hit between its types, so they grow with the party; the editor shows them as the fight would roll them (`unitAttacks`).
  *Written* (`GmUnit.written`, set by the GM's first change to anything but a name): they play exactly as they stand,
  whoever they meet, and cost what they come to (`writtenNumbers`): the strongest attack's average after the party's AC
  and wards, times attacks a turn, no damage cap. A boss's are turned into the To-hit and Damage bricks that would have
  bought them; weaker than a bare boss costs 0, no refund. Its save DC follows that attack's to-hit; HP and AC still fit the party. The budget doesn't move:
  `attackWeights` holds the to-hit and damage weights it had before. Fit to Party drops `written`. `checkWritten`
  (`bossPrice.ts`) bounds what reaches the dice (`MAX_WRITTEN`).
- **CR follows the points** (`threatCr`, `shared/src/rules/threat.ts`): the CR whose plain monster would threaten this
  party as much, from the same threat the points measure, so HP, AC, to-hit, damage and actions all move it. It's a
  ladder, so one step often stays on the same rung. The fight's block carries it (XP, loot, parley). Lair actions and
  legendary points come out of a fitted boss's regular damage, so they can lower it. Full-AI dungeons keep
  `crOf`/`effectiveCr`, HP and damage alone, which their XP is paced on.
- **A hit of several types is one hit** (`combat/stateEngine/damageLines.ts`): one `beforeDamage`, its types in
  `DamageContext.lines`. A hook that turns on the type sets `Hook.perType` and sees each line (resistance, wards);
  every other sees the total once (Uncanny Dodge, a death ward). One concentration check; a crit rolls every type's dice twice.
- **Routes** (`coGm/encounterRoutes.ts`, GM only): `GET/POST /gm/encounters`, `GET/DELETE /gm/encounters/:id`,
  `POST /gm/encounters/price` (`coGm/encounterPrice.ts`: each unit against its purse, the whole against the fight's,
  and the band its threat lands in), `GET /gm/encounters/party?track=` (who it's priced against, measured once:
  `GmPartyMeasure { measure, pool, inflicts }` — the browser prices the open creature from it), `GET /gm/monsters?q=` (the pre-made monster search: 2–60 letters, digits, spaces,
  apostrophes or hyphens; at most 20, names starting with it first), `GET /gm/monsters/:type/:size/:slug` (that monster
  as a unit, its rank from its CR against the party's level, `rankFor`), `GET /gm/unit-types/:role` (a unit type's
  starting block), `POST /gm/encounters/portrait` (its token picture drawn by the AI, `drawPortrait`; the Images
  switch's creature portrait setting must be on).
- **Fighting one**: `gm:fight:start { picks: [{ encounterId, count: 1 }], arenaId? }` fits every unit for the party as
  it stands (`encounterBlocks`: the full-AI `composeUnit` for units, the boss refit for bosses) and numbers the bodies.
- **AI** (`coGm/encounterAi.ts`, Encounters and Bosses area, `dungeonGeneration` provider): `POST /gm/encounters/ai { encounter,
  idea }` writes a fight's kinds through the full-AI roster's own format, check, templates and kits
  (`dungeon/rosterStage.ts` `variantsFormat`, `checkRoster`, `templatesFor`, `armRoster`), then buys how many of each
  with the full-AI shop (`buyEncounter`) at the encounter's difficulty — its creatures are replaced. `POST
  /gm/encounters/ai/unit { encounter, unit, idea }` writes one creature the same way and buys its steps up to its own
  purse (`fillPurse`); a boss is bought as the VDM buys one (`buy`, no lair) and every part written in a row through
  `writeBossPart` (concept, stats, actions, set pieces, setbacks, loot), a part the AI can't write left to the GM.
- **Client** (`client/src/coGm/`): `useEncounterDesign` holds the encounter, its last Price and the creature open.
  Left column: Load encounter ("New") and its name, difficulty and who it's priced against, Calculate Budget and the
  encounter budget, the creatures with how many of each set beside it (a boss is always ×1; saving the creature open keeps the count), Add (a plain Infantry), Save and Delete Encounter, and AI:
  Generate Encounter. Right column (`UnitEditor`): its token square top left (a click picks a picture, cropped with the
  character-creation `ImageCropModal`, kept with the GM's uploads; or AI: Draw Token), its own budget as one number
  going negative, priced live in the browser on every edit — no request: the threat and boss math is shared
  (`shared/src/rules/threat.ts`, `bossThreat.ts`, `unitPrice.ts` `priceGmUnit`, re-exported by the api's
  `encounterBudget.ts`/`bossBudget.ts`) and runs on the party measured once per party pick — the pre-made monster
  search (`MonsterSearch`, 300 ms pause), Is boss, unit type (several at once for a boss: the first sets its stats,
  each adds its attacks and actions), rank, name, appearance,
  the steps it buys (`UnitBricks`: HP may go down to `UNIT_STEP_MIN`, -4, AC until the AC itself is 2 (`UNIT_AC_MIN`) — weaker than it comes, for more budget; or the boss bricks), attacks (`UnitAttacks`: attacks per turn, each one's to-hit and damage lines - To-hit and Damage have no steps to buy) and actions; a boss adds lore, weakness
  (`WeaknessEditor`), set pieces, setbacks, lair actions, loot and the boss AI parts. The creature is a draft:
  its pricing leaves the encounter's alone, Save Creature puts it in the encounter and reprices both.
  Sidebar: `RunEncounter` (a saved encounter, an arena, Start Encounter), the fight controls while one runs, and
  `GmCombatLog` (the players' combat log, fed by `useGmFight`); the table's chat stays on the Table tab.
- Tests: `api/src/coGm/gmEncounterRoutes.test.ts`, `gmEncounterAi.test.ts`, `gmFight.test.ts`;
  `client/src/coGm/EncounterDesign.test.tsx`, `gmFightUi.test.tsx`, `GmGamePage.test.tsx`. Probes:
  `api/experiments/encounter-purse/` (purse tuning against the full-AI calibration).

## The world editors and the codex (chunk 3a)

`WorldEditor` (`useWorldEditor`, `RevealPicker`) is the lore, in the World Map tab's tools below the map editor. People
and factions share the **NPCs and Factions** window (`GmNpcs`, Max 2026-12-11), the forms in the window itself: two columns, the left split into a large **NPCs** row (a card each: face, name, role; grouped by faction, the
unaffiliated last as Independent; ✕ deletes; New Person) over a small **Factions** row (a card each in its map colour;
✕ deletes; New Faction), and on the right the form (`WorldEntry`, `WorldForm`) of whichever was opened last — here or
from the folder tree. Narrow, the rows stack over the form. A person's Race (the SRD species), Gender (Male, Female) and Faction
(Independent or one of the game's) are selects (`WorldForm`); a stored value matches its choice whatever its case, and
one not on the list stays a choice. The tie to another faction is prose.

A person's **picture** sits at the top of their form: click or drop an image, crop it (`ImageCropModal`), and it goes up
with the game's uploads (`gm/uploads`) onto the form, saved with the person into their `meta.json` `portrait` — the
same field the face sets fill. `saveWorld` takes only a face-set URL or this game's own upload URL; an uploaded picture
stays through a race or gender change (a face is picked again), and `""` drops it for a face (Remove Picture). **Pick a
Face** lists the face sets' faces for their race and gender (`GET /gm/faces?race&gender`, `facesFor` in
`npcPortrait.ts`: the species the words name, a named lineage's sets first, both genders when unset); a click puts one
on the form. Grid and form load pictures from the API host (`API`).

**Found at is where the GM places them** (Max, 2026-12-11): the form shows it, greyed, never picked. A person saved over
keeps the Found at they have (`saveWorld`); only placing them moves it (`placing`). The Settlements tab's picked building
has **People here** (`TownEditor`): its people, ✕ to take one out (found nowhere), and Add a person (one found
elsewhere moves). `gm:town:resident { slug, at, npc, here }` (`townResidents.ts`) — a plain house with no place is made
one first by the `house` town op, named by its address ("3 Mill Street"; "House" off any street), kind house, inside the
town, pinned with it. The GM always gets `gm:town` back, and the editor and the NPC grid read the people again on it
(`GmWorldListing.foundAt`). A new person written by hand starts found nowhere.

The window's **AI tools** are its Context tools (`GmNpcsAi`, Max 2026-12-11), behind World Building (Draw Picture behind
Images): from an idea, Write a Person, Write Three People, Write a Faction; for the open person or faction, Fill Empty
Fields and Write It Again (one picked field, the rest kept); a person's Draw Picture (`encounters/portrait`, from their
gender, race, occupation and role); a faction's Write Its People and Write a Rival (a new faction against it, opened as
a new draft). Written people list under Written people, each saved on its own. Nothing is saved till the GM saves it;
what the AI writes brings its form forward. Server parts: `GM_WORLD_AI_PARTS` `field`, `people`, `rival` (`worldAi.ts`). `listWorld` gives a person's `role`, `faction` and
`portrait` for the grid, a faction's `colour`. No world-events editor (Max, 2026-12-04): triage or the GM's own narration covers events.

- **Same files as the Planning VDM** (`api/src/worldProfiles.ts`): one renderer per kind writes the profile the world
  passes always wrote (`worldGenCore.ts` `writeNpc`, `writeLocation`, the region's faction, and `routes/campaigns.ts`'s
  factions now call them; the output is unchanged, pinned by `coGm/worldProfiles.test.ts`). The parsers read any profile
  back into the editor's form (`shared/src/types/gmWorld.ts`): lines it has no field for are kept verbatim (`extra`,
  a place's `dmNotes`), so a VDM-made entry opens and saves without losing a line. The GM's free notes are the
  entity's `notes` part. An NPC's place lists them under People here, moved when they move (as world gen writes it),
  and they get a face from the face sets on save (`npcPortrait`, picked again when race or gender changes, no model
  call).
- **Storage and routes** (`coGm/worldEntities.ts`, `coGm/worldRoutes.ts`, GM only): `GET /gm/world/:kind`,
  `GET|DELETE /gm/world/:kind/:slug`, `POST /gm/world/:kind { slug?, form, notes? }` (new, or over `slug`; a new
  slug is the name's, numbered when taken). Links (`foundAt`, `in`, `region`, `seat`, a place's people) must name
  entries that exist. **Delete is refused while anything links to it** — another entry's text (`[[slug]]`), an NPC in
  the faction (by name), a quest's `relatedNpc` / `relatedLocation` — and the refusal lists them. Lore: `GET|PUT
  /gm/world/lore { section, text }`, one of world.md's sections (`LORE_SECTIONS`), others kept as they are.
- **AI helpers** (`coGm/worldAi.ts`, `POST /gm/world/ai { kind, part, idea?, form? }`, the kind's own area: NPCs, Factions or Places,
  `worldGeneration` provider): `whole` (an entry from the GM's idea), `fill` (the open entry's empty fields; the GM's
  own words always win), `factionNpcs` (three members of a saved faction, each saved by the GM on its own). The prompt
  lists the world's overview, places, factions and people; links to places that don't exist are dropped. Nothing is
  saved by the AI. Probe: `experiments/world-edit/helper-pool.ts` (local model).
- **The players' codex** (`coGm/codex.ts`, `codex.json` in the game's folder): who knows each entry (`npc/<slug>`,
  `location/<slug>`, `faction/<slug>`, `lore/<Section>`), by character name. The GM sets it with `gm:codex:reveal { key,
  players }` (`RevealPicker`: a toggle per player; the list replaces the old one), and reads it with `GET /gm/codex`.
  A player asks with `codex:get` and gets `codex:entries` (also pushed to every player on each reveal). **Only public
  lines are ever sent**: an NPC's role, race, gender, occupation, personality, face, and their place's name only once
  that place is known too; a place's description, kind and parent (known ones); a faction's description; a lore
  section's text. Never a secret, motivation, cross-faction tie, extra lines, DM notes, notes, the background part or a
  faction's goals and methods (`codex.test.ts` checks every one). The player's menu shows **Codex** only in a co-GM
  game (`CodexOverlay`; the game's socket being sent `gm:state` sets it).

## The GM's magic items (chunk 3b)

"Magic Items" on the GM's seat opens `GmItemBuilder`: the players' own builder (`crafting/MagicItemBuilder`, parts,
points, rarity, templates) with the GM's side panel (`GmItemPanel`) in place of the players' (`PointsPanel`). **No price,
no requirements, no point cap.** A warning, never a stop: amber when the rarity is above what suits the party's highest
level (`RARITY_LEVEL`), red past the players' 30-point cap ("Beyond Legendary").

- Library (`storageGmItems.ts`, `gm-items/<id>.json`; `coGm/itemRoutes.ts`, GM only): `GET|POST /gm/magic-items`,
  `GET|DELETE /gm/magic-items/:id`. A design is cleaned by the players' reader (`readDesign`), so it plays the same.
- Giving: `gm:give { player, magicItemId }` builds it with `itemFromDesign` (charges full); the Rewards window's item
  search lists the library's names too (a magic item wins a name both lists have).

## The world map editor (chunk 4a)

"World Map" on the GM's seat shows the world map in place of the table (`GmWorldCanvas`: the players' drawing, every
place shown) with `WorldMapEditor` beside it. A click on a hex uses the tool in hand (`useWorldMapEditor`).

- **Data** (`map.json`, shared `WorldMapState`): `painted` (hexKey to terrain, any ground or water; beats what the land
  would put there, a road still runs over it), `blank` (no land but what's painted: **every unpainted hex is sea**) and
  `climate { coldC, hotC }` (the yearly mean °C of the coldest and warmest land). All three unset on a full-AI map, and
  an unset range is exactly the old weather (`DEFAULT_CLIMATE`). A co-GM game has no map until the GM's first edit,
  which makes a blank one.
- **Temperature** (shared `climate.ts` `climateHeat`, `landmass.ts` `heatAt`): the land's warmth (0–1) is read through
  the range, so the sky (`skyAt`) and the snow line (`createTerrain` `snowy`) follow it. Seeded land keeps its own
  hot-and-cold pattern, stretched into the range; a blank map runs cold on its northernmost painted row to warm on its
  southernmost.
- **Edits** (`coGm/worldMapEdit.ts`, `gm:world:edit { ops }`, shared `WorldOp`): paint, erase (brush 1, 7 or 19 hexes),
  road on/off (never over water), pin (one of the GM's places, chunk 3, lit or not), pinNear (several places on the
  nearest free land round one on the map, up to 6 hexes; inside it only when it's a region — round a settlement is
  beside it, never in its town), unpin (the record and what sat inside it kept in `WorldMapState.unpinned`, the last 20,
  server-only), repin (one of those back as it was: scene link, known and all; refused on sea or if already pinned),
  faction (a saved faction's slug painted over hexes, or null to lift it: `WorldMapState.factions`, GM-only — never in
  `playerWorldMap`), climate (-60 to 60°C, coldest below warmest), seed (seeded land from a fresh seed, no model call), clear (blank again;
  places stay). The batch runs on a copy and is saved only if every change is allowed and no group stands in the sea.
  The GM gets the whole map as `gm:world` (also on `gm:world:get` and on every `broadcastWorldMap`); players get
  `map:state` as before. A place on the map can't be deleted from the world editor ("the world map" is a link).
- **Panel** (`WorldMapEditor.tsx`): the tools are square icon buttons with tooltips, five to a row (Max, 2026-12-11), as on the
  Settlements tab. Two tools pin: **Settlements** (picks from `GET /gm/settlements`, pins as `settlement`) and **Points
  of Interest** (picks from the places that aren't settlements, pins as `site`); pick, then click a hex. "New Point of
  Interest" (`NewPoi.tsx`) writes one by hand (the place form, minus Inside), saved and put in hand to pin. What's inside a
  settlement is its town map's and never shows here: not in the Points of Interest picker (a place written as inside a
  settlement, or inside such a place) (shared `isWorldMapPoint`). There's no list of what's on the map (Max, 2026-12-11):
  with a pinned place in hand, its Scene select (what entering it opens) and ✕ (off the map) sit under the picker.
  **Select** (Max, 2026-12-11; as the town's): a click picks the settlement or point of interest on a hex (the
  settlement first), marked on the map, with its Scene select and ✕ in the panel; a drag shows where it's going and
  pins it there on release (one `pin`, kind and parent kept); Delete or Backspace unpins it. Ctrl+Z undoes a move (pins
  it back on its old hex) and an unpin (✕ or Delete) along with brush strokes, newest first.
  Select picks party groups' markers too (dragged and dropped as a `gm:party:move`: into the town on a settlement's
  hex). Ctrl+Z undoes every group move — Select drag, the Party tool, "leaves town" — with another `gm:party:move` back
  into the town it was in or onto its hex; what the move lit stays lit (never un-lit). What's on a hex, top first: groups, the settlement, its
  points of interest; a press on the picked one keeps it (to drag), a click without a drag picks the next. The
  server still takes regions and parents (full-AI maps and the town editor's pins use them).
- **Factions layer** (Max, 2026-12-11): a World Map / Factions switch over the map (`GmWorldCanvas`, `hand.layer`).
  Factions fades the land under a wash and draws each faction's hexes in its colour (`drawFactions.ts`
  `factionColour`: the faction form's Map colour, kept in its entity `meta.json` (`colour`, never the profile, so no
  model reads it) and listed with it; unset, one of a fixed set picked from the slug), its name at the middle of its
  hexes; the faction picker shows each one's colour; the panel's tools become Paint Faction (pick a
  faction, brush 1/7/19) and Erase Faction. Ctrl+Z undoes a faction stroke like a paint one. A deleted faction's hexes
  stay in map.json but aren't drawn.
- **Roads** are drawn over the ground they cross: a road hex takes the colour of the terrain under it (`TerrainAt.under`)
  with the track on top, on every map, players' too. A road over sea keeps the plain colour. Travel still reads the hex
  as road, a settlement's or point of interest's too (Max, 2026-12-16): drawn through one, going there costs the road's
  hour, not its terrain's. Its town map and the AI still go by the land underneath.
- **The party** (`coGm/partyMove.ts`, `gm:party:move { track, to }`): onto any land hex (out of any town), to a place
  (into its town, via `travelTo`), or out of town. No march, no hours, no travel event; what it lands next to is lit.
  Players travel and walk as they always have.
- **Travel events** still roll when players travel. The event (who, why, whether they saw it coming) shows on the GM's
  panel to narrate; the AI narrates it only with Narration on or the VDM tagged in (`dispatchDMResponse` skips
  otherwise, chunk 1). Rolling one calls no model.
- **AI pieces** (Places area, `POST /gm/world/ai`, `WorldMapAi`): "Write Place" (the chunk 3 `whole` part,
  saved, then in the GM's hand to pin) and "Write Places" (part `places`: three places near one on the map, shown
  unsaved; "Save and Pin" saves them and sends one `pinNear`). Each is one press, used as much or as little as the GM
  likes. Probe: `api/experiments/world-edit/helper-pool.ts` (now with `places`).

## Towns drawn by hand (chunk 4b)

"Settlements" on the GM's seat shows a town in place of the table (`GmTownCanvas`: the players' drawing, every place
named) with `TownEditor` beside it. It opens on the town a group is in; any settlement can be picked.

- **Settlements** (`coGm/settlements.ts`, `SettlementPicker.tsx`): a settlement is a place with a town map
  (`town-maps/<slug>.json`), or one pinned as a settlement on the world map (older games, full AI). New Settlement
  writes the place (the place form: name, description, …) and its blank town map, **off the world map**; the GM draws
  it straight away and pins it later with the World Map's Settlements tool. Edit Details saves the open one's form; a
  rename renames its town map and its pin. `GET/POST /gm/settlements` (`{ slug?, form, visible? }`); saving over a place
  that isn't a settlement is refused. The details form asks neither Inside (a settlement sits inside nothing) nor DM
  notes: those have their own sidebar pane (`SettlementNotes.tsx`). Each pane saves only its own fields over the form
  as stored (`settlementSave.ts`). "The party knows of it from the start" (`visible`, entity `meta.json`) is the
  settlement's own: pinned, it's what players see of its pin (`revealed`), and pinning it takes it (the World Map's
  Settlements tool has no visibility box; Points of Interest keeps its own).
- **World editor** (Factions in NPCs and Factions, Lore on the World Map): factions and lore only (people are the NPCs tab's) — places are settlements (here) or
  points of interest, never written there.
- **Off the map** (`townEdit.ts` `isSettlement`, `newTown`): a town off the map has no gates to start (no roads reach
  it; the GM draws them). Places put in its buildings (assign, premise) are written but pinned nowhere; pinning the
  settlement (`worldMapEdit.ts` pin) pins each of them inside it, hidden, and moving it moves them along.

- **Blank towns** (`townMap.ts` `blankTown`, `coGm/townEdit.ts` `newTown`): a co-GM town has no automatic layout. It
  starts with the gates where world roads reach its hex and nothing else, the first time the GM opens it (shown, not
  saved) or edits it, or a group walks in (`townStateFor`, which in a co-GM game also needs no places inside the town
  and puts none in buildings by itself). A full-AI town is laid out as before.
- **Edits** (`coGm/townEdit.ts`, `gm:town:edit { slug, ops }`, shared `TownOp`): building (new, or moved, resized,
  turned), unbuild, line / unline (street, lane, wall, water; water needs three points), gate / ungate, poi (well,
  bell, shrine, other), assign (one of the GM's places into a building, pinned inside the town if it's on no map;
  a place in another building moves), house (a plain house made a place, for People here), premise (below), clear (all but the gates). The batch is saved only if every
  change is allowed. Ctrl+Z in the editor sends `gm:town:undo { slug }` (`undoTown`): the town file as it stood before
  its last saved edit, up to 50 back, kept in memory only (a restart forgets them; places an edit made stay made).
  Delete (or Backspace) on a picked building sends unbuild. Then the streets are named and the buildings numbered again (a street whose ends didn't move keeps
  its name), every token is put back on the ground it stood on (the grid's cells shift as the drawing grows) or the
  nearest open cell, the town's `rev` goes up (the players' grid and drawn layers are cached on it) and the server's
  cached grids are dropped. The GM gets `gm:town { slug, town }` (also on `gm:town:get`); every group in town gets
  `town:state` as before.
- **The map** (`coGm/townPress.ts`): Select picks a building; dragging it moves it, its corners resize it and the dot
  above turns it (the arena editor's handles, `arenaGeometry.ts`). Building drags out a new one (a click puts down a
  house-sized one). Street, Lane, Wall and Water add a point per click, each shown as a ring; a click on a ring (or Finish Line) draws it. Gate and Point of Interest
  go where clicked (a gate faces out from the centre unless the GM names its road). Erase takes what's under the
  pointer. A press on empty ground pans.
- **Premise** (`coGm/townPremise.ts`, `POST /gm/town/:slug/premise { building, n }`): one roll on the establishment
  tables for the picked building ("a cafe (wealthy) — …"), seeded by the town, the building and the try `n`. Roll
  Again is the next `n`; Accept sends `{ op: 'premise', at, n }`, which rolls the same again and saves it as a place
  (the full-AI establishment profile, pinned hidden inside the town) in that building. No model call.
- **AI** (Places area): "AI: Write Places" asks the chunk 3 `places` part for places inside the town and
  saves them on the GM's say-so; the GM puts them in buildings.
- Players see and walk the town as before. A point of interest shows for them only once it holds a place. The
  World Map's Party tool, clicked on a settlement's hex, moves the group into that town (and so lights its places, as
  any party move lights what it lands on); "leaves town" puts it back on the hex.

## Scenes (chunk 4c)

The GM's saved maps (the arena library, `gm-arenas/<id>.json`) are **scenes** in the UI; the code still calls them
arenas. The editor, the library and the fight picker say Scene.

- **On the table** (`coGm/scenes.ts`): a scene is played as itself, under its own id — no copy — so what happens on it
  stays. `liveScene` makes the library copy live (and drops its `arena` flag: the victory and leaving paths discard
  arenas); `saveDungeon` writes a co-GM game's live scene back to the library, minus creatures and where everyone
  stood. A scene nobody is on (and no fight) is unloaded and its `dungeons/<id>.json` deleted — the library copy is
  the scene, and a stray `dungeons/` file would have a restart put the whole party in it (`connection.ts`).
- **Moving groups** (`tableScene`, `gm:scene:table { track, sceneId | null }`): the GM takes a group onto any scene
  (everyone in it stands on the floor by the middle of its first room), on to another, or off the table (null:
  `dungeon:cleared`). The **scene picker** (`ScenePicker`, fed by `gm:scenes` from `coGm/sceneBoard.ts`) shows where
  each group is, and lists the scenes **connected** to it first — paired by stairs to its scene, and the scene of the
  place it's at — then all the others.
- **Fights**: a fight started on a scene a group stands on is fought there as it stands (`startPickedFight`'s `scene`:
  the fighters are whoever is on it, nobody is moved) and the scene outlives the fight. Any other scene is a fresh copy,
  as before.
- **Stairs** (`linkStairs { id, toScene, toId }` / `unlinkStairs { id }` in `gm:arena:edit`; `StairsLink` in the
  item panel): stairs pair with stairs on the same scene or another. Both sides know it (`linkTo`, and `linkScene`
  across scenes); whatever either was paired with before is unpaired, and so is a removed stairs' partner. A pair is
  only ever made this way (`update` can't set `linkTo`). Taking stairs to another scene (`useStairs` →
  `takeSceneStairs`) moves only that player, to the far stairs: into a group already on that scene, or — alone in
  their group — with their group, or else split off as a new group (`addTrack`, the world map spot of the group they
  left). Not mid-fight.
- **A scene at a place** (`coGm/sceneOffer.ts`, `gm:scene:link { place, sceneId | null }`, `MapLocation.scene`; a
  Scene select for the pinned place in hand in the world map editor): a group arriving at the place — any arrival: the GM's party move,
  travel, a town door, entering town, all through `updateScene` — gets `scene:offer { sceneId, name, arrived }`
  (null when there's none). The player is asked "Go in?" (`scenes/SceneOffer.tsx`); Not Now leaves an "Enter …"
  button, which also comes back when they sit down again. `scene:enter` takes the whole group in. Players leave a
  scene only by its stairs or the GM.

## NPC tokens (Max, 2026-12-17)

The GM drags a person from the Folders window onto the open scene or settlement, and they stand there for the players
to see. They're people to look at and talk to, never fighters: they're in no fight, block nobody's way, and a fight
still comes from Encounter Design.

- **The drag** (`coGm/npcDrag.ts`): a person's row in `GmTree` also carries their slug under its own data type, which is
  all a map can read while something is dragged over it; folders still file as before. `GmMap` and `GmTownCanvas` take it.
- **On a scene**: an `npc` entity (`DungeonEntity.npc`, the slug) put down by the arena editor's own `place` op, in the
  Game window or Scenes. Its name and face are written by the server from the person's file, whatever the client sent.
  Picking, dragging, Hidden and Remove need the Scenes window up, as any item does. Refused: no floor there, a solid
  prop, a cell someone stands in. It stays on the scene through a fight there. A fight on a throwaway copy of a scene
  has the copy's tokens, and moving one there doesn't take them off other maps.
- **In a settlement**: dropped (or their token dragged) on a building, it's **People here** (`gm:town:resident`): Found
  at is set and they have no token. Anywhere else, a point of interest with no place included, they get a token
  (`TownMap.npcs`, in metres; ops `npc`, `npc:hide`, `unnpc`) and are found at the settlement. A building drawn over them
  moves them to the nearest open cell. Players get them as `TownState.figures`, never the list.
- **What players see** (`npcLook`, `toClientDungeon`, `eventFigures.ts`): their face, and "Someone" until any one player
  has them in the codex or the party has met them; then the name, for the whole table. The slug is never sent to
  players (it spells the name), nor a hidden token. The GM sees a hidden one faded.
- **One spot at a time** (`coGm/npcTokens.ts` `takeFromMaps`): put somewhere, they leave every other scene and town, and
  those maps' undo steps too, so no Ctrl+Z makes a second one. Undoing a move to another map therefore doesn't put them
  back where they were. A rename, a reveal, a new face or a delete reaches the token (`syncNpc`). A library scene or
  town the GM has open hears of it by `gm:npcs:changed`.
- **Their file follows** (`coGm/npcHomes.ts`): putting someone down or moving them sets their Found at, and both places'
  People here. On a scene it's the place of the room they stand in (`DungeonRoom.place`, the slug, never sent to
  players), else the first room's, else the place the scene is linked to on the World Map; with none, a place is made
  with the scene's name, kept on its first room and pinned nowhere. Linking a scene to a place makes that its first
  room's. Renaming the scene renames the place made for it while that has the scene's old name and no pin; a copy of a
  scene starts with no places. Undoing the drop puts Found at back, unless they've been put elsewhere since; a place
  it made stays. Hide and Remove change nothing in the file, nor does a fight's throwaway map. The scene editor can't
  draw rooms yet, so a hand-drawn scene is one room, one place.
- **With the VDM tagged in**, Found at is their home: addressed anywhere else they aren't there, unless their visible
  token is on the group's map (`actions.ts` `awayNpc`).

## The catalog of plot hooks and puzzles (chunk 5a)

Admin → Plot Hooks and Admin → Puzzles for one game. The GM writes a hook or a puzzle as prose; the same normalizing
call the admin's pool makes turns it into the same shape (`plotHookPool.ts` `normalizePlotHook`,
`dungeon/puzzlePool.ts` `normalizePuzzle`), and the VDM picks from it when tagged in, exactly as it picks from the
pool in a full-AI game (`ensureSessionQuests`, `writePuzzle`). Nothing about the shape or how it's read changes.

- **The game's own copy**: the pool every game shares is never written from a game. The GM's first save writes the
  game's copy of that pool (`plot-hooks.json` / `puzzle-templates.json` in the game's folder, the pool's own format,
  starting from the shared pool's entries); from then on the game reads and marks used only its copy
  (`gamePlotHooks`, `gamePuzzles`, `markPlotHookUsed`, `markPuzzleUsed`). A game with no copy — every full-AI game —
  reads and marks the shared pool as before.
- **Routes** (`coGm/catalogRoutes.ts`, GM only): `/:id/gm/plot-hooks` and `/:id/gm/puzzle-templates` — list (newest
  first, paged), create, re-normalize, delete — the admin routes' own behaviour. The normalizing call runs as the
  game's, under its areas: Quests and Plot Hooks for hooks, Puzzles for puzzles ("AI is off for … in this game").
- **UI**: one screen for both pools and both seats (`client/src/PoolEditor.tsx`, the views in `poolViews.tsx`);
  `coGm/GmCatalog.tsx` is the GM seat's Plot Hooks, Quests & Puzzles tab (Plot Hooks / Quests / Puzzles inside it). A
  refusal reads as the server said it.

## Quests

The GM writes questlines and their quests by hand, into the stores the VDM writes (`upsertQuestlines`, `upsertQuests`), so
a tagged-in VDM carries them on as its own. Dungeon questlines stay their dungeon's and aren't listed.

- **Hidden until revealed**: a new quest is Undiscovered: players see nothing. Setting it Open sends it to every
  player's log with the new-quest toast (`emitQuests`), and a dormant questline with a quest out in the open becomes
  active. A quest players have seen can't be taken out or its questline deleted: mark it failed or lost instead.
- **Resolve and Pay**: the VDM's own hand-in (`quests/progress.ts` `handIn`): the reward's coin split among the
  party (`applyEffects`, `currency_add`), the giver's warmth and notes. Never twice. A save can't set a questline
  resolved: only this button does, so it always pays.
- **AI: Write Quest** (World Building on): the GM's idea becomes an unsaved draft (`coGm/questAi.ts`): one job call
  (name, what players are told, who asks, the reward line and gold, held to `PAY_CAP_GP_PER_LEVEL.medium` × the party's
  level), then the VDM's goals pass and judge (`writeGoals`) for the quest's goals and tasks and the questline's
  name and goals. The giver is matched to a person in the World by name. Nothing is saved until Save.
- **Routes** (`coGm/questRoutes.ts`, GM only): GET/POST `/:id/gm/questlines`, POST `/:id/gm/questlines/ai`,
  POST `/:id/gm/questlines/:lineId/resolve`, DELETE `/:id/gm/questlines/:lineId`. Logic in `coGm/questEdit.ts`.
- **UI**: `coGm/QuestEditor.tsx` (`useQuestEditor.ts`): questlines on the left, the open one on the right (name,
  status, goals, reward and coin, who it's handed in to; each quest's name, status, what players are told, who and
  where, its goals with the task players see).

## The storyboard builder (chunk 5b)

A board made or changed by hand, written whole by the AI, or both. It is saved where it always lived, in the same
shape generation writes: a hero's in `party/<id>/storyboard.json`, the game's opening one in
`scenario-storyboard.json`, its pictures beside the drawn ones (`storyboard-<name>.png|jpg`, served by the same asset
routes). What's saved plays at the first session, as a generated board would.

- **Who edits what** (`storyboard/editRoutes.ts`, `boardFor`): a hero's own player edits that hero's board in any game,
  full AI included (their login token, `x-character-token`). A co-GM game's GM edits every board there, including the
  opening one. A full-AI game's opening board isn't anyone's to edit.
- **Routes** under `/:id/boards`: the GM's list (`GET /boards`); read, save (`PUT /boards/:who`, the film checked by
  `storyboard/filmSchema.ts` `readFilm`: the player's shape, capped, every layer a picture it has, every picture its
  own board's); upload a picture (`POST …/pictures`, PNG or JPEG up to 8 MB). A board still being generated can't be
  saved over (409).
- **AI help**: "Write the board" (`POST …/write`) runs the director passes, as generation does. It works from the
  GM's or player's brief when given (`load.ts` `briefPack`, as Admin → Storyboards), otherwise from the game's own
  material. "Draw" (`POST …/draw`) runs the image chain for one picture (`renderFilm` `only`), drawn from the pictures
  already there and the hero's portrait. Neither saves: the builder shows the result, and Save keeps it. Each follows
  the game's areas: Storyboard Captions for writing, Storyboard Pictures for drawing (and drawing needs an image model set up).
- **Old slideshow boards** (`slides`, no film): the builder opens them as a film made from the slides
  (`boardOps.ts` `filmFromSlides`, a shot per slide and its caption a sentence a line), showing the slide images
  where they already are (`readFilm` takes the board's own `…/storyboard/<n>` slide URLs). Saving keeps the old
  `slides` in the file beside the film, so nothing that was there is lost.
- **Layer fades**: each layer can fade in or out partway through its shot (`fadeIn` / `fadeOut`, ShotEditor).
- **Music**: the board's track, on the routes character creation and the Jukebox page already use
  (`routes/jukebox.ts`, `StoryboardMusicField`). A co-GM game's GM may set the game's track and any hero's there
  without the game password; everyone else needs what they needed before.
- **First session**: in a co-GM game the saved boards play even with the storyboard image feature off, since a board
  may be hand-made (`sessionStart.ts`). A full-AI game keeps the old gate.
- **UI**: `client/src/storyboard/BoardBuilder.tsx`, laid out for someone who has never cut a film: three steps across
  the top, each edged by how far it has got (1. Story: brief, "Write it for me", music; 2. Pictures: "N of M drawn",
  "Draw the missing ones" — one `/draw` call each, in turn; 3. Watch and save: Preview, Save), the shots as a thumbnail
  filmstrip, then the open shot (`ShotEditor.tsx`: its picture large with the camera's start and end boxes, Play this
  shot, plain choices — camera moves from `CAMERA_MOVES`, colour, weather chips, the next transition) beside the
  pictures drawer (`PicturePanel.tsx`, each card saying which shots use it). Exact numbers (camera views, depth,
  fades, timings, pairing) sit folded under Fine-tune (`ShotFineTune.tsx`), a picture's kind and canvas under More.
  The edits are pure functions in
  `boardOps.ts`; the calls are in `boardApi.ts`. Entry points: Edit Storyboard on the hero's sheet
  (`characterSheet/InfoTab.tsx`, only the hero's own login) and the GM seat's Storyboards tab (`coGm/GmStoryboards.tsx`).

## Windows (Max, 2026-12-11)

The GM seat has no tabs across the top: every part is a window (`coGm/GmDock.tsx`, `gmWindows.ts`, on dockview —
`dockview-react`), arranged by the GM. Drag a tab to a window's edge to split it, onto its middle to stack the two (a
stack is a tab strip), or out of a stack. A stack whose tabs overflow a row on top, taller than it's
wide and at least 400px wide (side tabs take 150px), lists its tabs down its left side (`fitTabs`, `setHeaderPosition`,
text kept level by `gm-dock.css`); otherwise tabs stay on top, past the edge in dockview's overflow chip. Close a window with its tab's ✕; the **Windows…** menu above the dock opens any window (or brings
it up front), and **Reset Layout** puts back the default (Max's, 2026-12-11): the Game and every editor stacked on the left
at most of the width, Folders over Context (Rewards behind it) in the middle, Adventure Log (Combat Log behind it) on the
right. With the Game stacked behind the Scenes tab, the Scenes window draws the map it edits itself; a fight starting
brings the Game's map up front and puts the fight's controls in Context. The layout is kept in this browser per game (`localStorage` `gm-layout:<campaign>`, saved on
each change; one that won't load, or names a window the seat no longer has, is dropped for the default).

- **Held state** (`useHeld.ts`, Max 2026-12-12): each window's open item and unsaved edits are held in localStorage
  per game (`gm-held:<game>:<key>`), the same in web and Electron, so they survive a tab switch (a hidden window is
  unmounted), a reload and closing the app. Dropped once back at the start value (saved, closed, discarded). Held:
  - the library scene open, reopened over the socket (`scenes:open`, dropped if the scene is gone); the settlement
    open (`town:open`), reopened ahead of the party's town;
  - each world editor's entry and a dirty flag (`npc:entry`, `faction:entry`…): a clean saved one is read again on
    coming back, an edited one comes back as left; lore sections typed and not saved (`lore:lore`), laid over the
    stored lore;
  - the questline open, clean ones read again (`quest:open`, `quest:dirty`); the encounter (`encounter:open`); the
    magic item (`item:open`);
  - Settlements: the details form (`town:details`), DM notes typed per settlement (`town:notes:<slug>`), the AI's
    place drafts per town (`town:drafts:<slug>`); the Rewards form (`rewards:*`); which storyboard is open.
  Not held: filters, tools, scroll; storyboard builder edits. The stale-draft risk is in the Laterbase.
- **Info boxes** (`GmInfo.tsx`, `GM_WINDOW_INFO`): a short "what this is for" box at the top of only the windows
  that need explaining — Context, Settlements, Scenes, Plot Hooks, Quests & Puzzles, Storyboards. The first fix for a confusing
  window is making it simpler, not adding a box (Max, 2026-12-12). With no settlement open, the Settlements window shows the
  same start page as Scenes (`PickStart` kind `settlement`): New Settlement by name (`createItem`, then opened), and the
  game's settlements in their folders, filtered, a click opening one. Its ✕ hides it for good in this browser
  (`gm-info-hidden` in localStorage). `GmDock` draws it, over the main area, or over the tools in a window of its own.
- **The windows** (`GM_WINDOWS`): **Game** (the table's map — while the Scenes window is showing, the map the scene
  editor works on — and as its tools the scene picker; there's no Table window), **Adventure Log** (the table's chat),
  **Rewards** (`Rewards.tsx`, Max 2026-12-11: To — a hero or Everyone, one gift each; Reward — XP, Currency (every
  denomination) or Item (a search over the shops' list and the game's magic items); Give), **Combat Log** (the fight's rolls — the page collects them, so a hidden window misses
  none), **Folders**, **Encounter Design**
  (out of a fight the designer with Run an Encounter and the combat log beside it; in one the creature sheet, boss
  controls, End Fight and the log — a fight starting brings it up front), **Party** (the heroes' sheets: "Party" below), **NPCs and Factions**, **Settlements** (the
  town map and its editor and notes), **World Map** (the map and its editor, and the lore), **Scenes**, **Plot Hooks,
  Quests & Puzzles**, **Storyboards** (the open board's builder; the list of boards is its tools), **Magic Items**,
  **Chronicle** (the graph of everything on file: "Records and the Chronicle" below), and **Context**. A window of its own (Folders, the logs, Rewards) lays its tools in itself, below its main area when the
  window is narrow (a container query).
- **Context** (Max, 2026-12-11): the seat's old right sidebar as its own window, moved wherever the GM likes. It
  shows the tools of the tab picked last — Game (scene picker), Scenes (the scene editor), Encounter
  Design, NPCs and Factions (its AI tools), Settlements, World Map, Storyboards, Chronicle (the record of one with no window of its own); one with none says so — named at its top. Picked means its tab
  clicked, a stack's front tab changing, or the page opening it (`show`: a folder item, a fight starting); a click
  inside a window (a press on its map) isn't a pick. Folders, Adventure Log, Rewards and Combat Log are windows of their
  own (`NOT_FOLLOWED`, AI too): Context never follows them.
- **New windows reach old saves**: a save lists the windows the seat had (`known`); one added since is opened once on
  load, behind what shows there, and closing it after sticks. A tab's tools show only in Context
  (Max, 2026-12-11), never in the tab — not even with Context closed (a tools-only window says where they are). A
  followed tab gone from view hands Context to another showing one. The Folders keep their own tree.
  Each window's body is a `GmWindowBody` (`main`, `tools`). A layout saved before Context existed gets it added once
  (the save is marked `context: true` after); closing it after that sticks.
- **Request Check** (Max, 2026-12-11): a button beside Say in the GM bar (`GmBar`, `check` prop) opens the Request a
  Check form over the windows.
- **AI** (Max, 2026-12-17): the AI sections and areas, a window of its own behind Context (they were a popup off the GM
  bar). On a screen 640px wide or less the Windows… menu opens it over the whole screen instead (a `dialog` in `GmDock`).
  The rest of the seat isn't laid out for phones yet.
- **Showing**: dockview keeps a hidden tab's React tree, so `GmWindow` draws a body only while its tab is the front one:
  a window behind another fetches nothing and draws no map. The page knows which windows are showing (each stack's front
  one): the world map is asked for when the World Map or Settlements window comes up, the party's town opens when
  Settlements does.
- **Delete on a tab**: dockview closes a focused tab on Delete/Backspace, so a tab clicked with the mouse lets go of
  the focus — Delete then reaches the editors (the scene's picked item, the world map's).
- **Tests**: `src/test/setup.ts` gives jsdom a `ResizeObserver`, a `localStorage` and a `PointerEvent` (dockview's tabs
  switch on a primary-button pointerdown). `gmDockTesting.ts`: `openTab` clicks a tab and waits for its body; `region`,
  `statuses` and `alerts` skip dockview's own (each stack is a region named for its front window; it announces layout
  changes in status/alert regions).

## Folders (Max, 2026-12-11)

One folder tree (`coGm/GmTree.tsx`, `gmTreeModel.ts`) over the game's scenes, NPCs, factions, settlements, points of
interest, encounters, nemeses, quests and sessions, in its own Folders window (see Windows above). A folder can hold any kind. Folders are labels only: nothing moves on disk.

- **Storage** (`api coGm/gmFolders.ts`): `gm-folders.json` — `folders` (every path, "Act 1/Ashford", empty ones too) and
  `placed` (item key `<kind>/<id>` to its folder, '' the top) and `defaults` (each kind's folder). Every game starts with
  one folder per kind — Scenes, NPCs, Factions, Settlements, Points of Interest, Encounters, Nemeses, Quests, Sessions (shared `GM_TREE_DEFAULTS`),
  made on the first read, or the next one for a kind added since (an existing one by that name is used) — and an item the GM hasn't filed shows in its kind's.
  They're ordinary folders: renamed, the kind follows; deleted, its unfiled items go up a level and it isn't made again.
  GM-only, never sent to players. `GET /gm/tree` lists every item
  (`listItems`: library arenas, `listWorld` people and factions, `listSettlements`, shared `pointsOfInterest`,
  `listGmEncounters`, `listRecords`) with its folder; an item deleted since it was filed is gone, one under a folder that's gone sits
  in its kind's folder (or the top, that one gone). `POST /gm/tree` takes one op: `mkdir`, `rename` (moves the folder, what's under it goes along — dragging a
  folder is a rename), `rmdir` (what was inside goes up a level; a same-named folder there merges), `move` (an item to a
  folder, '' the top). Names 1–80 characters, no slash, 10 deep, 500 folders; a refused op saves nothing.
- **The tree**: folders first, then items, each by name; search keeps matching items and the folders on the way (a
  folder whose name matches keeps all it holds). Arrows move, Right/Left open and close, Enter opens, F2 or a
  double-click renames, Delete drops a folder. Two icon buttons on top (`GmTreeIcons.tsx`): Create Entity (the Create… modal below) and Create
  Folder, both into the folder picked (or the picked item's).
  Drag items and folders onto a folder, onto an item (its folder) or the empty space (the top). Which folders are open
  is kept in this browser (`localStorage` `gm-tree-open:<campaign>`). Something made while a folder is picked is filed
  there on the tree's next fetch; anything else new (the AI's, in play) starts in its kind's folder.
- **Right-click** (Max, 2026-12-11; `GmTreeMenu.tsx`): on a folder — Create…, New Folder, Rename, Delete Folder; on an
  item — Open, Create…, New Folder, Rename (in place, as a folder's), Delete (the thing itself, asked first: it can't be
  undone); on the empty space — Create…, New Folder. F2 and Delete do the same on a picked item. Deleting a folder is asked first too (`ConfirmDelete`, 2026-12-17). Nemeses, quests and
  sessions are play's records (`GM_RECORD_KINDS`, 2026-12-16): opened and filed here, never made, renamed or deleted.
  Anything but a scene or encounter also has Show on Graph. **Create…** opens a
  modal: any kind the tree lists, by name, made blank in the folder right-clicked (an item's: its folder) and opened in
  its window to fill in. Its type starts on the folder's (`kindForFolder`, 2026-12-17): the kind whose own folder it is or
  is inside, else the only kind filed in it, else Scene. `gmTreeActions.ts` does each kind through the request its own editor uses: NPCs, factions and
  points of interest `world/<kind>`, settlements `settlements`, encounters `encounters`, scenes `gm:arena:new` /
  `gm:arena:edit` (a lone `rename` op doesn't put the arena in the editor, and sends the library again) /
  `gm:arena:delete`. A rename is the stored entry with only its name changed; a place's rename reaches its world-map pin
  (`saveWorld`). A settlement deleted from the tree goes as its place entity; its drawn town map stays on disk, unlisted.
- **Opening** (`GmGamePage` `openItem`): the item's window brought up front (opened if closed), and the item in it — a scene in Scenes (`gm:arena:open`), a person or faction in NPCs and Factions,
  a settlement in Settlements, a point of interest on the World Map (Select on it, or the Points of Interest tool holding
  it when it isn't on the map), an encounter in Encounter Design; the rest, and each one's record, in "Records and the
  Chronicle" below. The faction and lore editors and Encounter Design's
  state are held by the page for this (`WorldEditor` takes `w`, `EncounterDesign` takes `d`).
- **What it replaced**: the scene list (Delete for the scene open is in the library panel now), the faction list
  (Delete for the entry open is beside Save), and the settlement dropdown (the open settlement is named, with the groups
  in it). The NPC grid shows the people in the folder last clicked (and its folders) until Show Everyone. The tools'
  own pickers (world map Settlements / Points of Interest, Encounter Design's list) stay.
- **Fetched again** when the page hears of a change: the scene list, an encounter saved, the people or factions lists,
  a settlement saved, a point of interest written.

## Discord bot (chunk 7)

A table that plays on a Discord call gets its talk into the session notes. Works the same in full-AI and co-GM games
(Max, 2026-12-12). `packages/discord-bot/` (its `README.md` says how to set it up).

- **Runs on the game owner's own machine**, with their own Discord app and token. Speech to text is whisper.cpp on
  that machine: no model call, nothing paid.
- **Linking**: the owner makes a bot key in the game: the **Discord Bot** panel (`client/src/DiscordBotPanel.tsx`) from
  the game menu (full AI, the session owner only) or the Chronicle's tools, in Context (co-GM; Max, 2026-12-16). Shown once; only its hash is kept, in
  `discord.json` in the game folder (`api/src/discord/link.ts`), which a saved adventure drops. A new key stops the old
  one; the mapping stays.
- **Setup**: `/setup` in Discord: Select fields for the voice channel, then each person on the call and the seat they
  play (the GM or a hero, from the game's roster). Each pick saves to the game (`PUT …/discord/mapping`). Only people
  set up are recorded; on joining, the bot says in the channel that it's recording and for whom.
- **The bot's one job is recording** (Max, 2026-12-13): transcribe each person as their seat, start and stop with the
  session, send it to the game. What happens to it after is the game's. It follows the game's own Start/End Session by
  asking `GET …/discord/session` every 5 seconds. On start it joins and tells the game (`POST …/discord/voice/:session/
  start`, which answers how many parts are already in, so a bot restarted mid-session numbers on after them). Discord
  sends each person's audio apart, so who said what is never guessed.
- **Parts** (`discord-bot/src/record.ts`): every 10 minutes the lines heard since the last part go to the game
  (`POST …/voice/:session/part/:n`); with nothing new said, nothing is sent. On session end the bot finishes the clips
  still being said, sends the last part, then **END OF SCRIPT** (`POST …/voice/:session/end`, `{ parts }`). All of it
  goes through one queue (`outbox.ts`), in order, so END never overtakes a part; an unreachable game is tried again. The
  game refuses END while the session runs or with a part missing. The bot keeps each line in
  `recordings/<game>/<session>.jsonl` on its machine until END is accepted, then removes the file.
- **On the game's disk** (`api/src/discord/voiceStore.ts`): `campaigns/<game>/voice/<session>/` holds `started.json`,
  `part-NNNN.json`, `end.json` and `aggregated.json`. Files, not memory, so a restart between the session's end and
  triage loses nothing. A saved adventure drops the folder.
- **After the end** (`api/src/discord/voicePipeline.ts`): a recorded session's `endSession` doesn't triage; END runs
  **aggregate → triage → cleanup** in a row, and cleanup removes the session's folder. No END within 30 minutes of the
  end and it runs on whatever parts came. Nobody at the table sees it wait.
- **In development** (`NODE_ENV=development`) nothing after the end runs by itself and nothing is removed: each step is
  run by hand against the running API, so a recording can be aggregated again and again against different models:
  `pnpm --filter api voice list <game>`, `pnpm --filter api voice aggregate|triage|cleanup <game> <session>`
  (`api/src/discord/voiceDev.ts`, through dev-only routes that answer only on this machine). Triage archives the chat
  log and writes entities, so it runs once per session; aggregate any number of times.
- **Aggregation, the strip pass** (`voiceTriage.ts aggregateVoice` → `strip.ts`, AI feature `transcriptStrip` in the
  Session Notes group; unassigned, it runs on the session triage model): the parts cut to what the notes need, 300
  lines a call, saved as `aggregated.json` in the chat log's own shape (`ChatPayload`) — what triage reads. The model
  only picks lines by number and may shorten one to the speaker's own words; a cut with a word that isn't in the line
  is ignored, and a batch it fails on is kept whole. It judges a line by whether the notes need it, never by its tone
  or topic. With Session Notes off the lines go in as said.
- **Triage**, the same triage as any session, full AI or co-GM (`processSession(cid, aggregated)`): the aggregated
  lines join the chat log by when they were said (`mergeVoice`), under the hero's name or `Game Master`, before triage
  reads it — so the archived session, which next session's recap reads, holds them. The Adventure Log never shows them
  (nobody reads an archived log there).
- **Record pass** (`recordVoice`): talk on the call never went through the live DM, so none of its record tags fired.
  After triage's entity passes, one call writes them from the merged log: `NPC_MET` (the NPC's memory, read from the
  lines around where they come up, before the log is archived), `NPC_REL`, `NPC_BUILD`/`NPC_STATE`,
  `SCENE_BUILD`/`SCENE_STATE`, `QUEST_ADD`/`QUEST_REVEAL`/`QUEST_UPDATE`, `RUMOR`, `EVENT_ADD`/`EVENT_CANCEL`/
  `EVENT_LEARNED`, `NEMESIS_RETIRE`. Never a reward: no item, coin or XP, no quest closed (that pays XP), no clock
  moved — the GM's controls, or the DM's own tags, settle those. This is what the old session-end triage also wrote
  (relationships and per-NPC notes, until 2026-09-14) before live tags took it over. It's told the people and places
  this session already has files for (named in the log, or just written by triage) under names that land on those
  files (`fileName`), and writes them by those names, so a place triage filed as one name and the log calls another
  doesn't get a second file (2026-12-14).
- **Write-ups of entities nobody named** (`session-processor/entitySummaries.ts excerpts`, any session, not only
  calls): triage often files an entity under a name never said word for word. Its write-up then reads the session with
  triage's reason why — whole up to 300 lines, else the lines around the words of its name and the reason — instead of
  no lines, which had it write that the entity was never seen. An entity only a connected one pulled in still gets none.
- **Nemeses** (any game): triage, the after-fight pass and a fleeing boss make one only through the nemesis gate (20
  yes/no questions, 15 to pass: CLAUDE-README "Nemesis gate"). A GM making a nemesis by hand (no tool yet) won't go
  through it.
- Billed to the game's owner, as triage is.

## Records and the Chronicle (Max, 2026-12-14; joined with Folders 2026-12-16)

What play and triage wrote about a thing is its **record**, shown in that thing's own window, next to where it's edited;
**Folders** is the one list of everything but the heroes, who are always on the graph (Max, 2026-12-16), and the **Chronicle** window is the graph of how it all connects. GM only: DM
notes and secrets are in it; what players know stays in their codex. A view over the files as they are: nothing about
what they hold, how they're saved or what the AI reads changes for it, in co-GM or full-AI games.

- **A record** (`api/src/coGm/chronicle.ts`, `GET …/gm/chronicle/:kind/:entry`): every person, faction and place (entity
  files), nemesis (`nemeses.json`, and any nemesis file), hero, quest and session (the archived `sessions/*.json`) has
  one. Its facts (a profile's `**Label:**` lines, triage frontmatter's plain fields, a nemesis's status, deaths, stats
  and gate score), then its parts as sections (current state, background, relationships, conversations, triage's lists —
  beliefs, secrets, goals — and its notes split at `##` headings), then what it **links to** and what's **linked from**
  it. A session's is its log and the Virtual DM's notes written when it ended — matched by time (after its last line,
  before the next session's first), as notes carry no session.
- **Links**, worked out on every ask from what's already on file, nothing stored: frontmatter `connections:`,
  `[[slug]]` and `[[NPC:Name]]`, an NPC's faction and place, a faction's seat and region, a quest's giver and place, a
  nemesis's target, who an NPC has feelings about or talked with, and names written in notes or said in a session.
  Backlinks are everyone else's links turned round. `chronicleText.ts` reads the markdown: not a renderer, just what
  these files use.
- **Where each opens** (`GmGamePage` `openRef`), the same from Folders, a dot on the graph or a record's link:
  - a person or faction: NPCs and Factions, the record under its form, without what the form shows;
  - a settlement: Settlements, the record in Context under its DM notes;
  - a point of interest: the World Map, the record in Context;
  - a quest: Plot Hooks, Quests & Puzzles, on its questline, the record under the quest;
  - a hero: the Party window, on their sheet, the record in Context (Party, below);
  - a nemesis or session, or a place with no window (a building inside a town; `ChronicleRef.opens` unset): the
    Chronicle, the record in Context beside the graph.
- **The record on screen** (`client/src/coGm/EntityRecord.tsx`) is read only and reads itself. A link in it opens the
  other thing in its window; **Back** (`useRecordTrail.ts`, held by the page) shows only on the record the last link led
  to, and retraces them. The raw notes of a person or faction are behind **Edit Notes** on their form (`WorldEntry`),
  saved with it as before. A place's DM notes box stays: it's a section of its profile, its record's notes are
  `notes.md`, and both show.
- **The graph** (`Chronicle.tsx`, `ChronicleGraph.tsx`, `GET …/gm/chronicle`): everything linked as a dot coloured by
  kind, the one opened last and its neighbours lit, or while the cursor's on a dot that one and its, the rest faded. Kinds can be hidden; the wheel zooms round the cursor, a right-drag
  pans (the browser's menu stays shut there), **Fit** shows it all again, **Refresh** reads everything again, Folders and
  records too (after triage, say). How it was left is held by the page (`GraphLook`), as a click on a dot leaves the
  window. Folders' right-click **Show on Graph** lights an item there; one with no links isn't drawn, and says so, but for a hero. The view is the SVG's
  viewBox (`chronicleLayout.ts` `zoomView`/`panView`), not the maps' canvas camera, which pans on a left-drag. The
  layout is hand-rolled (`chronicleLayout.ts`, Max: no library): a seeded force simulation run once, so a campaign lays
  out the same each time.

## Party (Max, 2026-12-16)

The heroes' own window (`client/src/coGm/GmParty.tsx`): each one to pick, this session's fallen too, and the open one's
character sheet (`GmCharacterSheet.tsx`): Stats, Inventory (what's packed in containers too, what's equipped, coin),
Spells (slots left, each spell's text), Features and Backstory, under their HP, AC, initiative, speed and XP. The numbers
are the player sheet's (`characterSheet/sheetNumbers.ts`, shared rules), so the two agree; it's read only, since
rolling, casting and equipping are the player's (gifts are Rewards, checks are Request Check). What play wrote about the
open one, and their links, is their record in Context. Read again on every line said and roll made at the table, and on
a save in the GM seat. A spell holding
AC up (`character:acEffects`) counts from when the GM sat down: one already up before that isn't in it.

## Tests

`api/src/coGm/*.test.ts` (gate, quiet off paths over real sockets, create route, GM seat, GM events, a player
joining an empty world, GM fights, GM creature turns, the table tools, the arena compile, storage, routes, edits,
rules and AI helpers, boss price, fit, routes, AI helpers and fights, world profiles, entities, routes, AI helpers,
the codex, the Chronicle's pages and links, the magic item library, world paint and temperature, world map edits, the GM's party moves, blank towns,
town edits over the socket, building premises, NPC tokens, scenes on the table, scene stairs, scene offers, the catalog's pools
and routes, a hand-made board at the first session), `api/src/storyboard/editRoutes.test.ts` and `boardAi.test.ts`
(the storyboard builder's routes and AI help), `api/src/routes/boardMusic.test.ts` (its music), `api/src/discord/*.test.ts` (bot key and routes, the recorded session's files, the steps after its end, the
strip pass, voice triage), `packages/discord-bot/src/*.test.ts` (`pnpm --filter discord-bot test`), `client/src/DiscordBotPanel.test.tsx`, and `client/src/coGm/*.test.tsx`,
`canvasPress.gm.test.ts`, `create-campaign/CreateCampaignPage.test.tsx`,
`GameLobbyPage.coGm.test.tsx`, `narration.coGm.test.ts`, `canvas/drawProps.test.ts`, `scenes/SceneOffer.test.tsx`,
`PoolEditor.test.tsx`, `storyboard/*.test.ts(x)`, `characterSheet/InfoTab.test.tsx`.

Deferred items: the Laterbase entries "Co-GM chunk 1: what's simplified for now", "Co-GM chunk 2a", "Co-GM chunk 2b", "Co-GM chunk 2c", "Co-GM chunk 3", "Co-GM chunk 4a", "Co-GM chunk 4b", "Co-GM chunk 4c", "Co-GM chunk 5a", "Co-GM chunk 5b", "Co-GM Encounter Design", "Co-GM Discord bot" and "Co-GM Chronicle".
