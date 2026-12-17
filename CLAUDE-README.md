# Session/Gameplay Learnings

Confirmed product decisions and known-good subsystems, so future review passes don't
re-flag them as bugs. Add to this file (don't just fix and forget) whenever Max corrects
a finding — "that's intentional" or "already checked, works" — so the correction survives
past this conversation.

---

### Solo-party HP-to-0 = game over, by design

`encounter.ts:411` `allPlayersDown()` and `runtime.ts:1432`'s call into `endCombatDefeated()`
fire the instant every human player is at 0 HP — for a 1-PC party that's the very first
knockdown, before any death save is rolled. **This is correct, current behavior, not a bug.**
Death saves / `stabilizeParticipant` / `markPlayerDead` (`runtime.ts:210-298`, `750-762`) still
exist and still matter for multi-PC parties. Revisit only if Max asks for a solo-death-save
mode — until then, don't propose changing it.

With Party Groups (2026-09-19): a wipe ends the *session* only when the defeated fight held every
online player (`lifecycle.ts` `endCombatDefeated`'s `wholeParty`). One split group falling while
another is still up elsewhere just ends that group's fight — intentional, not a missed TPK.
Since 2026-09-27 every wipe — split group or whole party, solo included — is **permadeath** for
everyone in it, and they're sent back to the lobby. See "Character death" below.

### Multiclassing — how level-1 features are handled (2026-09-30)

- Level-1 `choices` in the class tables (`shared/src/rules/classes/*.ts`) are **only ever reached by
  multiclassing in** — creation asks for those picks itself. Fighter's Fighting Style, Cleric's
  Divine Order (+ Thaumaturge cantrip), Druid's Primal Order (+ Magician cantrip), Rogue's skill +
  Expertise, Bard's and Ranger's skill.
- An order taken by multiclassing lives in `featureChoices["Divine Order"/"Primal Order"]`; the
  first class's is `classOrder`. Read through `classOrderOf` (same split as `fightingStyle`).
- Weapon/armor training: first class's full table + later classes' `MULTICLASS_*` grants (2024 PHB).
  Saving throws stay first-class only — that's RAW, not a bug.
- Equipping has no proficiency gate (2024 PHB — anyone can wield/wear anything). Untrained: a weapon drops the
  Proficiency Bonus; body armor gives Disadvantage on Str/Dex D20 Tests + attacks (`conditionModeSources`) and blocks
  every cast, cantrips too (`untrainedArmorCastBlocker` in `trySpendSpellCast`/`spellCastBlocker`/ritual/exploration);
  a Shield gives no AC (`calcACBreakdown`). Attacks pass the ability they roll with (`weaponToHit().ability`, the
  opportunity-attack reactor, the AI scorer, chat stunts), so a Pact of the Blade Cha or Shillelagh swing isn't penalised.
- A spell is cast with its **source class's** ability (`spellcastingAbilityFor`, via `spellSources`).
  Feat/species spells fall back to the first class (the chosen ability isn't recorded).
- Hit Dice: one pool, one die per class level, spent biggest first (`hitDicePool`).
- Weapon Mastery: built 2026-10-23, one pick pool in `featureChoices["Weapon Mastery"]` across classes; cuts in the
  Laterbase.
- Not built: tool/instrument proficiencies, languages (Thieves' Cant,
  Druidic are description-only — no language system).

### Every VDM reply follows the lighting system — confirmed design, 2026-11-06

`LIGHTING` (`packages/api/src/clearProse.ts`) is the response format for every line players read in the adventure log,
recap or epilogue: spotlight (the focal point), fill (context at a glance), edge (depth through a concrete detail or
manner), practical (something to pick at). A reply turns on only the lights it needs, so a bare "Yes." from an NPC is
the spotlight alone. That's intended contrast, not a lazy or broken reply. It's in both narrators' fixed rules, the
recaps, the epilogue, room entry, the room after a fight, and the boss telegraph, landing and finale beats.
DM-only text (the split-group summary, judges, classifiers) doesn't use it. `prompts.selfcheck.ts` asserts the full list;
`experiments/lighting/probe.ts` checks it on the local model.

### Quest plans: how a quest works — confirmed design, 2026-11-06

A quest the party takes (`QUEST_ADD`, `MISSIVE_TAKE`, an undiscovered quest opening) is planned in the background by
the Planning VDM (`packages/api/src/quests/plan.ts`). The plan is a five-room dungeon at world scale, written truth first:
- **The engine decides the shape:** the size (small, medium or large), whether there's a twist (about half of medium
  and large quests), and which nearby sites the climax could be at.
- **Four small model calls fill it, each checked by the engine with retries:**
  - the truth (including any twist, so nothing later contradicts it);
  - the hook and leads;
  - the setback (clue and hard choice);
  - the resolution.

The plan lives in `quest-plans/<id>.json`, which is DM-only and never sent to the client.

The narrator sees only the current stage (`quests/progress.ts` `planBlock`):
- **investigation:** the leads, and how to reveal a place with `RUMOR`;
- **climax:** once the site is revealed, the way in with `DUNGEON_GEN`;
- **resolution:** after the dungeon.

`DUNGEON_GEN` at the site carries the quest in as the main thread (`linkedQuestFor`). When the dungeon ends, the
quest becomes its next step instead of closing (`onDungeonEnded`), and a chain stops at 3 dungeons. `QUEST_REWARD` is
capped at what the giver can pay. The sign-off pays XP once (⅛, ¼ or ½ of the level gap, per hero), writes the giver's
and the town's memory, and leaves a follow-up hook. It never creates a nemesis (a villain who escapes is a follow-up
quest; Max, 2026-12-14): see "Nemesis gate". Things that are intended, not bugs:
- a quest that stays open after its dungeon;
- a small quest with no leads;
- a villain who isn't the giver when no twist was rolled.

Quality bar: `packages/api/experiments/quest-plan/benchmarks.md`. Tests: `src/quests/plan.selfcheck.ts`,
`src/quests/plan.integration.selfcheck.ts`. The local probe is `experiments/quest-plan/probe.ts`.

### Combat system — reviewed, no open issues

Full pass done on turn order, damage application, death saves, nemesis binding. Confirmed
solid. Don't re-review from scratch; only look here if a specific new symptom shows up.

### Shaped rooms keep their notches, and another room may sit in one — confirmed design, 2026-10-30

`buildingLayout.ts` picks each destination room's outline (an L, T, Z, C, P or +, any orientation; not hallways,
stairwells or rooms under 5 cells) before placing it, and places it wherever the plan interlocks best — tucked into a
placed room's notch, against more rooms it opens onto, turning rather than running on in a line, compact (Max,
2026-10-30: never a hub with spokes or a row of boxes). `DungeonRoom` x/y/width/height stays the bounding box and
`notches` (+ `shape`) holds the cuts, so **another room's floor can lie inside a room's box**: every "is this cell in
that room" must be shared `rooms.ts` `inRoom` / `findRoomAt` / `roomCells`, never the box (all box checks across api,
shared and client were moved over in one pass). A shape holds only if its centre stays floor, its notches are 2×2 or
more and no run of floor is 1 cell wide (`outlineOf`). Doors go through the longest straight run of wall between two
rooms that open onto each other. The room-entry model hears the shape through `roomLayout` (`narrateEvents.ts`) — from
`shape`, or read off the corners for a room laid out before shapes were recorded.

### Missing textures / token art on a campaign is usually config, not a missing feature

`storageConfig.ts` — the default config ships with no image workflow, so tilesets and bestiary
portraits are off until one ticks them. A campaign with no `tilesetSlug` (`dungeon.json`) and no
portrait file behind an enemy's `portraitSrc` is very likely just running with these
flags off (or no image API key), not evidence the tileset/portrait pipeline
(`dungeon/tilesets.ts`, `dungeon/creaturePortraits.ts`) is unbuilt. Check the image workflows
(AI Workflows → Image; `imageFeatureOn` in `providers/index.ts`) before diagnosing further. Player character portraits/tokens (`party/<id>/portrait.jpg`,
`token.png`) are generated through a separate path and typically do exist even when the
above are off.

### Location entities can fork instead of getting renamed

Observed in `vesper-hollow`: party's back door opened onto an unnamed lane (auto-created as
`entities/location/the-lane-behind-the-sooted-swan.md`, generic scene-only stub). A session
later the lane's real name (Widdershins Lane) was learned in play, and a **second**,
fuller entity (`entities/location/widdershins-lane.md`) was created for the same physical
place instead of the stub being renamed/merged — and `manifest.json`'s `currentLocation`
was never repointed, so it still points at the abandoned stub. Net effect: the richer,
narratively-load-bearing entity is orphaned and anything keying off `currentLocation` sees
the sparse one instead. Worth a real fix (rename-in-place or merge-on-name-reveal in the
session processor) rather than a one-off note — flagged here so it's not re-discovered from
scratch next time.

**Partly fixed (2026-09-30):** every location write now goes through `storage.ts`
`resolveLocationSlug` — case, a leading "the", and anything after a comma are ignored, so "The
Sooted Swan, Spindle Row" lands in `sooted-swan`. The DM also gets a "Known places" name list.
A genuinely new name for a known place (Widdershins Lane for the unnamed lane) still forks —
that needs merge-on-reveal. Existing forks (vesper-hollow's three Swans) were not merged.

### World hex map — how it works (2026-09-30)

Campaign-type games only, created after this date (`map.json` in the campaign dir; older ones
have none and show no map). From 2026-11-01 the map sits on continents — see "Continents and voyages". Shared maths in `shared/src/worldMap.ts`, server in `api/src/worldMap.ts`
+ `socketHandlers/worldMap.ts`, client in `client/src/worldMap/`.
- **Terrain is never stored** — derived from the seed, the placed locations' terrain/water hints,
  and the stored road hexes, so server and client compute the same map. Regions don't shape terrain,
  and nor do places added in play (`addedInPlay`: event sites, RUMOR, SCENE_BUILD) — as anchors they
  redrew country already seen (crown-faith: one event camp drained 23 hexes of lake).
- **Placement data lives in `map.json`, not the location .md** — session-end `resolveEntity`
  rewrites the .md whole and would drop it.
- **Visibility, intentional:** players see places that are `known` (famous), or lit — by standing
  on/next to them, or a `[[RUMOR:...]]`. Lit never un-lights. Terrain is always visible; hidden
  places are never sent to the browser (only an anonymous terrain anchor). The whole party shares
  one map even while split.
- **Travel:** hours per hex entered are fixed (road 1, plains/hills/beach 2, desert 3, forest/bog 4, mountain 8),
  a place's hex costs 1 too when a road runs through it (the GM draws those; generated roads stop beside their towns),
  snow is difficult terrain that doesn't stack — doubles a hex's hours up to 4 (`terrainHours`: snowy road 2,
  plains/hills/beach 4, forest/bog/mountain unchanged);
  water is impassable. Map travel advances the shared clock and the Virtual DM posts a fixed line
  ("The party travelled …") — no LLM call. The DM is told that time is already on the clock.
  Those lines carry `mapNote` and reach the DM as `[Map]:` system lines, never as its own turns —
  as assistant turns they were dropped off the log's end, so an event's DM turn answered the
  player's line from before the trip. Out in open country the DM gets the map position as ground
  truth and no cold-start index (that invited it to "place the players" back in town).
  `[[TRAVEL:Place]]` is for narration-driven moves and touches neither the clock nor March.
- **Stops on discovery, intentional:** a trip halts on the first hex (short of the destination)
  that lights a new place. The clock and March count only the walked hours; the rest of the route
  is sent back as the group's preview so Travel continues it.
- **March / forced march:** each group's hours travelled or searched since a long rest
  (`marchHours`). 8 are safe; each hour from the 9th, every member separately has a 50% chance of
  a level of Exhaustion (a house rule on the 2024 Forced March); 14 is a hard cap. Any long rest
  resets every group.
- **Search:** searching your own hex costs that hex's crossing hours (and March) and reveals
  places of a `SEARCH_PLACES` type on it — those are never seen in passing, only by searching or a
  rumor. Places with no `type` are seen in passing.
- **Travel events** (`api/src/travelEvents.ts`): every hex entered or searched rolls — chance
  `1 − (7/8)^hours`, halved on roads (about one per 8 hours), none within 4 hours of travel after the
  last (`hoursSinceEvent`). A hit stops the trip on that hex like a discovery. 40% hostile / 60%
  peaceful. **Every event is anchored, intentional:** an unlit wilderness site within 3 hexes, the
  Nemesis (a quarter of hostile ones), or else a new hidden site placed for it — never a quest or
  a place inside a settlement (`inSettlement`: the Sooted Swan is one hex off the plain but in the
  city). Anchors are used once (`usedAnchors`). Hostile: best Passive Perception vs the stealth DC
  spots the signs; else the best Perception and best Survival roll silently; else ambush (players
  roll Initiative with Disadvantage, "Surprised"). Spotted signs don't start a fight — the DM
  narrates the clues credited to who noticed them and lets the players choose. The DM gets the
  event as a DM-eyes-only brief (`eventBrief`) and fills the blanks (who, names, the motive's
  specifics, a hook). It **infers** acceptance from the Adventure Log and emits `QUEST_ADD`; a new
  quest while an event is live takes its site as `relatedLocation` and lights it
  (`takeEventHook`). Leaving on the next trip drops the event. Dev Tools "Force travel events"
  (development only) makes every hex have one. Stubbed (`LLM_STUB`) runs never roll one by chance.
- **Exhaustion (2024) is a number on the character**, not a condition: `Character.exhaustion`,
  applied by `exhaustionLine` at every player d20 test (attacks fold it into `toHitLines` before
  `attackBonus` is summed, or `reconcile` cancels it) and `speedFt` for speed.
- **Split groups:** each track has its own hex; you can only switch to a track on your hex.

### Continents and voyages — how it works (2026-11-01)

Campaigns generated from this date have a `world` on `map.json`; older ones keep the unbounded map.
Landmass in `shared/src/landmass.ts`, voyage rules in `shared/src/voyage.ts`, server in `api/src/voyage.ts` +
`continentGen.ts` + `socketHandlers/voyage.ts`, client `client/src/worldMap/WorldOverview.tsx` + `VoyageDock.tsx`.
- **One hex plane, intentional.** Every continent and island sits on the same hex grid with ocean between;
  the World view is a zoomed-out sample of the same land. Other continents' places are ordinary `locations` in
  the one `map.json`; which continent a place is on is read off its hex (`continentAt`), never stored.
- **Land is derived, never stored** — from the seed alone (`landmassOf`): 4–7 continents (multi-lobe
  ellipses, domain-warped, coast noise) and 25–45 islands. The starting continent is centred on hex 0,0 (the
  starting town) at about the old map's size. Terrain comes from the elevation heat map: distance from the
  coast, mountain ranges along 1–3 ridge spines per continent, foothills either side, moisture for forest/bog.
  Ocean is water — impassable on foot, so a continent's coast is the hex map's edge. Islands are scenery.
- **Beaches, intentional only where natural:** a sea-coast hex of plains or forest is `beach` (derived in
  `createTerrain`, like road — never a model choice), except where a slow noise leaves about a third of that
  coast grassy or wooded. Hill/mountain coasts stay (cliffs), bog coasts stay (marsh), lake shores get none.
  Ports and other places keep their own terrain on their hex. Travel events on a beach use their own table.
- **Climate on continent maps (landmass.ts):** each world has a seeded equator; every hex has a year-round
  `heat` (latitude, cooled by height) and `inland` (hexes from the coast). Below SNOW_HEAT a land hex is snowy —
  snow is a flag on the terrain (`TerrainAt.snowy`, `isSnowy`), not a terrain: snowy plains, forest, mountains
  each get their own fill per tone (`terrainPalettes.ts` `snowy`) and snowy marks, difficult-terrain hours, the snow travel-event
  table, the snow town palette, and "snowy …" in the DM's ground line. A place pinned to lower ground than its hex
  (a town on a mountain hex) uses the valley's warmth (`lowHeat`), so the start town is never snowed in; hot, dry and DESERT_INLAND+ from the sea is `desert`, so only big landmasses grow
  one. The start continent sits in the temperate band, north or south of the equator. The sky's temperature is
  shifted by the heat where the party stands (`skyAt(..., heat)`, `heatAt`, server `partyHeat` — the first
  group's hex). Rain and fog chances don't change with climate yet (see the Laterbase climate entry).
- **Rivers on continent maps (shared rivers.ts):** derived from the landmass, never stored. They run along hex
  edges, corner to corner (a corner = the three hexes meeting there). Priority flood from the coast gives every
  inland corner one corner downhill, so rivers only merge, never split, and all reach the sea. Rain (moisture,
  next to none in hot desert) gathers downstream; a system shows only if RIVER_FLOW reaches its mouth (3–6 mouths
  on a start continent), with its streams. Sizes 1–3 by flow. Crossing is bridge-only (`TerrainAt.crosses`): a
  road on one side and a road or place on the other — so old saves' roads bridge wherever they cross. New roads
  plan crossings at BRIDGE_HOURS extra. Background lakes never touch a river (a lake could otherwise join two
  systems and cut the land). Every place stays reachable on foot (voyage.integration checks it). The DM's
  location line says which sides have a river and whether it's bridged. No rivers on old maps without continents.
  A place generated with `water: "river"` takes the nearest riverside hex within RIVER_REACH (12) of its hint, else
  the hint; no lake is carved for it, and its town map draws no water yet.
- **Hex map relief is drawing only** (`client/src/worldMap/terrainArt.ts`): hill shading from the landmass
  elevation lit from the north-west, a little deliberate per-hex colour drift, lighter shallows and a dark
  coastline, and terrain marks (peaks, snow on the highest, humps, trees, reeds) from hex radius 11px up. It
  never changes terrain or travel. Maps without a landmass guess elevation from terrain. Colours follow the
  campaign's tone (`terrainPalettes.ts`: standard, grim, horror, whimsical; standard when no genre). Dawn,
  dusk and night tint the map from the in-world clock (`drawTimeOfDay`). Dev Tools (Shift+D) previews tone,
  hour, weather and temperature locally (`DevView` in DevModal.tsx) — the server's clock and sky never move.
  Preview without a browser: `experiments/world-gen/hex-art.ts` (TONE=…, HOUR=…).
- **Regions fill the real shape:** the continent is cut into cells (`continentCells`, sized to the region
  count; coast/inland and ground per cell); the engine picks the cells (`pickCells`) and the frame prompt writes
  one region per listed cell, in order. Every place is claimed on its continent's land; coast places and
  ports on the shore; a continent with no port gets one (the settlement nearest the shore). Capitals and
  cities have `airport`.
- **Continent names and hooks** are their own small call after the world seed (`buildContinentsPrompt`); a
  failure gives stand-in names rather than failing pass 1.
- **Voyages:** from a port (ship, 48 mi/day, 1 sp/mile) or an airship city (192 mi/day, 1 gp/mile), whole
  party only (refused while split), a party vote (`kind: 'voyage'`), every living member pays. Quiet days pass in
  one go; each day is a day on the clock and a Long Rest for everyone (eats a ration). 25% a day an event
  (40% hostile) pauses the voyage; the DM gets it as an EYES-ONLY brief in place of the map position and plays it
  as a narrated scene — no COMBAT_INIT aboard. "Continue voyage" sails on. Arrival puts the party in the far
  shore's nearest port (ship) or airship city, in town.
- **A continent is generated the first time the party sails for it** (`continentGen.ts`), on the same pass code
  as the first continent, over `worldgen-<id>.json` and its own step journal (`genjournal-<id>`, so roll-backs
  never cross): frame → every region laid out → map → landing town worked out and stocked → `ready`, then
  region/settlement lore, every other town, sites. A voyage that arrives first waits offshore (`landing`) and
  puts in on `ready` (or when a player next connects). World lore/state aren't redone per continent.
- **Rations:** every Long Rest eats a day's rations (inventory item named "Rations…"). None: no Exhaustion
  comes off and one goes on; the sixth level kills (same death/wipe path as a forced march). Rations show only on the
  character sheet — no map UI counts or sells them (Max 2026-11-01); town moves take minutes, no rest.

### Town maps — how it works (2026-09-30)

While a group is **in a town** (`map.json` `towns[track]`), its players see that town's map instead
of the hex map. Layout in `api/src/townMap.ts` (pure, seeded), glue + per-track `town:state` in
`socketHandlers/worldMap.ts` (`townStateFor`, sent with every `broadcastWorldMap`), client in
`client/src/townMap/`. Pan/zoom is shared with the world map (`worldMap/useMapCamera.ts`).
- **In town is explicit, not "on the town's hex".** Set on arriving at a settlement (map travel or
  `TRAVEL` to it or anything inside it), and for the starting town at generation; cleared by
  `[[LEAVE:Town]]` (group stands just outside, hex map back) or by travelling off. A track with no
  hex of its own falls back to the first track's town, same as `trackHex` (`trackTown`, shared).
- **Hex travel and search are refused in town, intentional** — the Adventure Log moves the party
  (Max). No "leave town" button either. A town whose places aren't generated yet shows the hex map
  with Travel disabled.
- **View only, intentional** (Max, for now): no clicking places to move. The pin follows the
  group's scene (`currentLocation`, walked up to the town's direct child — a room in an inn pins the inn).
- **Layout = tube map.** Hubs are the settlement's direct children on the world map. Kind (`**Kind:**`
  in the place's file) picks a ring: seat of power / temple / market central, docks on the shore,
  barracks / stables out at the edge. Stops are pushed apart, then joined by their relative
  neighbourhood graph — planar by construction, so streets never cross. Lanes and buildings fill in.
  Tier (`**Tier:**` on the settlement) sets size (~140 / ~310 / ~570 buildings) and walls (cities
  and capitals; they stop at the shore and break around a named place in their way). Gates face the
  world-map roads leaving the town's hex.
- **Saved whole on first view** (`town-maps/<slug>.json`), never re-laid-out — changing the
  generator doesn't touch existing towns. Deliberately far more buildings than places: a place
  added in play (SCENE_BUILD) moves into the empty building nearest the group's current place;
  only a full town grows a new building. Nothing else ever moves. Exception (2026-11-18): a place whose name contains
  another of the town's place names ("the cot behind the Mill") goes beside that one instead (`namedNeighbour`). Missive
  addresses are told to take names of their own. SCENE_BUILD walks the group's tokens to the place's door, as TRAVEL does.
- **Points of interest aren't houses (2026-11-27, new campaigns only):** a place whose map entry has `poi` (a well,
  a bell on a post — `pointOfInterest.ts`, decided when the place is made) gets a 2.4 m spot at a street's edge near a
  junction (`claimSpot`), drawn as a marker (`poiMarker.ts`), never a roof. Saved towns keep what they have — a
  world-gen one in an older campaign (veyr-c3's Split Bell) still has its house, intentional (Max). A point of
  interest still gets a house number at naming; the hover shows its street only. Unknown, it draws nothing at all.
  **A RUMOR heard in town makes it (Max):** a new place the party is told of while in a town gets one call
  (`rumoredInTown`) — in this town, and whether it's a POI. In it: a place of the town, lit, not visited, given its spot (or
  house) near the group on the next broadcast. Elsewhere, or a failed call: out on the world map along the hint, as
  before. Before this, every new RUMOR place went out on the world map, even one down the lane.
  **Intentional (Max, 2026-11-27):** a town's points of interest come only from rumors, plus a quest plan's in-town
  lead that is one (placed hidden: `concealed`) — world gen seeds them on the world map only (`seedPois`). World-map
  POIs are free-form landmarks with no marker kinds — one standard marker for all, intentional (Max): their range is
  too wide for a fixed icon set. Walking within
  3 grid hexes of a hidden one finds it (`passedPois`). A POI's marker stays the same once explored. Its hook and
  reward are written once (`poiContent.ts`): the chat comes first in the call's input — on 20b, last, it was ignored
  (`experiments/poi/content.ts`). The reward counts as given on the first matching payout tag while the group is at
  or beside it: any coin for a coin reward, the item by name, the clue's place by name.
- **Event figures — people in the street, never markers (Max, 2026-11-27):** the events call (`storyEvents/write.ts`)
  says who of the quest's people (giver, witnesses, informants, the one behind it) stands outside a town place while a
  window goes on (`"outside"`). That's a `figures:add` on the start event and a `figures:remove` on the end, carried into
  a daily window's next pair; the engine keeps them on `WorldMapState.figures`. The town map draws each as an NPC token
  by the place's door (`eventFigures.ts`), like a player's with a plain ring: their face, "Someone" until met. Indoors is
  theatre of the mind (nobody outside). No quest or event markers anywhere — only people the party could see. Not for
  DM `EVENT_ADD` notes or events planned before this.
- **Unlit places are just buildings** — their names never reach the browser (`playerTownMap`).
- **Streets have names and houses have numbers (2026-11-20).** `townAddresses.ts` `nameTown`: the main-street
  polylines running straightest through each junction are chained into one named street (`TownMap.ways`, `major`);
  every lane is a way of its own. Names roll from three tables (`townStreetNames.ts`: first word + second word +
  suffix — major suffixes for streets, minor for lanes), seeded by the town, unique per town. Every building gets
  `way` + `no`, counted from the street's end nearer the centre (a lane: from where it leaves its street). Named at
  layout; a town saved before then is named once on its next load (`townStateFor`), and a place already named for a
  street ("Dry Street") gives that name to the street its building is on. Never renamed after. A place whose name
  carries a street ("Weirside Cot, Mill Lane") is claimed on that street (`claimBuilding`'s `way`).
- **Players see every street name, intentional (Max):** streets are public, like terrain. Zoomed out only main streets
  are lettered, lanes from closer in (`client/src/townMap/streetLabels.ts`); a place's label always wins the spot.
  Hovering a name glows it gold and names it at the foot of the screen (a building shows its name if known, and its
  address); clicking one opens its panel (`StreetInfo.tsx`: house count, known places by number, streets it meets).
- **The DM gets the streets as ground truth** (`townStreets.ts`, "### Streets of X" in the live entity block): every
  main street, the 30 lanes nearest the group, where the group is, and the address of every place the party knows.
- **Directions are the game's, never the narrator's** (`townDirections.ts`). The town classifier's `directions` verb
  (`DIRECTIONS_RULES`, offered in a town in or out of a talk) resolves who or what was asked for — a place of the town
  (hidden ones too: locals know them), a person's home through their **Found at**, or a street — with near-miss
  names allowed on longer words with the same first letter ("Emmet" for "Ennet"; never "hill" for "mill"). It routes
  over the street graph (fewest turns, left/right from the geometry, corners named by known places) to "the Nth house
  on the left — number N Street", lights a hidden place itself, and hands the DM the route to voice. A kind of place
  ("any inns?") shows the rolled doors instead; a name the game doesn't know is "never heard of it".
- **Travel by name, with an out-of-character guard (Max 2026-11-20):** travel `into` a named place or person's home
  goes there when the party knows it (`travelTarget`). One they know the name of but not where it is, or a name the
  game never gave them, gets an out-of-character reply from the game — "(Out of character: where are you trying to
  go? I haven't mentioned a …)" — and no DM call (`ActionOutcome.ooc`, session.ts) and no house rolled for it.
- Parchment look only for now; tone-driven styling is planned next (Max).
- **The town's hex shows through (2026-11-01).** Palette by the hex's terrain + snow (`palette.ts`); land marks round
  the town by terrain (`townMarks.ts`: tree clumps, humps, outcrops, pools/reeds, fields/tufts, dunes/scrub; snow =
  pines + drifts + snowy roofs), thick outside, sparse between outer houses, client-only and seeded — so existing
  towns get them too. The **real** world river on the hex's edges (`townRivers`, not the `water` hint) becomes a
  water band 0.8 R out on those sides at layout (`riverPolygons`), so only towns laid out since get one. Bridges are
  drawn wherever a street or road out crosses water. Preview without a browser: `experiments/world-gen/town-art.ts`.

### Establishments — how it works (2026-10-20)

The ordinary buildings of a town (inns, smithies, temples, homes…) are rolled on dice tables on the spot, no model call.
`api/src/establishments/`: `roll.ts` (seeded XdY tables), `tables/` (shared tables + RAW prices in `shared.ts`, one file
per category), `index.ts` (roll, render, vibe), `place.ts` (campaign glue). Runnable checks: `index.selfcheck.ts`,
`place.integration.selfcheck.ts` (LLM_STUB=1).
- **Town only, in the two-pass classifier:** `explore` ("what's on this street?") rolls unvisited doors near the group's
  place up to three (the same three until one is visited). Going into a building is plain `travel` — one verb for
  going anywhere, since a separate `enter` split the model between two: `to` a listed place's id as everywhere, or
  `into` ("the corner house", "a bakery") for any other. `into` resolves a place by its own name first, else an
  unvisited door of the named type, else rolls a new one (type from `typeOf`, longest keyword match; random weighted
  type for "that building"), then travels in. A question ("what shops are there?") stays the classifier's "ask" —
  gpt-oss-20b wouldn't move it off whatever the rules said — so any question in town sends the same rolled doors along
  with the DM's note (`frontageNote`), and the answer names only those. `experiments/town-explore/run.ts` measures the
  routing by where the party ends up (957/1,050 at 30 runs a line on 2026-10-20; `TOWN=cr,mh` on `multi-command/jev.ts` reruns the real Morhollow lines with it on). `explore`, `into` and their rules (`TOWN_RULES`) reach
  the classifier only in a town and outside a talk — every other scene's classifier prompt is unchanged. The dungeon's
  `leave` is offered there too: walking out of the town itself (the game's `[[LEAVE]]`, refused while the starting town
  is sealed). Before it a town scene had no way out for the classifier — no exits are listed in a town — so "heading to
  the peat banks" could land in a listed place. Stepping out of a building is never leave (travel, or the DM's).
- **Guarded by the player's words, not the model's** (`fromClassifier` with `said`, actionClassifier.ts): travel to a
  listed place needs the line to name it (a word of its name, or its kind — `namesPlace`); travel `into` needs their own
  words and a building (`pointsAtBuilding`), or a listed place they named; `leave` in town needs nothing that reads as
  leaving a building (`leavesTown`). A miss is the DM's turn, which moves the party with its own tags. Without it
  gpt-oss-20b moved the party somewhere nobody named 22 times in 1,050 town runs (the Rusty Flagon from "the east road",
  the Waystation from "the peat banks"); with it 0, and 0 town exits from "I leave the tavern" (2026-10-20). Each is a
  real place: profile written once, map entry under the town with
  `near` (the place it was found from — a point-crawl edge for later) — `claimBuilding` gives it a building.
- **XdY everywhere, never 1dX:** the commonest result sits in the middle of the range. Ordinal tables (lifestyle,
  condition, security, vibe) run low → high so a bonus slides along them.
- **Lifestyle** 2d6 + town tier (city +1, capital +2), Squalid → Aristocratic, clamped per type (a flophouse is never
  Wealthy). Prices: `{inn}`/`{meal}` are RAW per tier (2024 SRD Food, Drink, and Lodging); `{5 sp}` scales by Max's
  lifestyle mod (Squalid −50% … Aristocratic +100%); a plain price (an SRD item's RAW price, a reward) never scales.
- **Unnamed until the DM names it:** it starts as "Bakery off Market Square" (`unnamed`); the DM's
  `[[PLACE_NAME:…]]` names the group's current place once, the stand-in kept as an alias. Intentional (Max): names are
  the Playing VDM's.
- **Vibe isn't stored:** rolled per place + day + band of the day (six ~4h bands), `busy` offsets per type, the
  `CLOSED` table outside `hours`. Leave and walk straight back in = same vibe. Any place whose **Kind** maps to a type
  gets one — world-gen inns and temples too. It's a "The mood inside" line in the DM's live state.
- Trading places have a shop (see "Shops — how it works" below). `Shop` (`shared/types/shop.ts`) is the creation shop's.

### Shops — how it works (2026-11-04)

Max's design; rules shared (`shared/types/shopGoods.ts`, `shopValue.ts`), server `api/src/shops/`, overlay
`client/src/shop/ShopOverlay.tsx`.
- **Opening:** the classifier's `shop` command, offered whenever the group stands in a place that trades, talking or
  not (`SHOP_RULES`, `scene.shop`) — the DM rarely opens a conversation with a nameless shopkeeper (test-campaign
  2026-11-04: none of three shops did); the keeper is the one talked with, else "the shopkeeper". A question about
  goods or prices is `shop`, never "ask"; browsing is never a roll (`experiments/shop-intent`: 54/55, 1/40 false on
  gpt-oss-20b). The DM only plays the shopkeeper; it's told not to list stock.
- **Finding one:** setting off to look for a kind of place ("I look for a blacksmith") is travel `into` that kind
  (TOWN_RULES), so the game rolls a real smithy — before, the DM made one up and the next door in was whatever was rolled.
- **Trades:** a place's Kind, or for smithy / armourer / bowyer its `**Trades:**` line (any mix, its own Kind always,
  each other 1 in 4, rolled on its own seed so old rolls keep every other fact). Old equipment places trade their Kind.
  A shop buys only what its trades sell (`buysItem`). Materials per trade: `MATERIAL_TRADES`; level-1 only, as
  `SPELL_MATERIALS` is.
- **Prices:** RAW cost + Rank at 2024 DMG rarity (+1 400, +2 4,000, +3 40,000 gp; body armor one rarity up, +3 at
  200,000) + each rune or ward set in it at its own worth (a built-in one 400 gp, 2026-11-09), times the place's
  lifestyle `PRICE_MOD` (lifestyle is rolled with the town-tier bonus). Shops buy at 50%; a pack item (20 arrows) by
  the piece, rounded down. All money server-side is cp.
- **Stock and purse** (`shops.json` per campaign, keyed by place slug, written one at a time through
  `campaignWriteQueue`): stock rolled per week (dear things rarer, bigger towns more), what's sold in stays on the
  shelf (runes, legend and all), a new spell's material is added the next time anyone opens it. Purse refills daily
  by lifestyle × tier; haggling resets daily. Shop state is play — not mirrored into a saved adventure.
- **Trade:** a proposal — items + coin each way. Goes through when the shopkeeper doesn't lose on it, or when it's
  exactly their counter-offer. The overlay's Trade button settles the difference in coin. Bought weapons, armour,
  focuses and wands are each their own item (fresh id); everything else stacks. Only top-level, unequipped,
  non-container items can be sold.
- **Haggle:** gap over 30% of their side = refused; otherwise a CHA (Persuasion / Deception / Intimidation) check vs
  `10 + gap% × 50`, ±2 by the keeper's saved temperament (0.5/0.5 when none was ever read — no model call), −1 per 10
  points of their feelings for the speaker over neutral 50 (+1 per 10 under, ±5 at most — recruit's curve), +2 per
  retry today. Success trades; failure by F leaves a counter: `gap × min(1, F/10)` more coin. Failed Intimidation
  locks haggling with them for the day. The roll runs between two shop writes, so a reaction prompt never holds the shop.
- **Closing:** any scene move (`updateScene`) shuts the overlay for whoever's group left the shop.
- **Traders outside a shop (2026-11-26):** an NPC can sell from their own pack. Mid-talk where the place isn't a shop,
  the classifier gets `shop` alone (`TALK_SHOP_RULES`, no `commission`). On it, whether the one talked with trades is
  decided once — the first time anyone asks — by one classifier call over their profile, background and Observed notes
  (`shops/npcTrade.ts`, `experiments/npc-trade`), kept in their `meta.json` (`trades`, `[]` for none; `lifestyle` rolled
  2d6 + town tier like a shop's). None: the DM narrates them declining. Their pack is keyed `npc:<slug>` in `shops.json`,
  so it goes where they go: a seeded handful of their trade's lines a week (`shelfLines`, 6), at most 2 of each, a
  quarter of the purse, nothing made to order. It closes when the group walks off. A trader with saved trades standing
  in a shop adds their trades to it, on the shop's stock and purse — the shop wins; no call is made in a shop.

### Player trades — how it works (2026-11-07)

Max's design: a direct swap between two party members, no chat or classifier (the adventure log's `give` still works).
- **Opening:** an inventory item's Trade button (InventoryTab), the palette's Trade, Space T (the calendar moved to
  Space D), or a party member's sidebar in the Party view (straight to the trade, no picker), all only while someone else in your group (same party track) is online, a session runs and no fight is on.
  The picker lists those members; picking one opens the trade on both screens — with one of that item on the table
  when opened from an item, empty otherwise (`api/src/trades.ts`, `client/src/trade/`).
- **What can go on the table:** anything carried that isn't equipped or a container, stowed items included
  (`tradableItems`, shared — flattened; one id held loose and in a pack counts as one stack, taken loose first). Any
  count of a stack, and coin coin for coin. Shops still take only top-level items (`looseItems`).
- **Asking:** under the other's side you can ask for their items (Request item dropdown) and coin (`trade:request`).
  A request is only shown to them, tagged Requested, with an Add that puts it on their own side. Whatever their table
  covers leaves the request (`unmet`: all asked, or all held if fewer; coin by kind). A request never changes the
  table or the accepts. Each side carries what it could put down and its purse (`carried`, `purse`, re-read on every
  offer), so asks are capped at what they hold.
- **Accept is 100%:** both must accept the table as it stands. Any change to either side clears both accepts. Decline
  from either side cancels it for both, and so does either one disconnecting.
- **On the second accept**, everything is checked again (online, same group, no fight, still held). The moved item
  keeps its own object (name, runes, `keyFor`), and a stack the receiver already carries under the same id merges.
  Two character writes, not one transaction (`ponytail:` note in trades.ts).
- **NPC allies:** a recruited ally (not a summon — it would take the items with it) is a trade partner for anyone in
  its owner's group: in the picker, the Party view sidebar, and it keeps the Trade button/menu/Space T on. `useAllies`
  (`client/src/allies.tsx`) reads `/allies` (with each one's `owner`) on joining, and again on `party:allies:changed` — sent by
  `savePartyAllies`, the one writer of the roster — which also toasts who joined (teal) and who left (slate). Its side is its own inventory (`inventory.json`, made on the
  first trade). It offers nothing; on your accept it puts down everything you asked of it and accepts, so it gives
  whatever you ask and takes whatever you give.
- **Feedback:** one private System line (`inventoryNote`) to the two of them, done or cancelled. Nobody else sees it,
  and nothing is narrated. The DM's history reads it as `[Inventory]`, so the DM knows who holds what.

### Spell scrolls — how it works (2026-11-07)

Max's design. The rules are shared (`shared/rules/spellScrolls.ts`), the server side is `api/combat/runtime/scrolls.ts`, and the
Read and Learn buttons are in the inventory (`client/characterSheet/InventoryTab.tsx`).
- **A scroll names its spell and nothing else** (`Item.scrollSpell`). Loot named "Scroll of X", "Spell Scroll (X)",
  "Spell Scroll of X" or "X Scroll", where X is a spell in the catalogue, is turned into a scroll on pickup (`stampScroll`
  in `inventory_add`, beside `stampWeaponKind`). Its price is the 2024 DMG rarity price, halved as for any consumable. A scroll
  that never got stamped still works, because its spell is read off its name.
- **Reading one is the ordinary cast.** `readScroll` checks four things: the scroll is carried, the spell is on the reader's
  class list (or the house rule `anyoneReadsScrolls` is on, or the reader is a Rogue of level 13+), the Arcana check when the
  spell is above every slot the reader has (DC 10 + level, failing it crumbles the scroll), and that the spell isn't a
  reaction spell. Then it runs the normal cast with the scroll standing in for the slot. `trySpendSpellCast` takes the scroll,
  cantrips included, with no Material components. `spellSaveDc` and the spell attack's to-hit use the scroll's DC and attack
  bonus (`SCROLL_TIERS`). A cast refused before it's paid for (out of range, no action left) keeps the scroll.
- **The three ways in:**
  - **Inventory Read:** in a fight, or for a spell that works out of a fight, it's the Spells tab's cast with `scrollId`.
    Otherwise it posts "I read the …" in chat for the DM.
  - **Chat and the DM:** the classifier's `use` and the DM's `ITEM_USED` both reach `resolvePlayerItemUse`, which sends a
    scroll to `resolveSpellCast(…, scrollId)`. Before this, using a scroll only threw it away, and the DM's cast of its spell
    spent the reader's own slot.
- **Learn (Wizards).** Copying a scroll into the spellbook needs the Wizard to be able to prepare that level, the spell to
  be a Wizard spell of level 1 or higher, Calligrapher's Supplies carried, 50 gp per spell level, and no fight going on. Each
  refusal says what's missing. Starting it pays the gold and uses up the scroll straight away, and adds a study project
  (`Character.projects`) that needs 2 hours per spell level.
- **Study projects** fill on rests. The RestModal has a study row with an hours picker and a progress bar. It defaults to
  every hour the rest allows, so a copy carries on rest after rest without asking. The cap is 1 hour on a Short Rest and 2 on
  a Long Rest (the 2024 rules' light activity). The `restHooks.ts` hook writes the spell into the spellbook when the project
  finishes. Crafting is meant to reuse projects.
- **Shops:** a Mystic stocks a few scrolls a week and buys them back. A town's Mystic has nothing above level 3, a city's
  nothing above level 5. Booksellers sell Calligrapher's Supplies.

### Crafting, downtime and commissions — how it works (2026-11-07)

Max's design, pass 1 (magic items built from parts come in pass 2, creating spells in pass 3). The rules are shared
(`shared/rules/crafting.ts`, with tools as items in `shared/types/toolCatalog.ts`). The server side is
`api/socketHandlers/crafting.ts`, `api/downtime.ts` and `api/shops/trade.ts` (commission/collect). The client side is
`client/crafting/`, `client/DowntimeOverlay.tsx`, and the shop overlay's tabs.
- **Recipes** come from the existing catalogues (weapons, armour, torch, tools, Potion of Healing, ammunition, Healer's Kit,
  Lockpick, Trap Disarm Kit, rations):
  - **Supplies** cost half the item's price.
  - **Hours** are price ÷ 10 days × 8 hours, at least 1. A Longsword is 12 hours; Plate is 1,200.
  - **Tool:** each recipe names the 2024 tool that makes it.
  - **Shop:** each recipe names where its supplies are sold. Weapons at the smithy, armour at the armourer, bows and
    ammunition at the bowyer, potions at the apothecary or herbalist, scrolls at the bookseller, and gear and tools at the
    general store.
  - **Scrolls** are scribed from the hero's prepared spells at the 2024 PHB scribing table.
- **Guards** (`craftBlocker`): you must carry the tool and be proficient with it (`toolProficient`). A scroll also needs
  Arcana proficiency and the spell prepared.
- **Projects** (`Character.projects`, shared with Learn from scrolls):
  - Prepared anywhere from the Crafting overlay (Space F, or the palette).
  - The shop overlay's **Crafting projects** tab buys the supplies, in a shop whose trades match, at its lifestyle price;
    the money goes into the shop's purse.
  - A project takes no hours until its supplies are bought (`workable`).
  - Hours come from the rest study row (1 on a Short Rest, 2 on a Long) and from downtime.
  - `workOn` hands over whatever finishes. A finished weapon or armour is its own item; everything else stacks.
- **Downtime ("Day")** is a third choice in the rest vote, shown only in a town.
  - If every answer is Day, `resolveRest` opens downtime instead of a rest. Anyone who picked Day while others rested
    just stays on watch.
  - `downtimeBlocker` refuses it if anyone in the party isn't in a town, or if it's after 22:00.
  - Each player splits the hours until 22:00 across their projects, with no cap per project, in `DowntimeOverlay`.
  - Once everyone online has sent their split, the hours are worked and the clock moves to 22:00. A player who drops out
    is skipped (`finishIfReady`, also called on disconnect).
  - A Day restores nothing.
- **Commissions:** the shop overlay's **Commission** tab lists every recipe whose supplies this shop sells, at the shop's
  sell price. Ordering pays now and saves the order in `shops.json` (`orders`), ready after ceil(hours ÷ 8) days of world
  time. **Collect** is refused until then. The classifier's `commission` command (in `SHOP_RULES`, offered only in a shop) catches "make me…" lines and opens
  the overlay on that tab. As an optional `tab` field on `shop` instead, gpt-oss-20b caught 0 of 20 and plain shop got
  worse; as its own command it caught 20 of 20 (`experiments/shop-intent`).

### Magic items built from parts — how it works (2026-11-07)

Max's design, crafting pass 2. Like a boss setback is commands, an item is a **base** plus **parts**:
- **Code:** types in `shared/types/magicItems.ts`; points, rarity, requirements and the made item in
  `rules/magicItemPoints.ts`; templates in `magicItemTemplates.ts`; client input cleaning in `magicItemDesign.ts`
  (`readDesign`); passives in `magicItemEffects.ts`; powers as spells in `magicItemSpells.ts`; plain-words text in
  `magicItemText.ts`.
- **Base:** a wondrous form or a **rune** (2026-11-09). Weapons and armour aren't built here: their magic is a rune set
  into a Legend slot (`shared/types/runes.ts`). The builder's Form picker groups the wondrous forms as the character sheet
  does (`WONDROUS_FORM_GROUPS`: Accessory, Worn, Held), and each form sets the tool that makes it (`WONDROUS_FORMS`).
- **Runes:** offensive (for weapons) or defensive (for armour and shields). Each kind takes only its own parts
  (`RUNE_PARTS`, `RUNE_TRIGGERS`, checked by `partAllowed` in the builder and in `readDesign`):
  - offensive: damage on hit, light, speed, a trigger on a kill, power, casts a spell, plus the limits
  - defensive: ward, resistance, condition immunity, speed, damage back, triggers at turn start or on going down, power,
    casts a spell, plus the limits
  - never a +N (Legend gives that), holding space or a narrative power

  They're made with **Runecarver's Tools** (homebrew, 25 gp at a Mystic, outside `TOOL_NAMES`; Arcana proficiency counts as
  proficiency with them in `toolProficient`). Crafting makes a **loose rune**; setting it into a Legend slot is still a
  Mystic's job (`api/weaponRunes.ts`), never the crafting screen. A magic weapon like a Flame
  Tongue is a +1 weapon with such a rune set. The ten built-in runes are designs too (`RUNE_DESIGNS`, in
  `runeDesigns.ts`, which stays free of `srd.ts` for the stat functions), priced as Uncommon items (400 gp, up from 50).
  A Mystic stocks all ten and makes the rune templates (Fire Rune, Fire Ward) to order (`RUNE_RECIPES` in `shops/state.ts`).
- **Set runes are items:** `Weapon/Armor.runes` holds the rune Items themselves, charges included, each with its own id
  (`holder~rune`). A saved key (`"fire"`), on a holder or a loose rune's `rune` field, reads as its built-in design
  (`runeItemOf`, `entryDesign`, `runeDesignOf`), so old saves need no migration. Taking a rune out returns the same item.
- **Parts:**
  - bonus (+1/+2/+3 to attack, AC or saves), resistance, condition immunity, speed, light
  - damage on hit, damage back
  - trigger (turn start, going down, a kill)
  - power (an action or bonus action costing charges)
  - casts a spell (charges)
  - holding space
  - narrative power (free text plus a tier; the DM plays it)
  - limits: attunement, requires a proficiency or class. Limits subtract points.
  - An item may also have charges (with a recharge at dawn with dice, or on a Short or Long Rest) and a save DC (13–19).
- **Points to rarity:**

| Rarity | Points (cap 30) | Level to craft (Xanathar's) | Craft cost / days (2024 DMG) |
|---|---|---|---|
| Common | ≤ 2 | any | 50 gp / 5 |
| Uncommon | ≤ 6 | 3 | 200 / 10 |
| Rare | ≤ 12 | 6 | 2,000 / 50 |
| Very Rare | ≤ 20 | 11 | 20,000 / 125 |
| Legendary | ≤ 30 | 17 | 100,000 / 250 |

  An item is worth twice its craft cost (`designCraft`). A weapon or armour with runes set is worth its own price, its +N
  and each rune's worth (`itemWorthGp`). Part costs are calibrated so the templates land at their official rarity, which
  `magicItemPoints.selfcheck.ts` checks: Talking Doll, Bag of Holding, Cloak of Protection, Pipes of Haunting, Wand of
  Magic Missiles, Periapt of Wound Closure, Ring of Resistance, Fire Rune and Fire Ward. Templates stay few (Max).
- **Requirements up front:** `designChecklist` ticks each one in the builder (Arcana, the tool carried and proficiency in
  it, the level for the rarity, charges if it has powers, every part filled in). `craft:prepare` with a design rebuilds
  it (`readDesign`) and checks again on the server. The project buys its supplies at a Mystic.
- **Working:** `workingDesigns` lists every working design, and every stat function and hook reads from it:
  - a wondrous item carried loose (not packed away), attuned if it needs it (`itemIdle`)
  - a rune set in a weapon held or armour worn. A rune that asks for attunement works once the weapon or armour is
    attuned. Attuning to it attunes to all its runes and counts once (`needsAttunement` looks at the runes too).
  - A loose rune does nothing.
- **Attunement:** `Character.attuned`, with the Attune button on the item page. The limit is 3 (RAW) or the Proficiency
  Bonus (house rule `attunementLimit`). It's refused in a fight.
- **Passives** feed the shared stat functions, so the sheet and the engine agree:
  - AC: `calcACBreakdown`
  - saves: `saveModifiers` and the sheet's `saveLines`
  - resistances: `characterDamageResistances`
  - speed: `speedFt`
  - light: `characterLightRangeFt`
  - condition immunities: a `ConditionImmunityHook` registered when the hero joins a fight
  - A weapon's or armour's +N is its **Rank** (its Legend), which sets how many rune slots it has.
  - wards: `itemWards`, read by `WardHook`
- **Triggers:** `MagicItemHooks.ts` brokers registered at fight join (`registerMagicItemHooks`) cover on-hit damage
  from worn items, damage back at melee attackers, turn start, going down and kills. A rune's on-hit dice are
  `RuneDamageHook`'s, only on hits by the weapon it's set in. A trigger's
  self effect applies directly; one that reaches further is cast like a power, for free.
- **Powers and spells:**
  - **In a fight:** the item page's buttons aim them like spells (`itemCast` on `combat:spell:cast` and `:attack`).
    The server rebuilds the spell from the item (`partCast`) and casts it through the scroll path
    (`combat/runtime/magicItems.ts` `castFromItem`), with the charges paying and the item's DC. A rune's buttons are on
    its weapon's or armour's item page; `findMagicItem` finds it inside its holder by its id, and its charges come off
    the rune in its slot.
  - **Out of a fight:** `item:use` spends the charge and the player's own line goes to the DM.
  - **Recharge:** charges come back for each dawn since they were last counted (`recharged`, which rolls the dice per
    dawn), and on rests (an AFTER_REST hook).
- **Bag of Holding:** a container with a container part weighs the same however full (`itemWeight`).
- **Boss budget:** `measureHero` counts the on-hit dice of each weapon's runes (attuned if they ask) and of worn items,
  and wards from `itemWards`. The calibration output was identical before and after runes became designs (2026-11-09).

### Alchemy — potions built from parts (2026-11-11)

Max's design: the Crafting overlay's **Alchemy** tab builds potions the way Magic Items builds items. Potion of Healing
left the Consumables tab; all potions are made here now.
- **Code:** a potion is an `ItemDesign` with base `{ kind: "potion" }` and a `duration` (1 min, 10 min, 1 h, or
  `longRest`, an elixir). Its parts are `POTION_PARTS` (`shared/types/magicItems.ts`; `partAllowed` and `readDesign` enforce
  them). There are no charges, attunement, triggers or powers.
- **Parts:**
  - Instant (`INSTANT_POTION_PARTS`): **drink**, which is heal, temp HP, or a poison's damage and condition behind a save
    at its DC, and **cure** (it ends conditions).
  - Lasting, played by the engine: resistance (or **All**, a potion's only), condition immunity, speed, light, +AC or
    +saves, a Bless die (`rollBonus`), Advantage on one ability's checks, an AC floor (Barkskin), initiative, Invisible.
  - Lasting, played by the DM (`DM_POTION_PARTS`): climb, swim or fly Speed, Darkvision, water breathing, an ability score
    set high (Giant Strength), narrative. They're logged in the laterbase.
- **Points:** potions have their own costs (`potionPartPoints` in `magicItemPoints.ts`). Lasting parts are priced at 1 hour,
  and the duration moves them: 1 min −2, 10 min −1, 1 h 0, elixir +2. `designPartPoints` picks the right table for a base.
  The 32 templates in `rules/potionTemplates.ts` (healing tiers, 2024 DMG potions, BG3-style elixirs, everyday brews,
  ingested poisons) land at their rarity; `potionTemplates.selfcheck.ts` checks them.
- **Crafting:** magic-item rules with cost halved (Max: consumables cost half). A Common potion is 25 gp of supplies, worth
  50, and takes 5 days. Made with **Alchemist's Supplies**, or a Herbalism Kit for a potion that only heals or cures
  (`designTools`). Supplies are bought at an Apothecary or Herbalist.
- **Shops:** an Apothecary stocks the Common and Uncommon templates beside its catalog healing potions, and Apothecaries
  and Herbalists brew any non-poison template to order (`POTION_RECIPES`, `shops/state.ts`). Both buy potions.
- **The item:** `itemFromDesign` makes a Bonus Action `Consumable` with `healDice` from its drink, so the heal path, the
  tactics scorer and give-to-an-ally treat it like any healing potion. Carried, it does nothing (`itemIdle`: "Drink it to
  use it").
- **Drinking** (`api/combat/runtime/potions.ts` `drinkPotion`, from `resolvePlayerItemUse`):
  - Instant parts happen at once. Lasting ones become a `Character.activePotions` entry, which `workingDesigns` lists like a
    worn item, so AC, saves, speed, light and the sheet's resistances read it.
  - A fight takes resistances and immunities from the sheet when someone joins, so the join leaves potions out
    (`lifecycle.ts`). Potions register their own resistance, immunity, Bless-die and check-advantage hooks
    (`registerPotionHooks`, re-laid on fight join in case of a restart).
  - Any potion can be given to a party member within 5 ft.
  - The same potion again starts its duration over; a new elixir ends the old one.
- **Ending:** `expirePotions` runs on every clock advance (fight rounds are 6 s each, so a 1-minute potion lasts 10
  rounds) and, for elixirs, on a Long Rest (`restHooks.ts`). It removes the hooks and the conditions the potion laid
  (Invisible, a poison's Poisoned).
- **The DM sees it** in the party summary (`entitySummaries.ts`: "under Potion of Flying (until Day 2, 3:00 PM): …"),
  with the parts it has to play listed first. The sheet's Inventory tab lists the same.
- **Tests:** `api/src/spells/potions.spell.test.ts` (resistance and expiry, carry vs drink, elixirs, Heroism, Invisibility,
  poison and antidote, resistance drunk mid-fight).
- **One Effect part (UI):** the Alchemy palette shows When drunk (Draught, Cure), one **Effect** entry and Narrative. The
  Effect card's select (`EFFECT_CHOICES` in `client/crafting/magicPalette.ts`, the kinds in `LASTING_POTION_PARTS`)
  switches between every lasting effect. Stored parts are unchanged. Magic Items keeps its own palette.
- **Poisons on weapons and ammunition** (2026-11-11, `rules/poisonCoating.ts`; 2024 Basic Poison):
  - Any potion whose drink harms (damage or a condition) can coat instead of being drunk. It's a Bonus Action in a fight
    and uses one dose (`coatWith` in `socketHandlers/inventory.ts`, `potion:coat`; the inventory's Coat select).
  - A weapon carries `Item.coating`. Ammunition splits up to three pieces into their own stack, "Arrow (Basic Poison)",
    with id `arrows~basic-poison`. It's placed before the plain stack, so the attack fires it first.
  - On a hit, `combatAttack.ts` hands the coating to `landCoating` (`runtime/potions.ts`), which casts the poison's effect
    at the creature hit through `castItemEffect`: its save at the poison's DC, the creature's own Poison resistance or
    immunity, and the condition for the potion's duration in rounds. A weapon's coating is spent by the hit.
  - Unused, a coating keeps for a minute. `expirePotions` dries it off, and coated ammunition rejoins its plain stack
    (`uncoatInInventory`).
  - New template: Basic Poison (1d4 Poison, Common).
- **Flying and darkvision wired** (2026-11-11):
  - **Senses:** `characterSenses(char)` (`characterTraits.ts`) is species senses plus darkvision from any working design: a
    potion, a worn wondrous item (the darkvision part is allowed on wondrous items too, 3 or 4 points, so Goggles of Night
    is Uncommon), or a spell's lasting effect. The best range per kind counts, never the sum. The canvas (`useVision.ts`),
    darkness Disadvantage (`combatHelpers.ts`), obstacle light (`obstacle.ts`), the sheet and the PDF all read it.
  - **Flight:** a fly `movement` part lays **Flying** (`LAID_BY` in `runtime/potions.ts`), and the entry's end clears it.
    `clearCondition('Flying')` on someone above the ground is a fall (`applyElevationChange` to 0, fall damage).
    The dock's height ± shows whenever you're Flying, so you can take off from 0 ft.
  - **Spells:** Fly and Darkvision use `combat.grantsLasting` (spells README 4.7). `addLasting` is the one place a lasting
    effect is laid, for potions and spells alike. The sheet's list is headed "Lasting effects".
- **Height counts in reach and range** (2026-11-11, Max): height is a third grid axis (`heightGapFt` and `gap3dFt` in
  `shared/types/combat.ts`). A creature stands in a column of 5-ft cells from its elevation, as tall as it is wide. A
  creature next to a flyer 5 ft up is 5 ft away; 10 ft up, 10 ft. `feetApart`, `heightApart` and `withinFt` in
  `combat/runtime/proximity.ts` read `Participant.elevationFt`.
  - **Weapon attacks:** the server checks a player's reach and range in full (`combatAttack.ts`, before anything is spent):
    farther than the weapon's long range, flat or up, is refused ("out of reach — 10 ft away", or "10 ft up or down").
    Before 2026-11-11 the server trusted the canvas for flat reach. A Cleave's second swing isn't re-measured, and
    neither is a token with no position. Long range and the hostile-nearby check count height too. Spell tests that
    swung a sword from across the room now stand next to their target, and the Cover tests use a glaive (`glaive` in
    `spells/fixture.ts`).
  - **Spell range:** a creature target's distance includes height, and a point is on the ground, so a high caster is
    farther from it (`spellRangeBlocker`). The same goes for Witch Bolt's arc, a cluster rule, and reaction ranges.
  - **Opportunity Attacks:** a Flying creature changing height (`applyElevationChange`) is checked like a move. Rising out
    of reach provokes; a fall doesn't.
  - **Touch:** grapple, its hold, escape, shove and Help, the healer's touch, a familiar's attack, and handing over a potion.
  - **Areas** (`creatureInArea`'s `height`): a point's area is on the ground, and a shape from the caster starts at the
    caster's height. A sphere is round up and down; every other shape reaches as high as it is big (a line its width).
    The server re-checks a point area's targets for height only, since the client picks them across the map.
  - **Ground hazards:** hazard saves, traps and Spike Growth don't touch a creature aloft, and landing (going to 0 ft)
    triggers them. On the client, Difficult Terrain costs nothing extra aloft.
  - **AI:** `gapBetween` is 3D, so an out-of-reach flyer is never an eligible melee target. The enemy follows its
    directives' other options or does nothing (Max). `resolveCreatureAttack` refuses a swing that can't reach that high
    as a floor (flat reach is the tactics'; a creature's attack never comes from a client), and the legendary strike
    checks height too.
  - **Client:** `cellsTo` and the area previews read `elevations` (the caster's own height and enemies'). Allies are keyed
    by name there, so ally targeting is still flat; the server refuses what's out of range.
  - Fear, tether and summon-leash distances stay flat: they're about where you walk.
  - Tests: `api/src/spells/height.spell.test.ts`; `shared/src/types/height.selfcheck.ts`.
- `castItemEffect` is free of the action economy now (the cast is marked as a reaction). Before, an item trigger's effect,
  and a coating, spent the hero's Action.
- `rollDice` reads a flat number ("10") as itself. It used to return 1.
- Boss setbacks and `measureHero` are unchanged: potions add no new hook types and no lasting damage.

### World events — scheduled changes to the world (2026-11-21)

`api/src/storyEvents/` (types: shared `types/storyEvents.ts`, words: docs/GLOSSARY.md "World events"). Max's model
(2026-11-21): events are the world's, not quests'. An event fires when ANY trigger holds (all conditions in one at
once) and runs its effects in order; most effects write **stamped notes on a place or person**, which is how the DM
comes to know what happened there — no special prompt block for "happening now".
- **Files:** pending in `events.json` (read on every clock move and step — kept small); fired or cancelled ones move
  at once to `events-archive.json` (Dev Tools and the calendar read it; play never does).
- **Written by:** the Planning VDM after each plan (`write.ts`: a window → a start/end pair, a place-only wait → one
  `entered_area` event; open quests planned earlier get theirs once at session start; a plan's own prompts are shown
  the quest's events already written, `scheduledFor`), world gen (the starting scene's window, source `world` —
  see "Campaign world generation"), the consequence call
  (`consequence.ts`: the next night's pair for a daily window, or the quest failed), and the DM in play (`EVENT_ADD`,
  a time plus a note only — `tags.ts`).
- **Fired by** (`engine.ts`): `advanceClock` → `onClock`, a town-grid step → `onStep` (`townZones.ts stepped`), a
  quest settled → `onQuestSettled` (cancels its pending events, then fires `quest_status` triggers). Due events fire in
  world-time order, each at its own time, so a long rest through a window fires both ends with the right stamps. The
  world moves on while the party sleeps: rests fire events like any other time (Max).
- **One truth per quest:** a notice's poster is written *after* the plan, from its truth (`missives.ts fleshOutPoster`).
- **DM side:** "### World events" in World entities lists pending ones (the open quests' and any touching the scene)
  with their ids for `EVENT_CANCEL` / `EVENT_LEARNED`. The tag rules live in the stable prompt ("## World events").
- **Wait** (`actions.ts`): stops at `nextFire` — the next time-triggered event whose note lands where the group is.
- The calendar's learned events (`reminders.ts learnedEvents`, another session's work) read pending + archive.

### Missive boards — how it works (2026-10-01)

The template for quests that start from nothing (Max: get this right, then reuse it elsewhere).
`api/src/missives.ts`; tags in `tag-processor.ts`, applied in `effects.ts` `applyMissiveEffects`.
- **One board per town**, a `missive-board.md` part on one of its places, so the DM sees it whenever
  the party stands there. Stocking (`seedSettlement`) picks the place; a town without one (older
  campaigns, or a name that didn't match) gets one on the first DM turn there — the first tavern / inn /
  square / market / hall by **Kind**, else the town's first place (`pickBoardPlace`). The DM also gets a
  "Missive board: at X" line anywhere in town.
- **Notices are written by the Playing VDM on a read (2026-11-20, was the DM's MISSIVE tag):** the classifier's `read` of
  the board is a game action (`actions.ts`). A bare or stale board is stocked **in the background** whenever a group is
  in town (`stockBoard`, kicked from the DM's context in `entitySummaries`; one write per board at a time, held in memory)
  with one JSON call (`buildBoardPrompt`, the `dmChatResponse` provider). `readBoard` opens a ready board at once; one
  still being written (or bare — it starts the write) shows the reader a loading screen (`board:loading`) first. It emits `board:open` to the reader — the board overlay (client
  `missives/MissiveBoardOverlay.tsx`), each notice opening as a `missive`-style page in `DocumentReader` (headline, notice,
  signature) — and posts one chat line ("You see a wooden board with N missives pinned to it."). No narration. The
  DM prompt only says the game shows the board. Notices are stored as "HEADLINE — notice" (`paperOf` splits it). They
  come down a game day after they went up (`BOARD_TTL_SECS`), and the next read writes fresh ones.
- **A notice posts a town quest as it is, or is new — never a hybrid (Max, 2026-11-21):** the board prompt lists the
  town's hidden quests that have a giver (`townQuests`). A notice may post one: `readNotices` signs it with that giver at
  their place and stores ` · Quest: id` on the line, and its take opens that quest (nothing new is made). A new notice
  signed by one of those givers is dropped. **A hidden quest is only its giver's to offer:** a `QUEST_ADD` for it while
  the party talks to someone else gives that speaker a fresh quest of their own (`quests/effects.ts`), and the giver keeps
  theirs — so one NPC doesn't end up holding the whole town's quests.
- **Cover notices (Max, 2026-11-21):** at most one made-up notice per board may be a cover. Its line carries
  ` · Real: <the real job>` (DM-only), and the prompt allows a cover only when the poster couldn't post the real job in
  public. Taking it makes a quest whose `description` is the real job, so the plan, goals and events are all written for
  it, and whose `posted` is the notice. Players see the notice and no goals, a normal-looking quest, until the giver says
  it (`quests/questLog.ts playerQuest`, used by the quest log and the place panel). The DM's quest line names the tag
  (`entitySummaries.ts questWhat`). `[[QUEST_REVEAL:id]]` clears `posted` and logs the real job; resolving or failing
  the quest clears it too. Probe: `experiments/hidden-missive/probe.ts`; the 20b report sits beside it.
- **A giver lets the job out a piece at a time (2026-11-22):** while the party talks with someone whose quest they have
  open, the narrator ends the prompt with `withGiverNote`. It says to answer only what was asked, never the job,
  deadline and pay in one reply, and, on a cover quest, to send the reveal tag. On 20b the same rule among the fixed
  talk rules did nothing; only a note last in the prompt worked. Showing the giver's unease in narration is still
  weak on 20b.
- **Nothing behind a notice exists until `[[MISSIVE_TAKE:Poster|quest-id|Name]]`** (DM-inferred
  interest). That creates an **open** quest (reward, `relatedNpc`, `relatedLocation`), a stub poster
  NPC, and the address — reused if it's already a place, else a new place in the town with
  `concealed: true` (never lit in passing or by a hex search; only a `RUMOR` lights it — "ask around").
  Then a background Planning VDM call (`fleshOutMissive`) writes who the poster really is: a DM-only
  `background` part with the truth, what they can tell the party, and what they lie about. **Lying
  posters are intentional.** A take for a notice that isn't on the board is dropped.
- **Addresses are on real streets (2026-11-20):** the board rules give the DM the town's streets ("Streets of"
  below), and an address is "House name, Street". The game numbers the house when its building is claimed on that
  street. The place takes the house part as its name ("Weirside Cot"; a bare street gives "Poster's house"); the full address is kept as an alias, which puts the house on that street. Notices end "(reward)." with a full stop.
- **The board on the town map (2026-11-20):** `town:state` carries `board` (the place with the missive board, from
  `ensureBoard`) only while that place is visible; the client pins a small notice-board icon to its street-facing wall
  (`client/src/townMap/boardMarker.ts`). A hidden board place shows nothing, so the icon never gives a place away.
  Clicking the icon opens the board (`board:read`), only while the group is inside that place: the server checks
  `atBoard` too; from outside the hover name says to go inside.
- **A board is never bare:** with nothing stored, its line says it's covered in notices nobody has read out yet, so
  the DM doesn't narrate an empty board and then read three notices off it.
- **Rewards:** `Quest.reward` (in the quest JSON — not a quest folder). `[[QUEST_REWARD:id|15sp]]`
  haggles it (any quest, not just missives). `QUEST_RESOLVE` pays coin once (`paid`), split evenly
  over the resolving group's living characters, remainder to the first. Non-coin rewards are text only.

### Quest engagement doesn't reliably fire QUEST_ADD

Player explicitly accepted a quest hook in dialogue ("I'll find Liora for you", took
payment) — per `session-processor/prompts.ts`'s own rule this should emit
`[[QUEST_ADD:...]]`/flip the matching quest from `undiscovered` to `open`. It didn't;
`quests.json` still showed the matching quest as `undiscovered` with an empty log after the
scene. Prompt-compliance gap in the LLM output, not a missing code path (`tag-processor.ts`
already parses `QUEST_ADD`/`QUEST_UPDATE`/`QUEST_RESOLVE` fine) — likely needs either a
stronger prompt nudge or a repair pass similar to the existing missed-pickup repair
(`session.ts` `repairMissedPickup`) for missed quest tags.

### Antagonist goals live in goals.json now, not inline on WorldActor

The old `world-state.json` shape embedded each antagonist/faction's goal and milestones directly
on `WorldActor` (`ultimateGoal`, `totalDays`, `daysElapsed`, `milestones`). This was unified with
the new player-goal framework (character sheet Goals tab) into one shared `Goal` type
(`packages/shared/src/types/goals.ts`), stored in `goals.json` per campaign. `WorldActor` is now
just `{id, name, type, goalId, currentStatus, status}` — a reference into `goals.json`, resolved
via `ownerType`/`ownerId`. A campaign with an old-shape `world-state.json` auto-migrates on first
`readWorldState` call (`storage.ts`'s `migrateLegacyWorldActors`) — this is expected, transparent,
one-time behavior, not a bug if you see a slim `WorldActor` missing `ultimateGoal` in a live
campaign's data. See `rest.advanceWorldActorGoals.selfcheck.ts` and
`storage.worldStateMigration.selfcheck.ts` for the covered behavior.

### In a full-AI game the GM is virtual; a co-GM game has a human GM

A **full-AI** game (no `WorldMeta.mode`) has no human game master approving or adjudicating anything.
Any feature that says "GM decides X" or "GM reviews Y" (e.g. goal-failure adjudication, session-end quest
generation) means an AI/LLM pass decides it automatically — don't design a human-approval step into these flows
unless Max asks for one.

A **co-GM** game (`mode: 'co-gm'`, decided with Max 2026-12-03) is run by its owner as a human GM, with each AI
group switched on or off and a Tag VDM button that hands the table to the VDM and back. Everything about it (the
switches, the gate in front of every model call, the GM's socket seat) is in `docs/CO-GM.md`. Two things are
intentional, don't re-flag them: in a co-GM game with a section or area off, a model call is *refused* (`AiOffError`) and the
caller's own failed-call fallback runs, unlogged; and the GM's socket hears every player's private events too.
Also intentional (chunk 2a): in a co-GM game with the VDM not tagged in, **every creature turn waits on the GM**
(`coGm/creatureTurn.ts`) — a creature that "never acts" there is waiting for its GM, not stuck. An ally with an owner
(a summon, a familiar) keeps its usual turn. An absent party member joins a GM fight AI-controlled, as in full AI.
Also intentional (chunk 2b, the arena editor): **a cell with no tile on any layer is a wall** (no wall tiles; erasing
makes walls); **a hidden layer is hidden on the GM's map only**, players still see it; an edit that would leave anyone
standing in a wall or a solid prop is refused whole; the GM's room gets the full map (hidden traps too) on every map
change.
Also intentional (chunk 2c, the boss builder): **a GM's boss can be bought past the party's pool, and no brick is
capped** (Price is a score, not a limit; the `BRICKS` caps are for the VDM's own buy); **a saved boss isn't repriced**
until the GM presses Price, so its numbers can lag what it bought; **GM bosses have no clues**; a GM-queued legendary
action it can't do falls back to the engine's pick. A boss in a GM-run turn now lands its readied set piece at the
start of that turn (before 2c it waited for Auto).
Also intentional (chunk 3, the world editors): **the GM can delete nothing another entry or a quest still points at**
(the refusal lists the links); **players see only what the GM revealed to them, public lines only** (no secret,
motive, DM notes or faction plans, ever); an NPC's place in their codex shows only once that place is revealed too;
**a GM's magic item has no price and no point cap** (the builder warns, never stops); there is no world-events editor
(triage or the GM's narration covers events). The world passes' profile text now comes from `worldProfiles.ts`,
byte for byte what they wrote before.
Also intentional (chunk 4a, the world map): **a co-GM game has no world map until the GM's first edit**, and a blank
map is **sea wherever it isn't painted** (Max's call); a temperature range moves the weather and the snow line but
**not** the land's terrain (a seeded desert stays desert); **the GM's party move takes no time and rolls no travel
event**; a travel event in a co-GM game shows on the GM's panel and is narrated by the AI only with Narration on.
Also intentional (chunk 4b, towns): **a co-GM town starts blank** (gates only, no water even on a coast) and is never
laid out by itself; **its places go into buildings only by the GM's hand** (assign or an accepted premise); a place put
in a building, or an accepted premise, is pinned **hidden** inside the town — and lit like any place on the hex when
the GM moves a group into the town (a party click on a settlement's hex enters it); a point of interest with no place shows
only on the GM's map; streets are named by the game, not the GM; a co-GM town gets no missive board by itself.
Also intentional (chunk 4c, scenes): **a scene is played as itself, never a copy**, so it keeps what happened on it,
and is **never discarded by a fight's victory** (a live scene has no `arena` flag); a scene nobody is on is unloaded
and its `dungeons/` file deleted (the library copy is the scene); **taking stairs to another scene moves only that
player** (they join a group there, or split off as a new one, or take their group if they're alone in it) and is
refused mid-fight; **arriving at a place with a scene only offers it** — going in (the whole group) is the player's
Enter or the GM's move; players leave a scene only by stairs or the GM; a fight started on a scene nobody is on is
still a fresh copy.
Also intentional (NPC tokens, 2026-12-17): **a person the GM stands on a map is never a fighter** and blocks no movement;
players see **"Someone"** until any one of them knows the person (codex, or met), then the whole table sees the name;
they're **in one spot at a time**, so put somewhere else they leave the other map, and undo there doesn't bring them back;
dropped on a town building they're its People here (Found at), with no token. **Dragging them changes their file's Found
at**: a street is the settlement, a scene is its room's place, and a scene with none gets a place by its name, pinned
nowhere. Hide and Remove leave the file alone.
Also intentional (chunk 5a, the catalog): **a co-GM game's plot hooks and puzzles live in its own copy of each pool**
(`plot-hooks.json` / `puzzle-templates.json` in the game's folder, the pool's own format), made on the GM's first save
from the shared pool's entries; from then on that game reads and marks only its copy, and later admin additions to the
shared pool don't reach it. A game without a copy (every full-AI game) uses the shared pool as before. Saving needs the
game's World Building (hooks) or Dungeons (puzzles) switch, because normalizing is a model call.
Also intentional (chunk 5b, the storyboard builder): **a hero's own player can edit their hero's storyboard in any
game, full AI included**; a co-GM game's GM edits every board there, including the opening one, and a full-AI game's
opening board has no editor. Boards save in the files and shape generation writes. Nothing the AI writes or draws is
kept until Save. **In a co-GM game the saved boards play at the first session even with the storyboard image feature
off** (a board may be hand-made); a full-AI game keeps that gate. A board still being generated refuses a save (409).
Saving over an old slideshow board keeps its `slides` beside the new film (the film plays); a co-GM game's GM may set
the game's and every hero's storyboard music without the game password.

### DM sometimes narrates a check's outcome instead of requesting the roll

Player asked to make an Insight check; first DM reply gave flavor-text tells for free with
no `[[REQUEST_CHECK:...]]` tag and no roll — only a second, repeated ask actually triggered
the roll. The tag mechanism and its rule (`prompts.ts` — "write only narrative setup, do NOT
name the check, stop and wait") exist and are usually followed elsewhere in the same session;
this looks like an intermittent prompt-compliance miss rather than a missing feature.

### Party Groups ("split the party") — confirmed design, 2026-09-19

Decided with Max; don't re-flag these as bugs:

- **Chat is hidden per track while split.** Players see only their own track's lines (and the DM
  only reads them) until everyone is back on one track; closed branches then show to everyone as
  an inline split block in the Adventure Log. No metagaming is the point. (`partyGroups.ts`
  `postChat` / `chatHistoryFor` / `readChatContext`.)
- **Combat joining is per individual, split or not.** A player joins a dungeon fight only once
  within `COMBAT_CHAIN_RADIUS` (7) cells *and* line of sight of anyone in it, chaining through
  whoever just joined (`dungeon/index.ts` `chainClosure`). Bystanders out of range stay exploring.
- **Several fights can run at once in one campaign** (dungeon only). Fights whose combatants come
  within chain range merge — the older one absorbs the newer (`resolveFightChains`). Open-world
  combat (DM `COMBAT_INIT`) is per acting group, no chaining.
- **Creatures can be on different sides.** Every different side is hostile to every other, the
  party included. Victory = every non-player side down. A creature's side is named when it's
  generated (`EnemyStatBlock.side`: the dungeon manifest and encounter generation write it, same
  name = same side), so a joiner is on its side the moment it joins, with no model call (2026-10-08).
  Only blocks saved before sides existed go to the quick classifier (`assignCombatTeams`, the
  Combat Sides slot, falling back to the Action Classifier's model, never a reasoning one); it can
  also put a creature on the party's side ("party"). A dungeon creature whose side is "party" (a
  captive to rescue) never aggroes (`onPartySide` in dungeon/runtime.ts). Generators still aren't
  offered "party"; Castle Black's saved adventure had its sides backfilled by hand, with the
  miller's daughter on "party".
- **Talking a fight down (2026-10-08, `combat/parley.ts`).** On their own turn a player's words go
  to the improvised action resolver; a `parley` read (approach Persuasion/Intimidation/Deception,
  ask surrender/flee/truce, levers, argument quality -3..3) spends the action. The **game** sums the
  surrender DC from the side's leader: its `temperament` (0-1 bargaining, bravery, faith, greed,
  pride, suspicion — written at generation, guessed from type/INT on older blocks), CR, boss,
  the fight (side losses, wounds, outnumbered, party bloodied, leader down) and +2 per earlier
  attempt; the model's quality is one bounded term. Then the speaker's own reach decides: a DC at
  or under their lowest roll (mod+1, mod+10 with Reliable Talent) yields with no roll, one over
  mod+20 is refused with a hostile line and no roll, else a server-side check. bargaining 0
  (mindless, thralls) always refuses, and such members of a yielding side fight on. Outcomes:
  surrender (out of the fight; a dungeon entity stays as `surrendered`, never aggroes), flee (off
  the map), truce (onto the party's team until no other enemy is left, then back to its side and
  the fight goes on — a truce with no other side is a surrender). **Morale** is the same system
  unprompted: after a hit, creatures on the struck side facing a new trigger (bloodied, half the
  side down, leader down — each once) make a WIS save vs their morale DC or flee; bravery or
  faith 0.9+ never test, and a boss never does (Max, 2026-10-21 — a generated boss with default bravery broke at
  half HP and skipped its finale; only Finish Him can see a boss flee). **Victory** = every enemy dead, surrendered or fled (`allEnemiesOut`,
  `claimVictory`), full XP for all. The DM's `[COMBAT END]` only closes a fight with no enemy
  standing; it never decides a surrender itself.
- **XP splits among the fight's own player characters**, not the whole campaign.
- **Rest stays party-wide** even while split (timeline consistency). **Re-merging tracks is
  manual.** **Changing track is blocked mid-fight, and outside a running session** (Max,
  2026-09-21) — splitting is something the party does in play. A session ending mid-split leaves
  the split standing; it just can't be changed until play resumes.
- **A track belongs to a place** (a dungeon, or the open world) — `groups.json` `locations`. Only
  the group the DM was narrating for enters/leaves a dungeon, you can only switch between tracks
  in your own location, and a dungeon stays loaded while any group is still inside it. Several
  dungeons (and an arena per open-world fight) can be loaded at once; positions live on each
  `Dungeon`, not in a campaign-wide table. See `docs/PARTY-GROUPS.md`.

### Leaving a dungeon is a party vote — confirmed design, 2026-11-01
"I/we leave the dungeon" (classifier `leave`, or the narrator's `[[DUNGEON_EXIT]]`) never walks anyone out by itself:
the first ask opens a Yes/No majority poll (`dungeon-leave`, `dungeon/exitRoute.ts` `leaveVote`); asks while it's open
are ignored. No, a tie or a timeout closes it ("The party chose to stay") and the next ask opens a fresh one. Yes runs
the old exit (`dungeon_exit` with `voted: true`, effects.ts), which re-checks the way out and any fight then.

### Queued DM replies are held and blended — confirmed design, 2026-11-26

Players posting outside the batch window (`dmBatchWindowSeconds`) each start a DM turn; turns on one queue key run in
order. Every reply is now held (`dmHold.ts`) until no turn is left on its key, then goes out once: one reply as it
was; several from the same sender merged by one cheap call (`dmBlend` workflow → Tag & Effect Processing → Virtual DM),
visible text only, their log entries swapped for the blended one (`replaceChatEntries`); different senders, or a
failed blend, sent raw in order. Each raw reply is still written to the log when it lands, so the next turn reads it
and `alreadyAnswered` still skips covered turns. Intended side effects, not bugs:
- A DM turn's System chat lines (`postChat`, senderName System) are emitted after the reply, not before it. Their log
  entries keep their original place, so a reloaded log shows them ahead of the reply. Direct `io.to(sid).emit` lines
  and non-chat UI updates (inventory, map) are not held.
- A player turn joins the queue when its batch window opens (`dispatchDMResponse`), not when the window fires: a line
  posted while the last turn ran used to sit uncounted, so that turn flushed alone and the table got two replies and no
  pips (briar-courts 2026-11-26).
- With 2+ turns queued the thinking bubble shows one pip per turn (red, green once its turn is done). With 3 player
  turns waiting (world and combat-victory turns don't count) chat input locks for that audience. The lock is
  client-side only: a message that gets through anyway just queues.
- The blended reply carries no tags (they were applied per turn) and the last reply's speaker and split tags.

### Continue — the scene plays on without a player line — confirmed design, 2026-11-26

The Adventure Log's Continue button (`chat:continue` → `session.ts` `continueScene`) runs one narrator turn with no
player line, for moments the party only watches (Veyr c3: "Yeah!", "You tell em Mara"). Run as a `beat` through
`dispatchToTracks`, like a world turn: a DM-only `BEAT_LINE` gives the narrator a turn to answer, `BEAT_NOTE` rides on
`game.note` (appended last, so the cached prompt holds), and there's no classifier, talk judge or Director. Intended limits,
not bugs:
- A beat applies only `WORLD_TURN_EFFECTS` (NPC talk, state, conversation, combat start). No quest hand-in, gold,
  items, travel, and no rolls: payoffs wait for the party's next typed turn. The pickup and travel backups skip it too.
- No auto-chaining and no cap: each beat is one press (Max, 2026-11-26). The button shows only when the DM has the last
  word, the input is empty, nobody is typing and no fight is on; the server drops a press while that group's DM is
  busy or a typed line waits in the batch window. Typing always comes first.
- Not counted as a player turn for the input lock (dmHold.ts).

### Undiscovered quests are scoped to where the party is — intentional (2026-09-25)

`session-processor/index.ts` `buildEntitySummaries` only shows the DM undiscovered quests whose
`relatedLocation` is the current location or whose `relatedNpc` is in the scene. A quest with
neither (e.g. `the-stolen-mirror`) stays hidden until its NPC shows up. Decided with Max after
the DM kept cramming other-room hooks into unrelated actions ("downstairs, the hissed argument
stops dead"). Don't re-flag "quest never gets surfaced" as a bug without checking this first.
The STORY BEAT rule (`prompts.ts`) was softened in the same pass — seam in the current exchange
only, never forced — and the DM is told the `[CURRENT]` location notes cover the whole place, so
it narrates only the room the party is in.

### Combat movement: corpses passable, AI opens doors — intentional (2026-09-25)

Closes two cheese routes against enemy AI pathing (`combat/runtime/movement.ts` `walkParticipant`):
dead participants don't occupy their cell (anyone may walk through or stop on a corpse; the
client paints dead tokens first and faded, so the live one on top gets the click/nameplate), and a
`closed` door no longer blocks an AI walker — it opens the door as it steps in. `locked` doors
still wall off. Downed-but-alive players still block.

A downed (0 HP) player can't make Opportunity Attacks — `checkOpportunityAttacks` skips `isDown()` reactors (2026-10-02, intentional: unconscious creatures can't react).

A player at 0 HP stays down outside a fight too (2026-10-22, Max): no moving (`canMove`), no potions (`resolvePlayerItemUse`), no spells (`resolveSpellCast`, `resolvePlayerSpellCast`), no doors/stairs, no adventure-log entries (`chat.ts`), no ability/skill checks (`roll:check`), until a party member heals them above 0. Saving throws still roll — a downed creature can still be forced to save. Reads `Character.currentHp`, which damage/healing keep in sync during a fight too.

### Character death — confirmed design, 2026-09-27

Decided with Max; `Character.deathState` (`shared/src/types/character.ts`):

- **`dead`** — failed three death saves while their group was still standing. Stays in the game,
  skull on every player's PartyHud, but can't chat (`chat.ts`), move (`movement.ts` `canMove`) or
  join a new fight (`lifecycle.ts` `addPlayersToFight`). Still a member of their Party Groups track.
  Revivify brings them back at 1 HP, consuming the caster's Diamond — loot only, no shop sells one (`deathSaves.ts`
  `reviveCharacter`) — combat UI in a fight, the DM's `[[REVIVIFY:Caster|Target]]` tag outside.
  No 1-minute window, by choice. The player may leave whenever they like.
- **`permadead`** — was in a wipe (`endCombatDefeated`): a split group's or the whole party's (Max,
  2026-09-27 — same process either way; the whole-party case also ends the session). Covers the
  whole group: a member already `dead` from an earlier fight (so not in this one) goes too, since
  nobody's left to revive them — a dead member of a *different* group stays revivable. No revive;
  the fight ends, the player gets the defeat screen, then the lobby to make a new character. A whole-party wipe
  in a dungeon crawl instead leads from the defeat screen to the Congrats screen's failure face (`game:complete`
  with `failed`, sent by `emitFailedEnding`; Memorial colours, unfinished threads, scores incl. the fallen via
  `/party?dead=1`). It is kept as a failed ending (ending.json `failed`), so the crawl is finished like a won one;
  its Hall of Fame shows only the ending, in the Memorial's colours — no characters (the fallen are on the Memorial). The
  socket guard refuses a permadead character's connection outright (`socketHandlers/index.ts`).
- **`buried`** — every `dead`/`permadead` character at session end (`session.ts` `endSession`):
  permadead *and* off the roster. A `dead` nobody revived that session is lost for good.
- `listCharacters` leaves all of them out by default (the living party); `{ includeDead: true }`
  adds dead/permadead for the roster and group membership. Never buried.
- A plain heal never raises the dead (`Participant.heal`), and a dead player's turn in a fight
  rolls no death save (a natural 20 used to raise them).

### Memorial — confirmed design, 2026-09-28

`/{campaignId}/memorial` (`MemorialPage.tsx`), linked from the lobby only once someone qualifies.
Lists `permadead`/`buried` characters that carry a `Character.death` record (`storage.ts`
`listFallen`, `GET /:id/memorial`). Intentional, don't re-flag:

- **Permanent deaths only.** A `dead` character can still be revived, so isn't listed.
- **Deaths from before 2026-09-28 are left out**, no backfill (Max). They have no `death` record.
- **The record is written on every drop to 0 HP** (`applyDamageToPlayer`): `killedBy` is whoever
  dropped them, `diedAt` is from `partyGroups.ts` `whereIs`. In a dungeon crawl that's just the room
  (2026-09-30) — the crawl's dungeon is named after the campaign title, a player's label, not a place. It's overwritten on the next drop and
  goes stale after a revive or heal, which is harmless since only permanent deaths show it. A killing
  blow while down renames the killer (`markPlayerDead`). A source with no `sourceId`/`sourceName`
  shows "an unknown hand".
- **Scores are read live** from `SCORE_FIELDS` (shared), the same list as the Scores screen, so a
  new tally shows in both.

### Spell components, foci and containers — confirmed design, 2026-09-27

- **2024 RAW for materials:** a focus replaces a Material component only if it has no GP cost
  *and* isn't consumed. Costed (Chromatic Orb 50 GP diamond, Identify 100 GP pearl, Bless 5 GP
  Holy Symbol) and consumed (Protection from Evil and Good, Find Familiar, Ceremony, Illusory
  Script, Snare) materials are hard-required, and consumed ones are burned on cast. Level 1 only
  (see the Laterbase).
- **Any class can use any focus** (Orb/Wand/Crystal/Rod, Holy Symbol, Druidic Focus, Lute,
  Component Pouch). This is a deliberate simplification of RAW's per-class focus types.
- **M checks the whole inventory**, containers included; the focus doesn't have to be held (Max's
  call, not RAW). **S** needs a free hand or a *held* focus. **V** is blocked by the `Silenced`
  condition (Silence applies it alongside Deafened).
- **Items in a container are stowed**: equip/use/sell/ammo only see the top level, so an item has
  to be dragged out first. Only the spell-material/focus check looks inside.
- **Component Pouch at creation:** anyone with spells gets one (POST /party), holding one use of
  every material their picked spells need. The pouch is never sold; materials are sold in play by the trade that
  stocks each one (`MATERIAL_TRADES`, shopGoods.ts), only for spells someone in the party knows;
  containers have no item icon (they're a drag-and-drop accordion on the sheet's Inventory tab).
  Characters made before this get an empty pouch through a read-time repair in `getCharacter`.
  The `componentPouchGranted` flag keeps it one-time, so a sold or dropped pouch never comes back.
- Revivify's Diamond must be worth 300+ GP, so Chromatic Orb's 50 GP "Diamond" can't raise the dead.
- Jim's Magic Missile (AI source, a joke spell) was removed on purpose.

### Creature catalogue — confirmed design, 2026-09-27

Enemies are built in two steps: the encounter/dungeon call **conceives** each creature (display
name, `creatureType`, `size`, `targetCr`, `appearance`, no numbers), then `dungeon/creatureResolve.ts`
shows it the templates in its catalogue slot and reuses one (renamed, stats tweaked) or writes a
new one. Catalogue = `creature-catalogue.json`, keyed setting → tone → type → size → template
(`dungeon/creatureCatalogue.ts`). Intentional, don't re-flag:

- **Many display names, one portrait.** "Mechanic Zombie" and "Waitress Husk" are both the `zombie`
  template — same `portraitSrc`, drawn from the template's *generic* appearance, not theirs.
- **Only type and size filter.** Body-shape and rank (drone/elite, mindless/sentient) axes were
  tried in SCOPING and rejected as judgement calls. Zombie and vampire share `undead/medium`; the
  resolve call gets every template there as a one-liner plus full sheets for the 5 nearest by CR.
- **Type is never crossed.** A dracolich is Undead and never reuses a Dragon template — type drives
  spell hooks (smite vs Undead), and the template's type is forced onto the instance.
- **Templates carry no `actions`/`role`.** Role is picked per instance and its kit written fresh.
- **Nemeses skip the catalogue** — exact stat block, and a portrait stored against the nemesis in
  its campaign (`campaigns/<cid>/nemeses/<id>/portrait_01.jpg`, set as `portraitSrc` on creation in
  `effects.ts`). Drawn on its first return, reused after, deleted with the campaign.
- **Instances keep their own flavour `appearance`**; the template's generic one lives in the catalogue
  and is what the shared portrait is drawn from.
- **Every resolved block is complete** (`missingStatFields`): one repair retry, then the nearest
  template untweaked, then `FALLBACK_STATS` (which gets no portrait).


### Boss role, Multiattack and Recharge — confirmed design, 2026-10-20

Phase 0 of the boss overhaul (the full plan — body parts, battlefield actions, setback phases, Finish Him, loot,
clues — is phased; this is only the skeleton). Intentional, don't re-flag:

- **`Boss` is its own role** (`roleTemplates.json`), separate from Commander on purpose (Max may merge them later).
  It's the engine's call, never a model's: `toConcept` (manifest) and `creatureResolve.instance()` give it to an
  `isBoss` concept and strip it from anything else. Prompts that let a model pick a role use `PICKABLE_ROLES`.
- **Every dungeon creature now gets a role** from the manifest (`"role"` on each creature). Before this, none did —
  every generated dungeon creature played Infantry whatever actions it carried. Dungeons generated before
  2026-10-20 keep role-less creatures (Infantry), apart from the approach fix below.
- **An approach stops at its own manoeuvre's reach** (`approachStopFt` in `executionLoop.ts`): "Close and strike"
  walks into melee even if the creature also owns a 60 ft spell. The Pale Count used to stop 60 ft out (his AoE's
  range), out of reach of his own claws, and did nothing. A bare "Close to range" move still stops at the kit's
  longest reach (Artillery keeps its distance).
- **Multiattack** (`multiattack` on the stat block): one Attack action, N swings, each the best attack in reach; a
  felled target hands the rest to the next foe in reach. **Recharge** (`recharge` on an action, 5 = Recharge 5–6):
  spent on use, rolled back at the start of the creature's turn (`Creature.rechargeActions`). Engine support is
  for every creature; only the Boss prompt asks for them.
- **A creature's hit may deal several damage types** (`attacks[].extra`, 2026-12-17): one hit, one Reaction, one
  concentration check; each type meets its own resistances and wards (`combat/stateEngine/damageLines.ts`). A new
  damage hook that turns on the type must set `perType`. A GM's `written` attacks skip fitting and the damage caps on
  purpose (docs/CO-GM.md, Encounter Design).
- Castle Black's Pale Count (`saved-adventures/castle-black`, `pendingSpawns`) is the hand-set fixture: Boss role,
  Multiattack 2, Grave Chill Recharge 5. `combat/tactics/creatureKit.selfcheck.ts` covers all of the above.

### Boss short names — confirmed design, 2026-10-22

- **Two names, each for its job.** A boss has `name` ("Eldritch Golem of the Broken Vault") for introductions and the
  DM's narration, and `shortName` ("the Golem", or a given name alone, "Vorthe") for the fight. Line after line of the
  full name read as a stutter (Max, the golem test fight: 18 of 62 lines).
- **Written at generation** by the boss kit's appearance call; the engine drops one as long as the name, and gives a
  plain noun its "the" when the boss's own appearance or lore writes it in lower case (`theIfNoun`: "Hydra" back for a
  nameless hydra became "the Hydra").
- **Swapped in one place**: `postChat` replaces a fighting boss's full name with its short one in every chat line
  while its fight is live — the engine's lines and the model's alike — with a capital at a sentence's start and an
  article in front folded in (`shortenBosses`). Outside the fight nothing changes. No `shortName`, no swap.
- Backfilled by hand 2026-10-22: the test bosses (Golem, Ruth'k, Marrowfang, Vorthe, the Hydra) and the Pale Count
  ("the Count") in the Castle Black saved adventure and its campaign copy. Backups untouched.

### Bosses are bought for the party that reaches them — confirmed design, 2026-10-23

Max's design: "we create our own system for creating encounters… if we control the cost of things and how that cost
scales the more of it that gets added i'm confident we can balance it out." Intentional, don't re-flag:
- **Built whole at generation, refitted at milestones** (Max, 2026-10-23). Dungeon generation writes the whole boss
  (bossKit.ts `writeBossKit`): concept (lore, look, short name, body, weakness, then `behaviour` — how it fights, in
  prose, which every later call is told), its build bought for the campaign's characters as they stand, then its clues,
  written from its real moves and setbacks. Its lair actions are bought but wait for its room to be laid out. Each
  milestone refits it to the group coming (dungeon/bossBuild.ts `milestoneBoss`): a group within 2 rooms of its lair
  (`connectsTo`, else 25 cells), a group finding a `-boss-clue-` hidden dressing (`bossClueFound`), and last the fight
  itself (`bossesReady`). A refit (`refitBoss`) is the engine alone: numbers bought again, every piece's dice refitted,
  the first n of each written piece used and the rest kept in `build.spare` for a stronger party later. What a purchase
  pays for that was never written — a new set piece, setback, action, its lair actions once its room is known — is
  written in the background (`fillBoss`), once per purchase (`build.filled`). A fight that starts before that's done
  waits, the group shown the DM thinking. No characters at generation (or a dungeon from before): `kitStage: 'concept'`,
  built whole at its first milestone. A boss built before point-buy has no `build` and runs as it always did.
- **Lair or not is decided per fight** (Max, 2026-10-23). The manifest says whether the dungeon is the boss's home
  (`"lairs"`, stored as `lairsHere: false` when it isn't — a raider, a visitor). Fought in its room at home, lair
  actions are bought; anywhere else, they aren't, and their purse spills into its features and stats (`buy(…, lair)`)
  with its round damage no longer traded down for them — replaced, not filtered. Lair actions it already had are kept
  spare for home. A campaign boss met outside any dungeon will reuse the same refit with the lair off.
- **The pool** is each hero's XP for their next level, compressed (^0.35) and summed: four level 1s get 1200.
- **Bricks** (bossBudget.ts `BRICKS`): the nth unit costs base × n^k, so stacking one thing gets dear. Stats (HP, AC,
  to-hit/DC, damage, resistance) are in the party's own units — an HP unit is 12% of their round, AC starts where they
  hit it on 11+ — and priced with the pool, so a level 20 boss has a level 1 boss's shape, scaled; features (action,
  set piece, setback with its moveset) have fixed prices, so the pool's growth buys more of them. Two purses: 40% stats,
  60% features, so a feature coming into reach never takes HP or damage away.
- **A lone hero's boss deals ×1.5 a round** (`SOLO`, toNumbers): its areas catch one hero, not two, and its legendary
  points come four times dear — solo bosses dealt 45-79% of their HP against the 80-130% asked; two and three heroes
  were in band already (calibrate, 2026-10-29: solo 267→282/300, every other size unchanged).
- **Fairness rules in the numbers:** its round split into attacks of at most 40% of a hero's HP; an action or set piece
  hits one hero for at most 45% of theirs; a whole round at most 0.9 of one hero's HP (`ROUND_CAP`); it never resists
  a damage type that's 40%+ of the party's damage (`theirDamage`). Its weakness refunds points priced against the party
  (`refundFor`: worth nothing if they can't exploit it).
- **The party is measured on what combat runs** (`measureHero`): their AC with any self AC spell that lasts the
  adventuring day (Mage Armor's 8 hours, `dayLongAc` — cast before the first door, so a wizard reads 16, not 13; to-hit
  is bought against it, so it no longer makes bought fights easier), their best weapon or damage cantrip, Sneak Attack,
  monk strike, Dueling, Archery, Rage — not Extra Attack or anything combat doesn't do yet (CLAUDE.md: count new ones).
  Their real Average Damage per Round (Scores: `turnsTaken` / `turnDamage`, counted from 2026-10-23 — older damage has no
  turns to divide by) blends in after 20 turns.
- **The engine owns the numbers.** HP, AC, to-hit, DC, multiattack are set outright; the model writes the boss's own
  attacks, actions, set pieces and phases, and `fitDice` refits each to what was bought, keeping its own die. Its CR
  becomes the one its **whole threat** matches (`effectiveCr`: HP with setback and legendary toughness, and every damage
  it deals a round — attacks, actions, set pieces, legendary, lair — from the fight model), so the XP it gives, setback
  sizes, DCs and reinforcements, loot, parley and a nemesis's return read what it really is. Its basic attacks alone read
  a level 10 boss as CR 4; whole threat reads CR 13, the 2024 DMG's High budget for four level 10s. A bought
  boss fires every setback it paid for (combat/setback.ts).
- **Measured** (experiments/boss-build/calibrate.ts): the 10-question checklist (bossBudget.ts `checklist`: 4-6
  rounds, 80-130% of party HP, no expected one-shot, 45-75% hit both ways, 35-65% saves failed, no brick over 40% of
  the spend, never weaker or fewer features than a level down, 95%+ of the pool spent) — 199/200 on the modelled party,
  195/200 on the real one at four heroes. On 20b, 8 bosses at levels 1-10: own attacks 7/8, set pieces and setbacks with
  movesets as bought 8/8, no fallback setbacks, ~25 s a build. Gaps: Laterbase "Boss point-buy".

### Dungeon fights are bought for the party at session start — confirmed design, 2026-10-28

Max's design: generation decides *who* lives in a place and *where* they fight; the engine buys *how strong* for
whoever actually turns up. Intentional, don't re-flag:
- **The roster** (dungeon/rosterStage.ts, stage D0): 3-5 kinds of ordinary enemy per dungeon, each one catalogue
  template (`RosterVariant.block`), the roles it may be bought as (a soldier may be Infantry or Ranged, never Artillery
  — a caster is its own kind), a rank (minion / regular / heavy), its side and temperament. Each kind × role gets a kit
  from its own call: attacks, the actions the role is nothing without (a Healer's heal — free with the body), and an
  ordered ladder of up to 3 upgrade pieces. `weights` (template stats against `crSpace`, each on its own, 0.5-1.5)
  steer what its upgrades buy: a low-AC, high-HP kind buys HP, not armour.
- **Placement** gives each fighting room a tier — low / moderate / high / deadly — the kinds found there, and an
  optional story reason (`RoomEncounter`). Room contents no longer write creatures. No party size anywhere: the crawl's
  Party Size field is gone.
- **The buy** (dungeon/encounterBudget.ts): the tier is a share of the party's HP the fight should take (`TIER_BAND`:
  low 20-35%, moderate 35-55%, high 55-80%, deadly 80-105%, a seeded point inside it per room — doubled 2026-10-29 after
  play read easy; the 2024 DMG's own budgets come out at 35-80% low/moderate for four heroes on the same model). The shop buys by value per point — bodies on a cost curve per role and per kind
  (base × n^k, counted per four heroes), stat bricks and ladder pieces per group, heavies upgraded first — **until the
  expected fight (`expectEncounter`) reaches its target**, skipping anything that would pass the band or make it run past 5 rounds (a fight the story's fighters already make
  long can still be made harder, never longer). Not a
  fixed pool: a fight's threat grows with the square of its bodies, so a pool can't land every party size (measured:
  ≤90% best case, 2026-10-28). Stats are per hero (a body's HP is a share of one hero's round, its turn a share of one
  hero's HP, capped at 45%), so a bigger party meets more bodies, not bigger ones. Above low, two roles first when they
  fit. Selfcheck: 98% of 11,520 checks over 3 rosters × 4 tiers × parties 1-8 × levels 1-20 (most misses: a low fight
  over in under 2 rounds).
- **When** (dungeon/encounterBuild.ts): every session start (sessionStart.ts, before the recap) buys each
  room not yet fought for the whole party; again each later session start until any of its bodies is discovered —
  then only its numbers are refitted, the count the party saw stays. A dungeon made mid-play is bought on the spot
  (effects.ts). A fight starting refits its room for the group in it (`groupOf`) and marks it `fought`: never touched
  again. One stat block per group, placed per body; a fighter that bought an action gets the Boss role's cast-only
  manoeuvres before its own. Dungeons from before have no `encounter` and keep their creatures.
- **The story's own fighters** in a room are bought first, as written (`EncounterGroup.base` keeps their block, so
  re-buys don't drift); a talker keeps `meets`/`regard`. The boss, bystanders (Civilian) and the party's side are left
  alone; the boss room's adds are their own pool, separate from the boss's.
- **Every bought body attacks on sight.** Talking one down is parley/recruit, gated by its kind's temperament.

### Legendary actions, legendary resistance and lair actions — confirmed design, 2026-10-23

Bought like every other brick (dungeon/bossBudget.ts), run by combat/legendary.ts. Intentional, don't re-flag:
- **Legendary actions are points, not moves** (Max: "buy legendary action points which can be used on actions it
  already has"). After any other creature's turn the boss may spend one on Move (half its Speed, no Opportunity
  Attacks), Strike (one of its attacks) or Cast (one of its actions, off recharge) — each once between its own turns
  (2024 rule), points back at its turn's start (`refreshLegendary`, runEnemyAI). The engine picks, no model call: Strike
  the weakest hero in reach, else Cast, else Move out of a press of 3+ or to the nearest hero — and keeps the point when
  it's already where it wants to be. At most heroes − 1 points; cheaper the bigger the party (× 4 / size).
- **Legendary resistance** turns a failed save into a success, spent only on a save that would lay a condition — never
  plain damage — on both save paths (rollSavingThrow, and spell saves in socketHandlers/combat.ts).
- **Lair actions** are its room acting at the top of each round (`LairActionHook`, beforeRound), cycled, landing at once
  through the set pieces' own landing (battlefield.ts `landArea`). Written in the build stage from the room exactly as
  listed (roomKey), a nudge (a tenth of a hero's HP), not a second set piece. A boss with no room (a test arena) buys none.
- **How they're paid for** (Max: "knock 5% off each and add a final 10% for lair and legendary actions"): the pool has
  three purses — stats 35%, legendary and lair 10%, other features 55% — and each lair action also takes 25% off its
  regular damage, each legendary point 10% (`TRADE`): 10% of the points alone barely moved its threat, since the last
  points bought are the dearest. Calibrated on the 15-question checklist (five new questions for what these are for:
  enough turns against a big party, an answer to control from level 5, variety, its room in play, the points ceiling):
  2019/2100 across party sizes 1-6 and the modelled four; six heroes now land in the band (81-124% of their HP).
- A setback can grant one (`legendary: true`, setbackCommands.ts).

### Boss setbacks are composed, not picked — confirmed design, 2026-10-22

- **Why:** setbacks were one of four fixed kinds the model picked freely, under one example (a hag whose "green mist
  pours out") — every boss's phase two came out the same mist (the Pale Count's blood mist, the hydra's miasma).
- **A boss has its own templates** (`EnemyStatBlock.templates`, 2-3 role templates — its role stays Boss, and its
  movesets are untouched). Each role in `roleTemplates.json` carries a `setbackArchetype` (who such a fighter is and how
  its turn goes — a hint, never a menu) and a `setbackFallback` (a whole setback used when composing fails).
- **Two calls, Planning VDM** (`composeSetbacks`, dungeon/bossKit.ts): the concept call picks its templates and writes
  each setback's name, line and idea from its lore — told what the fight can change, shown no example setback — in
  labelled lines; then one commands call per setback turns the idea into `SetbackCommand`s (`when` + `effect` +
  optional `rounds`). The kinds are listed in a fresh order each call (fixed order: the first two went on nearly
  every boss); a name built on a bare word of power or a line opening "Feel the…" is sent back with why (`genericIn`).
- **The engine runs and sizes them** (combat/setbackCommands.ts). `readCommands` mends a small model's slips (snake
  keys, "slowed", a bare condition → a save, durations of 999/null, a trigger "for 1 round", an unknown spawn kind,
  duplicates, resistance capped at two types). `applySetback` runs each on existing hooks plus two small trigger hooks
  (`SetbackOnDamageHook` on_hit / on_hit_taken, `SetbackOnTurnHook` start_of_turn / party_turn). **Every number is
  the CR's** (`sizes`, from crSpace), never the model's. Extra damage always rides its hits, damage back always its
  being hit; lasting changes switch on the first time their trigger fires; repeat spawns stop after two. A save goes
  to the hero it hit / who hit it / whose turn it is, or every hero now and on its own turn. Creatures now have temp HP
  (`Creature.tempHp`, used before HP, never saved). Only a save at the start of the heroes' own turns gets a rules line.
- **Setbacks can change their room** (2026-10-22): `light` (dark / dim / bright), `tint` (#rrggbb) and `air`
  (fog / embers / motes — the room's `environmentVfx`) on the boss's room. Light goes through the one light model —
  `DungeonRoom.light` wins over exposure in shared lights.ts `illuminationAt`, so "dark" (0.1, at/below the darkvision
  threshold) gives real Disadvantage without darkvision or a light; it also puts out what glows in the room (props'
  `emission`), while a hero's torch or spell still lights it — that is the party's answer. The tint is a 'color' wash
  over the floor (client canvas/lighting.ts). All of it comes back after its `rounds` (RoundExpiryHook `onExpire`) or
  when the boss dies (`SetbackOnDeathHook`, onKill), whichever is first. A per-change "on_death" flag (stays vs dies)
  was built and tried: 20b never wrote it (0/55), so every room change dies with the boss. Weather (rain, snow) is the
  campaign sky's, not a room's, so a setback can't change it.
- **Measured** (20b, 50 mock bosses, 95 setbacks, `experiments/boss-gen/setback-pool.ts`, scored by a word check):
  concept usable first try 50/50, commands 88-90/95, fallbacks 1-2, names on a bare word of power 50% → 9% over four
  rounds (twice at 9%), no trigger cut to one round, no duplicate commands. Brute still the most picked template
  (34-37 of 50); a rule against it made names worse and was taken out.
- Data, 2026-10-22: the Pale Count recomposed on 20b ("Candle's Collapse": temp HP, then help each turn) in the saved
  adventure and its campaign copy (backups in the session scratchpad); the old test bosses deleted.

### Boss set pieces in the room, and loot on the body — confirmed design, 2026-10-22

- **A telling is the wind-up, never the result** (`TELL_RULE`, bossKit.ts): "vines snapping up to snare the party" read
  to Max as the attack already landed. Generation also writes them **body-only** (`BODY_ONLY`) — where it will fight
  isn't known, and a swamp hydra's water and reeds read as invented on the stone test arena.
- **Re-dressed for the room, once a fight** (`dressForRoom`, combat/battlefield.ts): started at the boss's first turn,
  awaited before its first telling or setback line. One Playing-VDM call gets the room as an explicit list
  (`roomKey`, dungeon/index.ts: material, open or enclosed, every discovered thing in it counted, its dressing) and
  writes fresh tellings and setback lines that use only that and the boss's body. It is told what each move *is*
  (shape, damage, condition) — never its first tellings, which 20b reworded swamp and all — and answers in
  `Name: telling` lines, because its JSON broke on curly quotes. Heroes are "you" or "the party" (it invented a wizard
  and a paladin). Asked once more if any set piece came back short; whatever is still short keeps its generated text.
  New objects on the live creature only — the saved boss and the dungeon's stat block keep what was generated.
- **Loot stays on the body** (`awardBossLoot`): nothing is posted at the kill. A hidden loot entity (search DC 5) is
  left where the boss fell, its `contents` line telling the DM what the weapon is and where it lies, and the built
  weapon on it as `prepared`. A pickup that names it hands over that weapon, magic bonus and all (`takePrepared`,
  dungeon/runtime.ts, punctuation-blind) instead of the item formatter's guess. No map: its killer takes it at once.
- **Part names read as words**: "head5" → "fifth head" (`partName`), and parts sharing a name — with each other or
  the body plan's own — are numbered ("tendril", "second tendril"), so each can be aimed at.
- A boss buffing itself "raises Vine Shield", not "bolsters the Hydra with".

### Body parts and strikes — confirmed design, 2026-10-20

- **A hit that breaks a part is told as the break** (Max, 2026-10-21): the attack result carries `partBroken`, and the
  flavour line narrates the limb giving way (`imagePrompts.ts` breakShown) instead of "it fights on".
- **Rules lines only where the table must act on them** (Max, 2026-10-22). Gone: the break's rules line ("Right leg
  broken: its speed is halved…"), "has new tricks — and hits harder", the enrage's "now attacks 3 times a turn" and the
  harden's "AC rises by 2" — the fight shows them. Kept, dimmed (`rulesNote`): a setback hazard's "From now on, at the
  start of each of your turns: CON save…", and a stopped set piece ("…is stopped — why").
- **Flavour lines post in blow order** (2026-11-18): every per-hit/spell flavour goes through `postFlavourInOrder`
  (imagePrompts.ts), so a hero's slow model line (a part break) no longer lands after the enemy's next blow. Engine lines
  (mastery, "has perished") are instant and can still come before a flavour line.
- **A hit line ends on the blow** (Max, 2026-10-22): the flavour prompt no longer tells the model the target "is still
  standing and fighting" — 20b said it back on every hit ("the golem stays standing") — and it's told never to say a
  target stays up or survives. 0/10 on 20b after.
- **A set piece's landing is told** (`landingOf`, battlefield.ts): one model sentence of the move striking where it was
  aimed (no people, the room's things only, carrying on from its warning), then who it caught and how in the engine's
  own words (`faredLine`: "Gia is caught full on and knocked prone. Bex gets clear." / "It catches no one."). Left to
  the model, 20b named the wrong heroes, made a graze a collapse, and invented a party when it caught nobody.
- **The hover hit chance comes from the server** (`combat:attack:preview`, `previewPlayerAttack` in
  socketHandlers/combat.ts), asked once each time the cursor enters an enemy. It shares the to-hit lines and the
  Advantage/Disadvantage sources with the real roll (`weaponToHit`, `weaponModeSources`, `spellModeSources`), plus
  the AC with every acModifier hook and cover. Dice on the roll (Bless, Bane, Blade Ward) count at their average
  (1d4 = 2.5). The part menu shows each part's odds (its AC mod added). Not counted: beforeAttackRoll hooks
  that change the numbers after the die, and Lucky's reroll. The client used to do its own math, with no
  modifiers or Advantage and only the base AC.

Boss plan phase 1 (`combat/bodyParts.ts`). Intentional, don't re-flag:

- **Every creature has parts, the body is not one.** Anatomy comes from its `bodyPlan` (biped, quadruped, winged,
  serpent, amorphous), or a guess from its creatureType when the block has none. A boss's `parts` lie over it by name
  (its "right arm" carries Withering Grasp) or add to it (an eye stalk).
- **All numbers come from the part's kind** (`PART_KIND_RULES`): HP share, AC modifier to aim at it, and what
  breaking it does. A model only names parts and what they hold.
- **HUD aiming (2026-10-21).** Right-clicking an enemy in reach while a weapon or single-target attack spell is
  aimed opens its part list (shared `partSpecsFor`); picking one sends `targetPart` (AC + the part's modifier). A plain
  click rolls against the body's AC, and on a hit `partStruck` lands it on a random unbroken part too — that part
  takes the damage alongside the body and goes into the prose. A miss names no part. Breaking a part by random hits
  is intended.
- **A hit on a part also hits the body**, for the full amount, and still does once the part is broken. A part breaks
  once. Its effects land on the whole creature through existing hooks: AC down (`AcModifierHook`), speed halved
  (`SpeedModifierHook`), Disadvantage (`grantDisadvantageSelf*`). Whatever it held is gone (`Creature.lostAbilities`,
  which the AI and opportunity attacks skip). The fight's end drops the hooks with everything else.
- **Strike vs improvised, chosen by the improvised resolver.** "I swing at its sword arm" or "I fire bolt its eye
  stalk" is a `strike`: chat's `resolveStrike` sends it through the real `resolvePlayerAttack` /
  `resolvePlayerSpellAttack` with `targetPart` (real weapon, real AC plus the part's modifier). "I kick the brazier
  onto it" stays an improvised `attack` with the model's DC (it can carry a part too). Chat strikes check weapon
  reach themselves, because the HUD is what normally gates it.
- **Players see part names (the right-click menu) but not part HP or broken state** — only the log line
  ("The Goblin's right arm is broken!") tells them. A broken part is still listed and still pickable.

### Battlefield actions — confirmed design, 2026-10-20

- **Tellings are prewritten** (2026-10-21): the BA call writes 4 tellings of each tell (`telegraphs`), and the engine
  takes them in turn (`tellingOf`) — no model call mid-fight, never the same words twice running. A boss written before
  that keeps the old one-call rewording. **A landing plays out** (`LANDING_PAUSE_MS`, 1.6 s) before the boss's turn
  goes on, so its attacks never read as the set piece hitting someone who stepped out.

Boss plan phase 2 (`combat/battlefield.ts`). Intentional, don't re-flag:

- **Readied at the end of the boss's turn, landing at the start of its next**, before it acts. Then it takes its normal
  turn. With nothing pending and its cooldown at 0 it readies the next action; otherwise the cooldown ticks down. Every
  action is used once before any repeats.
- **The cooldown is the engine's** (`battlefieldCooldown`: average damage, area size, whether a save halves it), never
  the model's. Cancelled actions start their cooldown too, so a stopped breath isn't readied again straight away.
- **The area is fixed when it's readied**, aimed by the AI's own `bestAreaPlacement` to catch the most of the other side.
  It's painted as red hazard cells tagged `BATTLEFIELD_CELLS`, so it's cleared on landing, on cancel, when the boss
  dies, and at the fight's end. Whoever is still in those cells when it lands rolls the save, the boss's own minions
  included.
- **It may move into position first** (`moveFt`) without provoking Opportunity Attacks (it's flagged Disengaging only
  for that walk).
- **Ways to stop it:** the boss can't act when it would land (Stunned, Incapacitated, Paralysed...); the part holding it
  breaks; or an improvised attack the resolver marks `interrupts` lands (sand in its eyes). Hitting it with an ordinary
  weapon or spell doesn't stop it.
- **The telegraph is posted as the Virtual DM**, so it's voiced when a voice model is on. The landing line is a plain
  Combat line.
- **It lands with the spell visuals** (`combat:spell:vfx`): cone and line draw as themselves, sphere and emanation as an
  explosion, in the damage type's element (force for blades and claws). No custom effects yet.
- **A condition it lays has the boss as its source**, through the same `recurringDamage` hook a spell's caster uses, so
  Frightened gives Disadvantage while the boss is in sight and blocks moving closer. A bare condition with no source
  did neither (Max's playtest 2026-10-20).

### Setbacks (a boss's phase 2) — confirmed design, 2026-10-20

- **The fight turning breaks its focus** (2026-10-21): a setback stops whatever BA it had readied
  (`cancelBattlefieldAction`); an enrage then readies a fresh one at once. A phase's moveset must be NEW moves — one of
  its own attacks again is refused and retried (`bossKit.ts`).

Boss plan phase 3 (`combat/setback.ts`). Intentional, don't re-flag:

- **How many is the CR's call** (`setbackCount`: 1 at CR 0-4, 2 at 5-10, 3 above), not the stat block's. Extra setbacks
  are ignored. The thresholds split its HP evenly: half; two-thirds and a third; or the quarters.
- **Each fires once, in order**, from `applyDamageToCreature`. One big hit through two thresholds fires both. A boss
  killed outright never turns.
- **Kept deliberately light: four effects.** `hazard`: a save or take damage at the start of each PC's turn
  (`SetbackHazardHook`, owned by the boss, so it goes when the boss does). `reinforcements`: Infantry summoned beside it.
  `enrage`: +1 Multiattack and its next set piece readied at once. `harden`: AC +2. Max wants the framework first and
  more depth later.
- **Every setback also adds a moveset** (`movesets`, one per setback, written by the boss kit call; appended, not
  swapped — Max, 2026-10-21): it keeps its own tactics and actions, gains the phase's new actions, and its one or two
  roles add their manoeuvres with every move/dash/disengage stripped, so its base role still decides where it stands.
  Swapping used to hand the Count to Artillery, which disengaged from Gia (a melee hero) every turn and never cast. +1
  to hit and +2 damage per phase. Creatures with nothing in melee now act before they back off (`STEP_BACK_SCORE`): backing off first used to
  walk Artillery out of its own spells' range.
- **Disengage is a creature's last resort** (`DISENGAGE_SCORE` 0.9, Max 2026-10-21): it spends the action, so it ranks
  under every real action and only wins when there is nothing else worth doing (a Civilian). A caster in melee casts
  its save spell point-blank (no disadvantage) and backs off after, taking the OA. It used to be 25, above everything.
- **Intelligence sets how surely a creature picks the best option** (`pickByWits`, executionLoop.ts): real options
  (score 1+) within INT/18 of the best form a pool, one drawn at random. INT 18+ always the best, the Count's 13 ~72%,
  a zombie's 3 nearly anything. Party allies play their player's tactics exactly.
- **The line is the boss's own, voiced** (posted as the Virtual DM). The rules text after it is the engine's
  (`explain`), so it always matches what actually runs.

### Finish Him (a boss's finale) — confirmed design, 2026-10-20, reworked 2026-10-21

- **Dangers alternate** (Max, 2026-10-21, after the golem's fist ran four beats): one carried on and made worse, then a
  different one from its own kit (`Cinematic.moves`: its attacks, actions and BAs, less what a broken part took).
- **Questions take two passes**: a one-word call (`isQuestion`) decides question or move first; only a move goes to the
  judge. The DM answers with authority — two to four plain sentences deciding and painting what is happening, never
  "that hasn't been described" — with no "what do you do?" after it; a blank answer is asked again. Answers are kept
  apart in the history (`DM answers:`, `X asks:`), so the moment a reply answers stays the beat.

Boss plan phase 4 (`combat/finishHim.ts`). Intentional, don't re-flag:

- **A boss at 0 HP freezes the fight into its finale state** (`encounter.cinematic`). The client swaps the combat HUD
  for the fatality meter (`FatalityMeter.tsx`: the meter and whose move it is, nothing else; the DM's typing shows in the
  adventure log, through the judging as well as the writing), it's nobody's turn, and actions, moves and end-turns are all refused
  server-side. Its death is held back too: `creatureDied` (turn order, hooks, the "boss dead" fact, morale) runs only
  when the finale actually kills it.
- **It's story, not dice — and it's a game.** Every reply is scored by a judge, the same pattern as the hostility meter:
  the model answers, the engine owns the numbers. A checklist (`FINALE_CHECKLIST`): five categories — plays along /
  faces the danger / grounded / adds to the story / style (flourish, sacrifice and style) — of ten yes/no questions
  each, the category's score its yeses. Yes/no, not 0-10 scales, because on 20b a 0-10 score swung 0 to 8 on the same
  reply, and checklists are the published fix (CheckEval, EMNLP 2025). The average lands in Powered by the Apocalypse's
  three tiers (Max, 2026-10-21): **strong** (7+) climbs +0.2; **weak** (4-7) climbs +0.2 *at a cost* — the danger
  lands for real and the `cost` beat shows it working and what it cost; **miss** falls −0.2 and the danger lands.
  Fiction first: under 3 yeses on facing the danger is a miss whatever the average ("I roll around crying" is
  believable, so it scored yes on grounded). The kill answer to "How would you like to do this?" is never judged.
- **What the judge sees:** the moment, the reply, the hero's spells and gear, and the party's earlier replies, which
  can override the gear ("with my free hand" after dropping the sword is fine). Creative use of spells and gear is
  judged as a dramatic beat, not by the rules text. Its reason is an honest critique, and every reply's scores and reason
  go to the day's log. On 20b, asking for a "harsh critic" made the scores harsh too, failing good replies.
- **Ownership is the engine's, not the judge's** (`whatsMissing`). The judge only lists what a reply uses (spell, item,
  creature, body, scene). The engine checks that list against the hero's spells and gear (minus anything an earlier
  reply lost), and a reply calling on something they don't have fails, with the fail beat telling them so. Asked to
  weigh ownership itself, 20b failed a shield it had listed in front of it. An all-zero or unreadable answer is asked
  once more: small models collapse to zeros on good replies, and an unreadable one falls through to full marks. A
  spell they don't know still counts off a scroll or wand they carry.
- **Measured** (2026-10-21, 20b, 30 runs × 22 replies, `experiments/boss-finale/judge.ts`, the checklist): 647/660
  right (the 0-10 judge: 645). Playing along 179/180 (all strong but the scroll: weak 18, strong 11), flair 30/30,
  doing nothing 56/60, off topic 30/30, things they don't have 143/150, earlier-reply hands 59/60, kills too soon 90/90,
  questions 60/60. The strong runs among the wrong ones are the judge leaving the thing out of `uses`, so the engine
  never saw it. About 10 s a call on 20b, one at a time: 30 reps of the probe is ~1h50.
- **Engine checks added 2026-10-22.** (1) A spell cast by name ("I cast Fireball", any catalogue spell after a casting
  verb — `spellsCast`) is added to `uses` when the judge left it out, and still checked when the judge call fails
  outright (the full-marks fallback let a Fireball through). Spell names with no casting verb are just words: "I jump"
  is not the Jump spell. (2) facesDanger's first question ("does the hero act?") is its own gate (`acts`): a no is a
  miss whatever else scored. (3) Knowing a spell matches whole words: Light no longer counts as Lightning Bolt.
- **Re-measured** (2026-10-22, 20b, 30 × 22, before the fallback fix and the Light fix): 637/660, with **4 calls at
  once**. Everything held but "I roll around crying" (13/30 failed; 26/30 last time) and the not-hers leaks: one
  Fireball and two of the crying passes were the failed-call fallback's flat 10s, a wolf strong 3/30, a crossbow 2/30.
  Run alone one at a time the same crying case failed 22/30, so **parallel calls on LM Studio move the judge's
  answers** — the probe now runs one at a time unless `PARALLEL` is set, and parallel is only for quick tuning. ~6 s
  a call 4-wide vs ~8.5 s alone. The crying leak is the judge answering yes to "does the hero act?" on it.
- **Tuning pass 2026-10-22.** (1) The first pass (`readReply`, one word, the call that was already there) now answers
  question, move or **nothing**; nothing is a miss (`acts: false`). (2) "my <weapon>" in the reply is read off the text
  (`weaponsOwned`) and checked like the spells; someone else's weapon ("the spear from his grip") isn't. Pets aren't —
  Laterbase. (3) The danger line used to end "…before it can reach you" on a blow it had already landed: the prompt
  now asks for it still coming (no example — a "tail" example grew the vampire a tail in 4 of 8 beats), and
  `dropBeforeItLands` cuts the phrase. **Measured** (20b, one at a time, 5 reps, does nothing / not hers / plays along /
  flair): 69/70; the one miss was a failed judge call's full marks (empty replies, ~1 call in 100). Prose, 2 runs: no
  "before it lands" in 8 danger beats.
- **The engine decides, not the judge,** on three things. Kill-too-soon comes from kill words alone (`overreaches`): the
  judge's own call flagged spells it couldn't place as killing blows. A line ending in "?" is a question (`asks`). And
  gear an earlier reply threw, dropped or broke is shown as lost (`markLost`), because the judge read past "the latest
  reply wins" on its own.
- **The judge probe** (`experiments/boss-finale/judge.ts`, 22 replies against Gia's sheet, `ONLY=` to pick groups, never
  `GROUPS=`, which is a bash variable) is how to check a change.
- **A boss that can speak** (INT 6+, not a beast, ooze or plant: `canSpeak`) talks to the heroes in the finale. Every
  boss grows more desperate as the replies go on, in what it says or, if it can't speak, in how it moves. A weak hit
  or a miss lands the danger for real: the boss's hardest attack, never taking a PC below 1 HP. The meter
  runs −1 to +1 from 0, with no combos. Max's calls, 2026-10-21.
- **A failed reply still happens in the story**: the fail beat must open with the hero's move, then show it falling
  short for the judge's own reason (a dazzle of Light that's only light), so the dip on the meter reads as their move
  failing, not being ignored.
- **"I kill him" too soon is `overreach`**: turned aside in the story, −0.2, and the danger lands. Cutting off a limb
  is fine. A question ("help me picture where he is") is answered in the story and costs no attempt.
- **The cap is max(12, standing PCs) replies**, room for a long finale (Max, 2026-10-21). Above 0 at the cap counts as +1; 0 or below counts as −1.
- **+1:** the killer gets "How would you like to do this?", even with minions still up. The boss dies on their answer,
  then victory, or the fight resumes.
- **−1: the comeback.** A blow on every standing PC (its strongest set piece, or two of its hardest hits), never below
  1 HP. Then a d20 against its bravery decides: it flees (leaves the fight, takes its loot with it, becomes a nemesis)
  or it makes a last stand (back up with 25% HP, `lastStand`). When a last stand falls, it goes straight to "How would
  you like to do this?" with no second finale.
- **The rotation:** the killer first, then round the standing PCs, one reply each. NPC allies and downed PCs get none.
- **Nothing is prewritten.** Each beat comes only from the boss, the heroes' moves so far, the beat being answered,
  and the dangers the boss has used (named by the model itself, so the next beat finds a new one). The game adds only
  the questions ("<Name>, what do you do?", "How would you like to do this?"), as literal strings. The DM shows as
  typing (`dm:thinking`) while a beat is written.
- **The boss looks alive until the finale ends it**: its skull is held back, the killing blow gets no flavour line
  (`finaleTells`), and the after-fight line leaves it out.
- **The boss's death breaks its side's nerve** (`parley.ts` `bossDown`): morale DC +8 instead of +3, and faith no longer
  steadies anyone or exempts the devoted.

### The boss kit call and boss loot — confirmed design, 2026-10-20

Boss plan phases 2-5 share one generation step (`dungeon/bossKit.ts`).

- **The boss's kit is a set of focused calls, each with one job** (reworked 2026-10-21, Max's call), made after the
  batched stat-block resolve (`manifest.ts` resolveRoomCreatures). `lore.md` first (who it is, from the dungeon's
  story); then side by side `stats.json` (its OWN attacks and actions, replacing the resolve's — the Boss role example
  "Grave Chill" was being copied onto every boss), `parts.json` (its plan + only parts beyond it), `battlefield_actions.json`,
  `setbacks.json` (setbacks with their movesets) and `loot.json`; then `weakness.json` (may name a part); then
  `clues.json` and `holds.json` (which part carries which ability). Each file lands in
  `campaigns/<cid>/creatures/<boss>/` (a test boss: `test-bosses/<id>/`). One call doing it all skimmed past whole
  sections on 20b, and medium reasoning made it drop more (no set pieces, no loot).
- **The engine checks every piece and fixes format, not content**: a save written in full, dice with their type after
  them ("1d6+3 necrotic"), a hazard missing its save or damage (CON, 2d4), lore written beside the weakness. Real gaps
  get a retry naming every gap at once; set pieces get three tries. `settle` only gives a buff/debuff without its effect
  a d4 — the engine never raises damage (Max, 2026-10-21: help the model understand the space instead).
- **A boss's CR is the engine's** (`dice.ts` bossCr, 2024 DMG): the biggest CR whose XP fits a High-difficulty budget
  for the party at the level it reaches the boss — one above its start (Max: a level 1 party is level 2 by its boss).
  Four level 1s → CR 3. The 2024 books print no CR-building table, so each focused call is told the CR's space
  (`crSpace`: HP and damage a round fit to the 2024 Monster Manual, AC/to-hit/DC from the 2014 DMG table, AC +1) and an
  INT key; the stats call owns HP, AC, scores, resistances and vulnerabilities, held to 0.75-1.5x the HP (less when it
  resists all weapon damage), AC and to-hit at most +2. Set pieces must be new moves averaging 3/4 of a round or more.
- **Order**: lore → appearance → stats + parts → set pieces, setbacks + movesets, loot → weakness → clues + holds. A
  leg holds only leg moves (kick, stomp, leap…). Every prompt carries a size key so lore and looks fit the space.
- **Measured** (`experiments/boss-gen/score.ts`, 5 bosses from Castle Black's story on 20b, 14 yes/no checks each):
  the single call 52/70, the focused calls 64-69/70 as the checks got stricter (set pieces beating its own round is the
  usual miss). About 19 s and ~15k tokens a boss on 20b (11-14 calls).
- **Every creature gets a body the same way**: a new catalogue template's plan and any parts beyond it come from one
  batched call (`creatureResolve.ts` bodiesFor, `dungeon/parts.ts` PARTS_RULE — the boss's own wording), kept on the
  template so a reuse never asks again. A goblin or a vampire is just a biped; `amorphous` is the "nothing but a body"
  plan.
- **Loot is a weapon its killer takes** (`awardBossLoot`, run when the fight is won — at once if the boss was the last
  enemy, otherwise at the later victory). The model writes the base weapon's real stats and the story; the +N is the
  engine's, from CR (`lootBonus`: +1 to CR 8, +2 to 15, +3 above), priced by 2024 rarity. Its `extras` (Misty Step once
  a day, +1d4 necrotic) are narrative, written into the description until a loot builder runs them — Max's call.
- **A magic weapon's +N now adds to damage too** (2024 PHB), in `resolvePlayerAttack` and in opportunity attacks. It
  used to add to the attack roll only. It shows in the log's flat damage bonus.

### Creature size on the map — confirmed design (Max, 2026-10-21)

- **Every creature has a size** (`EnemyStatBlock.size`, required): its space on the map — Tiny, Small and Medium 1x1,
  Large 2x2, Huge 3x3, Gargantuan 4x4 (`SIZE_CELLS`), anchored at its **top-left** cell. An old save without one loads
  as Medium (`Creature.from` takes a `SavedStatBlock`). Summons are Medium, familiars Tiny.
- **Generated creatures stop at Large for now** (`DUNGEON_MAX_SIZE`, `capSize` in `toConcept` and the encounter
  concepts; the prompts list Tiny-Large). Huge and Gargantuan are built in end to end, held back by Max's call.
- **Distance between two creatures is nearest cell to nearest cell** (shared `gapFt`; `planEvaluator.gapBetween`,
  `proximity.withinFt`): a Large creature is in reach from any side of its square — reach, opportunity attacks,
  grapples, the AI's range and approach. An area catches a creature if any of its cells is inside (`creatureInArea`,
  battlefield landings by footprint). Hero-to-door/prop/cell measures stay one cell (heroes are Small/Medium).
- **Its whole square moves**: `findPath` takes a size (and a goal — an approach ends at the first spot in reach of its
  quarry's whole body), so a Large creature can't pass a gap narrower than itself; shoves move the whole square and aim
  from its centre (`resolveForcedMovement` size). Occupancy counts every cell of every body (`takenCells`,
  `occupiedCells`); placement reserves whole squares (`findFreeCell` size, `placeEncounterEntities`).
- **Client**: a creature's token is drawn at its square's centre, as wide as the square; hit-tests, range rings and
  AoE targeting use its footprint (`canvas/tokenSpace.ts`). The DM's combat and room lines carry its size.

### Test Battle page — party, bosses and generated bosses (Max, 2026-10-21)

- **Two columns** (`AdminTestBattlePage.tsx`): the party on the left (quick party / one class, a premade, or the
  journey), enemies on the right (teams counted by role, Boss never counted, and one picked boss).
- **Premade heroes** (`testBattle/session.ts` `PREMADE_HEROES`, Gia only) are copied from their real campaign into the
  roster, and every session makes them hard to kill: 500 HP, 50 supreme potions, fresh as after a Long Rest. They keep
  their own XP. This replaced the old one-button "Boss test" (and the `bossTest` world flag).
- **Bosses** (`testBattle/bosses.ts`): the Count from Castle Black, plus every generated boss, kept in
  `test-bosses/<id>.json` until deleted. A boss fights with Team 1, or alone.
- **A generated boss is made the dungeon's way**: conceived in the manifest's own words (`CREATURE_FIELDS`, `BOSS_RULE`,
  exported from `manifest.ts` — the dungeon prompt is byte-identical), then `toConcept`, `resolveCreatures` and
  `writeBossKit` unchanged, on the `dungeonGeneration` provider. No portrait and no clues (no rooms). Streamed to the page
  as NDJSON stages.

### A boss's weakness and the clues to it — confirmed design, 2026-10-20

Boss plan phase 6 (`dungeon/bossKit.ts`, written by the boss kit call). Intentional, don't re-flag:

- **The weakness is mechanical, from a closed set** (`BossWeakness`, open to more kinds): a `vulnerability` (added to
  `damageVulnerabilities`, and dropped from its resistances/immunities), a `condition` it saves against at Disadvantage
  (`rollSavingThrow`), or a `part` of its own that breaks at half HP (`partsFor`). Its `lore` is the plain truth.
- **Clues reach the party three ways.** (1) 2-3 room clues, written as `hiddenDressing` in the dungeon's other rooms
  (never the boss's), found by searching there. (2) The lore is handed to the dungeon's story pass (`storyPrompt`) as a
  hidden truth that a force here knows, so a captive or servant can let it slip. (3) The telegraphs, setbacks and the
  creature's own description are clues too. Town rumours aren't wired up: the boss plan is dungeon-only for now.
- Castle Black's Count: Radiant vulnerability (fits Dawnbringer), clues in the Chapel (a dawn-scorched outline) and the
  Upper Gallery (a roost, for his Crimson Host).

### Level-up, spell slots and grappling — confirmed design, 2026-09-28

Decided with Max; don't re-flag:

- **2024 rules, levels 1-20.** Class tables in `client/src/character-creation/classes/*.ts`,
  assembled by `classProgression.ts`; the level-up screen (`characterSheet/LevelUpScreen.tsx` +
  pure `levelUp.ts`) previews new/improving features and blocks Confirm until every pick is made.
- **Subclasses: SRD 5.2.1 only** (one per class), Artificer none — its level-3 pick is skipped.
  Everything non-SRD carries `srd: false` so release builds can filter it (`playable`).
- **Spell preparation (2026-11-07, `shared/rules/preparation.ts`).** `Character.spells` = everything castable
  (cantrips, always-prepared, each class's grid). A class's grid is its own levelled spells in `spells`, in array
  order, padded to the Prepared column — empty slots always trail, so no gaps. Always Prepared = a `spellSources`
  label that isn't one of the character's classes (subclass list, feat, species) or a Spell Mastery/Signature pick;
  never takes a slot. Wizards prepare from `Character.spellbook`; Cleric/Druid/Paladin/Ranger from the class list up
  to their top slot level. A Wizard saved before this is split on read (`normalizeLegacySpellbook`, first N stay
  prepared). Cast is refused for unprepared spells on the sheet and the server (`combatSpellCast.ts`); a Wizard's
  unprepared spellbook ritual still casts as a Ritual (Ritual Adept).
- **Rest hooks + after-rest choices (2026-11-07).** `api/src/restHooks.ts` BEFORE_REST/AFTER_REST run per character
  (Wild Shape end, Resourceful, Crafter, Musician, pendingRestChoices). `shared/rules/restChoices.ts` lists every
  2024 "change it on a rest" feature; online characters with any get `pendingRestChoices` and the
  `RestChoicesOverlay` (Cancel = keep all; both lock until the next rest; server re-checks via `rest:choices:submit`).
  Offline characters keep their choices and get Arcane Recovery auto-picked. Party HUD shows ⏳ while it's open.
- **No backdating.** A character already above level 1 keeps what it has; only new levels grant.
- **Per-level slots, max derived.** Only spent counts are stored. Existing saves read as full once.
  A pact slot is spent before a regular slot of the same level; the AI and out-of-combat casts use
  the lowest free slot that fits.
- **Resources scale off class level**, never total level (multiclass), and passive class hooks
  (Sneak Attack) register once per class held.
- **Favored Enemy (2024 RAW):** Hunter's Mark is free while Favored Enemy uses last, then it costs a
  spell slot like any spell — that fallback is correct, not a bug. The hotbar button is disabled only
  with neither (or it's a free redirect of an active mark).
- **Grapple/Shove are player-only** (creatures escape but don't grapple — Laterbase). They're two
  separate hotbar buttons; Shove only pushes 5 ft — knock Prone was removed on purpose (Max, 2026-09-29). Grappler feat
  is fully wired; other feats only apply their ability increase.

### Hall of Fame — confirmed design, 2026-10-19

`/{campaignId}/hall-of-fame` (`HallOfFamePage.tsx`). Dungeon crawls only. When the last strand resolves
(`session.ts` threads_resolved), the outcomes and the whole epilogue are saved to `ending.json` (`writeEnding`,
shared `StoryEnding`) — before this the closing screen was the only place the epilogue lived. Once a campaign has
an ending, the lobby shows **Hall of Fame in place of Join** and hides the character login. The page shows the
epilogue's ending, each strand's outcome with its section, and every party member still alive (`listSurvivors`:
no `deathState`) with the same scores as the Memorial; both pages render through `CharacterStone.tsx`. Intentional,
don't re-flag:
- **Castle Black 19-10-26-14:45's epilogue was written by hand** (Claude, from the dungeon's facts): it ended
  before endings were saved and the streamed one was never kept. Its two "Party abandoned mission" outcomes are
  corrected there to what the party did (the fix in "Castle Black 19-10 14:45 fixes"); the dungeon file still has
  the old ones.
- No backfill for other finished crawls.
- A finished crawl can't be played again: `Campaign.finished` drops it from the home page's "Continue as", and
  `/{id}/game` checks the ending before anything else (`GamePage`) — it shows the Congrats screen from ending.json
  and never mounts the game or opens a socket. Its lobby hides "Create a character" and `POST /party` refuses (409).

### Character auth — confirmed design, 2026-09-28

Decided with Max; don't re-flag:

- **Login:** the lobby lists the party; the player picks their character and gives its password
  plus the game password (`POST /party/auth`). Creation also returns a login. Passwords are stored
  as scrypt hashes (old plain-text ones convert at their next login); the login token only as a
  sha256 hash (`api/src/characterAuth.ts`). A new login replaces the token — one active login per
  character; the old tab is sent back to the lobby when it reconnects.
- **The browser** keeps `{ campaignId, characterId, name, portraitPath, token }` in localStorage
  (`client/src/login.ts`) — never a character password, never shown. A saved login joins straight
  from the lobby.
- **The game socket** must present the token in its handshake (`socketHandlers/index.ts`); it is
  bound to that character and campaign for life. Every handler acts only as that character (or a
  companion it owns — token moves), in that campaign, under that name — ids, names and campaignIds
  in payloads are checked, never trusted. There is no `player:join` event any more.
- **Sessions:** `activeSessions` holds a new random id per session start. Moving, combat, spells,
  rolls, rests, doors/stairs, consumables and level-up are refused outside a running session;
  chat, notes, goals, equipment and tactics stay open between sessions.
- **Level-up** is the `character:levelUp` socket event: the server rebuilds the choices from the
  shared rules, rejects invalid or missing picks, checks XP and multiclass requirements, rolls HP
  by house rule, and saves. There is no PATCH route.
- **REST:** character responses never carry password/token hashes; the game password is readable
  only with the admin token (others see `hasPassword`); portraits need the character's token
  (or the game password before the character exists); creation and its AI helpers need the game
  password; so do game settings (password, house rules, calendar), deleting the game and jukebox edits
  (`x-game-password` header, `api/src/routes/requireGamePassword.ts`; the admin token also passes);
  compendium/adventure writes need the admin token (`x-admin-token`, from `POST /api/admin/auth` with the
  license owner's account password, plus `admin.access` on SaaS: `api/src/adminAuth.ts`); `/admin` chat commands and the
  perf-log route are development-only.
- **Start/End Session is the game owner's** (decided with Max, 2026-11-30; `api/src/gameOwner.ts`). Players need no
  account, but creating a game does: creation stamps `WorldMeta.ownerUserId` from the login cookie. On SaaS only that
  account sees and can use Start/End Session (REST `POST /api/campaigns/:id/session/start|end`, not the game socket,
  which knows only the character). Desktop has no browser login, so there the owner is a browser on the host machine
  (loopback). SaaS games with no `ownerUserId` (made before this) stay open to every player. The play client's origin
  must be in `AUTH_ORIGINS` for the cookie to ride along.
- **Tests:** `LLM_STUB=1 npx tsx src/auth.integration.selfcheck.ts` (api) drives every player
  endpoint and the refusals over a real in-process server. Under `LLM_STUB` the config hands out no
  API keys, so no paid model/image/TTS call can fire.

### Wrenmarch playtest fixes — confirmed design, 2026-09-29

Decided with Max; don't re-flag:

- **Player text is untrusted.** `session-processor/index.ts` `buildChatMessages` sends each player
  line as `<player name="…">…</player>` (brackets escaped, newlines flattened); only `System` lines are
  `[Roll Result]` and `Combat` lines `[Combat log]`. NPC-voiced DM lines (`X (Virtual DM)`) are the
  DM's own assistant turns. Both narrators carry `PLAYER_INPUT_DOC` (`prompts.ts`).
- **OOC answers only use what the characters know**, never DM Notes, secrets or undiscovered floor-plan
  data. **Development builds** (`NODE_ENV=development`) may answer OOC questions with hidden data,
  prefixed "(dev)", for debugging from chat; other builds also refuse extraction/rule-bending attempts.
- **Live scene state** is `[[SCENE_STATE:Location:…]]` / `[[NPC_STATE:NPC:…]]`, which replace the
  entity's `current-state.md` part (see "Campaign storage layout" below) that overrides older notes. `SCENE_BUILD`/
  `NPC_BUILD` stay append-only for lasting facts.
- **An escape stage resolves by leaving any way out** (campaigns: `exit_dungeon` matches an active
  `enter_room` stage whose room has a role, `questChain.ts`). Its text says "get out" unless the
  scenario really leaves one route. Dungeon crawls still resolve it on entering the exit room, since
  leaving a crawl is quitting.
- **Outmatched creatures:** a creature an escape stage brings in may be `"outmatched": true`
  (`manifest.ts` `toConcept`): CR floored at party level + 4, ignoring party scaling. It's meant to be
  run from. With a solo party that's lethal by design (see solo-death above).
- **No check request for an underspecified action.** If the DM would be offering where to hide or
  which way to go, it describes and waits; the check comes with the player's choice (`CHECK_TIMING_DOC`).
  No choice buttons.
- **Map-door lockpicking always goes through the Lockpick item** (`ITEM_USED`). A Sleight of Hand check
  the DM asks for next to a locked door from a player with a Lockpick is rerouted (`session.ts`
  `lockpickChecksToItemUse`).
- **Dungeon narrator replies are one paragraph.** Anything after the first line break is dropped (tags
  kept), and every room's description/dressing counts as already said (`session.ts` `dropPastedBlock`).

- **Room text is written from a list, not pasted** (2026-09-30). `room.dressing` holds every
  established detail; `room.pending` is the part not yet told. Walking into a room (a room change, not
  every step) with anything pending, or for the first time, empties the list and asks the
  `roomDescription` model for 2–4 sentences (1–2 on a return visit) (`runtime.ts` `describeRoom`). The
  hidden `description` is context only. An unchanged room posts nothing when you walk back in. Kills
  ("the body of X"), sprung traps (not alarms) and the DM's `[[ROOM_DETAIL:Player|detail]]` add to the
  list (`narrateEvents.ts` `addRoomDetail`). Spawned creatures are left off on purpose: listing them
  would skip the sight check. If no `roomDescription` provider is set, the plain lines are posted.

### Dungeon crawls skip session-end processing and nemeses — intentional (2026-09-30)

Dungeon crawls are self-contained, one or two sessions. `session-processor/index.ts` `processSession`
only archives the chat log for `type: 'dungeon-crawl'`. There is no triage, no entity/relationship/DM
notes, no act check, no story tags, no `notes.json` session notes and no goal review. The crawl recap
(`session.ts` `runRecap`) reads only the archived log and the dungeon, so nothing is lost.
`combat/runtime/lifecycle.ts` `evaluateNemesisAfterCombat` also returns early for crawls. Don't
re-flag "crawl has no entity notes / nemeses" as a bug.

### Nemesis gate — 20 questions, 15 to pass (Max, 2026-12-14)

Every nemesis an AI pass wants goes through `nemesis/gate.ts` `earnNemesis`: one `nemesisGeneration` call answers 20
fixed yes/no questions (`NEMESIS_QUESTIONS`) about that one enemy from the evidence (the fight's or session's lines);
the engine counts the yeses and makes the nemesis at `NEMESIS_PASS` (15) or more. Intentional, don't re-flag:
- **Three callers**: after a fight (`evaluateNemesisAfterCombat` still proposes who, the gate decides); a boss fleeing
  its finale (`finishHim.ts`, judged in the background, no automatic pass any more); session triage, which may file a
  `nemesis` (or cascade into one) but one not on record goes through the gate, and short of 15 is written up as an
  `npc` instead.
- **A nemesis already on record coming back skips the gate** (it earned it). Triage touching one on record never goes
  near the gate, where it would count as a return.
- **It fails closed**: no `nemesisGeneration` model, a reply without exactly 20 answers, or an error makes no nemesis.
  An unknown counts as "no".
- **Each decision is kept** in `campaigns/<game>/nemesis-gate.json` (last 50: name, source, score, every answer and
  why) — play state, dropped from a saved adventure.
- **A triage-made nemesis has the default stat block** (CR 1/4, `effects.ts` `nemesis_create`): it came from talk, not
  a fight. A human GM's own nemesis (no such tool yet) would not go through the gate. Quest villains who escape stay
  follow-up quests, never nemeses.

The Settings "Development" section (shown only when the API runs with `NODE_ENV=development`) has a
separate `devSkipSessionProcessing` toggle. It gives any campaign type the same archive-only session
end, to save tokens while testing. The API ignores it outside development. It does not affect nemeses.

### Character sheet Info (backstory) tab — confirmed design, 2026-09-30

`CharacterSheetOverlay.tsx` shows the Info tab if and only if the campaign's `world.json` `type` is
`'campaign'`. It does not depend on whether the character has a backstory: an empty one shows
"No backstory recorded." One-shots, modules and dungeon crawls never show it. Don't add a
`hasBackstory` gate back (it was added and removed once already). The type is refetched each time
the sheet opens, so an API restart during page load can't hide the tab until reload.

### Campaign storage layout — entity folders and quest folders (2026-09-30)

Old campaigns and saved adventures (flat `entities/<type>/<slug>.md`, one `quests.json`, `factions.md`)
are **not supported and not migrated** — Max's call; start new ones. Don't add fallback readers.

- **Every entity is a folder:** `entities/<type>/<slug>/`, one file per writer, joined by `readEntity`
  (`storage.ts`) in this order: `profile.md` (generation, module import, first mention) →
  `background.md` (world-gen pass 2) → `current-state.md` (`SCENE_STATE`/`NPC_STATE`, and triage's
  trailing `## Current State`) → `notes.md` (`SCENE_BUILD`/`NPC_BUILD` bullets; session-end triage
  rewrites only this part) → `interactions.md` → `relationships.md` (NPCs: see "NPC memory"). `readEntity(…, parts)` picks parts. `quests.json` in the folder lists the
  quest ids hooked on the entity and is never joined into the text.
- **Quests:** `quests/<status>/<id>.json`, status = `undiscovered` | `open` | `resolved`. A status change
  is a file move (`upsertQuests`). Nothing per-turn reads `undiscovered/` wholesale: the DM gets the
  quests hooked on the current location and in-scene NPCs; players get `open` + `resolved` only.
- **Factions** are entities (`entities/faction/<slug>/`). `factionsDigest` (`worldGen.ts`) joins them
  when a prompt needs every power.

### Conversation portraits — faces for anyone talked to (2026-11-04)

Max: whoever the party starts talking with gets a face. A talk opens two ways: the classifier's `talk` (outside
dungeons, `START_TALK_RULES`) — speaking to anyone of the place, named or not, a question to them included; never a
player character (`partyNames`, checked engine-side too) and never the one already talked with; the DM's own
CONVERSATION:ENTER that turn is dropped as a repeat (`experiments/talk-intent`: 35/35, 0/35 false on gpt-oss-20b) —
or the DM's tag. `api/conversationPortrait.ts` on every one
(the `|` form is documented; a colon is read too — the DM wrote one and the talk never opened). A dungeon creature
wears its own face or none (never a built one). A world NPC with no **Race:** yet — a shopkeeper the DM made up — is
built on the spot (`npcFaces.ts lookOnTheSpot`): species, lineage and gender from a bare word check on their name, then
the reply that opened the talk (species names and forms, she/he, woman/man, mother/father…); whatever the words don't
say is picked from the face sets there are. Race and Gender are written to their profile, the face to their meta, both
kept. Intentional, don't re-flag: words, not a model — a reply about "the old woman by the dwarf's forge" can read as a
dwarf.

### NPC memory — live tags, small background passes (2026-10-01)

Decided with Max; don't re-flag:

- **Playing VDM signals, Planning VDM writes.** `[[NPC_MET:Name|PC, PC]]` ends a conversation beat; it carries
  no summary. `session-processor/npcMemory.ts` (debounced 3s, so the DM's last line is in the log) reads the chat
  since the NPC's cursor (`meta.json` `lastDigestAt`, never joined into text) through `sessionTriage`'s model and
  writes `entities/npc/<slug>/interactions.md`: `### Day N, h:mm AM · Place · with PCs` + a condensed summary.
  World time and place are stamped by the server. Same day + place + company extends the last entry.
- **`[[NPC_REL:Name|PC|+10|reason]]`** (Playing VDM's call) moves `relationships.md` (`- PC: score — note`, 0–100,
  absent = 50). Unknown character names are ignored.
- **Split parties:** an NPC's log mixes groups, but each entry names who was there and the narrator prompt says an NPC
  only knows what was said in front of them.
- **Session-end triage no longer writes NPC relationships or conversation memory.** It reads both as context and
  strengthens the NPC's own notes (beliefs, secrets, connections, goals) and anything the live tags missed.
- The background pass streams through `planningStream` but nothing shows it to players; Dev Tools'
  "Background AI passes" toggle (`DevPlanningFeed.tsx`) lists live and recent ones. Old campaigns keep any
  `relationships:` frontmatter in notes — not migrated.

### Voice sessions — the Discord bot (2026-12-12)

Decided with Max; don't re-flag (docs/CO-GM.md "Discord bot"):

- **Session-end triage waits, silently, for the bot's END OF SCRIPT** (up to 30 minutes) for a session the bot
  recorded (`discord/voicePipeline.ts`). "Session ended — notes updated" arrives late for those sessions; that's the
  wait, not a hang.
- **In development a recorded session is never triaged by itself** and its `voice/<session>/` files are never
  removed: aggregate, triage and cleanup are run by hand (`pnpm --filter api voice …`). Its chat log stays unarchived
  until triage is run. On purpose (Max, 2026-12-13), for testing the strip and triage models on real recordings.
- **The call's lines go into the chat log before triage and are archived with it**, under the hero's name or
  `Game Master`, so the next recap knows them. They're never shown in the Adventure Log.
- **Voice triage writes records, never rewards**: its record pass keeps NPC memory, feelings, NPC/place notes and
  state, quests taken up or moved on, rumours, events and a nemesis retired, and drops item, coin, XP, quest closing,
  hand-ins and the clock. A quest finished on the call gets a log line; the GM (or the DM's own tag) closes it.
- **The strip pass never writes words**: it keeps lines by number or cuts one to the speaker's own words; anything
  else keeps the line whole.

### Small test worlds — development only (2026-10-01)

Settings → Development → "Small test worlds" (`AppConfig.devTestWorlds`; ignored unless
`NODE_ENV=development`). New campaigns use `SIZES.test` in `worldGen.ts`: 2 regions, each a capital
(the city) and one town (the starting region's town is the starting town), no lesser cities, 1 site a
region (a hidden one, so search gets tested), 3 places a settlement, 1 NPC a place, 1 secret with 2
holders, no logistics additions — ~18 model calls instead of ~360. Dungeon crawls get 3–4 rooms;
mid-campaign dungeons stay full size (Max's call). Fixed at creation: `worldgen.json`'s `test` keeps
every later pass and retry small, and `WorldMeta.testWorld` shows a "Test" badge on the tile and in the
lobby. Test worlds still save their adventure. Prompts take their sizes as arguments; at full size the
wording is unchanged.

### Every model call is logged with its token use (2026-10-01)

`usage.ts`: one JSON line per text or image call in `storage/logs/usage-YYYY-MM-DD.jsonl` — provider,
model, input/output/thinking tokens, characters back, ms, ok/failed, and (from `AsyncLocalStorage`
tags) the feature (`getFeatureProvider`) plus, for Planning calls, the campaign and kind
(`planningStream`). `buildAdapter` meters every call, so each retry and fallback attempt is its own
line; failed calls are logged on purpose (a timed-out reasoning call may still be billed). Providers
hand over the counts their APIs return (`reportUsage`); OpenAI, DeepSeek and Qwen streams ask for them
with `stream_options.include_usage`, Kimi's come in the last chunk's choice, Anthropic's across
`message_start`/`message_delta`, custom servers only if they send them. A line with no token counts
means the provider didn't report any — it's not a free call. `pnpm --filter api usage [campaign]
[--since YYYY-MM-DD]` sums it by campaign, feature, kind and model, in dollars once
`storage/model-prices.json` has the model's price (filled in by hand: $ per million tokens, $ per image).

### Saved adventures are generated alongside their game (2026-10-01)

Campaigns and dungeon crawls (not one-shots — Max's call) get a saved adventure the moment they're
generated: `/generate` reserves one (`startSavedAdventure`, `building: true`), links it
(`WorldMeta.savedAdventure`), and all of their background generation (`worldGen.ts`,
`dungeon/crawlGen.ts`) runs as a **generation run** (`storage/mirror.ts`). Inside a run, every store `put`/`delete` under `campaigns/<slug>/` is written
to `saved-adventures/<adv>/` as well; worldGen's background passes, retries and the startup resume run
the same way. Play never runs inside one, so the saved copy holds only what generation made — a fresh
template while the game itself is played. Intentional, not a sync bug:
- `updateWorldMap` / `updateCampaignFile` inside a run re-apply their change to the saved copy's own
  file instead of copying the game's (which can hold the party's moves); `updateWorldMeta` is never
  mirrored (world.json after creation is play — the seal, the password); the gates-open announcement
  runs `outsideMirror`.
- Finished (`finishSavedAdventure`) when a dungeon crawl's generation ends, or when a campaign's
  `worldgen.json` turns done. Until then the saved adventure can't be deleted or played, and the game
  itself can't be deleted (409s; the buttons are disabled with a tooltip).
- A game made from it drops `seal`, `savedAdventure`, `worldGenSeen` and `generating` (its
  world.json was mirrored at creation, while still red).
- A game whose generation **failed** can be deleted; its unfinished saved adventure goes with it.
- The lobby's Save Adventure button is gone; the admin campaigns page still saves by hand
  (`saveCampaignAsAdventure`, which copies the whole game afterwards and strips its play state).

### Campaigns and dungeon crawls generate in the background, step by step (2026-10-01)

Max's call: nobody waits on a generate screen. `/generate` (campaign or crawl) writes `world.json`
(with `generating: {}`), `meta.json` (tags, concept) and, for a crawl, an empty `crawlgen.json`,
answers `{ id, name }` at once, then starts `runBackgroundPasses` / `runCrawlGen`. The create
screen's last step is a success message and Enter the Lobby. One-shots (API only — the UI doesn't
make them) still stream and wait.
- **Status dot** (`Campaign.worldStatus`, `readWorldStatus`): red `pending` while `WorldMeta.generating`
  is set (a campaign's pass 1, a whole crawl); red `failed` once `generating.error` is set; yellow
  `building` (campaigns only) while worldgen.json isn't done; green `ready` after — a crawl goes
  straight from red to green. Green clears (`WorldMeta.worldGenSeen`) when the next session starts.
  `WorldReadyWatcher` (app-wide) polls every 15s and toasts each change it sees.
- **While red:** the lobby opens, characters can be made, the Progress tab shows its calls; Join is
  disabled and a session start (`POST /api/campaigns/:id/session/start`) is ignored. Delete is blocked while red-pending or yellow (the saved
  adventure is mid-write), allowed once failed. Failed shows the error and **Retry from where it
  stopped** (`POST /:id/generation/retry`, every environment).
- **Every unit of work is a step** (`storage/genSteps.ts`): each file a step *creates* is journalled
  (`genjournal/<step>.json`, via the store wrapper in `storage/mirror.ts`) **before** it's written;
  once the step's outcome is saved (`worldgen.json` / `crawlgen.json`) the journal goes. A failed
  step, or one a crash cut off, has what it created deleted (saved-adventure copies too, emptied
  folders pruned) and runs again from scratch on the retry or the next server start
  (`resumeWorldGen`, `resumeCrawlGen`) — *including* pass 1 and every crawl step. Files a step only
  overwrote aren't deleted (they existed before it; the rerun writes them again), and play never runs
  inside a step, so a character made in the lobby while red is never touched. `worldLore` replaces its
  world.md sections rather than appending, so a rerun doesn't duplicate them.
- Campaign step ids are the `WorldGenFailure` step names plus `seed` and `finish`, targeted
  `<step>.<slug>`; `stepDone` maps each to worldgen.json. Crawl steps: premise, synopsis, storyboard
  (alongside) goal, dungeon, quests.

### Campaign world generation is layered — Planning VDM (2026-09-30)

`worldGen.ts`, prompts in `prompts.ts` (`buildWorldSeedPrompt` onward). See `docs/VDM-ROLES.md`.

- **Pass 1 (background — the game is red until it's done) — three calls, 2026-10-01:** world seed
  (world, the starting region with its faction and capital, the starting town — always inland, never
  the capital — and why the town is sealed) → the starting town's pass-2 lore (design, secrets,
  logistics; pass 2 skips it) → the town stocked around it, secret-holders cast (10–16 places, 1–2
  NPCs each, **every NPC has a quest**). If the town's lore call fails, pass 1 stops there (red,
  failed) rather than stock an unthemed town. **Session one is an arrival (2026-11-25, intentional):**
  the party starts at the town itself (`manifest.currentLocation` = the town, so the town map seats
  them at its gate), not inside the starting scene. The scene comes from `STARTING_SCENES`, picked
  server-side, and is *under way* in one of the town's places (`pass1.startLocation`) for the party to
  find by exploring. It is a world event window (source `world`), not fixed text: stocking names the
  place's quest it belongs to, its `until`, and its `happens` / `over` notes (`pass1.scene`); pass 1's
  `finish` writes the pair (`sceneWindow`: held 2–10 hours) and fires the start at once, so the note is on
  the place when session one opens and the end waits for the clock. Missed: notes only, the quest stays
  undiscovered and findable; the end note also goes on `wentTo` (the town place its people moved to — its own
  field, since 20b wouldn't name it inside `over`). Pair ids carry their source (`<quest>-world-<from>`), so a
  plan's window starting at the same moment never shares one. Probes: `experiments/world-gen/opening.ts` (each prompt, rebuilt from a saved world) and
  `opening-e2e.ts` (real pass 1 on a throwaway campaign, then the arrival and the scene quest's plan). That quest's plan later sees the window (`scheduledFor`, in the premise and
  events prompts) and builds on it. The opening (`buildArrivalOpeningPrompt`, via
  `runRecap`'s `arrivalOpening`) walks them in through the gate, says why they came — the town's
  `draw` (world seed brief, "Draws strangers:"), tied to a hero only by their own backstory — shows
  the gate shut behind them while the seal holds, and drops one sign of the scene. Worlds made before
  this (party already in the scene) keep the old mid-scene opening. The starting region's own lore waits for pass 2 (its description stands in).
  `map.json` holds only that region and town (`startMap`), with **one road hex** beside the town on a
  random side (`startGate`), so its town map gets exactly one gate.
- **The sealed town is intentional.** Until pass 1.5 builds the world map, `WorldMeta.seal` holds the
  reason, and the starting town's own `seal` entity part (`entities/location/<town>/seal.md`) holds
  a "The town is sealed" block telling the DM to refuse in the story — read only while the party is
  in the town (`regionContext`), written outside the mirror so the saved adventure never has it.
  `confirmSealNote` writes it, reads it back and sets `sealNoteConfirmed` in `worldVariables.json`
  (not world.json, which some writers replace whole); it runs one at a time after pass 1, when the
  gates open (forced, since the note changes) and on session start, skipping once confirmed. A DM reply whose tags would take the party out (`leave`, or `travel` outside the town) is
  caught before anything applies (`triesToLeaveSealedTown`, sets `seal.asked`): it's thrown away
  unseen and the DM is asked again, told the party is still inside. `applyMapEffects` still drops a
  way out that gets through. Its lore and stocking prompts keep every starting quest inside the walls
  (or under/within them), and keep the seal itself out of the lore — the lore outlives the seal.
  The party never sees the hex map in town (the town map shows instead), so building it later is
  invisible to them.
- **Pass 1.5 (background, straight after):** every other region (`buildRegionsFramePrompt`, around
  the starting region's grid cell) → every region laid out (`layoutRegion`: capital, 1-in-3 lesser
  city, 6–12 towns, 3–6 wilderness sites, each with a brief; the starting region keeps its town) →
  the whole map (`rebuildWorldMap`: built fresh, the starting town's places, visits and the party
  carried across, places rumoured while sealed kept at the same offset; its only road enters through
  the gate side and nothing stands next to it) → the gates open (`openGates`): the town's `seal` part
  is replaced, for good, by "the lock-in is lifted" (lore can still read like a lockout). Silently if
  nobody tried to leave; otherwise `seal.open` is set and the DM announces it (`announceGatesOpen` in
  `session.ts`): right away if a session is running and nobody is fighting or in a dungeon, else on
  the next open-world narration or session start. If the regions frame fails, pass 1.5 stops and the
  town stays sealed until a retry.
- **Pass 2 (background, straight after) — design first, logistics second.** One call per region,
  then one per settlement (`buildRegionLorePrompt`, `buildSettlementLorePrompt`), each writing
  `background.md` as **Design Notes** (why it's in this world, its theme, its story, what players
  should come away with, how it shows at the table) → **Secrets** → **Background** (defence, supply,
  trade, power — following from the design). Each secret has 3–6 *holders* by role and knowledge
  level (knows / suspects / outsider / unaware), each with why they're silent, what makes them talk,
  and a quest — so the party can reach a secret by several roads. Holders are saved in
  `worldgen.json` (`cast`) and cast as NPCs when the town is stocked. Then world history, trade routes,
  countdown and acts; then world-state + goals, which see the regions' design notes but **not the
  settlement secrets** — villains discover those in play, like the party (Max's design, 2026-09-30).
  (`rest.ts` still makes world-state for campaigns without it.)
- **Pass 3 (background):** every other settlement stocked like the start, nearest first, with its
  pass-2 design/secrets/background as context and its secret-holders to cast: each cast NPC carries
  its piece of the secret (`background.md` "What they know") and its holder quest. Then wilderness
  site descriptions + a quest each.
- **After pass 1.5 no pass adds a new hex** — only places inside a settlement or site
  (`addPlacesInside`), because terrain is derived from placed places and would shift under the players.
- **Placement:** the model gives a region grid cell and compass-and-leagues hints; code places
  (`buildWorldMap`). Roads are a minimum spanning tree over settlements, so every town is reachable.
- **Progress** is in `worldgen.json`; a background step that failed stays undone (its files rolled
  back), is listed in its `failures`, and is retried on the next server start (`resumeWorldGen`). In development the lobby has a
  **Failures** tab listing them with a Retry button each (`GET /:id/worldgen/failures`,
  `POST /:id/worldgen/retry` — both 404 outside `NODE_ENV=development`; a retry is refused while the
  campaign's passes are running). A worldgen.json from before pass 1.5 reads as having it done. A half-seeded world is normal while passes run — the Playing VDM
  improvises an unstocked town from its profile brief.
- **Models:** AI Workflows features `worldFrame` (world seed, regions frame, region layouts), `worldSeed` (stocking, ~160 calls — cheap
  and fast), `worldLore` (pass 2, one call per region and per settlement — deep reasoning). Unticked ones fall back to `worldGeneration`,
  which one-shots still use for their single call.
- **Every Planning VDM call streams** through `planningStream` (`planningProgress.ts`) — never
  `complete()`. Intentional, Max's call: big replies can't sit behind one long wait (overseas latency,
  fetch's 5-minute headers timeout fails a thinking call with a bare `fetch failed` and retries
  silently), and users must always see progress. Covers worldGen's `ask()`, `generateWorldState`,
  post-session processing (`resolveEntity`, triage, goal review, act check, story tags, notes),
  session quests, dungeon quests and backstory lore sync. Playing VDM calls (DM turns, narration,
  recap, encounter/tag helpers) and small replies (storyboard beats, dungeon goal, split summary,
  rest narrative, concepts) stay completions on purpose.
- **Progress hub** (`planningProgress.ts`): per campaign, the calls in flight (label, kind, chars,
  learned expected size/duration from `storage/planning-stats.json`, last 600 chars) plus the world
  build's overall progress (`worldBuildProgress`, published on every worldgen.json save). A crawl's
  premise, synopsis and dungeon calls go through it too. The lobby's Progress tab reads `GET /api/campaigns/:id/planning`, which strips streamed text (DM secrets) unless
  `NODE_ENV=development`. The Progress tab only exists while something is in flight or the world is
  still building. Self-check campaigns (`__selfcheck*`) never teach the size estimates.
- **Status dot:** see "Campaigns and dungeon crawls generate in the background" above.
- **The DM's per-turn context** adds the group's region, its faction and the settlement it's in
  (`regionContext`); Known places are scoped to the region + 8 hexes (`nearbyPlaceSlugs`).



### Cantrip engine audit — what is deliberately simple (2026-10-02)

Evocation cantrips were audited and wired; these are the intentional edges, not bugs:

- **Conditions are enforced by one table** (`combat/conditions/restrictions.ts`), 2024 PHB: Incapacitated/Stunned take actions and
  reactions; Paralyzed/Petrified/Unconscious add Speed 0; Stunned alone does not stop movement. Sleep adds Speed 0 itself.
- **Light follows its bearer** (Light, Dancing Lights, Starry Wisp) as a hard-edged radius like a torch — no bright/dim bands, not
  placed on an unattended object, casting it again doesn't end the earlier cast.
- **Cover** reads walls, shut doors and creatures from the live map; a creature gives Half at most; a shut portcullis counts as a
  creature-grade (Half) obstacle. Props cover by footprint and `coverHeight` (flat none, low Half, tall/wall up to Three-Quarters, never Total). The prop-dressing call authors the height with the footprint and the catalogue records it; props without one (older catalogue entries, hand-placed) are guessed from the name by `propCoverHeight`, defaulting to low. A destroyed or burned-away prop stops covering. The AI's target scoring ignores cover (it still
  can't attack through Total, and its rolls use the raised AC).
- **Objects** (props) are hit by spell attacks only: AC by material, HP by size, material guessed from the prop's name, no cover.
  They burn for 1d4 per fight round and don't tick in exploration (narrative there).
- **"Creatures of your choice"** is modelled as "hostile creatures only" — there is no per-creature picker.
- **Booming Blade / Green-Flame Blade** swing the main-hand weapon; no Extra Attack replacement and no choice of another weapon.

### Necromancy cantrip audit — what is deliberately simple (2026-10-02)

- **Prone** costs a creature half its Speed to leave and is left automatically at the start of its own turn (creatures, AI-run
  party members); a human player chooses with the Stand up button. The Athlete feat's 5 ft stand-up isn't modelled.
- **Chill Touch's healing block** ends after 2 rounds (the project's "until the end of its next turn" cap), and a downed player
  can still make death saves (those aren't regaining Hit Points).
- **Spare the Dying** works on dying player characters only: monsters die at 0 HP in this engine, so there is nothing to stabilize.

### Transmutation cantrip audit — what is deliberately simple (2026-10-02)

- **Narrative cantrips** — Druidcraft, Elementalism, Message, Mending, Prestidigitation, Shape Water, Thaumaturgy — have no map
  effect: they cast (out of combat for free, in a fight for an action) and announce themselves, and the table / AI GM does the rest.
  Their small mechanical riders (Thaumaturgy's Booming Voice Advantage on Intimidation, Shape Water's ice) are not tracked.
- **Mold Earth / Control Flames** act on the map only through their terrain and extinguish modes; the "up to two/three
  non-instantaneous effects active" limits aren't tracked, and Control Flames' Expand is narrative.
- **Magic Stone** pebbles are weapons in the caster's own inventory, fade at the next Long Rest rather than after a minute, and
  can't be handed to an ally to throw with the caster's modifier.
- **Shillelagh** counts only the main hand as "holding" the weapon, and doesn't apply to opportunity attacks.

### Conjuration, enchantment, divination and illusion cantrips — what is deliberately simple (2026-10-02)

- **Create Bonfire** is one 5 ft cell of damaging ground for 10 rounds (1 minute); a prop in it catches fire at the cast, but the
  bonfire does not spread, shed light, or burn props that are dragged in later.
- **Infestation / Create Bonfire / Sword Burst** had their damage fixed at level 1 dice before this audit; they now scale at
  levels 5, 11 and 17 like every other damage cantrip.
- **Friends**: the target learning it was charmed is a log line; "you're fighting it" means any creature hostile to you in a fight.
  Out of a fight the spell is narrative (the table decides).
- **Charmed** is enforced for targeting (a charmed creature has no plan or attack against its charmer); the charmer's Advantage on
  social checks is narrative.
- **Dancing Lights** is one glow that follows the caster; **Produce Flame** keeps the flame as a weapon until the next Long Rest and
  can't be hurled at an object; **Minor Illusion** has no sound-only option and lasts until recast.
- **True Strike** doesn't check that the swinging weapon is one you're proficient with.
- **Mage Hand, Message, Mending, Prestidigitation, Druidcraft, Elementalism, Shape Water, Thaumaturgy, Encode Thoughts** are narrative.

### Level-1 evocation spells — what is deliberately simple (2026-10-02)

- **Smites are cast with the swing, paid on the hit.** Divine and Searing Smite ride the weapon attack as one click (the client bundles them); the slot is spent when the swing hits, not when it is declared, which matches casting after the hit is known. They need a Melee weapon or Unarmed Strike (confirmed against the 2024 PHB wording online, 2026-10-02; a thrown Melee weapon counts).
- **Chaos Bolt / Chromatic Orb leaps pick the nearest enemy**, not "a creature of your choice" (unchanged; see the chain note in the spells README §5).
- **Hellish Rebuke and other reactions offer one button per slot level** you can pay with, rather than a slot picker after the click.
- **Witch Bolt's arc is checked when you use it**, not every time the target moves: it ends the moment you try the Bonus Action beam with the target out of range or behind Total Cover (the effect is the same, nothing else can use the concentration in between).
- **Faerie Fire's light and advantage come from hooks on each creature that failed the save**; objects in the cube aren't outlined.

### Level-1 abjuration spells — what is deliberately simple (2026-10-02)

- **Alarm** exempts the caster's whole side instead of letting them name creatures, and watches a 5x5-cell area for its "20-foot Cube" (a 4-cell cube can't centre on a cell). It sounds each time; the caster is told, nobody else.
- **Snare** is freed by the *trapped creature's* own Arcana check or its end-of-turn Dex save; an ally spending an action to free it isn't modelled.
- **Armor of Agathys** lasts the hour on the world clock; it answers attack rolls from reach-5-ft attacks (creature attacks with no `range`).
- **Absorb Elements'** extra damage waits for the owner's own next turn and a Melee weapon hit; opportunity attacks on someone else's turn don't use it.

### Level-1 enchantment spells — what is deliberately simple (2026-10-03)

- **Incapacitated does not stop movement** (2024 PHB): Sleep's first stage takes the creature's actions and reactions but it can still walk; the second stage, Unconscious, is Speed 0. (Before this, Sleep also zeroed Speed from the first moment.)
- **Sleep's "doesn't sleep / immune to Exhaustion"** is read as Undead and Constructs by creature type (no condition-immunity list exists); elves are spared by species, or by "Elf" in a creature's name.
- **Command** acts on the target's *next turn* (not at once), ends that turn, and leaves its Reaction alone. Drop empties a player's hands (they stay in the pack); a creature has nothing to drop.
- **Dissonant Whispers' "safest route"** is a walk to the farthest cell that provokes no Opportunity Attacks; the Reaction is spent whether or not there is anywhere to go (if it can't move at all it just stays).
- **Heroism's temp HP** are the casting modifier exactly (none for a modifier of 0 or less); a Frightened already on the target ends when the spell lands.
- **Charm Person / Animal Friendship** end when the caster *or an ally* damages the target; damage from anyone else doesn't. "Fighting it" for Charm Person's Advantage means it is hostile to the caster in a fight.
- **Silvery Barbs** answers an enemy's successful attack roll or saving throw against your spell; the Advantage it grants lasts 10 rounds (a minute) or until its owner's next attack roll, ability check or save, whichever comes first.
- **A mark (Hex, Hunter's Mark) moves only when its target is down** — a recast on a living target is refused rather than made free.
- **Bless and Bane now apply to creatures' attack rolls and to Opportunity Attacks.** They had only ever applied to player attacks and to saves.

## Level-1 conjuration audit (2026-10-03)

Intentional, don't re-flag: Find Familiar's hour-long casting costs one Action in a fight; summons, Goodberry berries and the Floating Disk expire on the **world clock** (rests, travel, `[[CLOCK]]`), never on rounds; ground effects (Entangle vines, Grease, Fog Cloud) are laid only during a fight and last for rounds there; Ensnaring Strike and Hail of Thorns are armed by the cast and spent by the next weapon hit this turn (an unused Ensnaring Strike also ends its concentration); the Unseen Servant is commanded by dragging it (first drag of your turn = your Bonus Action, 15 ft in all); a creature-held Restrained is only freed by a skill check on its owner's own turn, and an AI one tries only when nobody is in reach. Details and what is deferred: the Laterbase entry "Level-1 conjuration".

## Level-1 transmutation audit (2026-10-03)

Intentional, don't re-flag: Zephyr Strike's Advantage, 1d8 Force and +30 ft are one package spent by your next weapon attack on your own turn (hit or miss; never by a spell attack or an Opportunity Attack); Divine Favor's die rides Opportunity Attacks but not spell damage; Feather Fall is a Reaction offered to the faller's side when someone drops 10 ft or more, and cannot be cast by hand; Catapult is cast by clicking a lone 1x1 prop and then the creature to throw it at (the AI never casts it); Magnify Gravity's slow lasts until the end of the target's next turn (not two rounds); Create or Destroy Water's modes (Rain, Destroy fog) act on the map in a fight, the container modes are narrative; Longstrider cast out of a fight lands on the creatures picked and runs on the world clock; Jump is a once-per-turn button. Details and what is deferred (rituals, server-side spell range, weights): the Laterbase entry "Level-1 transmutation".

## Level-1 illusion audit (2026-10-03)

Intentional, don't re-flag: Blinded gives Disadvantage on its own attacks and Advantage against it, and Color Spray's lasts until the end of the caster's next turn; Silent Image is a 3x3 marker that ends with concentration, is moved with a Magic action (click it, then the destination) and is Studied by clicking it (never by its own caster); Studying a creature spends the Action even when it hides nothing; Distort Value, Illusory Script and Disguise Self's appearance are narrative. Details and what is deferred (a Study button for creatures, Silent Image not blocking sight, rituals): the Laterbase entry "Level-1 illusion".

## Level-1 necromancy audit (2026-10-03)

Intentional, don't re-flag: Frightened gives Disadvantage on attack rolls and checks only while the source is in line of sight, and the creature won't willingly walk toward it (the AI stops, a dragged token is refused); Cause Fear adds one creature per slot level, all within 30 ft of each other; Ray of Sickness' Poisoned lasts until the end of the caster's next turn; Wrathful Smite waits for a Melee weapon hit; False Life cast outside a fight sets your temporary HP on the sheet. Details and what is deferred: the Laterbase entry "Level-1 necromancy".

## Level-1 divination audit (2026-10-03)

Intentional, don't re-flag: Detect Evil and Good / Detect Magic / Detect Poison and Disease give one reading in chat at the cast (creatures only; walls and shut doors block it); Identify cast from the sheet reads yourself, the item half is narrative; Gift of Alacrity's 1d8 is rolled into the initiative when a fight starts; Beast Bond gives the linked beast Advantage only against creatures within 5 ft of you while it and you can see each other; Hunter's Mark's Perception Advantage is narrative. Details and what is deferred: the Laterbase entry "Level-1 divination".

## Rituals, smites and Invisible (2026-10-03)

Intentional, don't re-flag: `/ritual <spell>` in chat casts a known ritual spell out of a fight with no slot and 10 extra minutes (only Bard, Cleric, Druid, Wizard; yourself or the spot you stand on only); in a fight a ritual spell costs a slot, and the sheet's Cast as Ritual button does what `/ritual` does (Ceremony included). A Concentration spell cast outside a fight is held as Concentration and a second one ends the first. Smites (and Ensnaring Strike, Hail of Thorns) spend their slot when the swing HITS, not when they are armed (2024: "cast immediately after hitting"). An Invisible creature is not drawn for other players; your own token is faint with an icon; attacks against it have Disadvantage and its own have Advantage (cancelling), Faerie Fire's outline removes that benefit, and it rolls Initiative with Advantage; it is not clickable, highlighted, nameplated or in the turn tracker for others, but an area spell still hits it; "a creature you can see" spells refuse it, the AI skips it and it provokes no Opportunity Attack; only a creature with Blindsight/Truesight in `senses` sees it (Laterbase "Invisible: drawn and enforced, a few edges left").

## Second pass: range, Invisible rules, Study, rituals from the sheet (2026-10-03)

Intentional, don't re-flag: the server refuses a player's cast or spell attack that is out of range (`runtime/range.ts`; Self/Sight/Unlimited have no distance, a locked-on Witch Bolt arc ends the spell instead, the GM tag and AI party casts are not checked). Frightened's "no closer" is held to every step of the shortest route of a drag. Jump's once-per-turn lives on the server (`combat:unlock:use`, a `Used jump` badge) while the movement pool stays client-owned. The dock's Study button picks a creature or party token within 60 ft (the 60 ft is the client's). The sheet's Cast as Ritual button, `/ritual` and Ceremony from chat all cast with no slot. `docs/SPELL-AUDIT.md` lists the vitest layout (`pnpm --filter api test:spells`).

Intentional, don't re-flag: the typed adventure log is adjudicated by the DM, not by the server's rule checks. Range, sight, Disadvantage and resources are enforced on the combat UI and AI party paths only (Laterbase "The text interface"). A typed cast outside a fight is the exception: the classifier's `cast` command (and the DM's `[[CAST_SPELL]]` as a backstop) runs `resolveSpellCast` before the narration — an `explorationCastable` spell goes through the sheet's own path (`resolvePlayerSpellCast`: effect and cost), anything else only pays; a refusal reaches the narrator as a Game result, so it's never narrated as cast. The sight gate reads spell text (Laterbase "Spell sight gate reads spell text").

## Items, pickups and map refusals — Castle Black fixes (2026-10-07)

Intentional, don't re-flag: a consumable heals from its `healDice` (or, for saves from before it, dice in its `effect` text), never from its name — `consumableHealDice` (`socketHandlers/inventory.ts`). `PICKED_UP_HEALING` lets the DM name the item anything and pick a tier (`HEALING_POTION_TIERS`, shared) or its own `XdY+Z` dice; malformed dice fall back to the tier. Potion of Healing stays 2d4+4 (Max's call). A DM pickup whose id matches an item already held adds to that stack's `quantity` (DM ids come from the name, so they collide) and resends the whole inventory (`character:inventory:set`). Every landed pickup or coin change posts a System line with `inventoryNote` to that player — their confirmation, and the DM reads it as `[Inventory]`. A loot find lists its contents. A refused door or stairs click tells the clicker why and is logged; a locked door opens once its key is *discovered* (not carried). A socket's disconnect only clears the player's mapping if it is still the current socket.

## DM prompt per state (2026-10-07)

Intentional, don't re-flag: the open-world DM gets one of three prompts — **explore**, **conversation** (the group is talking with an NPC) or **combat** (its own fight is on) — and the dungeon narrator drops its exploring-only rules in a fight. Each holds only the tag docs that state uses; rarer sections are switched on by game facts (Revivify only once someone "has perished" in the chat, ally progression only with allies, nemesis retirement only with an active nemesis, the missive board's reading rules only in a town with a board, Door unlock only with a locked door, Item use only when someone carries a Lockpick or Trap Disarm Kit). `prompts.selfcheck.ts` asserts the split.
- A conversation starts with the DM's `[[CONVERSATION:ENTER|NPC]]` and ends with `[[CONVERSATION:LEAVE]]`, or when the group travels, leaves town, opens a dungeon map or a fight starts. It lives on the group's scene (`TrackScene.conversation`), so split groups each have their own. Ending one writes the NPC's memory of it — the DM no longer emits `NPC_MET` (still parsed).
- Chat history per state: 100 lines in a conversation, 30 exploring or in a dungeon, 20 in a fight.
- Exploration has no NPC memory, ally-join or "NPCs have their own agenda" rules; a conversation has no scene building, missive-board reading or full map rules (one line each for LEAVE / TRAVEL / DUNGEON_GEN); open-world combat has no pickups, quests, map or conversation tags.
- Each DM call is tagged in the usage log by state (`kind: dm-explore`, `dm-conversation`, `dm-combat`, `dm-dungeon`, `dm-dungeon-combat`).

## Items changing hands — ITEM_REMOVE and NPC inventories (2026-10-08)

Intentional, don't re-flag: an item leaving someone's hands is `[[ITEM_REMOVE:Name|Item|qty]]` (qty defaults to 1). A give is the giver's `ITEM_REMOVE` plus the receiver's `PICKED_UP_*` in the same reply — there is no single give tag. The item is matched by name (exact, else partial: "potion" finds "Potion of Healing"); removing more than is held takes the whole stack; removing something not held moves nothing and tells the player in an `[Inventory]` line. NPCs carry items in `entities/npc/<slug>/inventory.json` — whole items and coin (`npcInventory.ts`) — and `inventory.md` is rewritten from it on every change (a "## Carrying" list plus a `Coin:` line, part of the NPC's notes the DM reads while they're in scene; an old md-only list is read as plain items): a `PICKED_UP_*` naming someone who isn't a party member puts it there (stacked by id), and `ITEM_REMOVE` on an NPC takes it off (by name). NPCs start with nothing; generation doesn't stock them. The rules ride with the item tags (both narrators, never in a fight). The receiver's item is rebuilt from its name like any pickup, not moved as the giver's exact object (Laterbase "A given item is rebuilt, not moved"). A pickup tag also accepts "|" after the player (`[[PICKED_UP_ITEM:Vance|horseshoes]]`): with ITEM_REMOVE's pipes beside it the DM started writing that, and the strict ":" reader silently lost the item.

## Two-pass DM (2026-10-08)

Intentional, don't re-flag: outside a fight, every player turn (one player's lines since the DM last spoke — several players, or a roll result, go to the DM as before) is first read by a light classifier (`session-processor/actionClassifier.ts`, model slot "Action Classifier", the DM's model when unassigned). It answers "act" with its commands — one per thing the player does, in order, at most `MAX_COMMANDS` (5) — by id from a scene built from game state, or "other". "Other" — talk, questions, boards, haggling, quest completion, anything unsure, any failure — is the normal DM turn. "Act" runs through `actions.ts`: `check` is the roll button, `take` moves a dungeon loot's contents into the inventory (coins to the purse) and empties it, `give` moves the giver's own item object, `use` is `resolvePlayerItemUse`, `travel` is open-world travel, `accept` opens the quest or takes the notice. The DM then narrates from a "Game results" block (`withGameResults`) with every tag rule kept, so NPC and world reactions are still tagged; tags for the speaker's own action are dropped (`dropRepeats`) and the pickup-repair backstop is skipped. Forced JSON goes through `chat(…, json)` on OpenAI, Kimi and custom servers; DeepSeek gets plain JSON mode (`json_object`, shape not enforced); others ignore it. `CLASSIFY_RULES` spells out the JSON shape itself and the reply is cut from its first `{` to last `}` — on 2026-10-08 (Castle Black) the classifier ran on deepseek-v4-flash, which answered in prose ("act — roll") and every turn fell back to the DM. The classifier's third answer, "ask" (a question to the game master), goes to the DM with a "This turn" note to answer without a roll, and the game drops any roll request for the asker that turn — questions never roll. A board read goes to the DM with a note to read the notices out. Both narrators require a body on every reply (at least one sentence of prose); if the DM narrates a game action with nothing but tags, twice, the game posts a plain fallback line ("Vance sets to it.") instead of a DM error. Measured against single pass in `packages/api/experiments/jev-intent/compare.ts`, which imports these rules.

Since 2026-10-09 (Castle Black test 2): `grab` picks up any loose, carryable thing the scene or chat mentions that no listed container holds — free text, not an id, worthless or not (the pantry DM refused a spoiled jar; people pick up everything). The dungeon generator writes loot coins as their own entry with a marker — "17 gold pieces (gp)", (pp/gp/ep/sp/cp) — and `coinPickup` reads the marker; the old wording parse stays for dungeons generated before it, and every pickup's built items are re-checked as coins ("Gold Pieces ×17" goes to the purse), which catches old phrasings it misses ("17 gold pieces tangled in the wrappings"). A queued DM turn is skipped when the last reply already read and covered its line (`alreadyAnswered` in session.ts) — two players a few seconds apart, outside the batch window, got one reply for both and then a second that repeated its pickup tags (the cellar key and wine, twice).

Since 2026-10-09 (Castle Black with Lewis): `use` only ever names a consumable (the scene's `usable` ids; the classifier sees them marked "usable"), and `resolvePlayerItemUse` never uses up anything else, whatever path calls it. A key turned in a lock or a torch put to roots is "other" — the DM narrates it and tags `DOOR_UNLOCK` etc. as before. Two-pass `use` had deleted both.

## Room text, fights and who's in the room (2026-10-09)

Intentional, don't re-flag: room text (`dungeon/runtime.ts` `tellRoom`) never posts while the mover is in a fight or when the same step starts one — the room waits, and is told with the fight's aftermath, in the same message (`runtime.ts` `takeFightRoom`, passed to `generateCombatAftermath` — never "You step into…" for a room they came in fighting; only when every fighter stands in that room and a combatNarration model is set, otherwise after it on `fight_over`), or on the first step after any other ending. Rooms crossed mid-fight keep their pending details for the next walk-in. Room text now names the creatures standing in the room (discovered, not fighting) with their stance (`creatureStance`, `narrateEvents.ts`): not hostile, surrendered, or hostile but not yet aggro'd — and a walk-in with only a creature in it (nothing pending) still posts, every time. The DM's floor plan tags every creature with the same stance, and a player looking right into a room (peeking, cracking a door) is told plainly what's there. Loot coins parse with a container around them ("12 gold pieces in a mouldering pouch", "a pouch of 7 silver coins") — `coinPickup`, both the two-pass `take` and DM pickups.

## Toasts and the LAN address (2026-10-09)

The game is played over the LAN (`http://192.168.x.x:5173`, vite `host: true`) — not a secure context, so `crypto.randomUUID` (and any other secure-context-only browser API: clipboard write, etc.) is undefined there. Every toast handler in `GamePage.tsx` called it, threw, and showed nothing, while the chat line (no id needed) still arrived — "no toasts" on the Kimi runs, toasts on a localhost run. Client ids come from `genId` (`client/src/genId.ts`) only. Toasts now cover: items picked up (a pickup that stacks onto a held item too — `character:inventory:set`'s `received`), currency gained/spent, a new quest, a quest completed and a quest log entry (both diffed in the `quest:update` handler). Item removal deliberately has no toast.

## Dungeon threads and the Director (2026-10-09; strands became questlines 2026-11-10 — docs/QUESTLINES.md)

Intentional, don't re-flag:
- **No linear chain.** A dungeon's story is a set of strands — questlines (`DungeonQuestline`,
  `shared/src/types/threads.ts`), written by the manifest call, the Planning VDM, kept in the dungeon file. Each has a
  premise, stakes and goals (what must be true for it to be settled — never the way there). Players never see
  strands; the quest log shows their quests.
- **Facts are order-free.** The engine records facts in `dungeon/facts.ts`, wherever a game event already happens.
  Goals and quests (a quest's goal with a `condition`) are met against every fact so far, so something found before it
  mattered still counts. A quest completes itself. Every goal met completes a strand; one that can never be met loses
  it (`settleGoals`). The narrator can't add, close or fail quests inside a dungeon, and a `QUEST_RESOLVE`/`QUEST_FAIL`
  on a strand's quest — or on the campaign quest that opened a live strand — is dropped.
- **The Director** (`session-processor/director.ts`, model slot "Dungeon Director") is its own pass. It answers
  with toolkit commands (`dungeon/toolkit.ts`, `docs/DUNGEON-TOOLKIT.md`), never prose. It runs:
  - after two-pass on a dungeon turn that recorded a fact or went to the DM;
  - on its own after an engine event: a trap sprung, an item gone, a goal met, the boss down
    (debounced 1.5s, never mid-fight).

  The narrator tells its world changes as "The world reacted", in the same reply on a turn and in a reply of its
  own after an event. Things are named by short refs (`r3`, `c4`) mapped back to ids.
- **People join by conversation, not by following.** The dungeon narrator has `CONVERSATION:ENTER`/`LEAVE` (the
  open world's conversation state and NPC memory). Joining is never a model's call — see "Recruiting" below.
  Allies have no token while exploring and fight at the party's side. They stay until a `PARTY_LEAVE` (the
  Director's, or `[[PARTY_LEAVE:Name]]` in the open world), and walk out of a dungeon with their owner, which records
  them as having left it. There is no following any more (Max, 2026-10-09).
- **Civilians** (`Civilian` role) have one tactic: disengage and run from any enemy within 10ft. Enemies can still
  attack them.
- **Endings.** The last group walking out blocks every open strand's open goals — lost, "Party abandoned mission"
  (`toolkit.ts` `leaveDungeon`, Max 2026-11-09). Every strand closed means the story is over (`questlines_closed`):
  - in a crawl, the Congrats screen shows each strand's outcome and a streamed epilogue (model slot
    "Dungeon Epilogue"), built only from outcomes, goals and deaths. It streams in marked sections
    (`parseEpilogue`, shared): the ending first, then each strand folded into a dropdown, and nothing before the first
    marker is ever shown. It never spoils: what the party missed is only hinted at;
  - in a campaign dungeon, the main strand's `parentQuestId` (the campaign quest that brought the party in) resolves
    or fails with it, and that quest's own questline checker runs (`quests/progress.ts onDungeonEnded`).
- **Held creatures** wait for a fact (`PendingSpawn.when`, stage G writes it from what the skeleton says brings them),
  not a stage. The Pale Count rises when his anchor breaks. One with no fact waits for the Director's `SPAWN`, which can
  also commission a new creature, always with a combat role.
- **Selfchecks:** `dungeon/facts`, `dungeon/toolkit`, `session-processor/director`, `dungeon/manifest.threads`,
  `dungeon/spawns`.
- **Leads and the party's notes (Max, 2026-10-10).** A thread can carry `leads` (`ThreadLead`): something placed that
  tells of it before it's reached, like a diary in the library, a portrait or a captive's words. The manifest writes
  them, each naming a placed thing in a different room from what it points to. A lead a room shows (the portrait, the
  hall's scratched names) is found when someone rolls Perception/Investigation in that room (`room_searched`, read out
  like a find by `runtime.ts` `checkDungeonHiddenReveal`), not on walking in (2026-10-12). The engine (`facts.ts`
  `noteInQuestLog`) writes into the strand's open quest:
  - every lead found;
  - every goal met.

  A strand with no open quest gets one: its name, the note, and the strand's open goals as its own. That is how a
  hidden strand surfaces, through a lead before its goal or, failing that, at the goal (the mace taken and an empty
  quest log was the bug). A strand has one open quest. A Director `BEAT` without `replaces`
  rewrites that quest in place and moves its old aim into the notes, instead of adding a second quest.
- **An ally parting ways inside a dungeon stays there.** The Director's `PARTY_LEAVE` (told to wait, hide or go no
  further) puts the ally back on the map beside their owner, with the same stat block and id (`recruit.ts`
  `allyWaits`). They're off the roster and out of the party's fights. It records no `npc_left`, because they haven't
  left the dungeon. Asked along again, they come without a roll (the stat block keeps `ownerId`). A summon just ends.
  There's no classifier command for it (Max, 2026-10-11).
- **Allies in a dungeon fight get a token** next to their owner, on floor (`lifecycle.ts`; `findOpenAdjacent` takes
  the dungeon's cells). The token goes when the fight ends; a summon keeps its own.
- **Keys are items (Max, 2026-10-11).** Picking something up from a key's loot (a loot some door's `requiresKeyId`
  names) marks it `keyFor` (`runtime.ts` `stampKeys`, on both pickup paths). Only the character carrying it unlocks
  that door by clicking, and the key stays in the lock: out of their inventory. Anyone else gets "A lockpick might do
  it". A narrated `DOOR_UNLOCK` uses up a carried key; without one it's a no-roll opening (a spell). Forcing is the game's
  roll ("Obstacle checks", 2026-10-18).
- **A seal trap can lock a door** (`TrapEffect.locksDoorId`). When it springs, that door is locked with no key, and
  its `escapeDC` becomes the lock DC (a Lockpick, or a narrated heave). Castle Black's portcullis drops over the
  chapel door.
- **No doors as props: gates and portcullises are doors.** The map draws every doorway. A door, gate, portcullis or
  archway prop is dropped (`propDressing.ts` `isDoorwayProp`), and the prop prompt forbids them. The manifest
  declares every connection with these fields:
  - `state`: `none`, `open`, `closed` or `locked`. Open is as likely as shut; undeclared still defaults to closed.
  - `label`: what the door is ("Cell door", "Portcullis"). It becomes the Door entity's name and is shown on hover.
  - `barred`: the door is seen through while shut. It sets `transparency` 1, and the client draws a bars icon.

  A room's description may place a notable door. Castle Black's doors are labelled by hand, the pantry and library
  doors stand open, and a raised Portcullis door covers the castle gate.
- **A loot line describing its own container is dropped** at placement (`placer.ts` `isTheContainer`): "a
  silk-lined coffin…" in The Count's Coffin went into Ginny's pack.
- **Doors and MOVEs out of sight.** A Director/adaptation `DOOR` out of the party's sight is told as at most a sound,
  and only that door. A `MOVE` into or out of sight is refused, and the refusal is now logged.
- **A world turn applies only world tags** (`session.ts` `WORLD_TURN_EFFECTS`). Its narration re-telling the last
  player line ("I take the potion") never runs that action again; that was the duplicated potion. Its
  "[Something in the dungeon just changed]" line is posted in the queue, after any player turn ahead of it.

## Director pacing (2026-10-14)

Castle Black test 2 spawned nine creatures in 45 minutes (a new Pale Attendant each time, CR 1 → 3) while the prompt
said "SPAWN only when the story calls for it". The engine now decides what the Director and the adaptation pass may
do (`dungeon/pacing.ts`); the prompt is only told. Intentional, not bugs:

- **The in-world clock moves on its own**: 6 s at the end of every combat round, plus 6 s for the round a fight ends in, 60 s for a room
  walked into (once for the party), Investigation 600 s, Perception 300 s, other checks 60 s. A narrator `[[CLOCK]]`
  only adds what it claims beyond what the turn measured (`effects.ts` `claimTurnTime`). Rests, travel and rituals
  go straight onto the clock.
- **Left 4 Dead's director**: intensity rises with damage taken (share of max HP) and +30 for a player down, and
  decays a point per in-world minute. A fight's end opens a relax window (10 min + 1 per 10 intensity). Relaxing, or
  at intensity 60+, no SPAWN, TRAP or hostile STANCE.
- **RimWorld's storyteller**: a threat budget of the party's total level, +1 per 10 in-world minutes, capped at
  twice that. A SPAWN costs its CR (concept target × count, or a held block's CR).
- **Cooldowns** (in-world minutes): SPAWN 25, MOVE 10, hostile STANCE 10, TRAP 25, BLOCK 15. A batch is one
  reaction: several fleeing or out-of-sight moves go together, but only one SPAWN. Story bookkeeping (DETAIL, LOOT,
  RECORD, BEAT, thread commands) is never gated.
- **Also refused**: a SPAWN on a run with no new facts, a new creature by the name of one alive in the dungeon, and a
  MOVE into a room a party member stands in. Every refusal is logged as `[pacing] … refused CMD — why`.
- **Authored story triggers and leaving the dungeon are not gated** — they're designed content and bookkeeping.
- **Quests** (`toolkit.ts` `beat`, `facts.ts` `noteInQuestLog`): a beat that `replaces` another takes its place and is
  never shown as resolved. An engine-made entry for a strand has no condition; it gathers notes until a Director beat
  replaces it or the thread resolves. A beat is refused when a way to meet it is at the party's feet (a room they
  stand in, loot in plain sight there, an item they carry) or names an item that exists nowhere: things a beat asks
  for are placed with LOOT first.

## Adaptive dungeon story (2026-10-10)

Intentional, don't re-flag (full design + test findings: `docs/ADAPTIVE-DUNGEON.md`):
- **A dungeon has a story beneath its threads** (`Dungeon.story`): core, truths, forces, assets, authored triggers,
  a change log. Written by the Planning story pass (`dungeon/story.ts`) or by hand (Castle Black). Stripped from the
  client dungeon. No story = no adaptation; everything else works.
- **Authored triggers are the engine's**, fired once by `recordFact`, never decided by a model.
- **The adaptation pass never answers a thread, posts a beat, recruits or removes a force.** Those were all tried on
  20b and went wrong; the Director settles threads and writes beats from the reframed `ask`; joins go through
  `recruit.ts`. Adaptation reframes asks, moves forces, changes the world, and marks players.
- **It runs between turns**, queued per dungeon and deferred while a turn is in flight (`session.ts`), then the
  Director wakes so the narrator tells what changed. "Party abandoned mission" doesn't trigger it.
- **Blocked goals.** A fact that proves a goal impossible blocks it (`neverMet`), and the strand is lost; the Director
  judges the rest (`BLOCKED`). Nothing reopens a lost strand — its goals were what it was for. A quest that can't go on
  while its goals still can is replaced by a new `BEAT` (Max, 2026-11-09). Strand ids from models resolve loosely
  (`lineOf`): 20b copies the scene's label.
- **Facts carry accounts** (`accountForTurn`): the specifics adaptation and the epilogue read.
- Selfcheck: `session-processor/adaptation.selfcheck.ts`. Harness (local model only):
  `experiments/adaptive-dungeon/adapt.ts` — it forces `LLM_STUB=1` so nothing paid fires (a SPAWN otherwise
  generates a portrait on OpenAI).

## Hostility — who fights, and creatures that talk first (2026-10-10)

Intentional, don't re-flag: every dungeon creature has a hostility toward the party, 0-20
(`DungeonEntity.hostility`, `dungeon/hostility.ts` `hostilityOf`). **At 20 it attacks on sight** — the ordinary aggro
check (`runtime.ts` `startsFights`), radius untouched. Absent = 20, so every creature behaves as before (Max).
- **The builder** (dungeon generation) says how each creature meets the party — `EnemyStatBlock.meets` "attacks" or
  "talks" — and how it feels about them, `regard` 0-100. A talker starts below 20: 10, ±5 by the present PCs'
  relationships (regard seeds them), ±2 by pride, ±2 by bravery — set on the creature when a talk with it first opens,
  kept across talks. The Count starts at 19.
- **Its household** (same side, same room) reads the talker's hostility — they hold while it talks, fight when it turns.
- **They speak first.** A PC stepping into a talker's room in its sight fires `talker_hails` once (`hailing`;
  `hailedBy`); `session.ts` opens the conversation as `[[CONVERSATION:ENTER]]` would and the narrator gives the opening
  words (`hailWorldLine`).
- **Every player line in the talk** is scored by its own small forced-schema call (`judgeHostility`, the classifier's
  model, meant for low reasoning). **The model only labels the line** — attack, threat, insult, rudeness, neutral,
  courtesy, appeal, payment, apology — and **the engine sets the figure** (`hostilityDelta`): a fixed amount per label
  (attack +20) scaled by temperament (pride sharpens insult/threat/rudeness, a coward is cowed by a threat, suspicion
  dulls courtesy, bargaining warms appeals, greed decides payment). A free number drifted at low reasoning; a label
  doesn't (`experiments/talks-first/quality.ts`). It runs **in parallel with the action classifier**
  (`session.ts`, `runtime.ts` `scoreTalkLine`), then applied (`conversationTurn`) before the narrator. Not bundled into
  the classifier on purpose: measured on 20b it cost more output and time at medium reasoning and scored calming
  worse (`experiments/talks-first/cost.ts`). At 20 the ordinary
  aggro reach starts the fight, from the speaker, with the talker and household. The narrator sees the number to play
  their patience; players never do. The Director never turns a talker mid-talk; its `STANCE hostile` elsewhere = 20.
- **Walking out**: any PC of the group stepping out of the talker's room (a doorway counts) — above 14 (`HOSTILITY_LEAVE_MAX`) its hostility goes
  to 20 and the ordinary aggro takes it; at 14 or below the talk just ends (`talk_left`).
- The narrator also gets the talker's feelings, `NPC_REL`, and a brief (`conversationBrief`): wants, intent, what the
  party has done here. Selfchecks `dungeon/meets.selfcheck.ts`, `dungeon/meets.integration.selfcheck.ts`; harness
  `experiments/talks-first/meter.ts` (local model).

## Recruiting — everyone joins by the rules (2026-10-09)

Intentional, don't re-flag: nobody joins the party by a model's say — not the narrator (its `[[PARTY_JOIN]]` tag is
gone) and not the Director. A player in a conversation asks ("come with us"); the action classifier reads it as
`recruit` by Persuasion, Intimidation or Deception; `recruit.ts` does the rest, parley-style (`combat/parley.ts`):
- **The DC is the game's sum** (`recruitDc`): base 10, CR ÷ 2, the temperament terms parley also uses (unwilling to
  deal, bravery/pride vs a threat, suspicion vs a lie, greed vs coin), loyal elsewhere (faith × 6, not for one
  already on the party's side), safety (−4 when staying is dangerous — inside a dungeon, −1 otherwise), shared stake
  (−3), rescued by the party (−4, a dungeon creature on the party's side), how they feel about the speaker
  (relationships.md, ±5), the argument (−2 × quality, −3..+3), asked before (+2 each this conversation) and up to
  three circumstances the model reads off the chat (±5 each). **No floor**: a negative DC is a sure thing.
  Bargaining 0 (the mindless, the bound) is always a refusal.
- **The model never sets the DC.** One focused read gives the levers, the quality and the circumstances.
- **Parley's verdict**: a DC the speaker can't miss joins them now; one they can't reach is refused; otherwise the
  approach's roll button, settled when it's rolled (`socketHandlers/rolls.ts` → `resolveRecruitRoll`). A success
  joins them (`joinParty`); an Intimidation success also costs 15 relationship — a cowed ally is one the Director
  may let slip away (`PARTY_LEAVE`). A miss is a refusal.
- **Worked example — the miller's daughter** (bargaining 0.9, bravery 0.2, faith 0, suspicion 0.3, CR 0, freed in
  the castle): "come with us, you're not safe here" = 10 + 1 (unwilling) − 4 (safety) − 4 (rescued) − 1 (likes you)
  − 2 (good argument) = DC 0 → she comes. A threat ≈ DC 5, a lie ≈ DC 8. A Grave Sentinel bound to the Count
  (bargaining 0) never comes.
- **Temperament** lives in `entities/npc/<slug>/temperament.json` — never one of the `.md` parts `readEntity`
  joins into the DM's context. Found in that file; else a dungeon creature's stat-block temperament, copied in; else
  guessed once from the NPC's profile by a cheap call and saved. An open-world NPC who joins gets a stat block made
  from their profile, with a combat role (Civilian for non-fighters).
- Selfchecks: `recruit.selfcheck.ts` (the sums, the temperament sources, a roll settled), `combat/parley.selfcheck.ts`.


## Castle Black test 3 fixes (2026-10-18)

Intentional, don't re-flag:
- **Room text tells a change once.** `addRoomDetail(room, text, witnessed)`: a body from a fight the party won, a trap
  someone sprang, a `ROOM_DETAIL` the narrator just told, and a Director/adaptation `DETAIL` in a room a party member
  stands in all go into the room's dressing only. A walk back in says nothing new about them. A `DETAIL` anywhere else
  isn't narrated now (no world turn) and waits in `pending` for the walk-in — that list is for what changed while the
  party was away.
- **A sprung seal trap never springs again** (`TrapEffect.sprung`); it stays on the map for the DM's ground truth. Its
  `escapeDC` replaces any lock DC the door had.
- **A `DETAIL` naming a creature whose MOVE/SPAWN the pacing refused is refused with it** (`pacing.ts` `gate`), and
  the adaptation's change-log entry lists what wasn't carried out, so the Director doesn't record it as fact.
- **Nothing is narrated after End Session or mid-fight.** `wakeDirector` re-checks after the adaptation (which can
  think for 1-2 minutes) and again before dispatch; mid-fight its lines wait for `fight_over`. `dispatchToTracks`
  drops a queued turn, or a reply that finished, once the session is over. The Director is event-driven (1.5 s
  debounce after an engine event), not on a real-time timer; its pacing runs on the in-world clock.
- **The dungeon's own moves never wake it again** (Castle Black test 4, 2026-10-18). Who is moving the dungeon rides
  the async calls (`dungeon/events.ts` `reacting`, an AsyncLocalStorage): `'world'` inside a `wakeDirector` run
  (adaptation + Director) or a world turn's tags — those facts never wake the Director or queue an adaptation;
  `'turn'` for a player's turn (its two-pass action, its Director run, its narration's tags) and authored story
  triggers — those may queue an adaptation (the turn's end wakes for it) but only a goal met or blocked, or a quest done,
  wakes the Director again. A fight never carries either (`startDungeonCombat` exits it). Before, the Director's
  HAPPENED queued an adaptation, whose facts the Director then reacted to, every ~2 minutes with the player idle; and a
  turn's own ROOM_DETAIL/DETAIL woke a second Director run that told the open coffin again a minute later. A world turn
  also no longer applies `[[CLOCK]]`: the world moving while players stand still passes no time.

## Castle Black test 4, session 2 fixes (2026-10-18)

Intentional, don't re-flag:
- **The narrator only hears what the party can perceive** (`toolkit.ts`). A STANCE, LEAVE, CLEAR or LOOT out of the
  party's sight, and a LOOT/BLOCK in a room nobody stands in, answer no line. A BEAT never does: the quest log and its
  toast show it — told, its text came out as stale or unseen narration ("the key is in Boobarian's hand" after the gate
  was open; the Solar's candles from the crypt).
- **On its own the dungeon changes the party's room silently.** A DETAIL from a `wakeDirector` run goes into the room's
  dressing (the narrator's ground truth) and is never told; on a player's turn it's told in that reply. A post-fight or
  minutes-later "[Something in the dungeon just changed]" now only comes for real events: a door, a stance in sight,
  a party member marked or hurt, an ally parting, an authored trigger (Laterbase "The dungeon changes the party's room
  silently").
- **A room the party sees into counts as theirs for a DETAIL** (the oubliette watched through its bars from the crypt):
  told now, not piled up for the walk-in.
- **DETAIL and BEAT are short and only what's perceivable/known** (`director.ts` `DETAIL_TEXT`, `BEAT_TEXT`, also the
  adaptation's DETAIL): a DETAIL is one physical sentence under 25 words — never a creature, a feeling, a secret, where
  something is kept, or a party member; a beat is one or two lines under 20 words from only what the party knows.
- **Party members have no known gender.** Director, adaptation, dungeon narrator, room voice and combat lines never use
  he/she for them.
- **Room text** is capped (first entry ≤ 80 words, return ≤ 40), a later detail replaces an earlier one about the same
  thing, and the party is "you". A first entry (and a fight aftermath's room) names the discovered loot and objects a
  player could search or use (`THINGS_LINE`, `narrateEvents.ts`) — the library's text had dropped the study desk.
- **A roll still to come decides nothing.** With a check pending, the narrator is told to write only the attempt
  (`withGameResults`), and that reply's `ROOM_DETAIL` / `DOOR_UNLOCK` are dropped — the chapel portcullis was
  narrated rising and jamming for good ahead of the Athletics roll, and every later reply and quest repeated it.
- **"Come with me" to the one on the party's side in sight is a recruit**, conversation or not (`actionClassifier.ts`
  `nearby`): the classifier's scene names her when she's the only party-side creature in the speaker's sight with no
  shut door between (bars count — asked through her cell, she can't come yet), and the recruit opens the conversation.
  Nell was talked to through her bars for five turns with no conversation ever opened, so she never joined; the
  adaptation later moved her token to the Castle Gate when told to wait there.
- **Recruit rules ride on conversation turns only** (`TALK_RULES`, added by `classifierPrompt` when `talkingWith` is
  set — dungeon and open world alike). "I swear by it, follow me" to Nell, conversation open, came back "other". Measured
  in `experiments/recruit-intent/run.ts` (gpt-oss-20b, 30 talk lines + 5 exploring controls): recruit caught 55/95 →
  74/95, false recruits 0. Mid-talk an "ask" verdict is "other" (`fromClassifier`): the model called every question to
  the NPC an "ask", whose "nothing new found" note muzzles the NPC. Still missed: a threat shown by a gesture ("I level
  my crossbow: you walk in front"), coin tossed as the ask (read as give), a pretended identity (read as Persuasion).
- **Taking someone hostage is a recruit by Intimidation** (Max, 2026-10-18; `TALK_RULES`): they join as any recruit does
  (`joinParty`). **What the speaker tells someone else to do is never the speaker's command** (`CLASSIFY_RULES`) — and
  in a dungeon the one talked with is listed as a person, so "take this torch and wait here" is a give to them, not a
  grab. Still missed on gpt-oss-20b: "Run to the Rusty Flagon and tell them we're coming" to Tam is the party's travel
  5/5 whatever the rules say — so `travel` isn't offered mid-talk at all (schema and `fromClassifier`; Max: travel is
  exploring's). Leaving a talk goes to the DM, who has TRAVEL. With travel gone that line falls through to the next
  closest command (a recruit 1–3/5, a Perception roll), as the schema comment's board-read case did.
- **Several commands a turn, stopping at the first roll** (2026-10-18, `MAX_COMMANDS` = 5). One a turn lost an action
  on every two-action line and sometimes kept the second ("grab the coins and head out" left the coins behind).
  Measured on gpt-oss-20b (`experiments/multi-command/run.ts`, `jev.ts`): two-action lines 0/60 → 55/60, single-action
  lines unchanged, and no answer on the 25 real jev-intent turns held more than one command — the cap-3 padding of
  2026-10-08 didn't come back. `runActions` runs them in order and stops at the first roll button: what's after waits on
  the roll, as the DM's ("stopped at the roll" in Game results). `fromClassifier` slices to the cap for providers that
  don't enforce the schema. Classifier verdicts are logged (`[two-pass]`, logDebug).
- **The Adventure Log's typing and DM-thinking lines sit above the pager**, next to the newest messages.

## World lore before the dungeon (2026-10-18)

Intentional, don't re-flag (Max's design, `dungeon/lore.ts`):
- **A crawl writes its lore before its dungeon** (`crawlGen.ts` step `lore`, `buildDungeonLorePrompt`): `lore.md` — the
  site (what it is, who made it, what happened) and 8-12 named entries (people, relics, events, orders). Light on
  purpose. A failed call leaves the crawl without one.
- **A campaign dungeon writes its site's lore from the campaign's** (`effects.ts`, `buildSiteLorePrompt`):
  `dungeons/<id>.lore.md`, from `world.md`, the factions digest and the location's profile — what kind of site, who
  made it, why it's here — never a new nation, faction, god or world event. Before, only the last ten chat lines
  reached a campaign dungeon's generation; it now gets the site lore plus that digest.
- **The dungeon is built from it**: the manifest names people, relics and events only from it, and the story pass
  adapts its truths, forces and assets from it (`generateDungeon` `opts.lore`).
- **The narrator plays from it** ("This place's lore", exploring only): the players know an entry once they find
  something that shows it (a plaque, a diary, a grave, someone's words) or roll 15+ on a knowledge check touching it.
  Clues carry no pre-written extra line — the narrator tells what a found thing shows of the lore.
- **Castle Black's lore is hand-written** (`saved-adventures/castle-black/lore.md`): Count Corvin Vaelmont, the Onyx
  Heart, the Dawnguard, Saint Alibaster and his mace Dawnbringer; its story's names were aligned to it.
- Later (Max): threads adding lore entries as they're generated.

## Obstacle checks (2026-10-18)

Intentional, don't re-flag (Max's call after the chapel portcullis, Castle Black test 3):
- **What's an obstacle** (`dungeon/obstacle.ts` `obstacleBase`): a discovered locked door (its `lockpickDC`), a sealed
  door (`SEALED_DC` 20 — barred from the far side, Athletics only; Castle Black test 4's Solar, its only way in, could
  not be opened at all) and a sprung seal trap that locked no door (its `escapeDC`). A seal trap that locked a door makes the door the obstacle.
  Armed traps aren't: disarming still needs the Trap Disarm Kit. Ordinary checks still have no game DC.
- **The DC is summed at the roll**: base + lasting damage (`DungeonEntity.obstacleEffects`; weakened −2, badly
  weakened −5, all together capped at −5) + light at the obstacle (dim +2, dark +5; darkvision reaching it counts as
  dim; a light reaching it is bright) + this attempt's tool (improvised −2, proper −5). A natural 20 always gets
  through. The DC and the factors are never shown to players.
- **The model only labels.** When a roll at an obstacle is asked for, one cheap forced-JSON read names the tool of
  THIS ATTEMPT (the roller's last line) and the lasting changes made BEFORE it (since the last attempt, by anyone —
  Cress's fire bolt charring the beam), never one already on record. Split that way because, read as one block, 20b
  took the fire bolt for part of Shifter's kick and missed it half the time. Changes are saved onto the obstacle for
  everyone. A change sharing two words with one on record ("beam", "charred") is the same one, dropped by the game
  (`alreadyNoted`) — prompting it away traded against missing new ones. Failed attempts alone never make it easier
  (Max). A helper is the Help action's (help.ts), not this read's. Bench at 30 reps: 209/210
  (`experiments/obstacle/bench.ts SET=none REPS=30`).
- **Which rolls count**: the classifier lists barred ways in the dungeon scene and a `roll` may target one; the
  narrator's `REQUEST_CHECK` beside exactly one obstacle counts if the skill could force it (Athletics, Sleight of Hand,
  or the trap's `escapeSkill`). Any newer check for that player clears an unrolled one. A Lockpick still goes its own
  way (`ITEM_USED`) and doesn't use these factors.
- **The game settles it on the map** (`resolveObstacleRoll`, from `socketHandlers/rolls.ts`): through opens the door
  (or removes the seal) and posts "X forces the chapel doors open."; a miss posts "X can't get past …". The narrator
  only tells what was posted. `DOOR_UNLOCK` is for the key and no-roll openings; the Director's `DOOR` covers a door
  the chat opened with no roll.
- Selfchecks: `dungeon/obstacle.selfcheck.ts`, `dungeon/obstacle.integration.selfcheck.ts` (the chapel replayed).

## Help action out of a fight (2026-10-18)

Intentional, don't re-flag (2024 PHB Help, Max): "I help Shifter lift the gate" is the action classifier's `help`
(to a party member, no skill). The helped one's next ability check has Advantage only if the helper is proficient in
the skill that check actually rolls (`combat/runtime/rolls.ts` `proficientIn`) — the classifier doesn't name it: 20b
got the skill right about half the time on 26 held-out lines (`SET=help`), and the roll already knows it (Max). So a
helper can't pick the skill ahead, a small step from RAW. The next check uses it up either way, and a line says why
when it gave nothing. It's cleared when the helped one is answered without a roll (`session.ts`). Only the helper's
own line is help ("can you help me?" is talk). The helper gets no roll. Help is held in memory (`help.ts`). No Help in
combat yet. The
classifier's rules carry a one-line-per-skill reference (2024 PHB). Bench: `experiments/obstacle/bench.ts` (local model).


## Castle Black test 4 fixes (2026-10-19)

Intentional, don't re-flag:
- **Every person has a personal name.** The lore names whoever the scenario puts in the dungeon now (a captive, a
  missing child), and the manifest names people from it, never by role alone (`LORE_SHAPE` in prompts.ts, the creature
  `name` rule in manifest.ts). Castle Black's saved adventure: the miller's daughter is Elsbeth Hale.
- **The world waits on a recruiting roll.** While a speaker's recruit button is out (`awaitingRecruitRoll`), neither
  the turn's Director nor a Director wake (adaptation, world turn) runs; facts stay unseen and queued lines wait, and
  the roll's own turn wakes them. Test 4 had a world turn narrate the girl taking Dana's hand, then the roll refused.
  The speaker talking on instead of rolling drops the button (`dropRecruitRoll`), so the world isn't held forever.

Intentional, don't re-flag (2026-10-19): **light is per room, by the clock.** A dungeon room has an `exposure` (open / windowed / enclosed, omitted = enclosed, set by the manifest) and the dungeon a `daylight` (the sky's light now, `daylightAt`: day 1, dawn/dusk 0.55, night 0.15), written at generation and by `advanceClock`. `illuminationAt` (shared `lights.ts`) is the one reader: open = daylight, windowed = max(place's own, 0.6 × daylight), everything else (enclosed, corridors, dungeons from before) = the place's own `illumination`, which is now the light of its enclosed spaces only. The canvas, `lightFor` (obstacles, rolls) and darkness Disadvantage in combat all read it. A crawl's clock starts at the synopsis's `startingTime` (noon if it gives none). Perception and Investigation in darkness without darkvision auto-fail by sight (2024 Blinded: the search can't find hidden things — told as the search, "You search, but the murky darkness is too great…", never as a rule line; `socketHandlers/rolls.ts`); dim light, or darkness through darkvision, gives Disadvantage on Perception only.

Intentional, don't re-flag (2026-10-19): **both DM narrators are laid out for the providers' prompt cache** (longest
shared prefix billed at ~10%). Fixed rules first, then per-dungeon constants (dungeon name, lore file), then the
`when(...)` sections a mode switches (the conversation's last), then live state (open world: "What you know about this
world"; dungeon: the story's truths, quests, the talk's mood, inventory, floor plan). That is why the world knowledge
closes the open-world prompt and why rules say "below" for it. Rules: "Prompt cache order" at the top of
`session-processor/prompts.ts`; prefixes asserted in `prompts.selfcheck.ts`; cached tokens land in the usage log
(`cached`). `withGameResults` still rewrites the ability-check step — a known cache break (Laterbase "The dungeon DM
prompt caches only…").

## Castle Black 19-10 14:45 fixes (2026-10-19)

Intentional, don't re-flag:
- **Two-pass sees past game notices.** A player's turn is their lines since the DM last spoke, skipping `System` lines
  that carry no roll `breakdown` ("Gia casts Light.", pickups, lost concentration) — `playerTurn` in `actions.ts`. A
  roll result still goes to the DM. The pantry search had gone single-pass behind a cast notice.
- **`dismiss` and `break` are the game's.** "Wait here" to someone travelling with the party (a recruited NPC, listed
  to the classifier as "Travelling with the party") is `dismiss`: in a dungeon they stay on the map where the speaker
  stands (`allyWaits`), elsewhere they leave the roster. The Director's PARTY_LEAVE is only for an ally going of their
  own accord. Smashing a small thing here or carried is `break`: it leaves its container or the inventory and
  `item_gone` is recorded that turn (the Count's onyx anchor). A grab of what a listed container holds is a take from it
  (`heldHere`, by the thing's last word) — Elsbeth's candle stayed in its loot while a new "Fresh Ritual Candle" was made.
- **Concentration hooks outlast a fight with the concentration** (`endCombat`): a character's held spell keeps its
  hooks on characters (Blade Ward's −1d4), minus their round timers; the world clock ends it. Blade Ward is also
  `explorationCastable`.
- **Reactions are offered only when they can be cast**: `spellCastBlocker` (slot, components — a free hand for
  Somatic) gates Shield, Silvery Barbs, Hellish Rebuke and Feather Fall; Shield is never offered on a natural 20.
- **The last group out gets the Director's last look** (`leaveDungeon`'s `judge`); a strand whose goals were all met on
  the way out (the miller's daughter, walked out as her last goal) is already complete, and only the strands still open
  are lost as "Party abandoned mission".
- **A room lead isn't told twice**: a lead the room's found hidden dressing already said (≥40% shared words) is still
  noted in the quest log but not repeated in the search result (`checkDungeonHiddenReveal`).
- **Room and aftermath text show stances, never state them** ("not hostile"), and the aftermath is told where the fight
  ended (open air included).
- Saved adventure Castle Black predates room `exposure`; it was set by hand on 2026-10-19 (backup in
  `storage/backups/castle-black-dungeon-2026-10-19-before-exposure.json`).


## Setbacks and leaving a dungeon (2026-10-20)

Intentional, don't re-flag:
- **Every generated dungeon story has at least one setback trigger** (`StoryTrigger.setback`, story.ts prompt): a
  reversal right after a win, using only DOOR sealed, SPAWN, MOVE or STANCE — never BLOCK (nothing can clear it). No way
  around it is pre-written (Max): when it fires the narrator is told it has no set answer, and any way through that
  fits the fiction can work ("yes, and" / "no, but"). Triggers can fire on a door opening or closing (`door_opened` /
  `door_closed` by the door's name).
- **`[[DOOR_UNLOCK:PlayerName|Door name]]` opens that door from anywhere, sealed doors too** — the story's way through
  (the winch raised, someone on the far side). Without a name it is still the locked door within 5ft.
- **Leaving needs a clear route** (`dungeon/exitRoute.ts`): from each leaver back to the entrance room, through stairs,
  with no locked or sealed door and no room holding a discovered, living creature at hostility 20. A shut but unlocked
  door doesn't block; a talker still holding (below 20) doesn't either. The classifier's `leave` checks it before the
  prose — blocked, the narrator writes "no, but" and no exit; clear, the narrator's `[[DUNGEON_EXIT]]` walks them out as
  before. The tag path is checked again in effects.ts (a System line when barred). No entrance on record = never blocked.
  The menu's Leave is leaving the game room, not the dungeon, and isn't checked.
- Saved adventure Castle Black got its setback by hand on 2026-10-20: `gate-drops` — when the Cell gate opens, the
  Portcullis over the castle gate is sealed.

## Puzzles, party polls, readable files, locked containers (2026-10-29)

Max's puzzle framework (who put this here; clues found before it's met; it bars something with no silver bullet;
layered; stakes, a deadly one telegraphed; clear before clever; uses the dungeon; hints on request). Intentional,
don't re-flag:
- **Templates, like plot hooks.** An admin writes a puzzle they ran (Admin → Puzzles); `dungeon/puzzlePool.ts` strips
  it to layers (role core/gate, shape, job, clue roles, stakes) with no props or names. Generation dresses one for the
  place (`dungeon/puzzleStage.ts`, after placement, beside the rooms) or invents one; the admin's text never reaches a
  generation prompt.
- **A puzzle guards something a story thread needs** (Max: it must be an obstacle to the goal; ask why it's here as
  well as who put it here). The engine picks the anchor first (`dungeon/puzzleAnchor.ts`): the key to a locked door
  with a thread's creature or thing behind it, else a thread's thing, else a thread's room (its door becomes the seal).
  No anchor, no puzzle. The anchor moves into the last puzzle's container where it already lay; a story door's key
  lock then points at that container, so taking the key and opening the door ticks the thread as before.
- **Layering is Silent Hill style**: 1-3 puzzles (by Puzzle Difficulty — `PUZZLE_DIFFICULTY`: easy 60/35/5, medium
  30/50/20, hard 10/45/45; up-front hints 2/1/0), each in its own room, all there at once. Each but the last is a locked
  container whose contents the next needs: its key, the object it wants set in place, or the page it's worked out by
  (with the next one's item options). Earlier puzzles and hidden clues are only in rooms reached without passing a
  locked door, so nothing deadlocks. A first key can be held by a story creature (in their room).
- **Written in split calls** (`puzzleStage.ts`): a frame (who, why — the engine sets each layer's role and shape for an
  invented puzzle, `planLayers`), then one call per layer, each checked alone; a failed gate restarts the chain after
  it, a failed core means no puzzle.
- **Answer first, one fact per clue** (`puzzleLayer.ts`, Max 2026-10-29): a mechanism call writes what a layer is and its
  options (no answer); the ENGINE picks the answer and the facts that together give it (`deriveAnswer`: an order's
  links, a choice's ruled-out options, a match's pairs, a code's digits); then one small call per fact writes that
  clue, knowing only its fact, so none can leak or skip another. The engine writes the note beside the puzzle and the
  hint ladder (a fact at a time, the answer last). Checks are general (options are things not actions, named in words,
  never the guarded thing; a ruling-out clue says "not"; an order link says before/after and never first/last; a code
  digit comes through what it counts, never stated; a warning never says which choice is safe). Tuned on 20b at low
  reasoning against three samples in different settings (`experiments/puzzle-gen/sample.ts`), never in a prompt.
- **No silver bullet, by rule:** every core layer writes a `ward` — how it resists picking, forcing and opening
  magic, in the fiction — told with what the party sees (Max, 2026-10-29). Before it's written, one call reads the
  party's kit (class, species, Strength, tools, feats, prepared spells — `puzzleBypass.ts` `partySilverBullets`) for
  their own silver bullets; the ward is told to hold against those and the campaign's logged ones, and a judge call
  (`wardHoles`) sends it back once if any still gets through.
- **Silver bullets are switched off for a trial (Max, 2026-10-30).** Players may get past a puzzle any reasonable way,
  alongside the real answer; the Director's PUZZLE_BYPASS just works and records it as "alternative". The checklist
  (`BYPASS_CHECKS`), labels, `puzzle-bypasses.json` log, party kit scan and ward are all kept but orphaned behind
  `SILVER_BULLETS_ON = false` in `dungeon/puzzleBypass.ts` — intentional, don't re-flag as dead code; don't turn back on
  without Max. Laterbase: "Puzzles: what's deliberately simple" (3). When on: four yes/no questions (skipped with a
  prepared spell, check or lockpick / worked its pieces / a long job by nature / won over a creature), 86% vs Max's
  labels on 20b-low (`experiments/puzzle-gen/bypass.ts`).
- **Models:** the "Puzzles" workflow (gpt-6-luna medium) holds the Puzzle Design, Puzzle Clues, Puzzle Solver and
  Puzzle Normalization slots; an unticked slot falls back to the dungeon generation model (`getFeatureProviderOr`).
- **Every layer is solved before it's kept** (`solveLayer`, its own model slot `puzzleSolver` — meant for deepseek-flash
  or Luna): a call that sees only what a player would (spotlight, options, clues, the page handed on — never the
  answer) must reach the answer, and its warning must warn of what really happens. Word checks alone passed nonsense
  ("the middle digit of 73" → 739). What the solver got wrong goes back to the writer. A solver that can't answer at
  all is no evidence against the puzzle. Scored by `experiments/puzzle-gen/rubric.ts` (10 checks per clue, 10 per
  puzzle; engine + 3-vote local judge). Placement is the engine's
  (`puzzlePlace.ts`), after the manifest's keys have found their holders.
- **The engine settles it** (`dungeon/puzzle.ts`): the classifier gets `answer`/`hint`/`reveal` only while the speaker
  stands in a room with an unsolved puzzle (several can be open at once). A wrong answer costs its stakes — `lethal` kills outright (`killOutsideFight`, no death
  saves), its danger having been told in the room. `reveal` opens a majority poll; yes posts the answer, solves
  nothing and costs nothing (Max).
- **A puzzle lock is never forced, picked or opened by a narrated unlock** (`puzzleLock`). A gate with a key may be
  picked or forced (an alternative). Any other way past is the Director's `PUZZLE_BYPASS`: it answers the three questions, the
  engine names the kind, and both are logged to the campaign's `puzzle-bypasses.json` (the silver ones are what the
  next puzzle is set against).
- **The Director's DAMAGE kills only while a deadly puzzle is unsolved** (`lethal: true`); otherwise its 1 HP floor
  holds. `CONDITION` puts or lifts a condition (never Concentrating or Flying).
- **Party polls** (`api/src/polls.ts`): only the server opens one; online players count, re-counted on every answer,
  join and leave. `majority` closes once an option has more than half (a tie with everyone answered cancels); `all`
  waits for everyone online. Timeout from `HouseRules.pollTimeoutSecs` (120, Game Settings → Poll Window). **The rest
  vote is a poll** (`kind: "rest"`, `all`, no timeout — a rest waits for everyone, as it always did); its form is the vote.
- **Readable files**: `Item.document`, the inventory's Files section, Read → `client/src/documents/DocumentReader.tsx`.
  Styles live in `documentStyles.ts`; only parchment exists.
- **Locked containers**: loot with `locked` and a key (`requiresKeyId`) — taking or opening from it is refused unless
  the taker carries its key; a lockpick, force (its lockpickDC) or a narrated unlock opens it too. Shown with a dark ring.
- Deferred simplifications: Laterbase "Puzzles: what's deliberately simple".

## Dungeon manifest is a team of focused calls (2026-10-23)

Max's call, after the boss kit split worked: "start with the most calls and focus then we'll progressively dial it in".
`fetchManifest` (dungeon/manifest.ts) runs the stages in `dungeon/manifestStages.ts`, each a `focused()` call
(utils/llmJson.ts) checked by the engine and retried once naming every gap. Intentional, don't re-flag:
- **Story first, rooms after.** The skeleton writes threads (each with its goals, never the way there — 2026-11-10), the named cast and things, and leads (who
  carries each, what it points to) before any room exists; the floor plan is drawn to hold them.
- **The five-room-dungeon phases come next** (Max, 2026-10-23, roleplayingtips.com/5-room-dungeons): entrance and
  guardian, challenge, setback, climax, reward — one call each, in order, each seeing the ones before. They are phases
  of the adventure, never literal rooms. Since 2026-10-30 the entrance is met first, through its guardian; the rest of
  the place is still open in any order (the Director and the open layout keep it free — see the 2026-10-22 Castle
  Black review). Every room is tagged with its phase and its own signature image; the room's prose is
  built around that image and told every other room's, so motifs don't repeat. The phases are handed to the story pass
  (`manifest.phases`), whose setback trigger and hidden truth are written to the setback and reward phases.
- **Placement decides treasure and traps too** (none/minor/major, trap or not, per room), and keeps a seated boss out
  of the entrance and the rooms beside it. Contents calls must meet their slot.
- **The engine owns the wiring.** Keys are loot entries the engine makes (named after the key, hideDC -99) in the room
  the doors stage chose; leads' facts come from their carrier (a creature found, its container taken, a room searched),
  never from a model; a story thing no container got is placed loose under its own name.
- **Fights are decided in one place.** Placement gives every room an encounter (none/light/standard/hard); each room's
  contents call writes creatures only to that slot and may not make a boss or a held creature — only the skeleton can.
- **Failures:** skeleton or floor plan fails → GENERIC_ROOMS as before; doors fails → no doors; placement fails → the
  engine spreads the cast (boss in the last room, no fights); one room's call fails → that part of that room is left out;
  facts fails → goals judged by the Director, and waiting creatures brought in only by its `SPAWN`.
- **The boss needn't have a room.** A held boss (`appears`) is spawned by the Director anywhere, and its lair is the
  room it stands in when fought (`bossBuild.ts` lairOf).
- **Five-room-dungeon pass, 2026-10-30 (Max, after The Heist):** the phases are no longer all "met in any order".
  - **One way in.** The entrance phase is 2-3 rooms — the room the party arrives in, then the guardian's — and only the
    guardian's opens onward (`floorPlanStage.ts` `wayInGaps`; the last answer is `funnel`ed through the room with the
    most links onward). The guardian's room always holds something in the way — a fight, a trap, a story creature or a
    locked door onward (`manifestStages.ts` `checkPlacement`; the engine adds a light fight, else a trap, when placement
    never does — `guardTheWayIn`; `fitCombat` quiets its fight last). Past it, the place is a sandbox explored in any order.
  - **Shapes.** Rooms that open onto each other never share an outline; two plain ones meet only at different sizes
    (`buildingLayout.ts` `outlinesFor`). Every dungeon, the fallback included, uses the building layout;
    `generateGrid` is left for the one-room arena.
  - **Interlocked, not hub-and-spoke** (Max, after Owlbear High's 66-cell spine): no room opens onto more than
    `MAX_LINKS` (5) — a gap in the floor plan, then `unhub` moves the extras onto rooms the hub kept; hallways run at
    most `MAX_HALL` (14) cells; rooms are placed into each other's notches (see "Shaped rooms keep their notches").
    The layout also adds loops the plan never drew (`buildingLayout.ts`, about one per five rooms): two rooms that
    ended up sharing a long wall, 3+ rooms apart by the plan, with different outlines, open onto each other — only
    within one `loopRegions` region, so never into the entrance phase, past a locked or barred door, or into the
    puzzle's sealed room.
  - **The puzzle guards what the party came for**: the revealed thread's anchor beats any other kind
    (`puzzleAnchor.ts`), and the challenge phase's cast holds its key first.
  - **Phase state** (`dungeon/phase.ts`, `Dungeon.phase`, `DungeonRoom.phase` — server-only), from facts, only forward:
    entrance → challenge (a room past the entrance entered) → setback (the setback trigger fired) → climax (the
    latest draft's `begins`, or the Director's `CLIMAX`) → reward (the compiled end, the boss's death, or the revealed
    thread answered). Each change emits `phase_changed`.
  - **The setback is a phase change, not an attack**: same rooms played another way, `ROOM`/`EXIT` allowed, two or more
    commands (`story.ts` `SETBACK_RULE`, `SETBACK_THIN` — a one-command setback is sent back, and kept if never fixed).
  - **Climax and resolution are written late** (`dungeon/climax.ts`, Planning model, streamed, background): drafts at
    each phase change and every 6 facts; when the climax begins, the latest lead-up is told at once and the climax is
    compiled; a turn that comes first waits behind a loading screen (`climax:pending`/`climax:ready`). The Director is
    shown the climax, then the resolution, while each phase lasts.
  - **A held boss is the climax's** (Max, 2026-10-30): in a dungeon with phases, the fact a boss is held for
    begins the climax instead of spawning it (`facts.ts`, `spawnPending` holdBack); the boss arrives as the climax
    opens, built for the party behind the loading screen (`climax.ts` compileClimax), and both climax prompts are told
    so. Others held for the same fact still come at once.
  - **Phase toolkits**: docs/DUNGEON-TOOLKIT.md "Phase toolkits". Granular commands only — never a scripted scene.
  - Deliberate simplifications: Laterbase "Dungeon phases: what's deliberately simple".
- Every stage prompt opens with the same `stageContext` block (prefix cache); the old manifest examples that echoed a
  probe case (a chaplain's diary pointing to a sun-silvered mace) were dropped in the rewrite.
- Probe: `experiments/manifest-split/compare.ts` (local model) — the crawl's whole text chain and generateDungeon with
  no config, timed per stage, scored on `checklist.ts`: 50 true/false questions, general to any dungeon, the engine
  answering what it can count and a local judge (3-vote majority, each question shown only the slice it needs) the rest.
  The saved Castle Black scores 48/50; the two it misses are its own real flaws (a read-aloud hinting at someone present,
  a lead describing an object) — the bar is Castle Black and then some.

- **Hide action = self-Invisible** (2026-10-27, Max): the Hide pip rolls Stealth DC 15 (`hideSelf`, `statusEffects.ts`); a success applies the Invisible condition, so the hider is unseen even beside a token and provokes no Opportunity Attacks. Attacking or casting (`revealHidden`, next to `breakSanctuaryOn`) or the fight ending drops it. A weapon or spell attack reveals right after its d20 is rolled, so that first strike keeps the Invisible Advantage; a save spell reveals as it is cast. No Perception-finds-you or noise rule yet.

## Night of the Risen / Tribe Must Die fixes (2026-10-31)

- **A lead a creature carries is found when they say it, not when they're seen** (`toldBy`, dungeon/facts.ts). Its
  condition is still that creature's discovery (manifest.ts `leadFact`), but `leadsFound` waits for a `lead_told` fact —
  the Director's `LEAD`, read off the chat. Until then the narrator's conversation brief lists it as what the NPC
  knows and hasn't told (session-processor/index.ts `conversationBrief`). Written, search and room leads still fire on
  their fact.
- **Spells on the world clock outlast the fight** (`endCombat`, runtime/lifecycle.ts): a source with a
  `gameTimeExpiry` hook keeps its hooks, as concentration ones do. Mage Armor used to fall off at every fight's end.
- **Room text never names the room's shape** (`roomLayout`, narrateEvents.ts): size and sky only — the map shows it.
- **MOVE is never refused for being in sight** (toolkit.ts, Max 2026-10-31: "if they just spawn in that's fine"); seen,
  it's told ("X comes into the Y"). The climax's boss used to stay two rooms off while the narrator walked him in.
- **Templated search lines**: a locked container shows "(locked)", never its contents; a spot named for what it's
  beside ("Beside the order-lock") shows only its finds when they name that thing again (`lootLine`).
- **Finale beats** see every danger already used and may not repeat one or hit the same part of the hero; the scene
  carries the room's walls and up to three dressing lines, and the boss fights dirty with them (`promptFor`, `sceneOf`).
- **Wands**: no plain Wand in the shop; every "… Wand" shows the one wand icon (client ItemIcon.tsx); a cored wand's
  description is refreshed from the catalogue on character read (`refreshWandText`).

### No NPC portrait while talking; a nameless NPC becomes the one the story names — decided 2026-11-04 (NPC part superseded 2026-11-27, below)

Max removed the on-screen conversation portrait (and its Game Settings frame/background, the frame generator and
world-NPC face picking): it took away from the story, and picking a face up front fixed a random race and gender into
the NPC's profile that the DM then followed (a "his" shopkeeper became an old woman). Face sets stay for dungeon NPC
tokens. Don't re-add a portrait without asking. **Tokens are the exception (Max, 2026-11-27):** every NPC now gets a
face when it's made (`npcPortrait.ts`: world gen, first contact, NPC_BUILD with a gender, missive posters, backstory
NPCs) for its town-map token — picked from its species and gender *after* the story wrote them, fixed by its slug, kept
in `meta.json`; the conversation portrait stays off. The NPC half of this rule ("nothing decided before the narration says
it", renaming a placeholder into whoever the DM names) is replaced by first-contact building, 2026-11-27 below;
`session-processor/npcNaming.ts` stays only as a fallback. The `npc:conversation`
event stays, for knowing when a talk starts and ends.

### NPC languages: a file made mid-talk keeps Common; foreign speech is a letter cipher — decided 2026-11-06

Intentional, don't re-flag: an NPC whose file is first made in play, while the party is already talking with it
(`ensureNpc` making a stub, `firstMeeting` filing a lore figure), is flagged `speaksCommon` in its meta, and
`npcLanguages` always adds Common for it — they were heard in Common before they had a file, so a profile written then
never switches their tongue mid-scene. NPCs generated before play (world gen, dungeon creatures' stat blocks) keep the
languages they were built with, and can share no tongue with the party.
Words a listener doesn't understand are put through that language's letter cipher (shared `rules/languages.ts`
`scramble`): one key per language, vowels to vowels and consonants to consonants, case and punctuation kept, plain
ASCII so every font shows it. It's a real substitution cipher — a player could crack it, and that's fine.
A dungeon creature with no languages written takes its people's tongue before its type's: the people comes from
`species`, else the first word of its catalogue `templateKey` slug (`goblin-archer` → Goblin), and a people speaks
Common too, whatever its type (2026-12-11, Tainted Shrine of Foli: 2024 goblins are Fey, so they came out Sylvan-only
and no hero could talk to the quest-giver).

### First contact builds the NPC; heroes' abilities work by their rules — decided 2026-11-06, NPC part 2026-11-27

Intentional, don't re-flag (Max, 2026-11-27, replacing the 2026-11-04 "nothing decided up front" rule): the first time
anyone communicates with someone who has no NPC file — the classifier's `talk`, the DM's `CONVERSATION:ENTER`,
`NPC_MET` or `NPC_BUILD`, or the DM speaking as them — one small classifier-model call
(`session-processor/firstMeeting.ts`) builds them before their reply. It reads the recent chat (plus the DM line that
brings them in) and what the DM reads of the world (world.md up to its hooks, the region, the town), and writes a bare
record: name, gender, species, age, the town they were met in, and only what the chat or notes already say about them.
A described stranger ("the man") gets a plain name of their own there and then; someone the notes describe is filed
under the notes' name with a short profile — "the dragon" becomes the named creature the lore already holds. Gender,
species and age come from how the story describes them; the call picks only when nothing says, and the DM is told
before it narrates, so it keeps to it. A wrong gender on a clearly described NPC means the prompt needs tuning, not a
code-side guess. The voice is picked from their gender's list by their name (`npcVoice.ts`), the same name always
getting the same voice. Everything learned later is added in the background: `NPC_BUILD` notes, and the DM's
`[[NPC_BUILD:Name|Gender:…]]` fills a gender only into a file that has none.
The narrators carry `HERO_ABILITIES_DOC`: a hero's own spell, skill or tool works by its rules, the world reacts rather
than arguing it away, an offer is answered rather than carried out, and partial cover is said in the world's words. When
the latest player message points at one of their spells (`spellMention.ts`: a one-word name, or two words of a longer
one), its rules text and their slots (each Long Rest, and left) are appended last as "Spells they mention".
When that message means to use the spell on a job one casting doesn't cover, the DM's whole reply is an out-of-character
note from the game, not narration (`longJobNote`): one small classifier call gives the per-casting amount and the job's
size (marked "about" when estimated), and the engine works out castings, slots, slots each Long Rest, days and ritual
hours, then asks whether they go ahead. A question about a spell, or a job one casting covers, gets no note. Silver bullets used this way are
not logged yet (Laterbase "Puzzles: orphaned silver-bullet code").
World generation states each need at two sizes (`NEEDS_RULE`, prompts.ts — the seed, region and settlement passes): the
stopgap a claimant asks the party for (amount, deadline) and, if different, the real fix under its own name and who can
grant it. The region and settlement designs carry this as a fixed **Who wants what** section (`WHO_WANTS_WHAT`), one
line per claimant, and the seed's `currentState` asks for both sizes as separate sentences — the line shape is what
makes the model do it (`experiments/world-gen/needs.ts`). Worlds generated before 2026-11-06 don't have it.

### Town grid: a group's place follows its tokens — decided 2026-11-07

Towns are walked on a hex grid (`shared/townGrid.ts`, pointy-top hexes ~3 m across — hexes, not squares, because 8-way
squares zig-zag; worked out from the saved town map, nothing stored but `TownMap.positions`). One token per character,
dragged like a dungeon token (`town:move`, `townZones.ts`); every walk costs clock time at walking pace, each step counted
as 30 ft (`TOWN_STEP_FT` — triple the drawn hex, so crossing a town takes town-like minutes). A drop anywhere
on a house walks to its door — that's how you go in. Doors and gates are the zones. **Intentional, not bugs:**
- The group's current place becomes a building only once **every connected player of the group** stands on its door;
  any one of them stepping off takes the group back out to the town. A lone player at a shop door is not "inside".
- Only whoever reaches a door first hears the place described, once, on its first visit — return visits are silent.
- The whole group must stand on gate cells to leave town; a sealed starting town says the gates are shut.
- "I go to X" in the Adventure Log still works: the group's tokens walk to X's door (`walkGroupTo`).
- Fights in town are unchanged (pass 1) — the grid is for walking only.

### Special ammunition heads and Wet — decided 2026-11-12
Heads (shared `types/ammoHeads.ts`, api `runtime/ammoHeads.ts`) and the Wet condition (`runtime/wet.ts`). **Intentional, not bugs:**
- A head is fired only from the inventory's Fire button (`ammoId`). Every other shot, an AI-run hero's included, takes
  the first *plain* stack that fits, even when a head stack sits first.
- The burst goes off hit or miss; the weapon's damage and the head's on-hit extra (Radiant, Necrotic) and rider only on a hit.
- Heads cost 10 gp a piece and come one at a time — our own price, not the DMG's consumable pricing. Shops stock and
  recipes offer them only with the Homebrew content source on; Wet itself is always on.
- Wet: Fire is halved and dries it; Cold that lands freezes it (Restrained to the end of its next turn), unless the Cold
  came from a save it made — a Ray of Frost *hit* freezes too; Lightning +1d4. Wet ends when the fight does.
- A splash (Ice Knife, a head's burst) is measured from the target's whole space, so a Large target's reaches as far
  on every side; the client's white outline is a square because the grid's distance rule is.

### Shortcuts and Info overlay — decided 2026-11-12
Space I (or the palette) opens Shortcuts and Info (`client/src/ShortcutsOverlay.tsx`): shortcuts left, how the game works
right (`client/src/info/gameInfo.ts`), one search box filtering both. **Keep it true to the engine:**
- Numbers are read from the game's own tables (`DC_TIERS`, `PART_KIND_RULES`, `WEAPON_MASTERIES`, `AMMO_HEADS`) — never
  type one into the text.
- `CONDITION_INFO` (shared `types/conditionInfo.ts`) is keyed by every `Condition`: a new condition fails typecheck until it
  is described. Its "Here:" lines say what the engine doesn't do yet — change them when a condition's rules change.
- Text is the 2024 SRD in short, plus "Here:" where this game differs; the SRD 5.2.1 CC-BY notice sits at its foot.

### Homebrew Origin feats: Spellbreaker and Cursed Blood — decided 2026-11-27
Spellbreaker (Witch Hunter) is `spellbreakerLines` / `isMagicalEffect` (api `runtime/rolls.ts`); Cursed Blood (Lycanthrope)
is shared `types/werewolf.ts` plus api `runtime/werewolf.ts`, `runtime/feralTurn.ts` and `hooks/WerewolfHooks.ts`. Tests:
`api/src/combat/classes/originFeats.test.ts`. **Intentional, not bugs:**
- Spellbreaker is saves only, no AC against spell attacks. "Magic" means a catalogue spell by name, any damage other than
  B/P/S, or an effect with no damage at all (a debuff). A dragon's Fire breath counts.
- Weapons and creature attacks carry hidden `silvered` / `magic` flags, and a +N weapon is magic too (`isMagicWeapon`).
  Only weapon hits are tagged `nonmagical`. Everything else counts as magical, so a werewolf doesn't resist a trap or a fall.
- The werewolf form is combat only and drops when the fight ends. A form you choose stays until you leave it. Below half
  HP the curse takes over (forced), and that form drops only at half HP or more, or at 0.
- A forced turn is played by the engine. It attacks the closest creature it can see, an ally included. A claw on a hero
  goes through `resolveOpportunityAttack` (the one swing that can land on a player), so Vex doesn't apply to it.
- The token art stays the hero's own; only a wolf badge marks the form. Like Rage's flame, the badge isn't replayed on reload.

### Features out of a fight: the sheet's Skills tab — decided 2026-12-01
A class or species feature flagged `outOfCombat` in `ABILITY_DEFS` (shared `types/abilities.ts`) is used from the sheet's
Skills tab (client `characterSheet/SkillsTab.tsx`). The tab sends `character:ability:use`, and the server resolves it in
api `socketHandlers/featureOutOfCombat.ts`. In a fight the combat dock's `combat:ability:use` (`combatAbility.ts`) does it.
Both share the pool swaps, the crafted item, the Divine Intervention pick and the hooks. Tests:
`api/src/combat/classes/featureOutOfCombat.test.ts`. **Intentional, not bugs:**
- Flagged: heals (Second Wind, Lay on Hands, Healing Hands, Wholeness of Body, Recover Vitality), Temporary Hit Points
  (Tireless, Adrenaline Rush), pool swaps (Font of Magic, Font of Inspiration, Wild Resurgence, the Holy Nimbus slot, Nature
  Magician), Tinker's Magic, Divine Intervention and Bardic Inspiration. Wild Shape keeps its own `character:wildShape`,
  and the tab shows it too.
- Not flagged: everything that only means something in a fight (Action Surge, Rage, Cunning Action, Flurry, ...), and the
  werewolf form, which is combat only and would never drop outside one.
- No action economy and no DM narration: a System line only (Max). Adrenaline Rush's Dash and Tactical Shift's movement
  don't apply out here.
- A heal is refused at full HP or on a dead hero (three failed death saves), before anything is spent.
- An ally feature picks from the party list (`/party`), not from the map. Bardic Inspiration's die waits on the target's
  next d20 Test (its `gameTime` hour), in or out of a fight.
