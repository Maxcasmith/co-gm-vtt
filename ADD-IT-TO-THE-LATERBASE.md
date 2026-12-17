# The Laterbase

Known, deliberately-deferred pitfalls — decisions made to accept a real tradeoff for now, on the
understanding we'll come back to it once actual data (not speculation) shows it's needed. Each
entry: what we accepted, why, what would tell us it's time to act, and progress since.

Update this file whenever a "we know this could bite us later, but not yet" call gets made —
don't just fix and forget, and don't build the deferred solution speculatively either. See
CLAUDE.md's "Laterbase" section for the standing instruction to keep this current.

---

### GM seat held state: drafts live on one device, and an old draft wins when saved

**What we accepted:** the GM seat holds each window's open item and unsaved edits in localStorage
(`packages/client/src/coGm/useHeld.ts`, `gm-held:<game>:<key>`), so they survive a tab switch, a reload and closing
the Electron app. A draft held with edits comes back as it was left. If the same thing changed elsewhere since
(another device, the Planning VDM's post-session hydration), saving the draft overwrites that change. Saved entries
and questlines with no edits are read again on coming back, so only edited ones are at risk. Encounters, magic items,
Rewards and the Settlements forms are held whole. Drafts don't follow the GM to another computer. Storyboard builder
edits aren't held (`BoardBuilder` is shared with Admin).

**Why deferred:** Max, 2026-12-12 chose device storage over the server: no new routes, the same in web and Electron.

**Trigger to revisit:** a GM loses hydrated or co-edited changes to a stale draft, or asks for drafts across devices.
Then hold drafts on the server, or keep the stored version with the draft and warn when it moved on before a save.

---

### Storyboards: director passes and per-layer images cost several times the old single call and atlas

**What we accepted:** every storyboard (each hero's, and the campaign's or crawl's) is now directed in text passes
(`packages/api/src/storyboard/pipeline.ts`): roadmap, cast, script, composition, a two-call critic, and up to two
revisions — about 6–9 text calls instead of 1. Its images are drawn one asset per layer (`storyboard/images.ts`) at
each shot's canvas size, about 6–14 images instead of one 3x2 atlas. There is no image QA pass (Max, 2026-11-28:
first draft quality first), so a bad image ships as drawn. The world board is still not a resumable gen step.

**Why deferred:** Max, 2026-11-28: "We'll deal with cost later" — the goal now is an opening that grips, and the atlas
couldn't do separate aspect ratios, layers or paired shots.

**Trigger to revisit:** storyboard spend shows up as a large share of image cost in the usage logs
(`storage/logs/usage-*.jsonl`, feature `storyboardImages` / `storyboardCaptions`), generation time per hero blocks a
first session, or players report images that contradict the script — then cap layers per board, add the vision QA
pass, or draw plates only.

---

### Points of interest: an unknown one's town spot reaches the browser, and every one has a house number

**What we accepted:** a point of interest in a town (a well, a bell post — `pointOfInterest.ts`) is an entry in
`TownMap.buildings`. `playerTownMap` sends an unknown one with `poi` set and no `place`, so building indices match the server's grid. The
client draws nothing for it, but its position is in the socket payload, and a token dropped on that cell walks into it,
like an unmarked house door. Naming gives it a house number like any building. The hover hides the number, but the
DM's street list (`townStreets.ts`) and directions can still say "4 Mill Lane" for a well. The form call also adds one
model call's wait to the turn whose SCENE_BUILD makes a new place in town.

A point of interest's reward counts as given on the first matching payout while the group is at or beside it — any
`CURRENCY_ADD` for a coin reward, even a shopkeeper's change in the same turn. And the hook call is one more model
call per point of interest found (on its rumor, or the first narrator turn beside it).

**Why deferred:** hidden houses already reach the browser the same way. A number on a well reads oddly but routes
correctly (2026-11-27). A coin payout beside a POI is rare outside its own scene.

**Trigger to revisit:** a player finds hidden places by walking onto blank street cells, directions read wrong in play
("number 4" for a well), the SCENE_BUILD pause is noticeable on the narrator's model, or a POI's reward shows as
found when nobody found it (match the payout to the narration, or a game action for "search it").

**Progress log:**
- 2026-11-27: built with open places (phase 1 of settlement markers); renamed points of interest the same day, the
  marker moved from the profile's `**Form:**` line to `MapLocation.poi`.

---

### Loading screens: every image downloads each time, and uploads grow the repo

**What we accepted:** `LoadingShowcase.tsx` renders every uploaded image at once, so each client downloads all of them
(up to 10 MB each, cached after the first time, `routes/loadingScreens.ts`). Nothing resizes them or caps the total.
`storage/loading.json` and `storage/loading/` are git-tracked, so uploads land in the repo. The default tips come from
that tracked file, so an S3 text backend or an install without `storage/` starts with no tips.

**Why deferred:** a handful of images on a local network is cheap (2026-11-26).

**Trigger to revisit:** `storage/loading` passes ~50 MB, art pops in after the loading screen is already gone (load
only the current and next slide, or resize on upload), or an S3 / packaged install shows no tips (add code defaults).

**Progress log:**
- 2026-11-26: built with the admin Loading Screens page.

---

### Jukebox: uploaded songs fill storage with no total cap

**What we accepted:** admin and lobby song uploads (api `jukebox.ts`) are stored whole in the media store
(`music/`, `campaigns/<slug>/music/`). Each file is capped at 10 MB, because the 15mb JSON body limit has to carry the
upload as base64, but nothing caps the total. A song is served whole on every play, with no range requests and no
caching headers.

**Why deferred:** a handful of tracks per category is a few hundred MB at most, and a 4-minute MP3 is ~5 MB (2026-11-26).

**Trigger to revisit:** `storage/music` plus per-game music folders pass ~1 GB, songs over 10 MB are wanted (switch the
upload to `express.raw` or multipart), or playback stalls on a slow link (add range support).

**Progress log:**
- 2026-11-26: built with the jukebox.
- 2026-11-26: a game's jukebox edits now need its game password (`requireGamePassword`).

---

### World events: the archive grows without end

**What we accepted:** every fired or cancelled world event is appended to `events-archive.json` (api
`storyEvents/store.ts`) and never trimmed. Play never reads it, but Dev Tools does on each poll, and the calendar's
learned events (`reminders.ts learnedEvents`) reads it whole on every request. A daily window adds two entries a day.

**Why deferred:** a campaign writes a handful of events per quest; it takes a long campaign before this is more than a
few hundred small objects (2026-11-21).

**Trigger to revisit:** `events-archive.json` passes ~500 KB, or the calendar's request gets slow — then keep only
learned events (and the last N) in it, or move the rest to a per-month file.

**Progress log:**
- 2026-11-21: built with world events.

---

### Missive boards: a failing notice write is retried every DM turn in town

**What we accepted:** a bare town board is stocked in the background whenever a group is in town (api `missives.ts`
`stockBoard`, kicked from `entitySummaries` on each DM turn). A write that fails (model error, empty or bad JSON) leaves
the board bare, so the next DM turn there tries again — no back-off. The in-flight write is held in memory, so a server
restart mid-write just leaves the board bare until the next check.

**Why deferred:** writes rarely fail, a retry is the recovery Max asked for ("if it hasn't run a gen for whatever
reason, set it to generating"), and a board is one small call (2026-11-20).

**Trigger to revisit:** logs show `missives:writeNotices` failing turn after turn for one town, or the call's cost shows
up in usage — then add a back-off (no retry for N minutes after a failure).

**Progress log:**
- 2026-11-20: built with background stocking.

---

### Shields: a planted shield stays put when its bearer is moved by force

**What we accepted:** a planted Tower Shield (`useShield`, api `combat/runtime/shields.ts`) is picked up automatically
when it's unequipped and when the fight ends, but not when its bearer is shoved, pushed or teleported away. The prop
stays in its cell, still giving cover, and the bearer keeps Speed 0 until they spend a Bonus Action to pick it up.

**Why deferred:** forced movement has several separate paths (grapple drag, Push, spell pushes, Misty Step-style
teleports), and nobody has reported it. Hooking every one of them costs more than it saves (2026-11-18).

**Trigger to revisit:** a player gets stuck at Speed 0 away from their shield, or the shield's cover is used from a
spot its owner has left.

**Progress log:**
- 2026-11-18: built with the shield tiers (Block / Bash / Cover / Free Handed).

---

### Payments: paused / cancelled subscriptions lose access by an hourly check

**What we accepted:** a paused or cancelled Cloud subscription keeps access until its paid month ends
(`subscriptions.paid_until`). Stripe doesn't report that moment for a paused subscription, so
`expireLapsedSubscriptions` (payments `index.ts`) runs hourly and removes access afterwards. Access can outlast the
paid month by up to an hour, and the check runs on the one payments instance.

**Why deferred:** an hour of extra access costs nothing; a scheduler or a paid-until check on every access read is
more moving parts (2026-11-12).

**Trigger to revisit:** payments runs on more than one instance (each would run the check; harmless but wasteful),
or access needs to end to the minute.

**Progress log:**
- 2026-11-12: built with pause / resume.
- 2026-11-12: the same hourly run now also applies booked price changes (`applyDuePriceChanges`), so a new price can
  start up to an hour after its date. Same trigger applies.
- 2026-12-02: the same check now also clears the subscription's monthly AI credit allowance, so a lapsed pause can
  spend its allowance for up to an hour past `paid_until`.

---

### Payments: price-change notices are recorded, not emailed

**What we accepted:** booking a price change writes a `price_change_notices` row per live subscriber, but nothing is
sent: there's no email provider yet. `sendPriceChangeNotices` (payments `pricing.ts`) only logs how many are waiting,
and the web Prices page shows "0 of N subscribers told". Cancelling a booking deletes its unsent notices; a notice
already sent (once email exists) would need a "never mind" email, which isn't built.

**Why deferred:** choosing an email provider is its own decision (2026-11-12). The 30-day minimum for rises gives
time to tell subscribers by hand meanwhile.

**Trigger to revisit:** before the first real price rise on Cloud, or when any email sending (receipts, newsletters)
is added.

**Progress log:**
- 2026-11-12: built with scheduled price changes.
- 2026-12-02: pay-as-you-go credits now wait on email too: credits can't expire until owners can be warned first
  (see "Pay-as-you-go AI credits" below).

---

### Login: a refresh cut off mid-flight logs the user out everywhere (mitigated)

**What we accepted:** refresh tokens rotate, and reusing an old one revokes every session for the account (theft
detection, `RefreshTokenCommandHandler`). If a page starts a refresh and the user navigates away before the reply
lands, the api has rotated the token but the browser never stored the new cookie. The next refresh sends the old one,
and every session for that account is revoked. Both sites run one refresh at a time per page (2026-11-12), but a
refresh can't survive leaving the page.

**Why deferred:** needs a short grace window for the previous token (accept it once within a few seconds of
rotation), which changes how strict the theft detection is. That's a security-policy call for Max.

**Trigger to revisit:** reports of being "randomly logged out", especially right after clicking around during a
slow load, or `TOKEN_REUSE_DETECTED` showing up in api logs without real theft.

**Progress log:**
- 2026-11-12: found by the payments e2e (navigating mid-refresh). Test fixed to wait; product behaviour unchanged.
- 2026-11-12: **mitigated.** 30-second grace window added (`REFRESH_REUSE_GRACE_SECONDS`, `RefreshTokenCommandHandler`):
  the previous token, reused within 30s while its successor is still unused, gets that same successor back. Reuse
  after 30s, or after the successor was used, or after logout still revokes. Remaining edge: two tabs refreshing the
  *same active* token at the same instant can still fork the chain (both rotate); revisit if that shows up.

---

### Payments: "clicked buy twice" protection lives in server memory

**What we accepted:** `startCheckout` (`packages/payments/src/server/purchases.ts`) hands the same Stripe checkout page
back for 25 minutes per customer + product, from an in-memory Map. A restart forgets it, and two payments instances
wouldn't share it. If a double payment still gets through, the webhook logs it, grants nothing twice and refunds it
automatically (tested), so the customer is never out of pocket, but they do see a charge and a refund.

**Why deferred:** payments runs as one instance (2026-11-12); a DB table for open checkouts is more moving parts for a
rare case that already self-heals.

**Trigger to revisit:** more than one payments instance, or `duplicate_purchase_refunded` webhook outcomes showing up in logs.

**Progress log:**
- 2026-11-12: built with the payments package.

---

### Payments: dashboard refunds of a subscription payment aren't matched

**What we accepted:** refunds made with our Approve button are always logged and remove access. A refund made by hand in
the Stripe dashboard is matched by its PaymentIntent, which works for Desktop (one-time) payments. For a Cloud
subscription payment we store the invoice id, not the PaymentIntent, so a hand-made dashboard refund of one comes back
`unmatched`. Stripe has the money moved, but our `payment_logs` misses the refund row and access isn't removed.

**Why deferred:** refunds are meant to go through the review queue; looking up an invoice's PaymentIntent needs a
Stripe API call inside the webhook (2026-11-12).

**Trigger to revisit:** anyone refunds subscriptions from the Stripe dashboard, or the logs show `unmatched` refund webhooks.

**Progress log:**
- 2026-11-12: noted at build time.

---

### Payments: Stripe is called while a payment row is locked

**What we accepted:** approving a refund calls Stripe while holding a DB row lock on that payment
(`refundInFull`, `purchases.ts`). That keeps two refunds of one payment from both going out, at the cost of holding the
lock for the length of a Stripe call (normally under a second).

**Why deferred:** a handful of refunds a day; correctness beats throughput here (2026-11-12).

**Trigger to revisit:** refund approvals timing out, or lock-wait errors in the payments logs.

**Progress log:**
- 2026-11-12: built with the payments package.

---

### Town grid: shops and services read the group's place, not a lone player's door

**What we accepted:** on the town grid (`townZones.ts`), a group is inside a building only once all of its connected players
stand on that door. Shops, services and `insideKind` read the group's place, so a lone player who walks to the smithy can't
trade until the rest of the group joins. A few buildings boxed in by their neighbours can also end up with an unreachable
door (`townGrid.selfcheck.ts` allows ≤2%).

**Why deferred:** pass 1 of the town grid (Max, 2026-11-07) — get walking working first.

**Trigger to revisit:** players split up inside one group to shop separately and hit the wall, or someone reports a
building they can't reach.

**Progress log:**
- 2026-11-07 — entry created with the town grid.

---

### Wand cores: Djinni Sand's perk waits on attacking summons

**What we accepted:** every cored wand (`shared/types/wandCores.ts`) gives +1 to attack rolls and DC on its school and −1 on
the other seven. Four also have a perk: Dragon Horn +1 on every evocation damage roll, Wraith Ash (was Vampire Fang) 1 HP per enemy dealt
necrotic damage (any source) and 1 Temporary HP per necromancy cast (+1 on False Life's), Unicorn Hair +1 AC from abjurations, Sphinx Whisker +1 initiative, Harpy Feather −1 on attack rolls and saves for each enemy its enchantments target, failed save or not, until the caster's next turn starts (no stacking; `markWandCoreTargets`, after the targets roll, so the spell's own save doesn't pay it; save and no-save cast paths only — Silvery Barbs' reaction and out-of-fight casts don't mark). Pixie Dust +1 to Stealth, Sleight of Hand, Deception, Performance and Intimidation checks while held (Max 2026-10-31: illusion helps tricks, in and out of a fight; `wandCoreSkillLines`, read in `checkModifiers` and the sheet's skill list; Glitter, −1 to attacks on you after an illusion, rejected). Every core now has a perk. Mimic Pseudopod
shifts a damaging spell's type before casting (Fire/Cold/Lightning, then Poison/Acid, Necrotic/Radiant, Thunder/Psychic/
Force by tier; `withWandDamageType`), picked in the tile modal (`DamageTypeTiles`) that Chromatic Orb and the rest now use too. Djinni Sand (conjuration, replaced Phase Spider Silk) deliberately has none: its +1 is meant to reach summons too, through their attacks
and DCs (2024 summon stat blocks use the caster's spell attack and DC). No summon in the game attacks yet (Find Familiar,
Unseen Servant), so that's unbuilt: when Summon Fey and the rest arrive, read their attack bonus and DC from
`spellSaveDc` / the caster's spell attack incl. `wandCoreSpellBonus`. Rejected for it: flat 10 temp HP on summons
(11x a 1 HP familiar at level 1), and temp HP that scales with the spell's level (too fiddly for a wand). Ideas raised and not settled: Mimic −10 ft Speed on a failed save; Pixie
attackers have Disadvantage after a level 1+ illusion; Harpy Disadvantage on the next attack even after a passed save
(the 5 ft pull was rejected: wizards want enemies away); Harpy, later: +1 to attacks of a creature you control (Crown of Madness, Dominate), mirroring the Djinni's summon +1 (no enchantment before level 2 makes an enemy act for you); Sphinx
might also need "can't be Surprised", since +1 initiative pays once a fight. Cantrip-spammable perks need a level 1+ gate
(Minor Illusion, Mage Hand). Perks apply everywhere: the Wraith's cast Temporary HP and the
Unicorn's AC work out of a fight too. The Dragon and Wraith damage hooks (`WandCoreHook.ts`) are registered at fight start,
which is fine while the engine only resolves damage inside a fight; if out-of-fight damage is ever resolved mechanically,
register them there too.

**Why deferred:** Max (2026-10-30): build the decided ones, park the rest.

**Trigger to revisit:** a level 3+ Summon spell is built (wire the wand's +1 into its attacks and DC); Max picks the remaining perks, or a player picks one of the three and feels short-changed.

**Progress log:**
- 2026-10-30 — entry created. Standard ±1 for all eight; Dragon, Vampire, Unicorn and Sphinx perks built.
- 2026-10-31 — Phase Spider settled at the standard ±1 with no perk, its +1 carried by summons once any of them attacks.
  Max noted Cloudkill is conjuration, so Vampire Fang's per-enemy drain only reaches Circle of Death (level 6) for an area
  spell; Siphon (HP = spell level) was suggested, then not taken up.
- 2026-10-31 — Phase Spider Silk replaced by Djinni Beard Lock (Max: a spider doesn't read as conjuration). Vampire Fang
  reworked: the drain keys on necrotic damage, not the school, and a necromancy cast in a fight gives 1 Temporary HP
  (set, not stacked), +1 on False Life's grant in or out of a fight. The Vampire itself may be swapped for a more
  magical creature (Max: vampires read gothic).
- 2026-10-31 — Vampire Fang renamed Lich Bone. The cast Temporary HP now also works out of a fight (sheet casts and DM/
  classifier casts through resolveSpellCast), per Max: wand perks aren't combat-only.
- 2026-10-31 — Lich Bone renamed Wraith Ash and Djinni Beard Lock renamed Djinni Smoke: Max wants cores to match how
  common the creature's part would be (dragon horn, molted unicorn hair, wraiths from anyone who died angry; liches are too
  rare). Sphinx Whisker and Mimic Pseudopod pass that test; Harpy Throat-Feather shortened to Harpy Feather; Rakshasa Claw
  (rare fiend, claws don't shed) replaced by Pixie Dust. Djinni Smoke rejected (nothing to seal or harvest); Max picked Djinni Sand, left by its whirlwind wherever one is summoned.

- 2026-10-31 — every core now has a personality (5 respects, 5 rejects, a likes/dislikes label) and a respect tier that
  scales its bonuses and perk; see the wand respect entry below.
- 2026-10-31 — Mimic perk built: damage-type shifting by tier (the server casts a retyped copy of the spell, so every damage
  path — hits, saves, lingering burns, beams — reads the pick). Not shifted: weapon-channelled spells (smites, Booming
  Blade, True Strike, Hunter's Mark), resistance hooks, Absorb Elements' reaction pick. Damage-type tiles use placeholder
  line icons (client `DamageTypeIcon.tsx`) until there's real art.
---

### Wand respect: judged by a cheap model, quotes checked, one call per turn per wand holder

**What we accepted:** every cored wand carries a respect gauge (-50..250, start 50; `shared/types/wandCores.ts`) that
sets its tier (dead / -1 / normal / +1 / +2 / +3). `api/src/wandJudge.ts` moves it: after a typed turn out of a fight
(session.ts) and at the end of each combat turn (combat:turn:end), one forced-schema call on the `wandJudge` model
(defaults to the action classifier's) answers the core's 5 respects and 5 rejects; a match only counts if its quote is
in the turn's lines. Known gaps: a turn the player never ends (timeouts, AI-run turns) isn't judged; the judged-up-to
marks live in memory, so after a restart only the last 3 minutes count; game lines are picked by the holder's name
appearing in them, so a line about something done *to* the holder can reach the judge (the prompt tells it to ignore
those). Measured on gpt-oss-20b (low) in `experiments/wand-judge/judge.ts`: 49/52 on the tuned cases and 32/32 held out,
never the wrong way; still occasionally scores an ordinary purchase against the Djinni and misses an implied broken
promise. Live runs on Luna (the action classifier's workflow) and hasn't been measured there.

**Why deferred:** Max (2026-10-31) wanted it strict and cheap; the quote check is the engine-side guard, measuring comes
once there's real play to read.

**Trigger to revisit:** respect moving on turns where nothing respect-worthy happened (too loose), or never moving on
plain in-character play (too strict); or the per-turn call showing up in usage costs.

**Progress log:**
- 2026-10-31 — built. Dead wands refuse every cast (shared `castingBlocker`, server and sheet); Wand Case shows the score.
- 2026-10-31 — local experiment: first run 47/52 (one quote backing three statements; near-fit statements). Fixed with
  an engine rule (one quote backs one statement), quote → act → statement in the schema, and one reworded Djinni question
  ("haggled over a pittance" → "argued a price down over a few coins"). Now 49/52 tuned, 32/32 held out.
- 2026-10-31 — Pixie Dust made Sphinx Whisker's opposite (Max): its reject "destroyed something wild" became "made a
  careful plan or scouted ahead before acting"; dislikes label gained "caution". `experiments/wand-judge/cross.ts`
  (4 reps): scouting, studying and careful plans score +1 Sphinx / -1 Pixie, outlandish solutions and lies the reverse.
  Regression after the swap: 51/52 tuned, 31/32 held out, never the wrong way.
- 2026-10-31 — Pixie respects reworked so recklessness has its own statement (option A): "played a trick: a prank, a lie,
  a disguise or an illusion", "played a game, made a bet, or joined in revelry", and new "did something reckless: rushed
  in without looking, drank or touched something unknown, or ignored a warning"; likes label gained "recklessness".
  Charging in, drinking the unknown and ignoring warnings now score +1 Pixie / -1 Sphinx. Regression 50/52, 32/32.
  Testing gotcha: on LM Studio, judging two wands back to back on the same turn corrupted the second answer (cross.ts now
  runs one wand at a time); the two earlier "reckless" wordings may have failed for that reason, not their words.
- 2026-10-31 — Dragon Horn and Mimic Pseudopod made opposites on compromise (Max: evocation is headstrong, transmutation
  adapts). Dragon: respect "used overwhelming force…" became "stood firm and refused to compromise or give ground",
  reject "gave away a prize" became "compromised, or met someone halfway"; Mimic: respect "blended in to go unnoticed"
  became "compromised, or met someone halfway", reject "refused to change course…" became "refused to compromise or give
  ground". Labels updated. cross.ts SET=compromise (3 reps): meeting halfway -1 Dragon / +1 Mimic, refusing and standing
  firm the reverse. Regression 49/52, 31/32. The first comparison run scored the very first turn wrong (+1 Dragon on a
  compromise); a rerun and direct calls scored it right — another local-server artefact to watch.
- 2026-10-31 — Mimic reframed (Max: compromise read as weakness; the Mimic is flexibility). Its compromise respect became
  "found a way around an obstacle instead of forcing through it", its reject "forced their way through when a way around
  was open"; label "disguise, adapting, finding another way" / "exposure, rigidity, haste". Dragon keeps scorning
  compromise. Experiments now send `cache_prompt: false`: the local server's prompt cache was behind the wrong answers
  seen in comparison runs (direct calls were right). Regression 50/52, 32/32, never the wrong way.
- 2026-10-31 — Harpy Feather set against Djinni Sand (manipulation vs freedom): respect "flattered or charmed someone to
  get what they wanted" became "got someone to do their bidding" (mirrors the Djinni's "freed a captive or bound
  creature"); likes "luring, control, song". Regression 50/52, 32/32 unchanged. A Djinni-vs-Harpy cross run not done yet.
- 2026-10-31 — Wand Case item removed (Max): respect is always shown on the wand's own page (WandDetail); the shop's
  wands now sit in a "Wands" folder.

---

### Recast guard: spells with no hook and no concentration aren't seen as active

**What we accepted:** `resolveSpellCast` (effects.ts) refuses to re-cast — and spend a slot on — a spell that is still running,
but "running" means its hooks are live on the target or the caster still concentrates on it. A narrative-only spell (Distort
Value, Illusory Script and the like: `narrative: true`, no hooks) leaves no trace, so a later line that mentions it can still
cast it again from a DM `[[CAST_SPELL]]`.

**Why deferred:** the bug seen (Get Famous 2026-10-26, Marty's Disguise Self cast twice) has a hook; tracking every cast's
duration for spells the engine otherwise ignores is a new store for no observed case yet.

**Trigger to revisit:** a second slot spent on a narrative spell the player was only talking about.

**Progress log:**
- 2026-10-27 — entry created with the hook/concentration guard.

---

### Creature size: no squeezing, no size-changing spells, Huge/Gargantuan held back

**What we accepted:** a creature can't enter a gap narrower than its square at all (2024 PHB lets it squeeze into one
size smaller, at extra movement and Disadvantage); Enlarge/Reduce and mounts don't resize tokens; Tiny creatures don't
share a cell; dungeons and encounters generate nothing above Large (Huge and Gargantuan work end to end, unused).

**Why deferred:** Max (2026-10-21): block for now, spells later, big sizes when maps are built for them.

**Trigger to revisit:** a Large creature gets stuck behind a doorway in play; a party casts Enlarge/Reduce; a story
wants a giant or a dragon.

**Progress log:**
- 2026-10-21 — entry created when sizes went on the map.

---

### Provider queue: OpenAI TPM not paced ahead, concurrency cap guessed

**What we accepted:** `providers/queue.ts` caps calls per model (OpenAI 16 at once, DeepSeek at its published
concurrency) and waits out a 429 (Retry-After, else backoff, five minutes at most) before the chain moves on. It does
not read `x-ratelimit-remaining-tokens` to pace OpenAI ahead of time — and OpenAI counts `max_completion_tokens`
(16k) as reserved TPM, so a burst of planning calls at Build tier (Sol 1M TPM) can trip it. The 16 is a guess, not
our real tier.

**Why deferred:** Max (2026-10-23) asked for limits built into the models so the split dungeon manifest can fan out;
reactive 429 handling covers the case without a token estimator, and we don't know the account tier from the repo.

**Trigger to revisit:** `providers/queue:openai/...:429` lines in the logs during generation, or generation slower than
it was before the split.

**Progress log:**
- 2026-10-23 — entry created with the queue.

---

### Boss kit: seven-plus focused calls per boss instead of one

**What we accepted:** a boss's kit (dungeon/bossKit.ts) is now ~8 small calls (lore, stats, parts, set pieces,
setbacks, loot, weakness, clues, holds), each resending the boss and its lore, plus one batched body call for a
dungeon's new creature templates — several times the tokens of the old single call on the paid model.

**Why deferred:** Max (2026-10-21): quality first, cost later. On 20b the focused calls scored 69/70 against 52/70.

**Trigger to revisit:** dungeon generation cost becomes noticeable on the bill, or a cheaper shape (shorter shared
header, fewer stages, prompt caching of the shared prefix) holds the same score on the probe.

**Progress log:**
- 2026-10-21 — entry created when the kit was split.
- 2026-10-23 — split into two stages (bossKit.ts `writeBossConcept` at dungeon generation: lore, appearance, parts,
  weakness, clues; `writeBossBuild` when a party nears it: stats, set pieces, setbacks + movesets, loot, holds). The same
  calls, now sequential in the concept stage (parts → weakness → clues), and about 25 s a build on 20b, off the
  generation path. Calls per boss unchanged; a boss that buys no set piece or setback skips that call.
- 2026-10-23 — grew by one: a `behaviour` prose call (how it fights) in the concept. The whole kit is back on the
  generation path (concept → build → clues, so clues come from its real moves), about 25-35 s more per dungeon on 20b;
  milestones add calls only when a stronger party buys pieces it never had written (`fillBoss`). Max: revisit what dungeon
  generation can background once this works — the boss build is the first candidate.
- 2026-10-23 — the dungeon manifest went the same way: one call became a team of focused ones
  (`dungeon/manifestStages.ts`) — skeleton, floor plan, doors, placement, look, facts, and three per room (prose,
  contents, furnishing), each retried once naming its gaps. Every prompt opens with the same shared block for prefix
  caching.
- 2026-10-23 (later) — grew again with the five-room-dungeon phases (5 calls), leads (1 + one per bare hidden thread),
  plain room names (1), facts per thread, up to two repetition rewrites and a story-pass setback call: 85-110 calls per
  crawl measured on local 20b, 4.2-5.7 min of text against the old single call's 441.6 s manifest alone (Castle Black,
  2026-10-05). Checklist score (experiments/manifest-split/checklist.ts) 41-45/50 against the saved Castle Black's 47-49. Started at the most calls on purpose (Max: "start with
  the most calls and focus, then dial it in") — the per-room three are the first to merge if cost bites.
- 2026-10-30 — grew in play, not at generation: the climax is drafted again from the facts at each phase change and
  after every 6 new facts (dungeon/climax.ts, one call each on the Planning model, one at a time per dungeon), plus one
  compile when the climax begins — roughly 3-8 calls per dungeon played through. Each draft resends the dungeon's last
  40 facts and its story.

---

### Hex world map: water is impassable, no boats

**What we accepted:** lake/sea hexes on the world hex map can't be entered — no boats, ferries, or
swimming. Party travel routes around water.

**Why deferred:** Max's call (2026-09-30) — boats need their own travel rules (hire, speed, ports).
Core hex crawl first.

**Trigger to revisit:** a campaign needs a sea voyage or an island, or a route is blocked only by water.

**Progress log:**
- 2026-09-30 — entry created during world-map scoping.
- 2026-11-01 — rivers built (shared rivers.ts): along hex edges, merge-only, bridge-only crossing, every place
  still reachable on foot. Still missing: fords, deltas, rivers ending in deserts or salt lakes, lake outflows,
  river names, boats, rivers on the World overview. A town that asks for a lake can still get one
  touching a river — the voyage reachability check would catch a place cut off. Building a continent's rivers
  takes ~70–270 ms once per process (sampling the land is most of it); cached after.
- 2026-11-01 — `water: "river"` hint added: generated river towns snap to the nearest riverside hex (12 hexes).
  Not covered: lore that ties several places to *one* river ("upstream of", "barges from X to Y") — each place
  just finds *a* river. Fix would be feeding the real river layout into world generation so lore follows the
  map. Trigger: a campaign's story leans on a shared river. Places added in play (RUMOR, SCENE_BUILD) and towns
  placed before rivers (e.g. Verdant Crowns' Reedcross, 3 hexes from a stream — left as is) aren't moved.
- 2026-11-01 — town maps draw the hex's real river (band along the matching sides, bridges where roads cross).
  Only towns laid out from now on — saved town maps aren't re-laid-out (the only one saved, Reedcross, has no
  river). A road toward the nearest town (no world road) can bridge a river the world map has no bridge on.
- 2026-11-01 — partly met: voyages between continents (ship/airship passage from ports and cities, a point
  crawl — `api/voyage.ts`). Still no boats on the hex map itself: lakes, sea inlets and islands can't be
  crossed or reached on a continent's own map. Islands are scenery (own entry below).

---

### Hex world map: roads only link settlements that existed at generation

**What we accepted:** roads are computed once at campaign generation (cheapest hex paths between the
generated settlements) and stored in `map.json`. Places found later in play never get roads.

**Why deferred:** Max's call (2026-09-30) — rebuilding roads as the world grows risks roads shifting
under the party; one fixed network is enough to prove the travel-time model.

**Trigger to revisit:** a discovered town the party keeps returning to has no road to it.

**Progress log:**
- 2026-09-30 — entry created during world-map scoping.
- 2026-11-01 — rivers built (shared rivers.ts): along hex edges, merge-only, bridge-only crossing, every place
  still reachable on foot. Still missing: fords, deltas, rivers ending in deserts or salt lakes, lake outflows,
  river names, boats, rivers on the World overview. A town that asks for a lake can still get one
  touching a river — the voyage reachability check would catch a place cut off. Building a continent's rivers
  takes ~70–270 ms once per process (sampling the land is most of it); cached after.
- 2026-11-01 — `water: "river"` hint added: generated river towns snap to the nearest riverside hex (12 hexes).
  Not covered: lore that ties several places to *one* river ("upstream of", "barges from X to Y") — each place
  just finds *a* river. Fix would be feeding the real river layout into world generation so lore follows the
  map. Trigger: a campaign's story leans on a shared river. Places added in play (RUMOR, SCENE_BUILD) and towns
  placed before rivers (e.g. Verdant Crowns' Reedcross, 3 hexes from a stream — left as is) aren't moved.
- 2026-11-01 — town maps draw the hex's real river (band along the matching sides, bridges where roads cross).
  Only towns laid out from now on — saved town maps aren't re-laid-out (the only one saved, Reedcross, has no
  river). A road toward the nearest town (no world road) can bridge a river the world map has no bridge on.
- 2026-09-30 — layered world generation: settlements now number ~100–260, so roads became a minimum
  spanning tree (every town reachable; nearest-neighbour left whole regions cut off). Places added by
  background passes 2/3 sit inside existing settlements, so they need no roads.
- 2026-10-01 — the map is now built in pass 1.5 (after the players are already in the starting town),
  not pass 1. Roads are still computed once, there; the starting town's single road is forced through
  the gate side its town map was laid out with.

- 2026-11-01 — continents: each continent's roads are built once, when it's generated (the first continent
  in pass 1.5, others when the party first sails there — `continentGen.ts`), never across the sea.
---

### Hex world map: one shared clock while the party is split; no travel encounters

**What we accepted:** hex travel advances the campaign-wide clock (`manifest.worldTimeSecs`), so one
group riding 8 hours moves the other group's time too — same call as party-wide rests. A travel
route is committed in one go: no stopping mid-route, no random encounters on the way.

**Why deferred:** Max's call (2026-09-30) — per-group clocks would break the rest/timeline rule;
encounters on the road are their own feature.

**Trigger to revisit:** a split party's timelines visibly contradict each other, or travel feels
empty in play.

**Progress log:**
- 2026-09-30 — entry created during world-map scoping.
- 2026-11-01 — rivers built (shared rivers.ts): along hex edges, merge-only, bridge-only crossing, every place
  still reachable on foot. Still missing: fords, deltas, rivers ending in deserts or salt lakes, lake outflows,
  river names, boats, rivers on the World overview. A town that asks for a lake can still get one
  touching a river — the voyage reachability check would catch a place cut off. Building a continent's rivers
  takes ~70–270 ms once per process (sampling the land is most of it); cached after.
- 2026-11-01 — `water: "river"` hint added: generated river towns snap to the nearest riverside hex (12 hexes).
  Not covered: lore that ties several places to *one* river ("upstream of", "barges from X to Y") — each place
  just finds *a* river. Fix would be feeding the real river layout into world generation so lore follows the
  map. Trigger: a campaign's story leans on a shared river. Places added in play (RUMOR, SCENE_BUILD) and towns
  placed before rivers (e.g. Verdant Crowns' Reedcross, 3 hexes from a stream — left as is) aren't moved.
- 2026-11-01 — town maps draw the hex's real river (band along the matching sides, bridges where roads cross).
  Only towns laid out from now on — saved town maps aren't re-laid-out (the only one saved, Reedcross, has no
  river). A road toward the nearest town (no world road) can bridge a river the world map has no bridge on.
- 2026-09-30 — partly changed: a trip now stops on the first hex that sights a new place (the
  rest of the route stays drawn). Still no encounters, still one shared clock. The March (hours
  since a long rest) is per group, but a long rest resets every group's — see "Forced march".

---

### Hex world map: only new campaigns get one

**What we accepted:** hex placement happens at campaign generation. Existing campaigns and saved
adventures have no `map.json`; the canvas shows an empty hex map with no pins for them.

**Why deferred:** Max's call (2026-09-30) — backdating saved adventures comes later.

**Trigger to revisit:** a saved adventure is resumed and needs its world on the map.

**Progress log:**
- 2026-09-30 — entry created during world-map scoping.
- 2026-11-01 — rivers built (shared rivers.ts): along hex edges, merge-only, bridge-only crossing, every place
  still reachable on foot. Still missing: fords, deltas, rivers ending in deserts or salt lakes, lake outflows,
  river names, boats, rivers on the World overview. A town that asks for a lake can still get one
  touching a river — the voyage reachability check would catch a place cut off. Building a continent's rivers
  takes ~70–270 ms once per process (sampling the land is most of it); cached after.
- 2026-11-01 — `water: "river"` hint added: generated river towns snap to the nearest riverside hex (12 hexes).
  Not covered: lore that ties several places to *one* river ("upstream of", "barges from X to Y") — each place
  just finds *a* river. Fix would be feeding the real river layout into world generation so lore follows the
  map. Trigger: a campaign's story leans on a shared river. Places added in play (RUMOR, SCENE_BUILD) and towns
  placed before rivers (e.g. Verdant Crowns' Reedcross, 3 hexes from a stream — left as is) aren't moved.
- 2026-11-01 — town maps draw the hex's real river (band along the matching sides, bridges where roads cross).
  Only towns laid out from now on — saved town maps aren't re-laid-out (the only one saved, Reedcross, has no
  river). A road toward the nearest town (no world road) can bridge a river the world map has no bridge on.
- 2026-09-30 — town maps follow the same rule: a campaign whose `map.json` predates them has no
  `towns`, so its party only sees a town map after its next arrival at one (or a TRAVEL into one).

---

### The DM's "Known places" list grows with the campaign

**What we accepted:** `session-processor/index.ts` `buildEntitySummaries` lists every location slug
on file every DM turn, so the DM reuses existing names instead of forking a new file for a variant
("the Swan" for "The Sooted Swan"). One line of names, but it grows by one per place found.

**Why deferred:** cheap now (tens of names); scoping it by region or distance needs the map to
know every location, and places created outside play (backstory sync) aren't placed.

**Trigger to revisit:** a campaign's list runs into the hundreds, or prompt cost per turn visibly
climbs. Fix: only places within N hexes of the group plus the current region's.

**Progress log:**
- 2026-09-30 — entry created with the world map.
- 2026-09-30 — **mitigated** (layered world generation, Phase A): the list is now the group's region
  plus anything within 8 hexes (`worldMap.ts` `nearbyPlaceSlugs`). Campaigns without a map still get
  every place. Session-end triage's existing-entity list is scoped the same way — only entities the
  session's chat names, the scene holds, or the party. Cold start's NPC list is capped at 40.
- 2026-10-02 — **backstory sync now places what it creates** (`api/src/backstorySync.ts`): every NPC lands
  at an existing place or a new map site (in a town, or hidden out in the wilds until a RUMOR), and
  runs only after world generation is done. Places the world lore names but the map lacks (e.g. Cray
  Vhonne) are still dropped 3–6 hexes from the start at random — no lore-aware positioning yet.

---

### Hex world map has no fords, cliffs or finer terrain features (rivers built 2026-11-01)

**What we accepted:** the procedural hex world map (replacing the generated world-map image) draws
only land terrain types (plains/hills/forest/bog/mountain), road hexes, and blob-shaped lakes/seas.
No rivers, fords, bridges, cliffs, or other intricate features.

**Why deferred:** Max's call (2026-09-30) — rivers need path generation that agrees with terrain and
placed locations, and change travel rules (crossings). Get the core hex crawl working first.

**Trigger to revisit:** core hex map is working in play, or a campaign's story hinges on a river
the map can't show.

**Progress log:**
- 2026-09-30 — entry created during world-map scoping.
- 2026-11-01 — rivers built (shared rivers.ts): along hex edges, merge-only, bridge-only crossing, every place
  still reachable on foot. Still missing: fords, deltas, rivers ending in deserts or salt lakes, lake outflows,
  river names, boats, rivers on the World overview. A town that asks for a lake can still get one
  touching a river — the voyage reachability check would catch a place cut off. Building a continent's rivers
  takes ~70–270 ms once per process (sampling the land is most of it); cached after.
- 2026-11-01 — `water: "river"` hint added: generated river towns snap to the nearest riverside hex (12 hexes).
  Not covered: lore that ties several places to *one* river ("upstream of", "barges from X to Y") — each place
  just finds *a* river. Fix would be feeding the real river layout into world generation so lore follows the
  map. Trigger: a campaign's story leans on a shared river. Places added in play (RUMOR, SCENE_BUILD) and towns
  placed before rivers (e.g. Verdant Crowns' Reedcross, 3 hexes from a stream — left as is) aren't moved.
- 2026-11-01 — town maps draw the hex's real river (band along the matching sides, bridges where roads cross).
  Only towns laid out from now on — saved town maps aren't re-laid-out (the only one saved, Reedcross, has no
  river). A road toward the nearest town (no world road) can bridge a river the world map has no bridge on.

---

### Forced march: long rest resets every group; travel and search lines are fixed text

**What we accepted:** each party group's March (hours travelled or searched since a long rest,
`map.json` `marchHours`) resets for *every* group on any long rest, because the rest vote is
campaign-wide (`socketHandlers/rest.ts`). Travel, discovery stops and searches are reported by
fixed Virtual DM lines (`api/src/worldMap.ts` `travelMessage` / `searchMessage`), not LLM
narration. An empty search always "finds nothing of note" (`emptySearchText`, its own function
so a procedural or LLM find can replace it). DM `[[TRAVEL]]` moves don't use March.

**Why deferred:** Max's call (2026-09-30) — deterministic and cheap first; per-group rests and
richer search results later.

**Trigger to revisit:** split groups resting apart matters in play, or searches feel empty.

**Progress log:**
- 2026-09-30 — entry created with the forced march.

---

### Search-only places come only from campaign generation

**What we accepted:** places only a search finds (`SEARCH_PLACES` in `shared/src/worldMap.ts`:
caves, lairs, treasure…) are seeded only by world generation. The DM can't hide a new one mid-game
(a `[[RUMOR]]` always reveals), and nothing grows the world in the background yet. Old campaigns'
places have no `type`, so all of them are seen in passing.

**Why deferred:** Max's call (2026-09-30) — the world will grow in the background later; start
with generation.

**Trigger to revisit:** building background world growth, or the DM needing to plant a secret.

**Progress log:**
- 2026-09-30 — entry created with hex search.
- 2026-09-30 — travel events now place new hidden sites (their anchors) mid-game — see the
  travel events entry. The DM still can't hide one itself.

---

### Exhaustion only comes from the forced march; creatures never have it

**What we accepted:** the full 2024 Exhaustion rules are wired for player characters
(`Character.exhaustion`, −2 per level on every d20 test, −5 ft speed per level, death at 6, a long
rest removes one, Ranger 10 Tireless on a short rest). The only source is the forced march. Spells
that add or remove it (Sickening Radiance, Greater Restoration, Power Word Heal…) don't touch it,
the DM has no tag for it, and monsters have no Exhaustion. Hit chance in the combat HUD includes it;
reviving a character who died of Exhaustion leaves them at level 6.

**Why deferred:** Max asked for the forced march first (2026-09-30); those spells aren't
implemented yet.

**Trigger to revisit:** implementing any of those spells, a DM wanting to exhaust someone from
narration, or a revive after an Exhaustion death.

**Progress log:**
- 2026-09-30 — entry created with the Exhaustion system.

---

### In-scene NPC/faction entity content is no longer truncated in the live narration prompt

**What we accepted:** `session-processor/index.ts`'s `buildEntitySummaries` used to hard-slice any
in-scene NPC to 800 characters and faction to 600 (`content.slice(0, 800)` / `.slice(0, 600)`) before
feeding it into the DM's per-turn narration prompt. This was silently dropping whatever fell past
the cutoff — including an NPC's `## DM Notes` section, which is where their actual secret/true
identity lives (confirmed: `widow-salome-fenn.md` in `vesper-hollow`, 5478 bytes after one session,
had her secret mirror-reading ability and true depth entirely past the 800-char mark). We removed
the slice on 2026-09-15 — the prompt now gets each in-scene entity's full file, unabridged.

**Why we accepted the tradeoff instead of building compaction now:** the alternative (a compaction/
summarization pass that keeps a bounded "working profile" separate from the full durable record,
mirroring how `chat.json`/`archiveChatLog` already splits live-vs-archived) is real, buildable work —
but at today's actual entity sizes (largest on disk: 5.3KB) there's nothing to compact yet. Building
it speculatively, before any real campaign has an entity large enough to need it, is exactly the
kind of unrequested-abstraction-for-hypothetical-growth this project avoids elsewhere. Fixing the
silent-truncation bug now was necessary regardless of this tradeoff; deferring compaction was the
part that got weighed.

**What this reintroduces:** the live narration prompt (`getDMResponse` → `buildDMSystemPrompt` →
`buildNarrationPrompt`) fires on *every single chat message*, not just session-end. Every in-scene
NPC's full file now rides along on every turn. If a recurring NPC's file grows large over many
sessions (the exact "info added over time" growth this whole thread was about), this becomes:
- **Per-request token cost** — bigger prompt, every turn, for the lifetime of the campaign.
- **Latency** — more tokens to process before the DM can respond.
- **Attention dilution** — the one paragraph that actually matters (DM Notes/secret) sits inside an
  increasingly long, increasingly repetitive document; LLMs don't attend uniformly to all input, so
  a buried critical fact can become *less* reliably used even though it's technically in context.

**What would tell us it's time to act:** a real campaign (not a fixture) with an in-scene NPC's
entity file growing into the tens of KB — watch for it via the same `du -b entities/**/*.md | sort
-rn` check used to establish the 2026-09-15 baseline (5.3KB largest). Also watch DM response
latency/cost creeping up on campaigns with several long-lived recurring NPCs in scene at once.

**Progress log:**
- 2026-09-15 — slice removed, tradeoff accepted, this entry created. No compaction mechanism exists
  yet. Baseline: largest entity file across all fixture campaigns was 5.3KB
  (`vesper-hollow/entities/npc/widow-salome-fenn.md`).
- 2026-09-29 — `[[SCENE_STATE]]`/`[[NPC_STATE]]` added: each writes a `## Current State` section
  that is *replaced* on every change (`effects.ts` `withCurrentState`), so it adds one short
  paragraph per entity rather than growing. Largest files now: 7.4KB
  (`vesper-hollow/entities/character/dalia.md`), 6.0KB (`sooted-swan.md`), 5.3KB
  (`the-hollowed-parish-of-wrenmarch/entities/npc/widow-marjorie-fell.md`). Still well under the trigger.
- 2026-09-30 — entities are now folders of parts (`profile`/`background`/`current-state`/`notes`),
  and generated campaigns add a pass-2 `background.md` to places, so an in-scene *place* now carries
  more text. The DM also gets the current region + settlement profile/background every turn (a fixed
  ~2–5KB, not growing). `readEntity(…, parts)` can now drop parts when this trigger hits — no
  compaction built yet.
- 2026-10-07 — chat history is now per state (`session-processor/index.ts` `HISTORY`): 100 lines in a
  conversation, 30 exploring, 20 in a fight (was 60 everywhere). The entity files are unchanged.

---
- 2026-10-18 — the dungeon narrator now also carries the dungeon's lore file (a crawl's `lore.md`, 8-12 entries, or a
  campaign site's, ≤5 entries) while exploring. Not truncated; kept short by its prompt.
- 2026-11-07 — an NPC's `inventory.md` is now written from `inventory.json` (`npcInventory.ts`): still one name per
  line, plus a `Coin:` line when it carries any. The JSON (whole items) is not an `.md` part, so it never reaches the
  prompt. Growth unchanged — one line per kind of item carried.

### `chat.json` is a single ever-growing document per active session

**What we accepted:** `appendChatLog` (`storage.ts`) reads the entire chat array, pushes one
message, writes the whole array back — on every single chat message. `archiveChatLog` resets it to
`[]` at session end, archiving the full thing under `sessions/<date>-<n>.json`, so growth is bounded
*within* one session, not across the campaign's lifetime.

**Why it's deferred:** this only becomes a real problem if/when the NoSQL backend is DynamoDB
specifically (400KB hard item-size cap, no override) — see [[co-gm-vtt-data-architecture]] memory.
At today's real sizes the largest actual session archive on disk is 27KB (one full played session,
`vesper-hollow`), ~6.8% of that cap. MongoDB's 16MB document cap gives enough headroom that this
isn't urgent there either. Reshaping this into one-item-per-message (partition `campaignId`, sort
key `timestamp`) is real, known, scoped work — just not done until the NoSQL backend choice and
migration are actually underway.

**What would tell us it's time to act:** the NoSQL migration actually starting (this needs deciding
*before* lift-and-shift, not after), or any single live session's chat log approaching low hundreds
of KB before archiving.

**Progress log:**
- 2026-09-15 — entry created during the Mongo vs. DynamoDB architecture discussion. No NoSQL
  migration started yet.
- 2026-09-19 — Party Groups: messages sent while the party is split now carry `splitId` +
  `trackIds` (a few dozen bytes each), and the log is read more often — every DM turn and every
  player's history resync filters the whole array per track (`partyGroups.ts`
  `readChatContext`/`chatHistoryFor`). Growth per message is small; read frequency is the new cost.
  Per-message items keyed on `(campaignId, timestamp)` with `splitId`/`trackIds` attributes would
  make these per-track queries instead of full-array filters when the migration happens.
- 2026-09-22 — Roll breakdowns: every System line announcing a d20 roll (checks, saves, death
  saves, opportunity attacks, escapes, traps, lockpicks, improvised actions) now persists a
  `breakdown` object (dice, advantage sources, labeled modifiers) — roughly 150–300 bytes per roll
  line, several times a plain text line. Growth, not a trigger: a roll-heavy session might add tens
  of KB. The DM prompts only ever read `m.text`, so it costs storage/transfer, not tokens. If size
  ever bites, the breakdown is display-only and could move to its own per-message attribute or be
  dropped from the archived copy.
- 2026-09-28 — Audio narration: combat flavour, the post-fight aftermath and dungeon room text now
  carry `voiceAs` (~25 bytes each), so the client knows which audio workflow reads them. Negligible growth.

---

### A party split that spans a session end

**What we accepted:** Party Groups splits (see `partyGroups.ts`) are tracked in `groups.json` and
survive a session end, but `archiveChatLog` still resets `chat.json` to `[]` at session end. So a
split that's still open when the session ends loses its branch lines from the live log — the
reunion summary (`summarizeClosedSplit`) only sees what was said after the archive, and the split
block in the Adventure Log only shows the post-archive part. Separately, `processSession` runs over
the interleaved per-track lines, and session-end quest generation reads the manifest scene, which
is stale while each track has its own scene (`groups.json` `scenes`).

**Why it's deferred:** splitting and ending the session mid-split are both expected to be rare,
and handling it properly means either blocking session end while split or teaching the archive and
session processor about tracks. That's real work with no usage data yet.

**What would tell us it's time to act:** players ending sessions mid-split in practice, or a
reunion summary / session recap visibly missing what one group did.

**Progress log:**
- 2026-09-19 — entry created alongside Party Groups phases 1–3.
- 2026-09-19 — Max confirmed: ending the session ends it for everyone, split or not — that part is
  intended, not a bug. What stays deferred is only the side-effects above (archived branch lines
  missing from a still-open split's reunion summary, stale manifest scene for session-end quest
  generation). Not in Party Groups step 15's scope.

---

### One dungeon / combat arena per campaign while the party is split (Party Groups step 15)

**What we accepted:** `dungeons` and `tokenPositions` are still one-per-campaign. In the open world
with the party split, a dungeon one group enters is broadcast to every group, and an open-world
`COMBAT_INIT` is refused while *any* dungeon or combat arena is loaded — so a second group can't
start its own open-world fight until the first group's map is gone.

**Why it's deferred:** it's a ~150-reference migration (dungeon registry, positions on the dungeon,
per-occupant map events, arena per fight) on top of the step 14 fight re-key; worth doing once the
multi-fight work has been played with. Dungeon-crawl campaigns (one dungeon, everyone in it) aren't
affected at all.

**What would tell us it's time to act:** a split party in the open world where one group goes into
a dungeon or a fight and another group needs to fight or explore elsewhere at the same time.

**The plan:** fully written up in `docs/PARTY-GROUPS.md` → "Step 15" (design, file list, order,
open questions, done-looks-like).

**RESOLVED — 2026-09-20.** Step 15 was built: a dungeon registry keyed by dungeon id, positions
moved onto each `Dungeon`, per-track locations in `groups.json`, map events sent only to a
dungeon's occupants, and a combat arena per open-world fight. A group in town can now fight while
another is in a dungeon, and each dungeon is discarded once its last group leaves. See
`docs/PARTY-GROUPS.md` → "Where everyone is". Kept here for the history.

**Progress log:**
- 2026-09-19 — deferred at the end of the Party Groups build (steps 1–14 done).
- 2026-09-20 — built; entry closed.

---

### Alert swap pause with its timer off can hold a fight open indefinitely

**What we accepted:** the Alert initiative-swap pause (`lifecycle.ts` `beginAlertPause`) holds
round 1 until every connected Alert player confirms or cancels. With the "Swap Timer" house rule
off (`alertSwapTimerEnabled: false`), nothing ever auto-cancels — an Alert player who disconnects,
or walks away, mid-pause keeps the whole fight frozen before round 1 until they come back and
answer. A reconnecting player also doesn't get the sidebar re-sent (`syncFight` doesn't replay the
pause), so they'd have to be offered it again some other way.

**Why deferred:** turning the timer off is an explicit opt-in by the campaign owner, and the timer
is on by default. An auto-cancel on disconnect (or replaying the pause in `syncFight`) is a small
build but speculative until it's actually been hit in play.

**Trigger to revisit:** any report of a fight stuck at "X is in Initiative Swap", or campaigns
routinely running with the Swap Timer off.

**Progress log:**
- 2026-09-22 — deferred when the Alert swap pause and its timer toggle were built.

---

### Player-facing backstory tools read the full GM-only `world.md`

**What we accepted:** backstory check / generate / rewrite (`routes/campaigns.ts` `backstory-*`)
send the whole `world.md` — secrets, countdown, hooks included — to the LLM, and their output
goes straight to the player. The only thing stopping spoilers is the prompt instruction in
`prompts.ts` (`buildBackstoryCheckPrompt`, `BACKSTORY_CONTENT_RULES`) to use the lore for tone
only and never name or allude to its contents. An LLM that ignores that leaks GM secrets.

**Why deferred:** `world.md` has no player-safe section (even the Overview names the big
secrets), so the full fix — a generated player-safe tone/pitch summary per world, fed to these
prompts instead — is a worldgen change. Prompt rules are enough until a leak is seen.

**Trigger to revisit:** any backstory check/generate/rewrite output naming a world faction, NPC,
place, or secret; or a player-safe world summary being built for another feature.

**Progress log:**
- 2026-09-22 — deferred when the backstory prompts were reworked to tone-fit + no-spoiler.

---

### Tile genre is only two levels deep (setting → tone), no era/place level

**What we accepted:** the genre tile map (`genre-tile-map.json`, see `dungeon/genreTiles.ts`) is
keyed setting (`fantasy|modern|scifi`) → tone (`standard|grim|horror|whimsical`) → material
category → material. Every material in a setting/tone bucket is listed (key + description) in
the manifest and arena-terrain prompts. A western and a present-day city share `modern/standard`;
the picking LLM tells them apart by the materials' descriptions, not by a bucket.

**Why deferred:** a third level (era or place type, e.g. modern: frontier/industrial/contemporary)
only shortens the list sent to the LLM. At ~15 tokens per material, even 50 in one bucket is
~750 input tokens — cheap next to one tileset generation — and every extra level splits reuse.

**Trigger to revisit:** any single setting/tone bucket passing ~50 materials, or the
`genre classification poor fit` debug log repeatedly naming the same gap.

**Progress log:**
- 2026-09-22 — deferred when genre moved from a manual 3-option picker to LLM classification
  from tags. Largest bucket at the time: `modern/horror`, 16 materials.

---

### The loading screen waits for art that already exists, never for art still being generated

**What we accepted:** the map/encounter loading screen now holds until the scene is fully loaded
and drawn (`canvas/useSceneReady.ts` — tileset manifest fetched, floor textures decoded, every
token/portrait/prop sprite settled). "Settled" deliberately counts a **404 as done**: creature
portraits (`dungeon/creaturePortraits.ts`) and prop sprites are fire-and-forget image generations
kicked off server-side without being awaited, so their files do not exist yet when the map ships.
An enemy whose portrait is still being drawn therefore appears as its fallback token, and the real
portrait pops in later — behind an already-dismissed loading screen.

**Why we accepted the tradeoff:** the alternative is holding the whole party behind a full-screen
lockout for a multi-image generation job (one call per distinct creature, tens of seconds with a
real image provider), for art that is cosmetic — `drawToken`'s img-less branch has always covered
its absence. Floor tilesets *are* awaited before the map ships (`ensureTilesetSupport` in
`generateDungeon`, `applyArenaTerrain` for arenas) because the client draws them synchronously with
no fallback-then-fill path; portraits have one, so they stay fire-and-forget.

**What would tell us it's time to act:** players reporting enemies visibly "changing face"
mid-fight rather than merely arriving unportraited, or portrait generation routinely outlasting the
fight it was for. The fix, if wanted, is a `creature:portrait:ready` event that re-broadcasts the
entity once its file lands, so it fades in deliberately instead of on the next incidental redraw —
not extending the loading screen to cover it.

**Progress log:**
- 2026-09-23 — entry created while fixing the loading screen to wait for the rest of the scene
  (arena enemies were being placed *after* `encounter:ready`, `syncFight` was emitting an empty
  `encounter:ready` before generation even began, and readiness was being computed before the
  tileset manifest had been fetched). Portraits were the one asset class deliberately left out.
- 2026-09-23 — correction: prop sprites are **not** fire-and-forget. `generatePropSprites` is
  awaited inside `generateDungeon`'s `Promise.all` alongside tilesets, so prop art exists before
  the map ships. This entry now only covers creature portraits.
- 2026-09-27 — made better: portraits are now per catalogue template, not per creature name
  (`dungeon/creatureCatalogue.ts`), so most enemies reuse an existing file and the "still being
  drawn" window only applies to a genuinely new template. Encounter (arena) portraits were already
  awaited; dungeon ones remain fire-and-forget.

### Room layout (pass 3) fires one model call per room with no concurrency cap

`furnishRooms` (`dungeon/roomLayout.ts`) lays out every non-stairwell room in parallel via a bare
`Promise.all` — a 19-room dungeon sends ~17 simultaneous streamed calls to the dungeonGeneration
provider (currently kimi-k3), on top of the tileset and prop-sprite image calls running alongside.

**Why we accepted the tradeoff:** the whole point of the per-room split is wall-clock time. Measured
in the prototype, one room takes 52–83s; serial, 17 rooms would be ~20 minutes, parallel it is
roughly the slowest single room. Each room also falls back to the zone placer on any failure, so a
rate-limited room degrades to the old layout rather than an empty one.

**What would tell us it's time to act:** `dungeon/roomLayout:<room>` errors in `storage/logs`
naming a 429 / rate limit, or a run where several rooms fall back together. The fix is a small
concurrency limit (4–6 in flight) around the per-room map — not serialising it.

**Progress log:**
- 2026-09-23 — entry created when pass 3 was wired into `generateDungeon`.
- 2026-09-23 — first real measurement (refurnishing the 17-room gas-station adventure): rooms
  finished between ~30s and ~7.5min, 455.7s wall clock. The prototype's 52–83s per room did not
  hold with 17 in flight — consistent with provider-side throttling. No 429s logged, so not yet the
  trigger, but concurrency is already costing time.

### Organic dungeon layout kept dormant instead of deleted

`fetchManifest` (`dungeon/manifest.ts`) no longer tells the model organic layouts exist and always
sets `structureType: 'building'` — every dungeon, outdoor ones included, is now a graph of rooms
wired by `connectsTo`, with per-connection `doors` (`none | open | closed | locked`). The organic
path (`generator.ts`'s `generateGrid`, the organic branch in `dungeon/index.ts`, `ManifestRoom.key`)
is still live code: the fixed fallback manifest and combat arenas use it, and it lets the switch be
reverted by one line.

**Why we accepted the tradeoff:** the organic generator chained rooms in list order with thin
corridors, so connections meant nothing ("Subway Entrance → Overturned Ambulance → Pharmacy" in
During the Storm). Deleting it outright would also mean rebuilding the fallback manifest and arena
map on the building layout, which nothing currently needs.

**What would tell us it's time to act:** a decision that organic is gone for good (delete it, move
the fallback and arena onto the building layout), or a location type the building layout can't
express (a real cave system wanting irregular walls) — which would mean a new organic generator
that follows `connectsTo`, not reviving the old one.

**Progress log:**
- 2026-09-23 — entry created when the manifest prompt went building-only.

---

### Level-up grants no per-level class/species features (Ranger's Deft Explorer is simply absent)

**What we accepted:** `CLASS_FEATURES` (`character-creation/srd.ts`) is a level-1-only table, and
`LevelUpScreen.tsx` only re-lists it — nothing grants a feature, or asks for a choice, at level 2+.
On 2026-09-25 the Ranger's level-1 "Expertise (two skills)" was removed because it isn't a 2024
level-1 feature; the real one, Deft Explorer (Expertise in one skill + two languages), arrives at
Ranger level 2 and so currently never arrives at all. Same gap covers every later-level trait
already described in text (Celestial Revelation L3, Large Form / Chromatic Warding / Gem Flight L5,
lineage spells at L3/L5, Bard's Expertise at L2, ...).

**Why deferred:** building per-level feature grants + choice UI into level-up is its own feature;
removing the wrong level-1 grant was the correct fix on its own.

**Trigger to revisit:** players regularly levelling past 1 and noticing missing features, or the
next time any level-2+ feature needs to actually work mechanically. Ranger characters created before
2026-09-25 still carry their two persisted `expertiseSkills` — leave them or clean up at that point.

**Progress log:**
- 2026-09-28 — class half built: 2024 class tables 1-20 for all 13 classes + SRD subclasses
  (`character-creation/classProgression.ts`, `classes/*.ts`), and a level-up screen that grants each
  level's features and asks for its picks (subclass, ASI/feat, Fighting Style, Expertise, skills,
  Invocations, Metamagic, spells). Ranger's Deft Explorer now arrives at 2. **Species** traits at
  L3/L5 (Celestial Revelation, Large Form, Chromatic Warding, Gem Flight, lineage spells) are still
  not granted — that's what this entry now tracks. No backdating: characters already above level 1
  keep what they have (Max, 2026-09-28).

---

### A player message sent while the DM is mid-reply still gets its own second reply

**What we accepted:** `dispatchDMResponse` (`packages/api/src/session.ts`) batches player lines on
the same track that arrive within `dmBatchWindowSeconds` (default 2s, sliding, capped at 3×) into
one DM turn. That only covers lines that land *before* the batch fires. A line posted while the DM
call is already generating starts a fresh window and queues behind it, so the table sees two
replies back-to-back, and the second can re-cover ground the first just narrated.

**Why deferred:** fixing it means holding the next batch open until the running call finishes (or
cancelling and re-issuing it), which couples the batch window to `queueDMResponse`'s promise chain.
The plain window already catches the common case: two players typing at the same moment.

**Trigger to revisit:** players reporting double DM replies or replies that ignore someone, or DM
latency growing enough (slower model, longer prompt) that the mid-reply gap becomes the common case.

**Progress log:**
- 2026-09-26 — entry created alongside the DM response batch window.
- 2026-11-26 — mitigated: dmHold blends held replies, and a turn now joins the hold when its batch window opens, so a
  line posted mid-reply is blended into one reply instead of a second (briar-courts: three lines in six seconds, two replies).

---

### Character death: Revivify only, no range check out of combat

**What we accepted:** a `dead` character (see CLAUDE-README "Character death") can only come back
through Revivify — no Raise Dead / Resurrection / True Resurrection, and no 1-minute window
(Max, 2026-09-27: revivable any time until the session ends and they're buried). Out of combat
Revivify is only reachable through the DM's `[[REVIVIFY:Caster|Target]]` tag (there's no
exploration target picker on the canvas), and that path doesn't check the caster is within touch
range of the body. In combat, only a *connected* dead ally's token is clickable (Canvas's ally loop
walks `connected`), so an offline/AI-controlled member who died can't be targeted.

**Why it's deferred:** the higher-level revival spells need a "how long dead / body present"
model we don't have, and nothing in play has hit the range or offline-target gaps yet.

**Trigger to revisit:** a party reaching Raise Dead levels, the DM tagging a Revivify across a
room, or an AI-controlled member dying and nobody being able to raise them.

**Progress log:**
- 2026-09-27 — entry created alongside split-group permadeath + Revivify.

### Spell components (V/S/M) only gate level-1 casts, and a refused cast can still cost the action

**What we accepted:** `spellComponentBlocker` (shared `spellComponents.ts`) runs inside
`trySpendSpellCast`, which, like slots, only gates `slotLevel === 1`. Cantrips and anything
higher cast with no V/S/M check, and `SPELL_MATERIALS` only has level-1 entries. Several combat cast
paths spend the action *before* the cast gate (`combat.ts` `trySpendAction` then
`trySpendSpellCast`), so a cast refused for a missing material or Silenced still uses up the
action. That ordering already existed for "No spell slots left". Reaction/retaliation casts
(Shield, Hellish Rebuke) that fail the gate are dropped silently, as they were when out of slots.
The client doesn't pre-check components, so the refusal only shows up after clicking.

**Why it's deferred:** slot tracking itself stops at level 1, so gating higher levels means
authoring their materials along with it. There's no action-refund mechanism to reorder around.

**Trigger to revisit:** slot tracking past level 1; players reporting a lost action after a
refused cast (fix: have the client grey out the cast button with the shared blocker, or pre-check
before `trySpendAction`); or cantrip materials mattering (e.g. Booming Blade's 1 SP weapon).

**Progress log:**
- 2026-09-27 — entry created alongside level-1 V/S/M enforcement + containers.
- 2026-09-28 — slots are now tracked at every level (`spellSlotsUsed`, pact slots) and casts spend
  the chosen slot level, so the "slots stop at level 1" half is gone. Components deliberately stay
  gated on **level-1 spells** (Max: log it, don't author ~200 materials now) — a 2nd+ level spell
  casts with no V/S/M check. Trigger unchanged: authoring `SPELL_MATERIALS` above level 1.
- 2026-10-19 — cantrips still skip V/S/M: Luna (sword and shield, no free hand) cast Blade Ward with no check, while
  False Life was refused. Now reachable from typed casts too (the classifier's `cast`). Trigger unchanged.
- 2026-11-19 — Druid 18 Beast Spells rides the same gate: in Wild Shape only a costly or consumed Material is refused, and
  only level-1 spells are checked, so a 2nd+ level spell with a costly Material (Stoneskin's diamonds) casts from a beast
  form. Made worse in a small way; trigger unchanged (authoring `SPELL_MATERIALS` above level 1 fixes this too).

### Creature catalogue writes are serialized in-process only

**What we accepted:** `recordCreatureTemplates` / `deleteCreatureResource`
(`dungeon/creatureCatalogue.ts`) run their read-modify-write of `creature-catalogue.json` through a
module-level promise chain, so two encounters in one API process can't drop each other's new
templates. Two API instances sharing one store (S3) can still race and lose an update. The prop
catalogue (`recordPropSprites`) has the same shape and no lock at all.

**Why we accepted the tradeoff:** one process is the deployment today; a lost template only costs
one redundant portrait later, never a broken fight.

**What would tell us it's time to act:** running more than one API instance, or a template visibly
disappearing from the bestiary. Fix: conditional writes (S3 ETag / If-Match) or moving the
catalogue into the NoSQL store per the data-architecture plan.

**Progress log:**
- 2026-09-27 — entry created with the creature catalogue.
- 2026-09-30 — same in-process serializer now also guards `map.json` (`updateWorldMap`) and
  `notes.json` (`appendNote`, which had no lock and dropped a note when two were added back to
  back) — `storage.ts` `campaignWriteQueue`. Same multi-instance ceiling applies to both.

### A creature catalogue slot's one-line index is unbounded

**What we accepted:** the resolve call (`dungeon/creatureResolve.ts`) lists EVERY template in a
concept's type/size slot, one line each (~10 tokens), and full sheets only for the 5 nearest by CR.
Nothing prunes a slot. `undead/medium` in a horror bucket is the one expected to grow fastest.

**Why we accepted the tradeoff:** listing everything means no existing template can be hidden
from the model (which would otherwise create a duplicate and pay for its portrait); at ~10 tokens a
line it takes hundreds of templates before this costs anything real.

**What would tell us it's time to act:** any slot past ~50 templates. Fix: send only the nearest
N by CR in the index too, or split the slot by a further factual axis.

**Progress log:**
- 2026-09-27 — entry created. Largest slot after migration: `modern/horror` `Undead/Medium`, 1
  template (60 old per-name folders collapsed into `zombie`).


---

### Desktop build serves provider API keys to anyone on the LAN

**What we accepted:** on desktop (`DEPLOY_TARGET` unset), `GET /api/config` is unauthenticated and
returns every provider key from `config.json` (`routes/config.ts`), and the API listens on `0.0.0.0`
(`index.ts`) so players can join from other machines. Anyone who can reach the host's port 3001 can
read the keys. `GET /api/narration/tts` is also open, so anyone who can reach it can spend OpenAI
credit. SaaS is not affected by the key leak: since 2026-09-28 it reads keys from env
(`OPENAI_API_KEY` etc., `storage.ts` `keysFromEnv`), never stores them in config, and the endpoint
only sends a placeholder. The open TTS route still applies to SaaS.

**Why:** desktop is played among trusted people on the host's own network, and the host owns the
keys. Splitting the endpoint into public and admin-only halves plus masking keys is about 5 files of
work that buys little for that audience.

**What would trigger revisiting:** desktop hosts exposing the port beyond their LAN (port forwarding,
tunnels, public hosting), playing with strangers, a report of key misuse, or SaaS going public (gate
the TTS route behind a session and add a rate limit before then). The fix is already scoped: a
public `GET /api/config` returning only `{ platform, srdOnly, narrator }`, an admin-gated full config
with masked keys, and `requireAdmin` on `/test` and `/test-chain`.

**Progress log:**
- 2026-09-28: SaaS moved to env keys. Desktop left as-is by decision.
- 2026-09-28: Custom TTS voices added. `GET /api/narration/tts/custom` is open like `/tts` but only fetches the saved host. The preview route, which takes a host from the caller, is admin-gated.

---

### Every learned spell counts as prepared — no preparation system yet (RESOLVED 2026-11-07)

**What we accepted:** 2024 casters *prepare* a subset of their spells (Cleric/Druid/Paladin/Ranger
from their whole list, Wizard from the spellbook) and re-prepare on a Long Rest. Here every spell a
character learns is prepared and castable (`Character.spells`), shown as "Prepared Spells" on the
sheet and hotbar. Level-up adds picks up to the class's Prepared Spells column (Wizard: spellbook +2
a level, all castable). Long Rest re-preparing, Memorize Spell, and Circle of the Land's / Hunter's
Prey's "change on a rest" options aren't built. The per-class Prepared column and Wizard spellbook
data already exist (`classes/*.ts`) for when it is.

**Why deferred:** Max, 2026-09-28 — get slots and level-up right first, then add preparation.

**Trigger to revisit:** building the preparation UI; or players wanting to swap a prepared spell.

**Progress log:**
- 2026-09-28 — entry created with the level-up build.
- 2026-11-07 — **resolved.** Preparation built: prepared grids, Wizard spellbook, Long Rest re-preparing (one swap for
  Paladin/Ranger), Memorize Spell, Wizard cantrip swap, Hunter's Prey/Defensive Tactics/Land/Weapon Mastery/Wild Shape
  form/Pact of the Tome swaps, Arcane Recovery pick — all on the after-rest overlay (`shared/rules/restChoices.ts`).
  Remaining ceiling: grid slots can't hold gaps (empty slots always trail); Wizard character creation still picks 6
  and the first 4 are prepared — creation doesn't ask which.

---

### Class/subclass features beyond resources are shown, not wired

**What we accepted:** level-up grants and displays every 2024 feature (Extra Attack, Evasion,
Uncanny Dodge, Aura of Protection, Brutal Strike, Metamagic, Improved Critical, ...), but only these
are mechanical: resource pools (`RESOURCE_DEFS`, all class-level-scaled), Sneak Attack dice (now per
class level, multiclass-safe), spell slots/Pact Magic/Mystic Arcanum and the free casts tied to a
pool label (Paladin's Smite, Faithful Steed, Contact Patron), ability increases from feats, and the
Grappler feat. Other feats, second Fighting Styles (`featureChoices`), Metamagic, Blessed/Druidic
Warrior cantrips' casting ability, and pools with no spend button yet (Sorcery Points, Channel
Focus Points, ...) are recorded only. Spell attack/DC still read
`CLASS_SPELLCASTING_ABILITY[char.class]` — a multiclass caster's second class casts with the
primary class's ability.

**Why deferred:** Max, 2026-09-28 — wire mechanics class by class in a follow-up pass.

**Trigger to revisit:** that pass; or any player relying on an unwired feature in play.

**Progress log:**
- 2026-09-28 — entry created with the level-up build.
- 2026-11-03 — Action Surge wired: free HUD button, +1 action pip for the turn, once per turn, own turn only (`ABILITY_DEFS.actionSurge`, `combatAbility.ts`); counted in `measureHero`. Its "not the Magic action" clause isn't enforced.
- 2026-11-04 — level-2 pass: Barbarian (Danger Sense, Reckless Attack), Bard (Jack of All Trades; Expertise was already generic), Cleric (Channel Divinity: Divine Spark, Turn Undead — `FEATURE_SPELLS`), Druid (Wild Shape, Wild Companion) wired with tests in `api/src/combat/classes/`. Fighter's Tactical Mind still recorded only.
- 2026-11-04 — rest of the level-2 pass: Monk (Focus actions, Unarmored Movement, Uncanny Metabolism), Paladin (Smite + styles verified; Great Weapon Fighting fixed to 2024's "1-2 count as 3"), Ranger (Expertise, Druidic Warrior verified), Rogue (Cunning Action), Sorcerer (Font of Magic, all ten Metamagic), Warlock (Magical Cunning, out of a fight), Wizard (Scholar verified), Fighter Tactical Mind (checks with a known DC only — exploration checks have no DC the engine knows). Still recorded only at level 2: Ranger Deft Explorer's languages (no languages system), Artificer Replicate Magic Item (non-SRD; no magic-item plan catalogue), the five non-SRD Fighting Styles (Protection, Interception, Blind/Thrown/Unarmed Fighting).
- 2026-11-13 — level-3 pass (every SRD class + its SRD subclass), tests `api/src/combat/classes/<class>3.test.ts`; method in
  `docs/CLASS-DEV.md`. Subclass mechanics are now feature-keyed (`hasFeature`, shared `rules/features.ts`), so a new
  subclass plugs in by data. Wired: Primal Knowledge, Frenzy, Bonus Proficiencies, Cutting Words, Disciple of Life,
  Preserve Life, Land's Aid, Improved Critical, Remarkable Athlete, Deflect Attacks, Open Hand Technique, Divine Sense,
  Sacred Weapon, Hunter's Lore, Hunter's Prey (both), Steady Aim, Fast Hands, Draconic Resilience, Dark One's Blessing,
  Evocation Savant, Potent Cantrip; subclass spell lists verified. Still not mechanical: **Second-Story Work** (climbing and
  jumping have no engine — told to the narrator in the party summary), Divine Sense's 10-minute tracking (one reading),
  Cutting Words against enemy ability checks or non-attack damage, Horde Breaker / Cutting Words / Deflect for an
  AI-run hero (reaction prompts go to connected players only; Horde Breaker has an AI default), and several level-2
  subclass spells that are still override stubs (Alter Self, Dragon's Breath, Aid, Lesser Restoration, Suggestion — the
  level-2 spell pass). Combat chat (gpt-oss-20b probe, `experiments/combat-intent/run.ts`): the new features route 3/3
  by name, but a paraphrase ("I steady my aim", "I open my senses for undead") lands only ~1 in 3 — revisit if players
  describe features rather than name them.
- 2026-11-13 — level-4 pass (`api/src/combat/classes/level4.test.ts`). Fixed: a **Fighting Style taken as a feat (or
  from a second class) had no mechanics** — every style check reads `hasFightingStyle` now (shared `rules/features.ts`);
  Origin feats are offered at an Ability Score Improvement (2024: "another feat for which you qualify") with their picks
  (Skilled/Crafter/Musician proficiencies, Magic Initiate spells) and count in `hasOriginFeat`; a Con increase or Tough
  taken later raises HP for the levels already had; the 2024 level-up replacements (Fighter's Fighting Style, one
  cantrip for Bard/Cleric/Druid/Sorcerer/Warlock, one Metamagic, one invocation); Druid 4's two Wild Shape forms (CR 1/2
  beasts added to `WILD_SHAPE_FORMS`); Monk Slow Fall (a Reaction on the monk's own fall). Still recorded only: the
  General feats other than Grappler (Actor, Great Weapon Master, Sentinel, ...) —
  most are PHB beyond the SRD; the SRD's General feats are ASI and Grappler, both wired. Homebrew Origin feats
  (Spellbreaker, Cursed Blood) aren't offered at an ASI. A druid levelled before Wild Shape forms were recorded who picks
  two at 4 ends up knowing only those two (`knownWildShapeForms` falls back to "all" only while none are recorded).
- 2026-11-13 — level-5 pass (`api/src/combat/classes/level5.test.ts`). Fixed: **Extra Attack did nothing** (every class
  that has it at 5, and Thirsting Blade) — `attacksPerAction` / `trySpendAttack`, the AI loop and the HUD now carry the
  Attack action's remaining attacks, and `measureHero` counts them; **Bardic Inspiration was always a d6** (d8 at Bard 5).
  Built: Fast Movement, Font of Inspiration, Sear Undead, Wild Resurgence, Tactical Shift, Stunning Strike, Uncanny Dodge,
  Cunning Strike, Sorcerous Restoration. Simplified (docs/CLASS-DEV.md "Level 5"): Wild Resurgence's once-per-turn untracked;
  Uncanny Dodge doesn't check the attacker is seen; an AI-run rogue never Cunning Strikes or Uncanny Dodges, an AI-run
  fighter never takes Tactical Shift's move; Sorcerous Restoration is automatic (only when it restores its full amount)
  rather than a rest-overlay pick. Revisit when a player asks to pick these themselves.
- 2026-11-13 — level-6 pass (`api/src/combat/classes/level6.test.ts`). Fixed: **Second Wind healed by character level**
  (a Fighter 2 / Wizard 4 got +6, not +2); **`resourceCurrent` counted a pool the sheet doesn't have** if a stale count was
  stored (now 0). Built: Mindless Rage, Blessed Healer, Natural Recovery (free circle cast + Short Rest slots), Empowered
  Strikes, Wholeness of Body, Aura of Protection (every save path, death saves too), Roving, Elemental Affinity (also in
  `measureHero`), Dark One's Own Luck, Sculpt Spells; Magical Discoveries / Rogue Expertise / Fighter ASI were data, now
  tested. Simplified (docs/CLASS-DEV.md "Level 6"): Sculpt Spells spares the evoker's side automatically, Empowered Strikes
  and Natural Recovery's free cast are taken automatically (the better type; free before a slot), Aura of Protection out
  of a fight covers only the paladin, Roving's Climb/Swim Speeds are narrated only, Dark One's Own Luck goes to a connected
  player only. Revisit when a player asks to pick these themselves.
- 2026-11-13 — level-7 pass (`api/src/combat/classes/level7.test.ts`). Built: Feral Instinct, Instinctive Pounce,
  Countercharm, Blessed Strikes and Elemental Fury (both picks each), Evasion (Monk and Rogue — every save-for-half damage
  site now goes through `damageAfterSave`), Reliable Talent (it only lived in parley's bounds), Sorcery Incarnate (Metamagic is
  now a list end to end, HUD included), Additional Fighting Style (tested), Aura of Devotion, Defensive Tactics (both). Granted
  but still override stubs or thin: the level-4 subclass spells (Aura of Life, Death Ward, Arcane Eye, Charm Monster, Fire
  Shield, Wall of Fire) — the level-4 spell pass. Simplified (docs/CLASS-DEV.md "Level 7"): Countercharm sees spell saves only,
  Aura of Devotion doesn't end a Charm on entering, Multiattack Defense tracks creature attacks only, Divine/Primal Strike's
  type is fixed. Revisit when a player hits one.
- 2026-11-13 — level-8 pass (`api/src/combat/classes/level8.test.ts`). The ASI at 8 for every class (tested). Druid 8: two
  more Wild Shape forms; CR 1 and flying Beasts added (a flying form = the Flying condition, its Fly Speed as Speed). The
  new forms' numbers are from memory of the SRD 5.2.1 stat blocks — check against the SRD when one matters in play.
- 2026-11-13 — level-9 pass (`api/src/combat/classes/level9.test.ts`). Built: Brutal Strike, Indomitable, Tactical Master,
  Abjure Foes, Supreme Sneak, Acrobatic Movement (narrated only — no climbing/liquid engine); tested: Contact Patron,
  Expertise, 5th-level slots. Simplified (docs/CLASS-DEV.md "Level 9"): Forceful Blow's free move toward the target, Abjure
  Foes not limiting movement, Brutal Strike / Tactical Master / Indomitable for connected players only. The level-5 subclass
  spells granted at 9 (Greater Restoration, Mass Cure Wounds, Legend Lore, Summon Dragon, Geas, Insect Plague) and the
  Paladin's level-3 ones (Beacon of Hope, Dispel Magic) are castable entries; their mechanics wait on those spell passes.
- 2026-11-13 — level-10 pass (`api/src/combat/classes/level10.test.ts`). Built: Retaliation, Divine Intervention (HUD pick),
  Nature's Ward, Heroic Warrior, Heightened Focus, Self-Restoration, Aura of Courage, Tireless (the action; its rest half
  existed), Fiendish Resilience, Empowered Evocation. Simplified (docs/CLASS-DEV.md "Level 10"): Divine Intervention only from
  the combat HUD, Step of the Wind carrying an ally not modelled, Self-Restoration picks Frightened first. Max: spell passes
  after every level is done (2026-11-13).
- 2026-11-14 — Max: Self-Restoration got its picker (condition tiles in the reaction prompt, the Mimic wand's tile style);
  auras became data (`AURA_DEFS`: radius, allies/enemies/all, save bonus or penalty, condition immunity). Holders are
  heroes only — a boss aura needs creature-side entries; revisit when a boss should radiate one.
- 2026-11-14 — level-11 pass (`api/src/combat/classes/level11.test.ts`). Built: Relentless Rage, Fleet Step, Radiant
  Strikes (in `measureHero`), Superior Hunter's Prey, Improved Cunning Strike; tested: Two Extra Attacks, Mystic Arcanum
  (6th), 6th-level slots. Superior Hunter's Prey isn't in `measureHero` (it needs a second creature near the marked one,
  like Horde Breaker's Cleave odds — add when hunters underprice bosses).
- 2026-11-14 — level 12: ASI only, already working; tested (`level12.test.ts`). The level-11 spell-suite regression was cut
  short by low memory (class suites all green) — rerun the spell groups when there's room.
- 2026-11-14 — level-13 pass (`api/src/combat/classes/level13.test.ts`): Improved Brutal Strike, Studied Attacks, Relentless
  Hunter, Use Magic Device; Deflect Energy was already done. Full regression green, spell suites included (the level-11 gap is
  closed). Fixed: any-scroll reading had been every Rogue 13's, not just the Thief's.
- 2026-11-14 — level-14 pass (`api/src/combat/classes/level14.test.ts`), every feature at 14 built. Simplified (docs/CLASS-DEV.md
  "Level 14"): Hurl Through Hell's vanish is Incapacitated (not taken off the map); Nature's Sanctuary is an aura on the druid,
  not a placed, movable cube; Dragon Wings lasts the fight. The combat-chat probe for the new abilities wasn't run — the local
  model endpoint (192.168.0.118:8008) stopped answering mid-session.
- 2026-11-14 — Max: "vanishing is its own thing". Built `combat/runtime/vanish.ts` (off the map, untargetable, no turns, no
  reactions; back to its space or the nearest free one) and moved Hurl Through Hell, Banishment and Blink onto it
  (`vanish.test.ts`). Owed (CLAUDE.md "new combat capability"): a boss setback that vanishes a hero or the boss itself
  (`setbackCommands.ts` / `bossKit.ts`) and the `setback-pool.ts` re-run on the local model — not done, the model endpoint was
  offline. Also not yet: Banishment's permanent exile for outsiders, Blink's chosen landing space, Ethereal-sighted creatures.

---

### Only SRD 5.2.1 subclasses exist; non-SRD content is tagged for release filtering

**What we accepted:** one subclass per class (the SRD 5.2.1 set, `srd: true`), and Artificer none —
its level-3 pick is skipped until one is added (`levelGains` drops a subclass choice for a class with
none). Feats (`feats.ts`) and Fighting Styles carry `srd` tags; `playable(srdOnly)` hides the rest
outside development. Max needs a licensing deal before non-SRD subclasses/feats ship.

**Trigger to revisit:** a licensing deal, or Artificer subclass content being added.

**Progress log:**
- 2026-09-28 — entry created.

---

### Creatures never start a grapple

**What we accepted:** Unarmed Strike's Grapple/Shove and the Grappler feat work for players against
creatures (`combat/runtime/grapple.ts`); creatures escape, lose Speed and get Disadvantage, but no
creature AI grapples or shoves a player.

**Why deferred:** enemy grappling needs AI plan support and player escape UI.

**Trigger to revisit:** a grappler-type monster in the catalogue.

**Progress log:**
- 2026-09-28 — entry created (it also covered level-up being client-authoritative).
- 2026-09-28 — level-up half resolved: `PATCH /party/:charId` is gone; level-up is the
  `character:levelUp` socket event, validated against the shared rules with HP rolled server-side
  (`socketHandlers/levelUp.ts`). Only the grappling half remains.

---

### New characters aren't checked against the rules

**What we accepted:** `POST /party` saves what the creation screen sends — stats, skills, spells,
items, gold — without checking it's a legal level-1 character (and ability-score rolls happen in
the browser). Only the id (no overwriting someone else) and the game password are enforced.

**Why deferred:** Max, 2026-09-28 — a player who edits their own creation only cheats themselves.
The fix is known: server-side rules checks (the shared rules already hold most of them), a
server-side stat roll, and catalogue-priced starting gear.

**Trigger to revisit:** strangers playing together (SaaS matchmaking), or a character sheet that
visibly broke a game.

**Progress log:**
- 2026-09-28 — entry created with the character-auth migration.
- 2026-09-29 — visibly bit: a Ranger kept Tasha's Hideous Laughter (source "Wizard") after switching
  class during creation. Fixed client-side (`SpellsTab.tsx` `pruneSpells`, called on every class/
  background/species/origin-feat change); the server still accepts whatever is sent. `POST /party`
  now refuses system sender names (System/Combat/Virtual DM) and names with brackets, since the DM
  tells players from the system by sender name.

---

### Movement budget is tracked by the browser

**What we accepted:** how far a player may move on their turn (`movementRemaining`, drag cost,
difficult terrain, grapple drag cost) is counted client-side; the server only checks the route is
walkable and within sight. `combat:movement:sync` just reports the client's number.

**Why deferred:** Max, 2026-09-28 — out of scope for the auth pass; server-authoritative movement is
its own change (Participant speed, terrain and drag costs on the server).

**Trigger to revisit:** SaaS with untrusted players, or reports of tokens moving further than their
speed.

**Progress log:**
- 2026-09-28 — entry created.

---

### The DM can't apply a condition from narration

**What we accepted:** conditions (Poisoned, Prone, ...) come only from spells, traps, hooks and
grapples. There is no DM tag, so "the wine leaves you ill" can't make someone Poisoned. The old
manual `combat:condition:add/remove` socket events (no caller ever existed) were deleted with the
auth pass.

**Trigger to revisit:** wanting narration-driven conditions — add a `[[CONDITION:Player:Name]]`
style tag through `applyCondition`.

**Progress log:**
- 2026-09-28 — entry created.

---

### Campaigns aren't linked to their owner on SaaS

**What we accepted:** owner actions (`DELETE /:id`, `PUT game-password`, `PUT house-rules`,
`POST save-adventure`) stay open. Locally the owner is whoever runs the machine, which is fine. On
SaaS the game client (`packages/client`) holds no user login — accounts live in `packages/web`,
which links out to it — so the server can't tell who created a campaign or who's asking.

**Why deferred:** needs the game client to know the SaaS user (hand the web app's access token over,
or serve both from one origin). Decided 2026-09-28.

**Trigger to revisit:** SaaS going public, or game-client login being built. Then: store the user id
on `WorldMeta` at generation (the routes already have `req.user`) and gate the owner routes on it.

**Progress log:**
- 2026-09-28 — entry created.

---

### Game password kept in the tab; plain HTTP on desktop

**What we accepted:** the lobby keeps the game password in `sessionStorage` for the tab
(`client/src/login.ts` `gamePasswordFor`) so character creation and its AI helpers can send it —
creation happens on another page, before any character token exists. It's never shown and dies
with the tab. Separately, desktop serves everything over plain HTTP/WS on the LAN, so tokens and
passwords are readable on the local network.

**Why deferred:** a creation-scoped token would remove the stored game password but is its own
flow; LAN transport is out of scope by decision (Max, 2026-09-28).

**Trigger to revisit:** SaaS (needs TLS regardless), or untrusted people on the host's network.

**Progress log:**
- 2026-09-28 — entry created with the character-auth migration.

---

### Saved location arenas are reused as-is

**What we accepted:** an open-world fight saves its furnished arena against the scene location
(`campaigns/<cid>/arenas/<location>.json`, `storage.ts` `saveLocationArena`), and the next fight
there reopens it (`dungeon/runtime.ts` `openArena`) — skipping the floor-art and furnishing calls.
The new fight's `terrain` from the encounter call is ignored, so a location's arena never changes
once saved, and new enemies are dropped at their usual spots without checking props (props are
decorative and don't block, so it's only visual overlap). One file per location, never pruned.

**Why deferred:** cheap, and it's what was asked for — the same place looks the same. Refreshing or
blending in the new terrain is guesswork until a real campaign shows a stale arena.

**Trigger to revisit:** a location that changes in play (burned down, flooded) keeps its old arena,
or enemies noticeably spawn on top of furniture.

**Progress log:**
- 2026-09-29 — entry created.

---

### Vague coin amounts guess 3; currency buckets never make change

**What we accepted:** when the DM tags coins as an item ("a few silver coins"), `tag-processor.ts`
`coinPickup` reroutes it to currency, guessing 3 for "a few/some/several" since no number was given.
And each denomination is its own bucket (`shared` `removeCurrency` clamps at 0): paying 3 copper with
no copper takes nothing. The prompt now tells the DM to hand over a bigger coin and tag the change
(`prompts.ts` `CURRENCY_TAG_DOC`), but that's an instruction, not a guarantee.

**Why deferred:** both are backstops for the DM ignoring the prompt. Asking the model for an amount,
or auto-converting between denominations, is more machinery than one playtest justifies.

**Trigger to revisit:** players noticing coin totals that don't match the story, or a purchase that
cost nothing because they lacked the exact coin.

**Progress log:**
- 2026-09-29 — entry created after the Wrenmarch playtest (ale bought with no deduction; silver coins
  landed as an inventory item).

---

### Quest-chain room triggers are checked on every step

**What we accepted:** `dungeon/runtime.ts` `checkDungeonProximity` used to fire the `enter_room` quest
trigger only on a room's first visit, so a stage that opened after its room was already seen could
never resolve (Wrenmarch: Coal Chute seen at 21:10, "escape through the Coal Chute" opened at 21:27).
It now fires on every move inside a room, which reads the `quests/open` + `quests/resolved` folders
once per step (was one `quests.json`; since 2026-09-30 that's a list plus a small read per quest).

**Why deferred:** tracking each mover's previous room to fire only on the doorway crossing is more
state for a small file read.

**Trigger to revisit:** dungeon movement showing up slow in the perf log, or a store backend (S3/NoSQL)
where each read costs real latency.

**Progress log:**
- 2026-09-29 — entry created.
- 2026-09-30 — `runtime.ts` now keeps an in-memory last-room map (`lastRoom`) for room descriptions.
  The quest trigger still fires on every step on purpose: a stage that opens while the party is
  already standing in its room needs it.
- 2026-10-09 — mitigated. The linear quest chain is gone (dungeon threads, CLAUDE-README "Dungeon threads
  and the Director"). Entering a room is now a fact (`dungeon/facts.ts`), recorded once per room per player
  and checked in memory first — a repeat step reads nothing. Order no longer matters, since beats and
  milestones are met against every fact ever recorded. Only the first entry into a room reads the quest files.

### Room-entry "last room" map lives in memory

**What we accepted:** room text fires when a character moves into a different room, tracked by an
in-memory `lastRoom` map in `dungeon/runtime.ts`. A server restart forgets it, so the first step
afterwards counts as walking in. That only posts if the room still has untold details, which it
normally doesn't. The map also never drops entries for campaigns that are gone (one short string per
character).

**Why deferred:** persisting it means a field on every position write, just to cover a restart edge
that is almost always silent.

**Trigger to revisit:** players seeing a room described again right after a deploy or restart, or a
long-lived server with a visible memory creep from this map.

**Progress log:**
- 2026-09-30 — entry created.



---

### No forgot-password / reset flow, and no email sending

**What we accepted:** users can't reset a forgotten password. Only `POST /auth/change-password`
exists, which needs the current password. The API has no email sending at all. The client
settings still uses the shared config admin password (`routes/admin.ts` `getAdminPassword`, sent as
`x-admin-password`), not user accounts.

**Why deferred:** Max's call (2026-09-30) during scoping. Open questions blocked it:
- Google-only accounts have `users.password` NULL. Should forgot-password let them set one, which
  adds email login, or send nothing?
- The client has no user login. Replacing the admin password with user-account auth means
  migrating about 36 `requireAdmin` checks and about 25 `x-admin-password` client call sites,
  a separate piece of work.
- Desktop (Electron) must never ship SES credentials. Sending has to happen on a hosted API. Need
  to confirm the desktop build always reaches one for accounts.

Plan when picked up: an email provider interface picked by env var (`EMAIL_PROVIDER`), following
`packages/api/src/providers/index.ts`. Amazon SES for prod, and a console provider that logs the
link for dev/test. A hashed, single-use reset token that expires after about 30 minutes, in a new
`db/up/` migration. Web `/forgot-password` and `/reset-password` pages styled like
`pages/Login`. The same response for known and unknown emails, rate limiting, and revoking refresh
tokens after a reset.

**Trigger to revisit:** a real user locked out of their account, launching web signups to the
public, or starting the client move to user-account auth.

**Progress log:**
- 2026-09-30 — entry created after scoping. No code written.

---

### Travel events: Phase 1 only — quests stay one line, towns are skipped, tables are small

**What we accepted:**
- **Quests stay one line.** A travel event's hook becomes a single-stage quest tied to its site,
  and nothing builds it out. Phase 2, deferred: put the destination on the map first, then flesh
  the quest out in the background from the current context and the campaign's entities, and hand
  the site to the dungeon and quest-chain code when the party arrives.
- **Towns are skipped.** Anything inside a settlement (quests and places) is never an event
  anchor. That waits on city maps: regions, then towns, then boroughs, then hub spots.
- **Tables are small and fixed.** The actor and motive tables are short and only change by
  terrain and road; there's no weighting by region or genre.
- **Passive Perception is simplified.** It skips the 2024 ±5 for Advantage or Disadvantage.
- **The map can shift.** A new site is a terrain anchor, like any `[[RUMOR]]` place, so it can
  dry out the land around it or drop a nearby background lake.

**Why deferred:** Max's call (2026-09-30): get the framework running in play first.

**Trigger to revisit:**
- Accepted hooks feel thin.
- City maps land.
- Events start repeating.
- A lake visibly vanishes after an event.

**Progress log:**
- 2026-09-30 — entry created with Phase 1 of travel events.
- 2026-09-30 — the "City maps land" trigger is hit: town maps shipped (view only, towns laid out
  as tube-map hubs). Settlements are still skipped as event anchors — flagged to Max whether towns
  should now get their own events, rather than building it unasked.

- 2026-11-06: partly picked up. A quest the party takes is now planned in full (`api/src/quests/plan.ts`). Its leads and climax site go on the map hidden, and `[[DUNGEON_GEN]]` at that site carries the quest in as the dungeon's main thread (`quests/progress.ts` `linkedQuestFor`). A travel event's own one-line hook quest also gets planned when it's taken. Towns are still skipped, and the tables are unchanged.
---

### The map's place panel scans every NPC file to find who's there

**What we accepted:** `socketHandlers/worldMap.ts` `locationDetail` reads every NPC entity in the
campaign each time a player opens a place's panel, to find the met NPCs linked to it. NPCs aren't
on the map, so there's no index to ask.

**Why deferred:** found while scoping prompts for layered world generation (2026-09-30). It runs on a
click, not every DM turn, and local disk reads are fast. A world now starts with thousands of NPCs,
though.

**Trigger to revisit:** the panel feels slow to open, or storage moves to S3 (one request per file
makes the scan expensive). Fix: keep a met-NPC list per place, written when an NPC gets notes.

**Progress log:**
- 2026-09-30 — entry created.

---

### World generation pass 3 is ~160 model calls per campaign, 4 at a time

**What we accepted:** `worldGen.ts` stocks every settlement (100–260 of them) with its own model call,
plus a call per region for pass 2 and for sites — roughly 180–300 calls per new campaign, run 4 at a
time in the background. Output tokens ≈ 700k+ for a mid-size world. Assumed cost is roughly $10–20
per campaign on a frontier model — an estimate, not measured. A cheap `worldSeed` model cuts most of it.

**Why deferred:** Max's call (2026-09-30) — generate the whole world up front so the Playing VDM
always has real data; lazy per-town generation was the alternative.

**Trigger to revisit:** real campaigns show the passes costing too much, taking longer than character
creation, or hitting provider rate limits. Levers: raise/lower `CONCURRENCY`, stock only the starting
region eagerly and the rest when a group comes within N hexes.

**Progress log:**
- 2026-09-30 — entry created with layered world generation.
- 2026-09-30 — pass 2 now also makes one `worldLore` (deep-reasoning) call **per settlement** — design
  notes, secrets with their holders, logistics — so ~100–260 more calls on the expensive model. Split
  from per-region because one region's worth of that depth is ~12k output tokens, too much for one
  reliable reply. Lever if cost bites: run capitals/cities on `worldLore` and towns on a cheaper model.
- 2026-10-01 — every call now streams via `planningStream` (it had been switched to `complete()`, and
  the starting town's lore call hit fetch's 5-minute headers timeout four times in a row on kimi-k3 +
  gpt-5.4 during the Kingbreaker run, 20+ min of silent retries). Per-kind call sizes/durations are
  now measured into `storage/planning-stats.json` — the first real numbers to check the cost/time
  estimate above against.
- 2026-10-01 — pass 1 cut to three calls (world seed, starting town lore, stocking it); the region
  layout calls moved to a new background pass 1.5 with the regions frame and the map, and the starting
  region's lore moved to pass 2. Same total calls; the players' wait drops from roughly 25–30 min to ~10
  (hand-set estimates, unmeasured). The starting town is sealed until pass 1.5 is done.
- 2026-10-01 — every write is now also made into the game's saved adventure (generated alongside it),
  so the passes' storage writes double; the model calls don't.
- 2026-10-01 — first real cost point: the Kingbreaker run cost Max ~$1.30 for the old pass 1 alone
  (world frame, ~15 region layouts, starting region lore, and four timed-out attempts at the starting
  town's lore), all on kimi-k3 since no workflow ticks `worldSeed`. Scaling that per call gives roughly
  **$25–35 for a full mid-size world (~360 calls), ~$17 at 10 regions, ~$45 at 20** — above the $10–20
  guess. Most of it is ~155 settlement-lore and ~155 stocking calls. Biggest lever: put `worldSeed` on a
  cheap model.
- 2026-10-01 — token use is now logged per call (usage.ts); `pnpm --filter api usage <campaign>`
  gives a world's real cost by kind of call once `storage/model-prices.json` is filled in. Replace the
  estimate above with the first measured world.
- 2026-10-01 — pass 1 moved to the background too (the game shows red until it's playable), so
  nobody waits on any of it; total calls unchanged. A failed or crashed step is rerun from scratch,
  so a flaky provider now costs repeat calls on retry instead of a failed creation.

---

### Duplicate place names across towns get qualified slugs, but play-time writes match by name

**What we accepted:** two towns can each have "The Red Lion"; generation files the second as
`the-red-lion-<town>`. But a DM tag during play resolves a place by loose name (`resolveLocationSlug`),
so "The Red Lion" lands on whichever file matches first, not necessarily the one in the town the group
is in.

**Why deferred:** found building world gen (2026-09-30); rare within one region, and name resolution
by position needs the map in `resolveLocationSlug`.

**Trigger to revisit:** a scene's notes turn up on a same-named place in another town. Fix: prefer the
match on (or nearest to) the group's hex.

**Progress log:**
- 2026-09-30 — entry created.
- 2026-11-20 — town directions (`townDirections.ts`) also look NPCs up by home, but only read the profiles whose slug
  the asked-for name matches, so they don't scan the whole list each turn. The place panel still does.

---

### Town maps are resent whole on every map change, and never re-laid-out

**What we accepted:**
- Every `broadcastWorldMap` (every map travel, TRAVEL, LEAVE, SCENE_BUILD) re-reads each group's
  town file and sends the whole player town map (~10–40KB) to that group, even when only the pin moved.
- A town is laid out once and saved whole; generator improvements never reach towns already laid
  out, and a town that fills up grows new buildings one at a time wherever there's room (can look
  scattered after many additions).
- Placement heuristics are a keyword match on the place's `Kind` (temple, docks, barracks…); a
  place with no Kind (most SCENE_BUILD places) lands mid-town. Squares and markets are drawn as
  buildings, not open plazas.

**Why deferred:** Max's call (2026-09-30) — get town maps into play first; payloads are small and
consistency (never reshuffling a town) matters more than picking up generator tweaks.

**Trigger to revisit:**
- Town payloads show up in network profiling, or towns grow past ~100KB.
- A town visibly fills up and sprawls with late additions.
- A generator change is worth backporting (would need an explicit, opt-in relayout).

**Progress log:**
- 2026-09-30 — entry created with town maps.
- 2026-11-20 — town maps grew: `ways` (named streets/lanes, each path's points stored again) and a `way`/`no` on every
  building — a few KB more per town. Old saves are named once on load (an exception to "never re-laid-out" that only
  adds names and numbers; nothing moves).

---

### "World finished" is a browser toast only — no email

**What we accepted:** when a campaign's background world build finishes, `WorldReadyWatcher` toasts in
whichever browser is open (polling `/api/campaigns` every 15s). Close the tab and you only find out
from the tile's green dot next time.

**Why deferred:** 2026-10-01 — email needs a campaign owner (campaigns aren't linked to a user; creation
accepts the install's license or any JWT) and a mail provider (none in the codebase). A socket push was
also skipped: the home page has no socket, and a broadcast would tell every connected client about
every campaign on a hosted install.

**Trigger to revisit:** SaaS launch with accounts owning campaigns, or users missing finished builds.

**Progress log:**
- 2026-10-01 — entry created with the status dot and toast.

---

### Planning progress lives in memory; stats are a global guess per call kind

**What we accepted:** the progress hub (`planningProgress.ts`) keeps the calls in flight in memory, so
a restart drops them (the background passes resume and their calls reappear). Progress bars and time
left come from one global moving average per kind of call, across every model and campaign; kimi's
streamed thinking counts toward size, so bars can over- or under-shoot, and they cap at 99% until the
call really ends. The starting guesses are hand-set from the notes above until real calls replace them.
On a multi-instance deploy each instance has its own hub and its own stats writes.

**Why deferred:** 2026-10-01 — visual only; good enough to show a call is alive and roughly how long is left.

**Trigger to revisit:** bars routinely sit at 99% or jump to done from 20%, or a multi-instance deploy.
Fix: key stats by kind + model, or move the hub to a shared pub/sub.

**Progress log:**
- 2026-10-01 — entry created.

---

### A town map's sea side isn't matched to the hex map's water

**What we accepted:** a coastal or lakeside town's town map puts its water on a random side
(`layoutTown`'s `waterDir`), while the hex map places that town's sea by what leaves most room from its
neighbours — so the two can disagree. The starting town dodges it by always being inland.

**Why deferred:** found scoping the sealed start (2026-10-01); pre-existing for every coastal town, and
nobody has compared the two maps side by side yet.

**Trigger to revisit:** a player notices the harbour is on the wrong side. Fix: derive `waterDir` from
the hex map's water around the town's hex when the town map is laid out.

**Progress log:**
- 2026-10-01 — entry created.

---

### Gates-open announcement: one group only, and a region laid out after the map stays empty

**What we accepted:** when pass 1.5 opens a sealed starting town the party tried to leave, the DM
announces it once — to everyone if nobody is fighting or in a dungeon, else on the next open-world
narration, which only reaches that group; a split group still in a dungeon only sees it in the chat log.
Separately, a region whose layout call failed stands on the map with no towns, and can't be retried once
the map is built (a new town would reshape terrain the party may have seen).

**Why deferred:** 2026-10-01 — the party is almost always together in the starting town, and a layout
call failing twice (it retries once itself) is rare.

**Trigger to revisit:** a split party misses the announcement, or a real campaign ends up with an
empty region. Fix for the second: place late towns as terrain-neutral map entries on unrevealed land.

**Progress log:**
- 2026-10-01 — entry created.

---

### World-generation failures are retried by hand, in development only

**What we accepted:** failed world-generation steps are listed in `worldgen.json` and retried
automatically only on the next server start; the lobby's Failures tab and its Retry buttons exist only
with `NODE_ENV=development`. In production nothing tells anyone a step failed.

**Why deferred:** Max's call (2026-10-01) — a list to try again at a later date; a player-facing or
admin view can come once real failures show how often it happens.

**Trigger to revisit:** production campaigns with steps that keep failing after restarts, or a need to
retry without a restart.

**Progress log:**
- 2026-10-01 — entry created.

---

### Every generated campaign and dungeon crawl keeps a second full copy, with no cap or cleanup

**What we accepted:** each new campaign or dungeon crawl writes its saved adventure alongside it
(storage/mirror.ts), so every generated world is stored twice — the game and a fresh template — and
deleting the game keeps the template. Nothing caps or prunes saved adventures; a big world is many MB of
entity, quest and map files, plus a dungeon crawl's images.

**Why deferred:** Max's call (2026-10-01) — a fresh copy of every generated adventure is the point;
deal with the space once it matters.

**Trigger to revisit:** storage use on a deploy grows noticeably from saved adventures, or users pile
up templates they never replay. Levers: a per-user cap, pruning templates never played, or not saving
when the generator opts out.

**Progress log:**
- 2026-10-01 — entry created.

---

### Generation rollback only deletes files a step created, not edits it made to existing files

**What we accepted:** `storage/genSteps.ts` journals each file a generation step *creates* and deletes
those when the step fails or a crash cuts it off. Edits the step made to files that already existed
stay: the map (`updateWorldMap` places), world.json, a region's or settlement's profile, an existing
entity's `quests.json`. Most are harmless because the rerun writes them again; the two that weren't
are handled — orphaned map places inside a settlement are pruned after a rollback
(`pruneOrphanPlaces`), and `worldLore` replaces its world.md sections instead of appending. Each
created file also costs one extra journal write (the step's whole list so far).

**Why deferred:** Max's design (2026-10-01) — keep a manifest of what each step wrote and delete what
shouldn't be there. Snapshotting every touched file for a full undo is far more storage traffic for a
crash window of milliseconds between a step's last write and its outcome being saved.

**Trigger to revisit:** a rerun after a crash leaves visible junk (a duplicate map place, a quest hooked
on an entity with no quest file, a doubled section), or S3 PUT costs from the journal show up in the
bill. Fix: snapshot existing files on first write inside a step (same hook as the journal) and
restore them on rollback.

**Progress log:**
- 2026-10-01 — entry created with background pass 1 / crawl generation.

---

### Missive boards: addresses next door, coin-only payouts, interest must be tagged

**What we accepted:**
- A new missive address moves into the empty town-map building nearest the party (the same
  `claimBuilding` rule as any place added in play) — so it's usually close to the board.
- Only coin rewards are paid automatically on `QUEST_RESOLVE`; item/favour rewards are text the DM
  must hand over with the usual item tags.
- The whole flow depends on the DM emitting `MISSIVE` and `MISSIVE_TAKE`. A read with no `MISSIVE`
  tags leaves nothing to take; a take that's never tagged leaves no quest (same class of miss as
  "Quest engagement doesn't reliably fire QUEST_ADD" in CLAUDE-README).
- Older towns get a board placed by a Kind heuristic, not by generation.

**Why deferred:** first pass at the quest-from-nothing template (Max, 2026-10-01) — prove the loop before
spreading it.

**Trigger to revisit:** players notice the address is always round the corner; a resolved missive's
non-coin reward never arrives; or play logs show interest without a `MISSIVE_TAKE` (then add a repair
pass like `repairMissedPickup`).

**Progress log:**
- 2026-10-01 — entry created with the missive board.

---

### NPC `interactions.md` grows with every conversation

**What we accepted:** each tagged conversation appends a few lines to the NPC's `interactions.md`, and the
whole file joins into the narration prompt every turn the NPC is in the scene (in-scene entity content isn't
truncated). A chatty recurring NPC accumulates this over a long campaign. Also: `NPC_MET` is the DM's call, so
a conversation it never tags isn't logged live (session triage only strengthens notes, it doesn't backfill
`interactions.md`).

**Why deferred:** a few lines per talk is small today; compaction needs real play data to tune.

**Trigger to revisit:** any NPC's `interactions.md` passes ~5KB, or play logs show talks with no `NPC_MET`
(then have triage append missing entries, or add a repair pass like `repairMissedPickup`).

**Progress log:**
- 2026-10-01 — entry created with NPC memory.


---

### A given item is rebuilt, not moved

**What we accepted:** giving an item is two tags — `ITEM_REMOVE` off the giver and a `PICKED_UP_*` for the
receiver (CLAUDE-README "Items changing hands"). The pickup builds a fresh item from its name with the
`tagEffectProcessing` model call, the same as any pickup, so the receiver doesn't get the giver's exact object.
Potions come out the same (their tiers are fixed); a weapon or a described trinket can come out with different
damage, properties or description. NPC inventories are names and counts only. A pickup aimed at an NPC still
pays for that structuring call even though only the name is kept.

**Why:** Max's call (2026-10-08) — one remove tag pairing with the existing pickup tags, rather than a separate
give tag that moves the object. Keeps the tag set small.

**Trigger to revisit:** a player noticing a handed-over weapon or magic item changed, or items with real
mechanics (charges, attunement) being passed around. The fix is to have the receiver's pickup copy the
giver's removed item when both are in the same reply.

**Progress log:**
- 2026-10-08 — entry created with ITEM_REMOVE.
- 2026-10-08 — with the two-pass DM on (CLAUDE-README "Two-pass DM"), a give the classifier catches moves the giver's
  own item object (`actions.ts`); only the DM's own `ITEM_REMOVE` + `PICKED_UP_*` pairs still rebuild it.
- 2026-11-07 — mitigated further: player trades (CLAUDE-README "Player trades") move the exact object, player to player
  and to/from recruited NPC allies. NPC inventories now keep whole items (`entities/npc/<slug>/inventory.json`,
  `npcInventory.ts`), so a pickup aimed at an NPC keeps what the structuring call built instead of just its name.

---

### D&D rules live in the same codebase as the generic game systems

**What we accepted:** everything that makes this D&D (conditions, spell hooks, slot tables, 2024
class data, action economy) sits alongside systems that aren't D&D-specific (turn-order hooks, state
with durations, forced movement, area occupancy, hex crawl, quests). No engine boundary yet.

**Why deferred:** Max's call (2026-10-02) — one game system today. The plan is an `engines/` folder
that ships with each game system: generic systems (hex crawl, quests, turn hooks) carry across, while
D&D rules load only when a campaign uses D&D. Splitting now would be speculative.

**What to do meanwhile:** build every new game system modular — a small explicit interface, data-driven
specs (`EffectSpec`/`HookSpec` style), no `if (spell.name === ...)`, and "the mechanism" (hooks, timed
state, forced movement) kept apart from "the D&D rule" (what Incapacitated means, 2024 scaling data).
Other modules go through the public interface, never internals.

**Trigger to revisit:** a second game system is started, or a campaign needs to run without D&D rules.

**Progress log:**
- 2026-10-02 — entry created while scoping the cantrip engine audit.

---

### Enemy tactics: shortcuts taken when enemies moved onto the Manoeuvre system

**What we accepted (2026-10-02):** enemies now run `runTurn` with role-template Manoeuvre trees
(`combat/ai/roleTemplates.json`, `combat/tactics/creatureKit.ts`), replacing the plan generator/selector.
- INT-bounded plan choice (`selectPlan`: dumb creatures can't find high-scoring plays) was dropped — the
  loop executes everything eligible, so the cap no longer has a meaningful place.
- "Keep 35ft" is a gate (`inRange 35 → move away`) that retreats a full move, not to exactly 35ft.
- Movement/attack scoring for creatures are flat guesses (`creatureKit.ts` constants), tuned on nothing.
- Role templates are read from `roleTemplates.json` at runtime; `tsc` doesn't copy it into `dist/`.
- Not yet played in a live fight — only typechecked, plus `roleTemplates.selfcheck.ts`.

**Trigger to revisit:** first playtest of an Artillery/Brute encounter, or a built (non-tsx) deploy.

**Progress log:**
- 2026-10-02 — entry created.


---

### Divine Smite (and any bundled smite) spends no spell slot

**What we accepted:** a spell bundled into a weapon swing (`combat:attack` with `bonusSpell`) resolves at its own level and never calls
`trySpendSpellCast`, so Divine Smite costs the Bonus Action but no slot. Booming Blade and Green-Flame Blade are cantrips, so they're
unaffected. It was already a `ponytail` note in the code; written down here so it isn't lost.

**Why deferred:** found while unifying the bundled-spell path (2026-10-02). Charging the slot needs an upcast picker on that path (the
client sends no `slotLevel`) and would change live Paladin play, so it wasn't slipped into the cantrip work.

**Trigger to revisit:** the next Paladin pass, or the first complaint that smites are free.

**Progress log:**
- 2026-10-02 — entry created.
- 2026-10-02 — resolved in the level-1 evocation audit: the client sends `bonusSpellSlotLevel` (the upcast picker's pick) and `resolvePlayerAttack` spends that slot on the hit, rolls the smite's dice twice on a crit, and refuses a ranged swing (`requiresMeleeHit`). Kept as a record.

- 2026-10-03 — the queued smites (Thunderous, Wrathful, Ensnaring Strike, Hail of Thorns) still took their slot when armed, so a miss or a ranged swing wasted it, unlike the bundled Divine and Searing Smite. 2024 smites are cast "immediately after hitting", so all of them now spend the slot on the hit (`armsOnNextHit`, `spellCastBlocker`, `PendingWeaponBonus.chargeOnHit`); arming only checks the slot is there. Rule text from community wikis (dnd2024.wikidot), not the book.
---

### Cover and object targeting are first versions

**What we accepted:** (1) the AI's target scoring (`combat/tactics/scorer.ts`) doesn't consider cover, so a creature may pick a target
that's hard to hit; (2) cover isn't applied to bundled-smite saves, splash AoE saves or trap saves; (3) ~~cover has no client preview~~ (the hover hit-chance % uses `coverOnMap`, `Canvas.tsx`);
(4) objects are targetable by spell attacks only (no weapon attacks, no saves), material is guessed from the prop's name and size from
its footprint, and burning props only tick inside a fight; (5) a burning prop doesn't spread fire or shed light.

**Why deferred:** Max's call (2026-10-02) to build cover and Burning inline with the cantrip audit; these are the corners left for later.

**Trigger to revisit:** AI that keeps shooting at covered targets, a spell or weapon that needs to hit props, or fire spreading becoming
a design want.

**Progress log:**
- 2026-10-02 — entry created.
- 2026-10-02 — props now carry a cover tier (`PropCover`: none/half/threeQuarters/total, replacing `coverHeight`; old values still read via `recordedCover`). Three-Quarters and Total props block movement; Total blocks sight and attacks (`closedDoorCells`). The LLM authors the tier at generation.

---

### Opportunity Attacks and Fog Cloud obscurement

**What we accepted:** `checkOpportunityAttacks` requires the reactor to have line of sight to the mover (shut doors, Total-cover props block it), not be down or Incapacitated, not be Blinded, and be able to see the mover (an Invisible mover provokes nothing unless outlined or sensed; added 2026-10-03, second pass). Fog Cloud obscurement isn't checked.

**Why deferred:** obscurement needs the same per-creature "can see" read that Invisible now has; reach is 5ft so it rarely matters.

**Trigger to revisit:** a fight where standing in Fog Cloud should stop an Opportunity Attack.

**Progress log:**
- 2026-10-02 — entry created.

---

### Frostbite's disadvantage is spent by any attack roll its target makes

**What we accepted:** the hook behind "disadvantage on the next weapon attack roll" is consumed on the target's next `beforeAttackRoll`,
including a spell attack, although it only applies to weapon attacks.

**Why deferred:** `AttackContext` doesn't say whether a roll is a weapon or spell attack, and enemy casters barely exist yet.

**Trigger to revisit:** enemy casters making spell attack rolls.

**Progress log:**
- 2026-10-02 — entry created.
- 2026-10-02 — resolved: `AttackContext.attackKind` now says weapon vs spell, and Frostbite's hook (`weaponAttacksOnly`) is neither used nor spent by a spell attack roll. Kept as a record.

---

### Level-1 evocation: narrative remnants

**What we accepted:** five clauses stay narrative (each is also the spell's `todo`): Caustic Brew's "use an action to scrape or wash the acid off"
(the acid is a hook with no condition, so there's nothing for a player or the AI to act on); Faerie Fire outlining *objects* and its "if the attacker can see it" clause (its "can't
benefit from the Invisible condition" half is done: `outlines`, see "Invisible: drawn and enforced, a few edges left"; a Blinded attacker still gets the outline's Advantage); Earth Tremor's loose-earth difficult terrain (the map has no ground type); Frost Fingers freezing
liquids (no liquid objects); Thunderwave pushing unsecured objects (props carry no secured flag).

**Why deferred:** each needs a map/sight model that doesn't exist yet and the spell's combat effect is complete without it.

**Trigger to revisit:** an Invisibility/Blindness pass (sight + Invisible), a prop model with `secured`/ground types, or enemy casters using Caustic Brew on the party.

**Progress log:**
- 2026-10-02 — entry created.

---

### Level-1 abjuration: narrative remnants

**What we accepted:** Protection from Evil and Good's "can't gain Charmed or Frightened from them / can't be possessed, and Advantage on a new save if already affected" (applying a condition carries no source creature, so the engine can't tell a Fiend's charm from a trap's; the disadvantage on their attacks works); Ceremony's rites (Coming of Age's and Dedication's d4, Wedding's +2 AC, Funeral Rite); Alarm's "designate creatures that won't set it off" (the caster's whole side is exempt) and its audible/mental choice; Snare's "someone else who can reach it can use an action" (only the creature's own Arcana attempt exists); Sanctuary's attacker re-targeting (a failed save just loses the attack, already in `CLAUDE-README.md`).

**Why deferred:** each needs a "source of this condition" on `applyCondition`, a rite/ritual model, or a per-creature picker that doesn't exist yet.

**Trigger to revisit:** enemy casters or monster abilities that charm/frighten the party (PfE), a ritual pass (Ceremony), or a per-creature target picker.

**Progress log:**
- 2026-10-02 — entry created.

---

### Level-1 enchantment: narrative remnants and gaps

**What we accepted:** (1) **Shaking a sleeper awake** (Sleep: an action, within 5 ft) works on the server (`combat:condition:wake`) but has no button, and no creature ever does it for another — an enemy that falls asleep wakes only to damage or the end of the spell. (2) **Creature "immunity to Exhaustion"**: creatures carry no condition-immunity list, so Sleep's auto-success is read as Undead and Constructs by type; elves are matched by species, or by the word "Elf" in a creature's name since generated creatures have no species. (3) **Command's Drop** empties a player's hands but a creature has no held-item list, so for a creature it only ends the turn; Approach/Flee/Dissonant Whispers walk the grid without costing difficult terrain, and "the safest route" is read as a walk that provokes no Opportunity Attacks. (4) **Charm Person's "Friendly"** and the target learning it was charmed when the hour runs out are narrative (an early end by damage does tell them). (5) **Silvery Barbs** is offered only for an enemy's successful attack roll or saving throw against your spell, never for an ability check (nothing in a fight rolls one for an enemy) and never to an AI-run caster. (6) **An AI-run caster never casts a non-damaging spell** — the scorer values damage only, so Bless, Bane, Heroism, Command, Hex and friends are never chosen by it, and an AI Hex picks no ability. (7) **The server trusts the client's list of creatures in an area** (Sleep's sphere) — the same trust model as movement.

**Why deferred:** (1) needs a token context menu and an enemy tactic for waking allies; (2) needs a condition-immunity list and a generated species on the creature stat block; (3) needs a held-item model for creatures and a terrain-cost-aware path search; (4) needs a "source of this condition" and a notice on expiry; (5)/(6) need an AI reaction decision and a value for buffs and debuffs; (7) is already the documented trust model for a desktop game among friends.

**Trigger to revisit:** a playtest where an enemy sleeper should be woken by its allies, monster stat blocks gaining condition immunities or a species, an AI party healer/buffer that should be casting Bless, or untrusted players (SaaS).

**Progress log:**
- 2026-10-03 — entry created with the enchantment audit.

---

### Level-1 conjuration: narrative remnants and gaps

**What we accepted:** (1) **Find Familiar**: the hour-long casting is spent as one Action in a fight (no "can't cast in combat"); the telepathic link, seeing through its eyes, delivering touch spells, and dismissing/recalling it with a Magic action are not modelled — you drag its token and that is the whole link; its animal statistics are the SRD/Monster Manual ones from memory, speeds folded into one number, and any other CR 0 Beast is a generic 1 HP spirit. Spell-summoned allies only show on the map during a fight (the client draws companions from turn-order broadcasts). (2) **Tenser's Floating Disk**: no 500 lb limit (nothing can be put on it), it snaps beside you rather than staying put until you are 20 ft off, and the 10 ft elevation limit is not checked. (3) **Unseen Servant**: tasks (fetching, lighting fires) are narrative; "Invisible" is only a label — no rule reads it (attackers get no Disadvantage, enemies can still target it); a move's length is the straight-line distance, not the walked path; there is no "Command" button, the drag is the command. (4) **Fog Cloud**: strong wind (Gust of Wind) does not disperse it, ground effects (fog, vines, grease) do not outlast the fight they were cast in, and cast outside a fight it only announces itself. (5) **Entangle/Ensnaring Strike**: a creature within reach freeing a Restrained one works on the server (`combat:condition:free`) but has no button; an AI creature only escapes when nobody is within its reach to hit. (6) **Goodberry** berries can't be handed to another creature (no item-transfer path), only eaten by the caster. (7) **The DM's `[[CAST_SPELL]]` tag** and the journal's exploration cast spend the slot and announce — Goodberry's berries, a familiar or a disk appear only from the sheet or hotbar cast; the structured journal event has no emitter in the client. (8) **Hail of Thorns** is never cast by an AI party member (it can't know whether it holds a Ranged weapon). (9) **Hail of Thorns/Ensnaring Strike** are armed by a cast and spent by the next weapon hit that turn (like Thunderous Smite), not cast as a Bonus Action *after* the hit.

**Why deferred:** (1)/(2)/(3) need a vision-through-companion model, a cargo model, an Invisible rule and a command UI; (4) needs round-less (world-clock) hazard cells and a wind spell; (5) needs a token context menu; (6) needs item gifting; (7) needs the exploration cast to share the combat handler's effect code; (8) needs the AI to read its own loadout.

**Trigger to revisit:** a playtest where a familiar's scouting, a floating disk's cargo or an invisible servant matters, the Invisibility spell (it needs the Invisible rule), Gust of Wind, or players casting these from the journal.

**Progress log:**
- 2026-10-03 — entry created with the conjuration audit. Found and fixed: Entangle's terrain never ended with the spell and nothing freed or tested a restrained monster; Grease never saved on entry; Fog Cloud covered a 5x5 square for a 20 ft radius, never grew with the slot and never hindered a creature's attacks; Ensnaring Strike put its vines on the caster; Hail of Thorns fired on any weapon hit; Goodberry/Tenser's were no-ops cast in a fight; the Floating Disk never followed a player (keyed by character id, `token:move` uses the name); summons never expired or ended at 0 HP.

---

### Level-1 transmutation: narrative remnants and gaps

**What we accepted:** (1) **Ritual casting** (added 2026-10-03): `/ritual <spell>` in chat, out of a fight, spends no slot and takes the casting time plus 10 minutes of world time; in a fight the spell costs a slot as before; the sheet has a **Cast as Ritual** button too (2026-10-03, second pass). Only a Bard, Cleric, Druid or Wizard can (assumed from the 2024 class tables, not checked online), the spell must be one they know, and it must work without a target or point (yourself, a conjured thing, the spot you stand on: Alarm goes down where you stand) or be a rite the table narrates (Ceremony works now, `journalOnly`). Every level-1 ritual is covered; a higher-level ritual that has to be aimed at creatures (Water Breathing, Animal Messenger) is still refused from chat and has no sheet route. Warlock (Pact of the Tome), the Ritual Caster feat and a ritual book are not modelled. (2) **Spell range** is now checked by the server for every player cast and spell attack (`runtime/range.ts`, 2026-10-03 second pass); not checked: the GM's CAST_SPELL tag and AI party casts (they plan their own range), line of sight, and "Sight" ranges. (3) **Jump** is a HUD button (spend 10 ft, gain 30 ft); its once-per-turn rule is now the server's (`combat:unlock:use`), but the movement pool is client-owned, so a modified client can still add feet; there is no gap or height for a leap to cross. (4) **Catapult**: props record no weight, so any lone 1x1 prop counts as "1 to 5 pounds" and the +5 lb per slot level is unused; the flight is a straight 5 ft-cell line (no arcs, no ground-level cover check on creatures in the way beyond Total cover skipping a creature); the object is picked by clicking it and then the creature to throw it at, not a free direction. (5) **Magnify Gravity's** Strength check to pick up or move loose objects is narrative (there is no object-interaction system). (6) **Create or Destroy Water**: filling or emptying a container, and rain wetting the ground or dousing a magical fire, are narrative; out of combat the cast announces and spends the slot only (modes act on the map in a fight). (7) **Purify Food and Drink** is purely narrative: items carry no spoilage or poison state. (8) **Feather Fall**: a fall is instant in this engine (nothing falls 500 ft per round), so the 60 ft per round descent is flavour; each faller is a separate offer, so "up to five falling creatures" at once costs a slot per creature when several drop together; the offer goes to players on the faller's own side only. (9) **Zephyr Strike**: the Advantage, the +1d8 and the +30 ft are spent by the first eligible weapon attack on your turn (you cannot hold them back, or choose to use them on a later attack). (10) **Expeditious Retreat**'s extra Dash button is client-owned and sized from the client's idea of your Speed.

**Why deferred:** (1) the other ritual sources and an aimed ritual need a ritual book model and a target picker; (2) the GM tag and the AI party route through their own range logic; (3) needs a server-owned movement model; (4)/(5) need item weight on props and an object-interaction system; (6)/(7) need terrain-wetness and item-state models; (8) needs a falling model (turns of descent); (9)/(10) need a "use it now?" prompt.

**Trigger to revisit:** a ritual-heavy exploration playtest, a GM-tagged or AI cast landing out of range, a chasm or pit in a dungeon, or items given a weight/spoilage field.

**Progress log:**
- 2026-10-03 — entry created with the transmutation audit. Found and fixed: Divine Favor's die landed on spell damage; Zephyr Strike's Advantage was spent by (and applied to) spell attacks and Opportunity Attacks, its damage survived a miss, and its "no Opportunity Attacks" was missing; Expeditious Retreat never gave the Dash on the cast and every Dash ignored speed bonuses (Longstrider); Longstrider had no target cap (a client could buff everyone), no upcast and did nothing out of a fight; Feather Fall could be cast by hand for nothing and was never offered when you fell; Magnify Gravity's slow ran two rounds, not until the end of the target's next turn; Create or Destroy Water did nothing; Catapult hit a creature directly with no object, flight or object damage; Jump could be used any number of times a turn.

---

### Invisible: drawn and enforced, a few edges left

**What we accepted:** the Invisible condition hides the token on every other client and changes the rules (2026-10-03, second pass, `runtime/invisibility.ts`):
- **Drawn:** an invisible creature or party member is not drawn, not in the turn tracker, not clickable as a single target and has no nameplate or targeting highlight for the other players. Your own token is half faded with an eye icon and your own tracker card stays. An area spell still catches it (no sight is needed to hit a creature in a cube) and the area click still carries its id; it just is not highlighted. Seen in a headless browser.
- **Dice:** attacks against an unseen creature have Disadvantage, its own attacks Advantage, both cancel, and it rolls Initiative with Advantage.
- **Who sees it:** nobody, except an outlined creature (Faerie Fire's `outlines`) or a creature whose stat block lists `senses` with Blindsight or Truesight reaching it. A Blinded viewer sees nothing.
- **Targeting:** a spell whose text says "you can see" (Hex, Charm Person, Magic Missile…) is refused on a creature the caster can't see, before anything is spent; area spells and Touch spells that don't say it are not. The AI does not pick an unseen target or aim an area spell at one. An Invisible mover provokes no Opportunity Attack and a Blinded reactor makes none.

Still not modelled: (1) **player characters have no see-Invisible sense** (only creatures carry `senses`), and nothing grants one by spell yet (See Invisibility is level 2); (2) the **"you can see" gate reads the spell text** (`spellNeedsSight`), so a spell that needs sight without saying so, or says it about something else, is misjudged; (3) a **weapon attack on an unseen creature** is not blocked, only given Disadvantage (the UI can't click it, but a modified client can); (4) the **GM CAST_SPELL tag and the AI party's own casts** don't read the sight gate; (5) a **Blinded viewer** only matters here for outlined or sensed creatures, because Blinded's own Disadvantage/Advantage rules already cover the rest; (6) players' Invisible and Blinded are tracked in memory (applied/cleared in `statusEffects.ts`, seeded when a client joins or a player enters a fight), so a condition written straight to a sheet by anything other than `applyCondition`/`clearCondition` is not seen.

**Why deferred:** (1) needs senses on characters (species, features, items) and a See Invisibility hook; (2) needs a structured "requires sight" field on each spell; (3)/(4) need those paths to share the cast handler's gates; (6) needs a synchronous conditions cache for characters.

**Trigger to revisit:** the level 2 pass (Invisibility, See Invisibility, Darkness), a monster that turns invisible, or a table that casts through the GM tag at an invisible creature.

**Progress log:**
- 2026-10-03 — drawing built (hide, fade, icon). Second pass the same day: the attack/Initiative rules and Faerie Fire's `outlines`. Third pass: no highlight or click on an unseen token, tracker hides it, "you can see" spell gate, AI targeting, Opportunity Attacks, creature senses.

---

### Spell sight gate reads spell text, not a per-spell field

**What we accepted:** `spellNeedsSight` (shared) decides whether a spell needs a creature the caster can see by matching "you can see" in the spell's text. A spell that needs sight without saying so, or says it about something else, is misjudged (an unseen target let through, or a seen one refused). It is one regex over the whole catalogue instead of a reviewed rule per spell.

**Why deferred:** the proper fix is a `requiresSight` field on each spell override (set where the rules text makes the caster see its target), the text regex deleted in the same pass, and the level-1 verdicts reviewed by hand. Estimated at 60-90k tokens for the 81 level-1 spells (up to about 120k if many verdicts disagree with the text) and 250-350k for the whole catalogue; deferred on 2026-10-03 because the weekly token budget was nearly spent.

**Trigger to revisit:** the level 2 pass (add the field to each spell as it is audited, so the cost is spread), or a report of an unseen target wrongly accepted or refused by a spell.

**Progress log:**
- 2026-10-03 — entry created after the Invisible second/third pass.

---

### The text interface: what the DM decides and what the server enforces

**What we accepted:** the game has two ways to act, and only one is gated by the server.
- **Structured (combat UI):** attacks, spell casts, movement, Study, Jump, rituals from the sheet and the AI party's turns go through socket handlers (`combat:attack`, `combat:spell:cast`, `combat:spell:attack`, `token:move`, ...). The server enforces range (`runtime/range.ts`), sight (`runtime/invisibility.ts`), resources, conditions, Disadvantage and the rest of the rules there.
- **Text (the adventure log):** a player types what they do ("I swing my sword around me at the creature", "I cast Thunderwave at the door"). In combat that goes to the DM as narration, not to the cast or attack handlers; outside combat the DM may emit `[[CAST_SPELL:Player:Spell]]`, which only spends the slot (the tag has no target, so no range or sight check applies), and `/ritual <spell>` is the one typed command the server parses itself. Whether an unseen creature is hit, whether a typed attack rolls with Disadvantage, whether a typed cast is in range: all the DM's call.

So a rule is only as strong as the path it lives on. A modified client, or a player who types instead of clicking, is adjudicated by the DM.

**Why deferred:** parsing free text into structured actions (which spell, which target, which attack) is the DM's job by design (`docs/VDM-ROLES.md`); gating it server-side would need an intent parser we have deliberately not built.

**Trigger to revisit:** a table that wants typed attacks or casts to roll through the real handlers (a text-to-action parser), or a playtest where a typed action visibly breaks a rule the UI enforces.

**Progress log:**
- 2026-10-03 — entry created: established that the combat UI and the AI party are server-gated, the typed log is DM-adjudicated, and the CAST_SPELL tag only spends a slot. Related gaps recorded under "Invisible: drawn and enforced, a few edges left" (weapon attack on an unseen creature, the tag, the AI party's own casts).
- 2026-10-19 — **trigger hit** (Castle Black 19-10-26-10-20): a typed False Life spent Magic Initiate and gave no temp HP, and a second was refused for no free hand after the DM had narrated it. The two-pass classifier (built since) is the intent parser this was waiting on: it now has a `cast` command, run through `resolveSpellCast` before the narration — an `explorationCastable` spell resolves through the sheet's own path (effect + cost), anything else still only pays, and a refusal goes to the narrator as a Game result. CAST_SPELL routes the same way. Still open: typed attacks, typed casts in combat, a typed cast's target beyond "self or a party member", range/sight on typed casts.

---

### Level-1 divination: gaps

**What we accepted:** (1) **The "you sense" spells are one reading at the cast**, not a running sense: Detect Evil and Good, Detect Magic and Detect Poison and Disease tell the caster what was within 30 ft (and not behind a wall or shut door) the moment they were cast, and are not refreshed as anyone moves; their text lands in the caster's chat, which the whole party's chat shows (there is no private message channel). (2) **Magic items, objects, poisons in food and diseases carry no data**, so Detect Magic senses only creatures with a spell on them (and shows the school at once rather than after a Magic action), Detect Poison and Disease only creatures with a Poison attack, and Identify's item half is narrative; Hallow is not modelled. (3) **Identify** cast through the sheet reads *you* (its one-click narrative cast); reading another creature works for a targeted cast (GM, AI) but the sheet cannot aim it, and an item cannot be targeted at all. (4) **Beast Bond**'s "friendly to you or charmed by you" and its telepathy are narrative, and the Intelligence limit is not checked out of a fight (placed creatures are not participants). (5) **Hunter's Mark**'s Advantage on Wisdom (Perception or Survival) checks to find the creature is narrative. (6) **Gift of Alacrity**'s die is rolled when a fight starts for a player or a party ally; a creature that joins an already-running fight rolls it too, but a monster never has it. (7) Comprehend Languages and Speak with Animals are narrative; every ritual in this school is cast with a slot (see "Level-1 transmutation").

**Why deferred:** (1)/(2) need a live sense layer and magic data on items; (3) a spell target that can be an item; (4) item/creature disposition data; (5) a "find it" check flow; (6) enemy-side buffs are not a feature.

**Trigger to revisit:** a dungeon with hidden magic items or undead the party should sense as they walk, items given magic/value data, or a targeted-Identify request.

**Progress log:**
- 2026-10-03 — entry created with the divination audit. Found and fixed: Gift of Alacrity did nothing (the initiative die was unimplemented); Beast Bond's Advantage was unimplemented and it accepted any creature; the three "detect" spells and Identify only announced themselves; Hunter's Mark lasted an hour whatever the slot (3rd-4th level: 8 hours; 5th+: 24) and had no checks of its own.

---

### Level-1 necromancy: gaps

**What we accepted:** (1) **Frightened's Disadvantage** applies to attack rolls and ability checks (skill checks and escapes rolled through `rollSkillCheck`); saving throws and any check made by a route that skips `hookCheckModeSources` are untouched, and the rule is only as good as the cast's source: a Frightened with no spell behind it (a GM-applied one, a feature) has no source, so it changes nothing. (2) **"Can't willingly move closer"** is checked on every step of the *shortest* route from the start to the drop cell (2026-10-03 second pass), not the route the player actually dragged (the client sends only the drop cell). (3) **Touch range** (Inflict Wounds) and 60 ft range (Cause Fear, Ray of Sickness) are now checked by the server (see "Level-1 transmutation"). (4) **Wrathful Smite** is cast on the swing like the other smites (arms the next melee weapon hit) rather than as a Bonus Action after the hit. (5) **False Life** cast out of a fight sets the sheet's temporary HP with no duration (they last until spent or a long rest, as the rules read).

**Why deferred:** (1) needs a source for conditions not made by hooks; (2) needs the walked path from the client; (3) done; (4) needs a "you just hit" cast prompt.

**Trigger to revisit:** a GM-applied or class-feature Frightened, a monster that frightens (the AI cast route), or a playtest where someone drags around a wall to get nearer the source of their fear.

**Progress log:**
- 2026-10-03 — entry created with the necromancy audit. Found and fixed: Frightened was a label with no effect (Cause Fear and Wrathful Smite did nothing to rolls or movement); Cause Fear had no upcast targets; Ray of Sickness' Poisoned ran two rounds, not until the end of the caster's next turn; Wrathful Smite fired on a ranged weapon hit; False Life did nothing outside a fight.

---

### Level-1 illusion: gaps

**What we accepted:** (1) **Studying a disguised creature**: the dock has a Study button (2026-10-03 second pass: click it, then a creature or party token within 60 ft; the server spends the Action and tells the investigator in chat). The 60 ft cap is the client's (the server checks no range) and the client still never shows the `combat:illusion:investigate:result` event; the outcome is only in chat. (2) **Silent Image** is a labelled marker: it does not hide what stands behind it, block sight or draw attacks, and nothing reacts to it; the server does not check that the cast point is within 60 ft. (3) **Disguise Self** changes no token or portrait; it is a tag with a DC. (4) **Distort Value** has nothing to distort (items carry no market value); **Illusory Script** has no text object to hide, and it is a ritual (see "Level-1 transmutation"). Both spend the slot and the ink and announce. (5) **Silent Image outside a fight** is not castable (no `explorationCastable`): the placement is dungeon-entity based and the cast path out of combat does not place one. (6) The 1-minute casting time of Distort Value and Illusory Script costs one Action mid-fight, as every longer casting time does.

**Why deferred:** (1) needs a result toast and a server-side range for Study; (2) needs an illusion layer in line-of-sight and cover; (3) needs an appearance model; (4) needs item value and a readable-text object; (5) needs an exploration branch that places entities.

**Trigger to revisit:** a playtest where someone wants to Study an NPC, an illusion that is meant to hide a door or a corridor, or items given a value.

**Progress log:**
- 2026-10-03 — entry created with the illusion audit. Found and fixed: Blinded was a label with no effect (Color Spray did nothing to attack rolls) and ran two rounds rather than until the end of the caster's next turn; Silent Image was a 1x1 marker that never ended with concentration, could not be moved, and could be Studied by its own caster; Disguise Self cast in a fight registered no tag at all (the self-cast branch never passed the save DC); studying a creature cost no Action.
- 2026-10-29 — a readable-text object now exists (`Item.document`, `ItemDocument` in shared/types/items.ts; read from the inventory's Files section, `client/src/documents/`). Illusory Script still hides nothing: wiring it means letting the cast pick a held document and gating its text by reader. Item value is still missing for Distort Value.

---

### AI-controlled party members can't cast traps, illusions, smites or reactions

*(2026-10-03: they also never choose a non-damaging spell — see the level-1 enchantment entry above.)*

**What we accepted:** an AI-controlled party member's "Cast a spell" directive works for an attack roll, one target, itself, or an area template aimed at its target (`aiCastRoute`, `areaPlacement`; area spells hit everyone inside, friend or foe, same as a human's click, and the scorer only picks one that nets damage on the other side). Traps (Snare, Alarm), illusions, mode-pick spells, bundled smites (Divine/Searing Smite) and reactions (Shield, Hellish Rebuke) are hidden from the AI tab and skipped if a saved tactic names them. (Before 2026-10-02 every AI cast was an attack roll: a save spell did full damage on a hit with no save, and nothing else worked.)

**Why deferred:** a trap/illusion needs a cell to place and a reason; a smite needs the swing it rides; a reaction needs its trigger and a decision window. Area placement searches every legal template position and takes the one catching the most enemies net of friends; it doesn't plan a move to reach a better spot, and it counts creatures it can see from the origin, not ones it can't.

**Trigger to revisit:** an AI-run caster in a playtest that should be placing traps or smiting, AI reaction spells, or an AI caster that should step to a better cone before casting.

**Progress log:**
- 2026-10-02 — entry created.
- 2026-10-02 — area spells added (friendly fire included), then placed by searching for the placement that catches the most enemies. Smites, reactions, traps and illusions remain.

---

### Cinematic VFX and 3D dice

**What we accepted:**
- **Damage dice faces are invented.** The server sends damage as a total (`damageRoll`, plus `critRolls` per crit pass), so the client splits it over the formula's dice (`splitSum`). The dice always add up to the logged number, but each face isn't the server's.
- **Some rolls throw no dice:** heals (no formula on the event), the damage of save spells (`SpellSaveOutcome` has no formula), initiative, and enemy rolls (on purpose).
- **No percentile roll exists in the game yet.** The d100 (tens die + d10) is built and tested but nothing rolls it.
- **Some casts have no effect:** stat-block enemies (their actions carry no `vfx`) and spells without an override `vfx`. Cantrips and level 1 are mapped; heals, buffs and control spells have no element, so they draw nothing.
- **Effects are placed once, at cast time.** A token that moves while its effect plays leaves the effect behind; every effect is under a second, so this barely shows.
- **The look was tuned in a headless browser only** (SwiftShader screenshots), not on real GPUs or at real zoom levels.

**Why deferred:**
- Real per-die faces mean a face-tracking roll function through all 28 `rollDice` callers. That was Max's call (option A, 2026-10-08).
- The other gaps are coverage, not correctness: everything missing falls back to today's 2D visuals.

**Trigger to revisit:**
- A player notices the faces don't match the per-die breakdown.
- Someone wants heal, save-damage or initiative dice.
- Level-2+ spells get `vfx`.
- An effect looks wrong on real hardware, or frame rate drops when several effects play at once.

**Progress log:**
- 2026-10-08 — entry created with the VFX build (three.js + three.quarks + cannon-es, loaded only when the setting is on).
- 2026-10-09 — level-1 spells mapped (18 with a cast effect). Chaos Bolt/Chromatic Orb now draw each bolt and leap in its rolled type; Hellish Rebuke's reaction draws too. Coverage gap shrank to level 2+, heals/buffs and enemies.
- 2026-10-09 — fixed: Tasha's Caustic Brew drew nothing (its only damage is a hook, which the element lookup skipped) and cones stopped short for slow elements (cold reached half the template). Create Bonfire mapped.

---

### Dungeon threads: what the Director doesn't do yet

**What we accepted:**
- **The Director has no forced JSON schema.** Strict `json_schema` (OpenAI, Kimi, LM Studio) needs every field of
  every command and nested condition written out and required. The prompt spells the shape out instead, and the
  reply is cut from its first `{` to its last `}`. A model that answers in prose makes no change that turn.
- **It runs on every dungeon turn the classifier hands to the DM** ("other"), as well as on new facts. Talking to
  a captive or smashing a coffin records nothing the engine can see. That's one extra model call on those turns.
- **Where it last read up to lives in memory** (`seen` in `director.ts`). After a server restart it re-reads the last
  five facts once.
- **Out of a fight only.** No reinforcements, doors slamming or fleeing mid-fight; it wakes when the fight ends
  (`fight_over`). The conversation toolkit is built (2026-10-09); open-world toolkits (attitude, offers) aren't.
- **A conversation stays open across a dungeon fight** the narrator didn't start (the dungeon starts its own fights,
  not via `COMBAT_INIT`), until the narrator closes it or the group leaves. The Director doesn't run mid-fight, so
  the only effect is the conversation toolkit on the first turn after it.
- **`LIGHT` is not built.** Rooms have no light field of their own (`lightSources` is per cell). Max: build it
  after the threads work.
- **`MOVE` never happens in sight and isn't narrated.** `BLOCK` props have no sprite, only the generic marker.
- **A spawn concept is a model call** (`resolveCreatures`), so its line reaches the narrator a few seconds later.
- **Old dungeons with a `questChain` aren't converted.** Their chain is ignored: no threads means no beats, no
  Director, and a crawl's exit falls back to quitting (`game:left`). Only the Castle Black saved adventure was
  converted (by hand).
- **Saving a played campaign as an adventure** resets threads, facts and beats, but held creatures that already
  arrived stay on the map. That was true of the chain too.

**Why deferred:** each one is coverage, not correctness. The explore loop (facts → Director → beats → ending) works
end to end on its own.

**Trigger to revisit:** a Director that answers in prose on the configured model (strict schema); its call
showing up heavily in the usage log (gate "other" turns); a fight that wants the story to move; the first
conversation that should pull an NPC into the party; light wanted for a story beat.

**Progress log:**
- 2026-10-09 — entry created with the threads build.
- 2026-10-09 — following removed; people join by conversation, through the recruiting rules (`recruit.ts`). Director decisions now go to the log file.
- 2026-10-10 — the story beneath threads and the adaptation pass (`docs/ADAPTIVE-DUNGEON.md`); the Director now sees the story and each thread's reframed ask, and gains `RECORD`/`MARK`/`DAMAGE`.
- 2026-10-11 — a refused `MOVE` (into the party's sight) tells the adaptation pass nothing, so its summaries can claim moves that never happened. Castle Black: the Solar's attendants were "moved" three times into rooms Ginny stood in and never left the Solar. Refusals are now logged (`[toolkit] MOVE … refused`). Not built: carrying a refused move out once the party looks away, or handing the refusal back to the pass. Revisit if a story leans on a force that "moved" but didn't.
- 2026-10-11 — Castle Black playtest (`castle-black-no-systems-kimi-deepseek-test-1`): the Director answered nothing in 26 of 30 calls. DeepSeek `chat()` capped output at 1024 tokens and V4-Flash spent all of it thinking (now 8000, truncation logged; Qwen had the same cap). Kimi refused every adaptation schema ("type is not defined" on enum/const nodes) until `responseFormat` typed them (`providers/jsonFormat.ts`). Threads now carry leads, and the engine keeps the quest-log notes (CLAUDE-README "Dungeon threads").
- 2026-10-14 — Castle Black test 2: 4 of 20 Director calls came back empty again (V4-Flash thinking past 8000), ~55 s each, and the Director averaged 32 s per call, blocking narration. `max_tokens` raised to 32000 (`providers/deepseek.ts`) rather than capping its thinking — see "Director pacing". Spawns are now gated by the engine (`dungeon/pacing.ts`).

---

### Director pacing: what's deliberately simple

**What we accepted:**
- **A bigger DeepSeek budget instead of less thinking.** V4-Flash thinks whether asked to or not, and spent the whole
  8000 on 4 of 20 Director calls (Castle Black test 2), returning nothing. `max_tokens` is 32000 for every DeepSeek
  `chat()` call — cheap per call, but it doesn't make the call faster: the Director averaged 32 s (worst 58 s), and
  narration waits for it. A note elsewhere in `deepseek.ts` says DeepSeek caps output at 8192 whatever is asked; if
  that holds for `chat()`, the empty answers will keep coming.
- **The pacing numbers are first guesses** (`dungeon/pacing.ts`): relax 10 in-world minutes (+1 per 10 intensity),
  peak at intensity 60, a player down +30, a SPAWN cooldown of 25 minutes, a budget of the party's total level refilling
  a point per 10 minutes. Tuned against nothing but one replayed run.
- **The in-world clock is measured coarsely**: 6 s a round, 60 s a room walked into, Investigation 10 minutes,
  Perception 5, any other check 1. Movement inside a room, talking and a fight's aftermath cost nothing. A turn costs
  the larger of what was measured and what the narrator's `[[CLOCK]]` told; the turn resets on a player's chat line or
  a new room.
- **Where each player last stood lives in memory** (`lastRoom`, `dungeon/runtime.ts`), so a restart costs the first
  room walked into nothing.
- **A spawn of a name already in the dungeon is refused outright**, even when a second of the same kind would make
  sense (two guards). The Director is told to bring the ones there.

**Why deferred:** the gate works end to end and stops the relentless run; the numbers want real play to tune.

**Trigger to revisit:** empty Director answers in the usage log (`chars: 0`); a run that feels empty rather than
relentless; a story that needs two of the same creature.

**Progress log:**
- 2026-10-14 — entry created with the pacing build (L4D intensity + RimWorld threat budget + cooldowns).

---

### Adaptive dungeon: what's deliberately simple

**What we accepted:**
- **Adaptation quality varies run to run on a small model.** On gpt-oss-20b DETAILs sometimes land in the wrong room
  (pendant shards in the hallway), forces get odd acts (the daughter moved "to flee earlier" while locked in), and a
  reframed ask can read as a statement ("The rescue objective is satisfied."). The engine guards what breaks play.
- **The generated story is thinner than a hand-written one.** 20b's story pass makes every creature a force, every
  loot an asset, and 2–3 shallow triggers ("the key opens the gate") — it didn't write Castle Black's "the Count rises
  when his anchor breaks" (held creatures still arrive on their milestone, so that one is covered). The engine guards what breaks play (no answered threads, no joins, no removals, real names only);
  the rest is flavour drift.
- **Marks aren't enforced.** "Dawn-silver within" is text every prompt sees, not a die or a resistance.
- **DAMAGE floors at 1 HP** — a story consequence never kills.
- **Adaptation writes no beats.** The Director posts them from the reframed ask; a change between Director runs has
  no beat until the next one.
- **A failed story pass leaves the dungeon story-less** — no retry; it plays without adaptation.
- **Three calls per adaptation** (~30–55s on 20b). It runs between turns, but a fast table could act before it lands.

**Why deferred:** each is quality on a weak model or coverage, and the engine-side guards keep the game playable.

**Trigger to revisit:** a stronger configured model (try beats and thread answers again), a mark that plainly should
change a roll, adaptation cost showing in the usage log, or a story pass failing on a real generation.

**Progress log:**
- 2026-10-10 — entry created with the adaptive dungeon build.

---

### Talk-first creatures and the hostility meter: what's deliberately simple

**What we accepted:**
- **The meter moves only on one-speaker turns** (`playerTurn`): two players talking over each other in one turn
  move nothing that turn.
- **Walking out relies on ordinary aggro reach** — hostility goes to 20, and a PC who somehow gets beyond 12 cells
  in one step isn't chased until they're back in reach.
- **One extra call per line in such a talk** — the hostility judge, run in parallel with the classifier (≈460 input +
  70-300 output tokens on 20b; the pair took 0.73s low / 2.24s medium against 0.48s / 1.13s for the classifier alone —
  the local server partly queues concurrent calls). Bundling it into the classifier was tried and measured worse.
- **A line gets one label, no intensity** — "you're a coward" and a savage tirade score the same insult. Mild/strong
  was tried and doubled the drift at low reasoning. Borderline lines ("we're only travellers") can still land on either
  side of a boundary (neutral/appeal) — 1 in 10 held-out lines wavered.
- **Two insults start a fight with an arrogant talker** (+6 each from 10). Tune BASE / the start if talks should last.
- **NPC_REL barely fires in dungeon talks on 20b**, so feelings — and the meter's next start — stay near the
  builder's regard.
- **The narrator can leak a hidden truth in character** (the Count volunteered his pendant once in 6 runs).
- **The builder's meets/regard is untested on generation** — Castle Black was set by hand.
- **A household is "same side, same room"** — a guard posted next door doesn't hold, and fights on sight.

**Why deferred:** none blocks the loop (talk → meter → fight or parting); each is cost, coverage or flavour.

**Trigger to revisit:** players talking at once in a tense talk; the judge call showing in the usage log; a talker
who should have warmed and didn't; a secret spilled in play; a generated boss that attacks when it should talk.

**Progress log:**
- 2026-10-10 — entry created with talk-first creatures; the Director's turn replaced by the hostility meter the same day, then hostility moved onto every creature (absent = 20 = attacks on sight).
- 2026-10-28 — walk-out threshold (`HOSTILITY_LEAVE_MAX`) raised 5 → 14: talkers start ~10, so leaving any calm talk started a fight (Fame). Now only 15+ ("barely holding back") lunges. A talker's hail now waits for the room text to post (`roomTold`), so it never lands before the room.

---

### Recruiting: what's deliberately simple

**What we accepted:**
- **A guessed temperament is never re-guessed.** An NPC with no temperament on file is rated once from their profile
  by a cheap call and saved to `temperament.json`. If their profile grows into someone quite different, the old
  numbers stay.
- **A pending roll and the asked-before count live in memory** (`recruit.ts`). A server restart forgets an ask
  waiting on its roll (the roll then settles nothing and the narrator handles it) and resets the count.
- **"In danger" and "rescued" are coarse**: inside any dungeon counts as danger, and a dungeon creature on the
  party's side counts as rescued. Anything finer is left to the model's circumstances (±5).
- **An open-world NPC has CR 0 for the sum** — they have no stat block until they join.

**Why deferred:** each is a small error in a sum the model's circumstances can already nudge; none decides an
outcome on its own.

**Trigger to revisit:** a recruit that reads plainly wrong in play (a captive treated as a stranger, a powerful
open-world NPC joining for nothing), or restarts mid-session becoming common.

**Progress log:**
- 2026-10-09 — entry created with the recruiting rules.


---

### An adaptation started before End Session still lands

**What we accepted:** `adaptDungeon` can take 1-2 minutes. One already running when the session ends still applies
its world changes to the dungeon (out of sight — the pacing gate allows nothing else) and saves; only the narration
is dropped. The party finds them next session.

**Why deferred:** the changes are the story bending as it would have anyway; cancelling mid-call needs an abort path
through every provider, and the selfcheck/harness call it with no live session.

**Trigger to revisit:** a next session opening on a world change nobody can account for.

**Progress log:**
- 2026-10-18 — entry created (Castle Black test 3: narration after End Session).

---

### Obstacle checks: what's deliberately simple

**What we accepted:**
- **An asked-for obstacle roll lives in memory** (`dungeon/obstacle.ts` `pending`) — a restart forgets it, and the
  roll then goes to the narrator as an ordinary check. So does the "chat since the last attempt" marker.
- **The value table is coarse**: two light steps, two tool steps, two damage steps, one cap. Light is distance-only
  (no walls), like combat's darkness.
- **Lockpicking ignores the factors** (light, damage) — it has its own roll in `resolveLockpickAttempt`.
- **The read can miss a lasting change, or count one twice** if it's re-described in other words.

**Why deferred:** the obvious case (the chapel) works; finer steps need play to show where they're wrong.

**Trigger to revisit:** an obstacle that felt unfair in play, restarts mid-session, or lockpicking in the dark
coming up.

**Progress log:**
- 2026-10-18 — entry created with obstacle checks.

---

### The Director reacting never queues an adaptation

**What we accepted:** facts the dungeon records while it reacts (`dungeon/events.ts` `reacting` 'world': a
`wakeDirector` run or a world turn's tags) never wake the Director or queue an adaptation. That broke the Castle Black test 4 loop, but it
also drops the one adaptation that used to follow a fight: the Director's post-fight HAPPENED ("the master knows his
servants are ended") no longer bends the story. The Solar sealing and the Count waking came from that path. Adaptation
now comes only from real pivotal facts (story assets, forces, milestones, threads answered) and HAPPENED facts recorded
during a player's turn.

**Why deferred:** Max's call (2026-10-18) — in a crawl the party kills the enemies anyway, so the pivotal facts should
carry the story. We'll see in play.

**The middle ground, if needed:** the Director's first reaction to a player/engine event may queue one adaptation;
facts recorded by that adaptation, and by the Director run right after it in the same wake, don't queue another.
Still loop-free, and the castle reacts once to its servants dying.

**Trigger to revisit:** a crawl where clearing rooms changes nothing in the story (no force reacts, no thread
tightens) until a story asset or a force is touched.

**Progress log:**
- 2026-10-18 — entry created with the reacting-loop fix (Castle Black test 4).
- 2026-10-18 — `reacting` moved to `dungeon/events.ts` with a second mode, 'turn': a player's turn may still queue an
  adaptation, but its own facts no longer wake a second Director run (session 2 of the same test).

### The dungeon changes the party's room silently

**What we accepted:** a DETAIL the Director or the adaptation writes on its own (`wakeDirector`, `reacting` 'world') in
a room the party stands in or sees into goes into the room's dressing and is never narrated (`toolkit.ts` DETAIL). Only
a player's turn tells its Director's DETAILs. So a real change the dungeon makes while the party stands still — frost
creeping, grave dirt slumping, footsteps above — reaches the players only when they look again or ask, through the
narrator's ground truth. MOVE in sight is refused, so the Director has no way left to show creatures approaching
between turns.

**Why deferred:** Castle Black test 4 (session 2): nearly every off-turn DETAIL restated what the player had just done
(the coffin opened, twice) or was atmosphere nobody asked for, posted minutes later, and Max said it's fine for this to
stay behind the scenes. Telling apart a new event from a restatement needs a model's judgement or a diff of state.

**Trigger to revisit:** a session where a dungeon change mattered (a threat closing in, a way out closing) and the
party never heard of it until it was on them.

**Progress log:**
- 2026-10-18 — entry created.


---

### Dungeon light: hidden glowing creatures light the server's cells but not the client's

**What we accepted:** `emitters()` (shared/src/lights.ts) runs on both sides, but the client only
receives discovered entities (toClientDungeon). An undiscovered creature with `statBlock.emission`
counts as lit for server rules (`litAt`) while the player's screen shows that area dark.

**Why deferred:** Max's call (2026-10-18) — whether a hidden creature's glow should give its position
away is its own design question. Glowing creatures are rare, and the mismatch only touches them.

**Trigger to revisit:** a glowing creature that hides or ambushes, or a player sees a rules effect
(sneak attack denied, a "you're in light" check) in an area their map shows dark.

**Progress log:**
- 2026-10-18 — entry created with the emission light-source work.


---

### A hostage joins as a plain ally

**What we accepted:** taking someone hostage is a recruit by Intimidation (`TALK_RULES`, actionClassifier.ts), and a
recruit joins through `joinParty` like any other: on the roster, fighting at their owner's side, staying until a
PARTY_LEAVE. Nothing makes a captive behave like one — no slipping away, no turning on the party, no difference from a
willing ally.

**Why deferred:** Max's call (2026-10-18) — needs thought. Attacked by undead or goblins a hostage would likely fight
beside the party to survive, but they might also run. Hostages haven't come up in play yet.

**Trigger to revisit:** the first real hostage in a session, or a hostage fighting loyally where they should have bolted
(or bolting where they'd have fought).

**Progress log:**
- 2026-10-18 — entry created with the hostage recruit rule.

---

### Daylight is four flat steps and three room kinds

**What we accepted:** the sky's light (`daylightAt`, shared `lights.ts`) is a step per period of `timeOfDay` — day 1,
dawn/dusk 0.55, night 0.15 — not a curve through the hour, with no weather, moon phase or season. A room is open,
windowed (WINDOW_SHARE = 0.6 of the sky) or enclosed; one window lights the whole room evenly, and a doorway to the
courtyard lets no daylight into the hall beside it. The model writes each room's exposure once at generation;
dungeons made before 2026-10-19 have none, so every room stays at the place's own `illumination`.

**Why deferred:** Castle Black 19-10-26-10-20 needed noon to be bright and the crypt to stay dark — steps do that.
The numbers in `DAYLIGHT` / `WINDOW_SHARE` are tuning knobs.

**Trigger to revisit:** a dusk/dawn change visibly snapping mid-scene, a windowed room that should be dark in a
corner, or players asking about the moon or weather.

**Progress log:**
- 2026-10-19 — entry created with per-room lighting.
- 2026-10-19 — Castle Black 14:45 played dark at 1:22pm: its saved adventure (5 Oct) had no exposures. Set by hand
  (gate and courtyard open; stables, hall, kitchen, chapel, gallery, library windowed). The only other saved adventure
  is open-world, so no backfill code.
- 2026-10-19 — Castle Black 19:09 started dark until the first roll moved the clock: the saved adventure stores no
  `daylight`. Now set from the clock whenever a stored dungeon is loaded (connection.ts) or reopened (effects.ts).
  The doorway/wall gap between rooms now takes the brightest room it borders, so a lit courtyard's door isn't
  a dark seam. Daylight still doesn't spill further into a neighbouring room.

---

### The dungeon DM prompt caches only its rules and lore, not the floor plan or chat history

**What we accepted:** providers cache the longest prefix a call shares with an earlier one. `buildDungeonNarrationPrompt`
now runs fixed rules → the dungeon's lore file → rules a mode switches (the talk's last) → per-turn state (the story's
truths, which adaptation rewrites most turns; quests, the talk's mood, inventory, floor plan), so the rules and lore file
cache every turn and survive walking into or out of a talk. The floor plan — most of the ~20k a turn — changes on every move
or discovery and sits before the chat history, so neither caches. The open-world prompt got the same order (world
knowledge last). And `withGameResults` rewrites the ability-check step near the top on two-pass turns, so a plain turn,
a roll-pending turn and an action-done turn each have their own opening and share only the text above it.

**Why deferred:** Max's call (2026-10-19): measure first. Moving the per-turn state after the history, or splitting
the floor plan into a fixed layout and a changing state, is a bigger change and the history window slides once full.

**Trigger to revisit:** the usage log's `cached` tokens (usage.ts, `pnpm --filter api usage`) showing DM turns still
mostly uncached after a playtest, or DM input cost staying the largest line.

**Progress log:**
- 2026-10-19 — entry created with the cache-ordered dungeon prompt and cached-token logging.
- 2026-10-19 — open-world prompt reordered the same way; the withGameResults rewrite noted as a cache break (fix: keep
  the rule text and put the pointer in the appended Game results block — needs a playtest, since the rewrite is what
  stopped the narrator deciding a roll ahead of it).
- 2026-10-19 — first playtest on it (Castle Black 14:45, deepseek-flash): DM narration 769k input tokens, 300k cached
  (39%); Director 279k, 77k cached (28%). Not yet the trigger — DM input was $0.08 of a $1.98 session.

### Two-pass matches things by a shared word

**What we accepted:** two small word heuristics, not a model call. A `grab` becomes a `take` when exactly one listed
container holds something named by the grabbed thing's last word ("fresh candle" → the loot holding Elsbeth's candle;
`heldHere`, actions.ts). A room lead isn't told on a search when a found hidden-dressing line of that room shares 40%
of its 4+-letter words (`checkDungeonHiddenReveal`, runtime.ts).

**Why deferred:** both failures were exact-wording misses in one playtest (Castle Black, 2026-10-19); the heuristics
fix them for nothing. A "candle" grab in a room with two candle containers stays a grab; a lead reworded past 40%
is told twice.

**Trigger to revisit:** a grab that should have emptied a container (a quest waiting on the item never ticks), a take
of the wrong container, or a clue told twice again in a playtest.

**Progress log:**
- 2026-10-19 — entry created.


---

### Dungeon stakes the engine doesn't enforce (a clock, a power source)

**What we accepted:** a dungeon's truths can state a mechanic the engine never acts on. Castle Black's `rite` says the
rite is at midnight of the new moon, and `candles-feed` says the Count never weakens while the soul-candles burn —
neither does anything. The 2026-10-19 party walked out the next afternoon; midnight came and went.

**Why deferred:** Max's call (2026-10-20) — these are a dungeon's stakes, not story-structure beats; setbacks (5 room
dungeon's "trick or setback") came first. Likely shape when built: a clock fact the Director checks against the game
clock on each event, and buffs a trigger can apply.

**Trigger to revisit:** a playtest where a deadline or power source in the story should have mattered and didn't, or
a second dungeon whose truths lean on one.

**Progress log:**
- 2026-10-20 — entry created during setback / exit-route work.

---

### The Director doesn't wake on a turn that records no fact

**What we accepted:** the Director only runs on turns that recorded a fact (docs/DUNGEON-TOOLKIT.md Part 3). A creative
way past a setback that the narrator handles as plain talk ("I convince the attendant to raise the gate") records
nothing, so only the narrator can answer it. Mitigated: the narrator can now open any named door, sealed included
(`[[DOOR_UNLOCK:PlayerName|Door name]]`), and a fired setback is told to it as "no set answer — never a dead end".

**Why deferred:** waking the Director every turn is a model call per turn; the narrator's tools cover the door case.

**Trigger to revisit:** a setback a party couldn't get past although what they tried fits the fiction — especially a
SPAWN / MOVE / STANCE setback the narrator has no tag to undo.

**Progress log:**
- 2026-10-20 — entry created.

---

### Establishment vibes flip at a band boundary, and the tables never learn

**What we accepted:** an establishment's vibe is rolled per band of the day (six ~4h bands) from its seed, not stored.
Walking out at 4:59 and back in at 5:00 can find a different mood. The tables themselves are static data
(`api/src/establishments/tables/`): every tavern draws from the same rows forever, and nothing that happens in play
changes what a place rolls.

**Why deferred:** storing a vibe with "rolled at" and re-rolling only after real time away is more state for an edge case
nobody has hit; per-campaign table drift is speculative.

**Trigger to revisit:** a playtest where a mood flip at a boundary breaks a scene, or players notice two places in a
campaign sharing the same distinctive row often enough to feel samey.

**Progress log:**
- 2026-10-20 — entry created with the establishment tables.

---

### Classifier travel guard is word lists, not understanding

**What we accepted:** the two-pass classifier's travel / `into` / town `leave` answers are checked against the player's
own words (`namesPlace`, `pointsAtBuilding`, `leavesTown` in `session-processor/actionClassifier.ts`). A place is
"named" only by a word of its name or its kind, so "I go to the inn" when the listed inn is called the Sooted Swan goes
to the DM; leaving town is recognised from a fixed list (town, gate, road, hills…), so an unusual way of saying it goes
to the DM too. Every miss is the DM's turn — safe, the DM moves the party with TRAVEL / LEAVE — but it costs the
classifier's move (43 DM turns in 1,050 town runs vs 17 without the guard).

**Why deferred:** without it gpt-oss-20b moved the party to a place nobody named 22 times in 1,050 runs; a wrong move
is worse than a DM turn, and the word lists closed it at no model cost.

**Trigger to revisit:** a playtest where players notice the DM doing moves the game should have, or a named place
missed often enough to matter (reading each listed place's Kind into the scene would catch "the inn").

**Progress log:**
- 2026-10-20 — entry created with the guard (experiments/town-explore).

---

### Bosses: Multiattack and Recharge are deliberately simple

**What we accepted:**
- **Multiattack swings the best attack every time** — no printed mixes ("one Bite and two Claws"). Each swing is
  whichever of its attacks scores best in reach.
- **Spent recharge actions live only on the in-memory Creature** — a server restart mid-fight hands every spent
  action back.
- **Old dungeons keep role-less creatures** (Infantry) — no backfill of roles onto saved dungeons.
- **A boss is only a stat block so far** — no body parts, battlefield actions, phases, Finish Him, loot or clues yet
  (phases 1–6 of the boss plan).

**Why deferred:** each is fidelity, not something that breaks a fight; the boss systems are being built in order.

**Trigger to revisit:** a creature whose printed Multiattack mix matters to its identity; a restart mid-boss-fight in
real play; an old saved dungeon replayed whose creatures should be casting.

**Progress log:**
- 2026-10-20 — entry created with the Boss role (boss plan phase 0).

---

### Body parts: what's deliberately simple

**What we accepted:**
- **Part state lives on the in-memory Creature** — a server restart mid-fight heals every part (the body's HP is kept).
- **Players can't see part HP or which parts are broken** — the right-click menu lists names only; the log line
  says when one breaks.
- **Creatures never aim at a PC's parts.**
- **Old blocks guess their anatomy from creatureType** — a Monstrosity is a quadruped, an Aberration amorphous, even
  when wrong (a harpy). Fresh stat blocks set `bodyPlan`.
- **"Its sword arm" is the model's guess** (the right arm unless told otherwise) — nothing records which hand holds what.
- **Breaking both arms or both legs just stacks** (AC -2, speed quartered) — no "can't attack" or prone at two.

**Why deferred:** each is fidelity or visibility; Max wants to see the mechanic in play before showing it in the UI.

**Trigger to revisit:** a request to show parts on the token or sheet; a restart in a real boss fight; a creature
whose guessed anatomy reads wrong in play.

**Progress log:**
- 2026-10-20 — entry created with body parts (boss plan phase 1).
- 2026-10-21 — part names now shown in a right-click menu while aiming (the "show parts" trigger, partly hit:
  names only, no HP/broken). Untargeted hits now land on a random unbroken part.

---

### Battlefield actions: what's deliberately simple

**What we accepted:**
- **The cooldown formula is flat** (`floor(avg damage / 7) + floor(size / 30) + 1 if unhalved - 1`, 0-10) and untuned.
- **Repositioning picks the best cell within reach by straight count**, then walks there. The walk can stop short (a
  wall, a body in the way), and the area is aimed from wherever it ends up.
- **Elevation isn't used** — "the dragon takes to the air" is flavour plus a free move.
- **A readied action lives on the in-memory Creature** — a server restart mid-fight drops it (its cells are left on the
  map until the fight ends).
- **Interrupts trust the model's `interrupts` flag** on an improvised attack, and the stunt's DC is the model's.
- **One condition, for one round** (Prone until they stand), from a closed list of five.

**Why deferred:** each is tuning or fidelity; the loop (telegraph, react, land or stop) works.

**Trigger to revisit:** bosses firing too often or too rarely in play; a boss that should use height; an interrupt that
reads unfair either way.

**Progress log:**
- 2026-10-20 — entry created with battlefield actions (boss plan phase 2).

---

### Finish Him: what's deliberately simple

**What we accepted:**
- **No timeouts** — an AFK player holds the whole table's finale (Max's call: see how it goes).
- **The judge is a model's opinion of prose.** Its four 0-10 scores and the pass mark of 4 are untuned; one bad call
  costs 0.2 and a bit of HP, never the fight.
- **The comeback's flee-or-stand is one d20 against bravery**, and a last stand comes back at a flat 25% HP.
- **Telegraph rewording is one extra narration call per readied set piece**, on top of the narration it replaces.
- **The cinematic lives on the in-memory Encounter** — a server restart mid-finale drops it, and the fight is left with
  a dead boss and no victory claimed until the next death or turn.
- **Each beat is one Playing VDM call** (`combatNarration`): 6-7 small calls per boss.
- **The killer is `sourceId`** — damage with no source (a hazard, a trap) falls back to the nearest standing PC.

**Why deferred:** each is an edge of a once-per-dungeon moment; the loop itself works.

**Trigger to revisit:** an AFK player stalling a finale in a real session; a restart during one.

**Progress log:**
- 2026-10-20 — entry created with Finish Him (boss plan phase 4).

---

### Boss loot: what's deliberately simple

**What we accepted:**
- **Always a weapon, always the killer's.** No armour, wondrous items or party choice. Whoever wants it can `give` it.
- **Extras are words** in the item's description (Misty Step once a day, an extra 1d4 necrotic) — the engine runs only
  the +N.
- **The model writes the base weapon's stats** (no SRD weapon table exists to look them up), sanitized to real
  weapon dice, a physical damage type, known properties and a sane range. A "finesse longsword" can still get through.
- **The bonus is three CR bands**, untuned.

**Why deferred:** Max plans a separate loot builder; this sets bosses up to hand something real over.

**Trigger to revisit:** the loot builder; players asking why an extra didn't happen.

**Progress log:**
- 2026-10-20 — entry created with boss loot (boss plan phase 5).

---

### Boss weakness and clues: what's deliberately simple

**What we accepted:**
- **Clues are the model's prose**, not checked against the weakness — a weak model writes clues that barely hint (seen
  on 20b), or a weakness that doesn't fit the creature (a wyvern "weak to Poisoned").
- **Room clues only in the dungeon, and the NPC channel is indirect**: the story pass is asked to give the lore to a
  force, and whether it does (and whether the narrator lets it slip) is the model's call. No town rumours.
- **Three kinds of weakness only**, and the `condition` kind does nothing against a condition that has no save.

**Why deferred:** framework first (Max's call); the kinds and channels are lists meant to grow.

**Trigger to revisit:** a playtest where nobody could have known the weakness; town rumour boards wanting boss lore;
bosses outside dungeons.

**Progress log:**
- 2026-10-20 — entry created with boss weakness and clues (boss plan phase 6).

---

### Finale judge: pets and summons the hero doesn't have

**What we accepted:** in Finish Him, a creature the reply calls on ("I whistle for my wolf") is only caught when the
judge lists it in `uses`. On 20b it left the wolf out 3 times in 30, so the reply passed for a hero with no wolf. Spells
cast by name and "my <weapon>" are read off the reply by the engine (`spellsCast`, `weaponsOwned`); creatures aren't,
because "my <noun>" can't tell a pet from a body part or a feeling without a list of animals, and heroes have no
companion field to check it against.

**Why deferred:** about 1 reply in 10 of that kind, and a pet in a finale is rare; a creature list or a companion
field is real work for a small leak.

**Trigger to revisit:** heroes get companions or familiars on the sheet (then check against that), or a playtest
where a made-up pet carried a finale.

**Progress log:**
- 2026-10-22 — entry created; measured wolf strong 3/30 on 20b (`experiments/boss-finale/judge.ts`).

---

### Boss building: the kit is never priced, setbacks repeat, light set pieces are thrown away

**What we accepted (Max, 2026-10-22 — "sort the other stuff out first then come back to the boss building mechanics"):**
- **CR ignores the kit.** `bossCr` picks the CR from the 2024 High XP budget and the stat block's attacks are capped at
  that CR's damage, but set pieces (1-1.5x that damage, every other turn), recharge AoEs, the phase-2 hazard and the
  enrage's extra attack and every-turn set piece go on top, uncounted. The CR 5 swamp hydra hit like CR 10-11 (Max
  felt 9-14) — and it was built for four level-3 heroes and fought by one.
- **Every phase 2 is the same mist.** The Pale Count's blood mist and the hydra's miasma are one hazard: the setback
  prompt's only example is a hag whose "green mist pours out". Max wants the DM able to invent fresh setbacks from the
  combat tools it has.
- **A set piece under the damage floor is rejected, not fixed** ("checked, not fixed", bossKit.ts): on 20b three tries
  each 1-3 damage short left the Mycelial Sovereign (probe, `boss-87bd924b`) with no set pieces at all.

**Research done (2026-10-22), for the scope:** Blog of Holding's 2024 Monster Manual fit (normal ~6 damage/CR a round,
legendary ~7.5 including legendary actions, ~15 HP/CR); the 2014 DMG's own method (every damage source, averaged over a
3-round fight); Giffyglyph's Monster Maker solo template (HP x players, damage x1.2, a Paragon Action per player minus
one, phases at 66% and 33%); MCDM's villain actions (once each, in order); Draw Steel's encounter-value budgets. The
likely shape: an engine damage ledger per phase fitted to the CR's legendary budget. Max likes the ever-cycling set
pieces and the every-round hazard save — keep both, price them.

**Trigger to revisit:** now — it's next after the 2026-10-22 fixes.

**Progress log:**
- 2026-10-22 — entry created from the swamp hydra playtest.
- 2026-10-22 — **setback sameness addressed**: setbacks are now composed from the boss's own templates into commands on
  real hooks (CLAUDE-README "Boss setbacks are composed"). The other two points stand: the kit's damage is still not
  priced against the CR (setback sizes are first-guess shares of the CR's round in `setbackCommands.ts sizes` — the
  one place to tune), and light set pieces are still rejected, not fixed.
- 2026-10-23 — **the kit is priced**: bosses are bought for the party that reaches them (dungeon/bossBudget.ts,
  CLAUDE-README "Bosses are bought"). Every brick — HP, AC, to-hit, damage, resistance, action, set piece, setback with
  its moveset — is paid for from the party's pool, and the engine fits every damage roll to what was bought
  (`fitDice`): **light set pieces are fitted now, never rejected**. Still standing: a setback's own numbers
  (`setbackCommands.ts sizes`) come from the boss's derived CR, not from its purchase — and the party-size and
  real-character gaps in "Boss point-buy: what's deliberately simple" below.

---

### Boss point-buy: what's deliberately simple

**What we accepted (2026-10-23, built from Max's design — "we create our own system… if we control the cost of things
and how that cost scales"):** dungeon/bossBudget.ts prices every brick at base × n^k from a party pool; calibrated on a
10-question checklist (199/200 on the modelled four-hero party, levels 1-20). Simplified on purpose:
- **Only what combat runs counts** (`measureHero`): the best weapon or damage cantrip, Sneak Attack, a monk's strike,
  Dueling, Archery, Rage. No Extra Attack (not in combat yet), no versatile two-handed die, no spells above cantrips.
  On the real party (Robin, Red, Gia + a made wizard) their damage grows 36 → 83 a round from level 1 to 20 while their
  HP grows 17x, so high-level bosses come out glass cannons (level 20: 209 HP, 120 a round). Fair to today's engine;
  every feature that lands raises it.
- **The real average is blended 50/50 once a hero has 20 counted turns**, with no reset when they level up or change
  weapon (the blueprint said reset; it would wipe the Scores stat players watch go up). A level-up shows half at once.
- **Every brick weighs the same.** The boss's kinds of fighter (Brute, Conjurer…) don't tilt what it buys yet — they're
  picked inside the setback call, after the purchase. Lean the weights by them once the kinds are picked earlier.
- **A part weakness refunds a flat 6%** — its worth turns on what the part holds, which is built after the purchase.
- **Party size outside four is rougher:** checklist on the real party — size 4: 195/200, 3: 190, 5: 193, 6: 187,
  2: 184, 1: 182. One hero runs gentle (45-77% of their HP), two run hot at mid levels (up to 154%), six are capped
  (`ROUND_CAP`, a round of attacks at most 0.9 of one hero's HP) and come out a little gentle. Legendary actions
  (phase 2) are the answer for big parties.
- **Level 1 is a touch gentle** (72%): its feature purse buys an action and a setback, not a set piece.
- **A second group joining a fight isn't priced in** — the boss was bought for the group that walked up.
- **Test-battle bosses are bought for the roster when they're generated** (a test fight starts at once) — regenerate
  after levelling the roster.
- **A stats call that fails twice keeps the boss's template attack** at its bought to-hit, dice and multiattack, but
  without the actions it bought (1 of 8 on 20b).
- **Calibration sheets are scaled, not levelled** (experiments/boss-build/calibrate.ts): real level 1-3 characters
  scaled on what combat reads; the level-up flow's picks aren't automated.

- **A setback costs the same whatever it does** (Max, 2026-10-23: "it seems too varied to measure reliably, for now
  leave as is"). One brick, one price: "+2 AC for 2 rounds" and "temp HP every hit, damage back, two creatures arrive"
  cost alike, and both are sized by the boss's derived CR (`setbackCommands.ts sizes`), not its purchase. The idea on
  the table: value each command against the party (its HP or damage, times how often its trigger fires), and scale
  that setback's sizes until its worth matches its price.

**Trigger to revisit:** Extra Attack (or any damage feature) lands in combat — count it in `measureHero` and re-run
the calibration; a playtest boss that feels off for its party size; legendary actions (phase 2) going in; a setback
that plays far stronger or weaker than its siblings.

**Progress log:**
- 2026-10-23 — entry created with the point-buy build.
- 2026-10-23 — legendary actions, legendary resistance and lair actions added as bricks (their own 10% purse, paid for
  again out of its regular damage — `TRADE`); the checklist grew to 15 questions. Big parties fixed (six heroes in the
  band); solo heroes still the weakest size (271/300). Still simple: the engine's legendary choice is a fixed order
  (strike, cast, move), not scored; legendary uses aren't shown in the client beyond the combat log lines.
- 2026-10-23 — a bought boss's CR is now its whole threat's (bossKit.ts `effectiveCr`), not its basic swing's: a level
  10 party's boss reads CR 13 (was 4), so its XP, setback sizes, reinforcements and loot rise to match. That makes its
  setbacks stronger at higher levels — and setbacks are still unpriced (above): the first thing to watch in a playtest.
- 2026-10-23 — bosses built whole at dungeon generation (for the campaign's characters then) and refitted at
  milestones (near, a clue found, the fight). Simplified on purpose: a piece the model fails to write is tried once per
  purchase (`build.filled`) — after that the boss fights without it until the party's purchase changes; pieces a fill
  adds are held by no body part (the holds call runs only with the build); clues are written once, at generation, from
  the build then — a milestone that buys a new setback doesn't plant a clue to it (Max: "potentially allows for more
  clues"); lair actions are written from what's discovered in its room by the first milestone that knows the room,
  which may be before the party has seen it.

---

### Bosses away from their lair: lair actions

**What we accepted (Max, 2026-10-23):** a dungeon boss always fights in its own room, so that room is its lair and
lair actions (phase 2 of boss construction) come with it whenever its budget buys them. Max: "We will eventually ensure
we're putting bosses in campaigns so they may not be in their lair but we'll cross that bridge when we come to it."

**Trigger to revisit:** a boss can be met outside its dungeon room (a campaign villain on the road, a boss that flees
and is fought again) — decide whether it loses its lair actions there, and refund or re-spend those points.

**Progress log:**
- 2026-10-23 — entry created while planning legendary and lair actions.
- 2026-10-23 — half answered: the manifest marks whether the dungeon is the boss's home (`lairsHere`); away from home
  its lair purse buys its own threat instead (refitBoss with the lair off), lair actions kept spare for home. Still open:
  bosses met outside any dungeon (a village raid) — no milestone runs there yet; when they land, refit with the lair
  off at the fight.

---

### Boss setbacks that change the room: lights, tints and environment VFX

**What we accepted (Max, 2026-10-22):** setback commands (combat/setbackCommands.ts) only change the boss, the heroes
and who's in the fight. They can't touch the room itself yet, so a setback whose idea is "the candles gutter out" or
"the chamber floods with green light" is narrated but changes nothing on the map.

**To add, as new setback effects** (readCommands + applySetback, the commands prompt and SETBACK_CAN in
dungeon/bossKit.ts, then re-run experiments/boss-gen/setback-pool.ts):
- **Room lights and tints** — dim, brighten or put out the room's lights, and tint them. The light model is
  `illumination` / per-room `exposure` / emitters (shared lights.ts `illuminationAt`, `emitters`), with the light
  sources as entities. A setback that darkens the room should change what the heroes can see (darkvision, Disadvantage
  in darkness) through that same model, never a cosmetic layer on top.
- **Environment VFX on rooms** — another agent is building environment VFX that can be applied to dungeon rooms (Max,
  2026-10-22). Once it lands, setbacks get control of it and its properties, so a setback can set a room's effect
  (and, where the VFX carries one, its mechanical side) when the fight turns.

**Why deferred:** room VFX is still being built; lights need deciding how a setback's change ends (rest of the fight,
or it stays in the room after) and whether the party can undo it (relight a candle).

**Trigger to revisit:** the environment-VFX work merges — do both together, since a darkened, tinted room is one
setback.

**Progress log:**
- 2026-10-22 — entry created.
- 2026-10-22 — room environment VFX has landed (rooms' `environmentVfx`, client canvas/environmentVfx.ts). Rain and
  snow are no longer a room's own: they come only from the campaign sky (shared climate.ts `skyAt`), drawn in open
  rooms via shared `roomVfx`. A setback that changes a room's air sets fog/embers/motes; one that changes the weather
  would have to change the campaign's sky, which is worked out from the clock and has no override yet.
- 2026-10-22 — **built**: setbacks set the boss room's `light` (dark/dim/bright, through `illuminationAt`, dousing its
  glowing props), `tint` and `air` (fog/embers/motes). Decided: it all comes back after its rounds or when the boss dies;
  the party undoes darkness with their own light. A per-change "on_death" flag (some changes outlive the boss — lights
  put out stay out) was tried and dropped: 20b never set it (0/55). Revisit with a stronger model or an engine rule. Still open: weather (needs the climate entry's
  `weatherOverride`), and relighting: a doused brazier lights again only by catching fire (fire damage, combat/runtime
  objects.ts `burning`); "I relight the brazier" as a plain action doesn't exist yet.

### Climate: one temperate climate for the whole world, no weather overrides

**What we accepted (Max, 2026-10-22):** the campaign sky and temperature (shared climate.ts) use a single temperate
climate (a Sword Coast city's: about 2°C in Hammer, about 19°C in Flamerule) everywhere. A desert, the far north or a
jungle get the same weather as Waterdeep. The weather is a pure function of the clock, so nothing (the DM, a spell, a
setback, a story beat) can set it — Control Weather has nothing to write to. Temperature is always the outdoor air; an
indoor or underground room isn't warmer or cooler. Overcast skies don't dim daylight.

**To add when needed:** a `climate` per world-map region (terrain already exists per hex), picked by where the party
is; an override layer on the manifest (`weatherOverride: { state, untilSecs }`) that skyAt checks before the chain;
an indoor temperature rule; daylight scaled by cloud cover (daylightAt × (1 − cover)).

**Why deferred:** one climate covers the current campaigns; overrides need a spell or DM tag that wants them first.

**Trigger to revisit:** a campaign set somewhere clearly not temperate, a spell or setback that changes the weather,
or Max noticing the narrator describing a cold cellar as the outdoor temperature.

**Progress log:**
- 2026-10-22 — entry created with the climate system.
- 2026-11-01 — partly built: continent maps have a seeded equator and per-hex warmth (shared landmass.ts `heat`);
  temperature shifts by the warmth where the party stands (skyAt's `heat`, ±18°C from the temperate base), and
  cold/hot-dry land is snow/desert terrain. Still one weather chain everywhere — a desert gets as much rain and fog as
  a temperate coast, and a split party shares the first group's temperature (partyHeat). Old maps without continents
  keep the base climate.
- 2026-11-01 — snow is now a flag on any land terrain (difficult terrain: doubles hours up to 4), not its own terrain; desert is still a
  terrain. Weather chain unchanged.

### Weapon Mastery: what's deliberately simple

**What we accepted (Max, 2026-10-23):** Weapon Mastery (shared/rules/weaponMastery.ts, the attack path's `masteryOnHit`/`graze`
in socketHandlers/combat.ts) runs for player characters only, with these cuts:
- Picks are fixed once made (creation, level-up). RAW lets you swap them on a Long Rest; nothing does that here.
- Fighter 9's Tactical Master (swap a weapon's mastery for Push, Sap or Slow) isn't built.
- Cleave's second creature is picked automatically, as the first live foe within 5 ft of the target and in reach. There's
  no picker, the same cut Green-Flame Blade takes.
- Nick's client button opens once the action is spent, and the server enforces "after the Attack action, once a turn". A
  swing it refuses costs the Bonus Action as usual.
- Monsters and NPCs don't use masteries; a stat block's weapons carry no kind.
- Each Vex is its own hook per target. A second Sap or Slow replaces the first one (one source name), which matches
  "doesn't stack" for Slow and is close enough for Sap.
- `measureHero` counts Graze and Cleave (with a flat 50% chance that a second creature is next to the target), not Nick.
  It doesn't count Nick because the two-weapon off-hand swing isn't counted at all yet.

**Why deferred:** the swap needs a rest flow that edits `featureChoices`. Tactical Master and the Cleave picker need UI
for a choice made in the middle of an attack. None of this is needed to play a level 1–8 martial character.

**Trigger to revisit:** a player asking to change their masteries after a rest, a Fighter reaching level 9, Cleave
landing on the wrong creature in play, or bosses feeling off for parties of martial characters (tune `CLEAVE_CHANCE` from Scores).

**Progress log:**
- 2026-10-23 — entry created with Weapon Mastery.

### Dungeon encounters are guessed by the model, not bought for the party

**What we accepted (Max, 2026-10-23):** a dungeon's ordinary fights come from the model. Placement
(dungeon/manifestStages.ts `writePlacement`) marks each room light, standard or hard. The room's contents call writes
creatures with a target CR "for a party of N level L". The creature catalogue (dungeon/creatureResolve.ts) then fills in
stats from its templates. A crawl's party size is a field set at creation (create-campaign/PromptsStep.tsx), not the
real party. Bosses are already bought for the party (dungeon/bossBudget.ts); ordinary encounters aren't.

**The concept, for when it's built:**
- **Pool:** each room's encounter gets a points pool from the real party, using `measureHero` and `poolFor`. Placement's
  light/standard/hard scales it, with some random variation so two standard rooms differ. The opening guess was 0.4,
  0.7 and 1.0 of a boss's pool, ±15%.
- **Engine buys:** the engine spends the pool on roles (Infantry, Brute, Artillery, Healer, Commander…) and on extra
  moves for them, priced like the boss's bricks. The model only names and describes what was bought.
- **Catalogue:** templates stay for their portraits; their numbers are replaced by the bought ones.
- **Party size:** the crawl's party-size field goes.
- **Calibration:** its own checklist, like the boss's.
- **No milestones:** nothing refits mid-dungeon.
- Open questions from scoping:
  - Characters can be made in the lobby while a crawl generates, and saved adventures are replayed by other parties.
    The recommendation was to save the purchase (roles, moves, flavour) at generation and work out the numbers once,
    engine-only, when the party enters.
  - Should story creatures that fight be bought out of their room's pool? The recommendation was yes, with
    non-fighters keeping a minimal stat block.
  - Should mid-campaign dungeons (effects.ts `dungeon_gen`) use the same buy? The recommendation was yes.

**Why deferred:** Max wanted smaller things first. It needs a scoping pass, a blueprint and calibration, and it touches
generation, the catalogue and crawl creation.

**Trigger to revisit:** fights feeling too easy or too hard for the actual party, a crawl generated for a party size
nobody played, or a saved adventure replayed by a different-sized party.

**Progress log:**
- 2026-10-23 — entry created from scoping, nothing built.
- 2026-10-28 — **built** (CLAUDE-README "Dungeon fights are bought for the party at session start"): roster at
  generation, tiers low/moderate/high/deadly, bought at session start and refitted at fight start; Party Size gone. The
  design changed from the concept above in one place — the shop stops on the expected fight reaching its tier's share
  of party HP, not on a spent pool (a pool can't land every party size). What's left is tracked in the entries below.
- 2026-10-29 — first play (solo level 1, The Tribe Must Die) read easy: tier bands doubled, Mage Armor counted in the
  party's AC, a lone hero's boss ×1.5 a round. Still unmodelled, so play reads easier than the numbers: morale (bodies
  break and flee) and the party's area spells.

---

### Files: "Read" doesn't open the file on screen

**What we accepted:** clicking "Read" on a file doesn't show it. The feature: "Read" opens the file on screen so the
player can read it themselves.

**Why deferred:** Max (2026-10-23) logged it as a feature for later. Nothing scoped or built yet.

**Trigger to revisit:** Max picks it up, or players need to read a file's text in play.

**Progress log:**
- 2026-10-23 — entry created, nothing built.
- 2026-10-29 — built: readable items (`Item.document`, shared/types/items.ts) show in the inventory's **Files** section;
  Read opens `client/src/documents/DocumentReader.tsx` as a parchment page. A dungeon's clue notes get their text on
  pickup (`Dungeon.documents`, runtime.ts `stampDocuments`). Still deferred: only the parchment style exists
  (`documentStyles.ts` — a new style is one map entry and one CSS block; a sci-fi datapad, a typed page), nothing picks
  a style per genre, and a player can't show a file to the party (each reads their own).

---

### Puzzles: what's deliberately simple

**What we accepted (2026-10-29, the puzzle system — dungeon/puzzleStage.ts, puzzle.ts):**
1. **Pool or invented, no contest.** A pool template with the right layer count, unused in this campaign, is taken;
   with none, one is invented. Plot hooks score both candidates and keep the better — not done here.
2. **A guarded key lies in its holder's room**, not on their body: a creature has no carried-item model, so the key is
   loot beside them ("<holder>'s keeping"), findable once the room is safe.
3. **Silver-bullet guarding is orphaned for a trial (2026-10-30)** — off behind `SILVER_BULLETS_ON = false`
   (`dungeon/puzzleBypass.ts`); any reasonable way past works and nothing is labelled, logged or warded. When on:
   **Silver-bullet guarding is judged, not enforced.** The party's own silver bullets (read from their kit) and the
   campaign's logged ones are shown to the puzzle call, and a judge sends a leaky ward back once; a second leak is kept.
   The ward is fiction the Director honours — the engine itself stops only forcing, picking or a narrated unlock of a
   puzzle lock (`puzzleLock`). A story door whose key the puzzle holds can still be picked or forced, and that isn't
   logged as a bypass (it never reaches PUZZLE_BYPASS).
4. **A use-key layer opened by a pick or force counts as answered**, not as an "alternative" — the engine can't tell
   how the lock came open.
5. **Room prose is written without the puzzle.** The puzzle is written beside the rooms; its spotlight and telegraph
   are put at the front of the room's spotlight/dressing afterwards, so a description may not mention it — nor the
   anchor's move (a room's prose can still say a key hangs on a nail that is now locked in a cabinet).
6. **Games from a module or saved adventure get medium** — difficulty is chosen only when generating a new game.
7. **One puzzle chain per dungeon** (Max), guarding one anchor. The clues aren't thread leads yet, the story pass
   doesn't know the puzzle, and no NPC knows a clue or the answer.

**Why deferred:** first cut of a new system; each needs either a model the game doesn't have (held items), a judge
call per generation, or play data to show it matters.

**Trigger to revisit:** a pool large enough that a poor-fit template is likely (1); a party that kills a guard and
can't find its key (2); a logged silver bullet repeated in the next puzzle, or the trial ending (3); playtests where the room text
contradicts the puzzle (5).

**Progress log:**
- 2026-10-29 — entry created with the puzzle system.
- 2026-10-29 — (3) silver bullet vs alternative became three yes/no questions the engine decides on; both logged to
  `puzzle-bypasses.json` (was silver only). Party kit checked before the ward is written; ward judged once after.
- 2026-10-29 — first local run (`experiments/puzzle-gen/gen.ts`, gpt-oss-20b, medium): 1 of 3 crawls got a puzzle
  (Camp Haven, passing all 8 mechanical checks); the other two failed the one-call draft three times — 2-3 layers in
  one JSON, each try fixing some gaps and breaking others (clues not naming what sets the answer apart, missing hints,
  answer not one of the options). A failed draft means no puzzle, never a broken one. Next step if it holds on the
  real chain: one focused call per layer (the manifest's own pattern), the engine stitching layers together.
- 2026-10-29 — split into a frame call plus one call per layer (`puzzleStage.ts` writePuzzle); a failed gate is dropped,
  a failed core means no puzzle. Same three crawls on 20b: 2 of 3 got a puzzle (one with 3 layers, every check passed).
  Still failing: a core whose answer is a phrase or riddle — the model leaves "answer" empty or never puts the answer's
  words in a clue. A core of shape use-key (Camp Haven's, after its gate dropped) is now refused by the frame check.
- 2026-10-29 — riddle fixes: answers the model wraps in objects or shape labels are unwrapped (`listOf`), numbers match
  their words ("3"/"thrice"), a worked-out code passes when its clues carry the numbers and the last hint lands on it,
  and a frame with too many layers is trimmed to the core and the gates before it. Same three crawls on 20b: 3 of 3 got
  a puzzle, 27/27 checks (1, 2 and 2 layers; every layer passed by its second try).
- 2026-10-29 — redesign (Max): a puzzle guards a story anchor (a story door's key, a thread's thing, a thread's room) —
  why it's here — and its layers are separate puzzles in different rooms, each giving what the next needs. The
  old "seal the challenge room's deeper door" site and invented rewards are gone.
  First local run (20b, medium, four crawls): 3 of 4 got a puzzle, all guarding a story key or thing — Castle Black's
  "Key of the Pale Count" across Courtyard → Chapel, Harrowgate's Tollbeam Key, Grinmore House's Scarlet Deed. Camp
  Haven's 3-layer chain lost its core (an answer its clues never named). Gates that fail still restart the chain, so a
  rolled 2-3 sometimes plays as 1.
- 2026-10-29 — answer-first rebuild (engine picks the answer and facts; one call per clue; engine hints and notes), tuned on
  gpt-oss-20b at LOW reasoning across three sample dungeons (abbey, foundry, starship). Last three rounds of nine: 14
  of 27 runs produced a puzzle (about half; a failed one is "no puzzle", never a broken one), and checked by hand 12
  of the 14 had sound logic — the 2 that didn't each got a general check. High reasoning was better but took ~40 min a
  round; production writes with gpt-6.1-sol, so expect better yield there. Still open: yield on 20b-low, and fiction
  that's thin or slightly off ("Entry Alpha/Beta/Gamma", a spotlight that mentions the prize lying in view).
- 2026-10-29 — Puzzle Difficulty is now chosen for campaigns too (campaign dungeons read `WorldMeta.puzzleDifficulty`).

- 2026-10-30 — (3) the checklist got a fourth question (`skipped`) and a "long job by nature" effort question, then
  Max switched all silver-bullet handling off for a trial: orphaned, not deleted. See "Puzzles: orphaned silver-bullet
  code".
---

### Puzzles: orphaned silver-bullet code

**What we accepted (2026-10-30, Max):** puzzles run without any silver-bullet handling — players may get past a puzzle
any reasonable way, alongside the real answer. The code is kept but unreachable behind `SILVER_BULLETS_ON = false` in
`packages/api/src/dungeon/puzzleBypass.ts`: the four `BYPASS_CHECKS` (shared `types/puzzles.ts`), `bypassKind`,
`readChecks`, the `puzzle-bypasses.json` log (still listed in `adventures/storage.ts` PLAY_STATE_FILES), the party kit
scan (`partySilverBullets`), the ward field and its judge (`wardHoles`, puzzleLayer.ts), the frame prompt's "No silver
bullet" line (puzzleStage.ts), the Director's four-question PUZZLE_BYPASS text, and `experiments/puzzle-gen/bypass.ts`.

**Why deferred:** Max isn't sure the checks earn their place; trialling without them before deciding.

**Trigger to revisit:** the trial settles it. Kept off → delete all of the above and the constant in one pass (grep
`SILVER_BULLETS_ON`, `BYPASS_CHECKS`, `puzzle-bypasses`). Wanted back → flip the constant and re-run
`experiments/puzzle-gen/bypass.ts` on the local model.

**Progress log:**
- 2026-10-30 — entry created; code orphaned, all call sites gated.
- 2026-11-06 — first world-scale silver bullet seen (test-campaign-06-11-26-16-11): a level-1 water spell offered
  against a town's water-shortage premise. Max: silver bullets are allowed and should work, and storing them so later
  puzzles/premises can't be bypassed the same way is the goal — but the trial stands, so nothing was logged and no
  open-world path writes `puzzle-bypasses.json`. The narrator now lets such an ability work by its rules
  (`HERO_ABILITIES_DOC`, promptsNarration.ts). When the trial ends with "wanted back", add an open-world bypass log
  alongside the dungeon one and show it to world generation and quest planning, not only puzzles.

---

### Spells cast outside a fight are lost on a server restart

**What we accepted:** a spell's lasting effect (Mage Armor's 8 hours, Longstrider, Shield of Faith) lives only as hooks in
the campaign's in-memory state engine (state.ts `stateEngines`). The engine is never saved — by design for a fight's
state (StateEngine.ts header) — but an out-of-combat spell can run for hours of play, so a restart quietly ends it: the
attack rolls stop counting it and the sheet (character:acEffects, combat/acEffects.ts) drops it on rejoin.

**Why deferred:** found 2026-10-28 while fixing the sheet not showing Mage Armor. Persisting hooks means serialising every
hook class; nothing else in the engine survives a restart either.

**Trigger to revisit:** players losing a buff to a restart or deploy in real play, or encounter state getting persisted.

**Progress log:**
- 2026-10-28 — entry created; the sheet now shows live spell AC, restart loss unchanged.

---

### Bought fights: the Director's SPAWN and campaign encounters still guess

**What we accepted:** only a dungeon's planned room fights are bought for the party (dungeon/encounterBuild.ts). The
Playing VDM's SPAWN (dungeon/toolkit.ts) and fights outside dungeons (session-processor/encounterEnemies.ts) still have
the model pick creatures and a CR for "a party of N level L".

**Why deferred:** Max (2026-10-28) scoped them out of the first pass — separate features with their own callers.

**Trigger to revisit:** a SPAWN or an open-world fight landing far too hard or too easy for the party in play.

**Progress log:**
- 2026-10-28 — entry created, nothing built.

---

### Bought fights: known ceilings

**What we accepted (2026-10-28, building the encounter buy):**
- A Conjurer's summon adds bodies mid-fight that the buy never priced (`expectEncounter` counts none). Only Conjurers keep
  one (rosterStage.ts `actionsOf`); a local model had put a summon on nearly every kind's ladder.
- A story creature brought in later (`appears`) and still unfought when a session starts is bought like the room's own
  cast — fine for most, wrong for one meant to be fled (no flag marks it once spawned).
- A room's body limit is party size × 2 + 2, or one body per six floor cells — an 8-hero deadly room hits it.
- Rooms a fight pulls in by chain (chainClosure) stay "bought" until their own fight starts.
- At level 1 solo, bodies deal fractions of a hit a turn (dice floor around 1d4-2): fights read as many small pecks.
- A failed roster call (both tries) leaves the dungeon with no ordinary fights.

**Why deferred:** each is a rare case or wants play data first.

**Trigger to revisit:** a summoner room running long, a fled-from creature turning up weak, cramped rooms in big
parties, or solo level 1 fights feeling like a grind.

**Progress log:**
- 2026-10-28 — entry created.

---

### Dungeon phases: what's deliberately simple

**What we accepted (2026-10-30, the five-room-dungeon pass — `dungeon/phase.ts`, `dungeon/climax.ts`):**
- **Old dungeons get no phases.** A dungeon whose rooms carry no phase plays as before: no phase toolkits, no climax
  drafts. The fallback dungeon (a failed manifest) has no phases either.
- **The climax wait is a loading screen.** If a player's turn comes in the climax before its compile is written, the
  turn waits behind it (`waitForClimax`). One turn of lead-up is all the cover the compile gets.
- **A guardian who lets the party by** (`PASSAGE`) drops to hostility 0 — never the party's side, and nothing marks
  them as the guardian afterwards.
- **No "solved it with the NPC" fact.** The climax drafts read every fact and turn account, so working the puzzle
  alongside the challenge's cast is seen only as what happened, not as a flag.
- **A room narrower than 5 cells takes no shape**, so two such plain rooms of one size can still meet
  (`buildingLayout.ts` outlinesFor).
- **A room its parent has no wall left for** tries a smaller footprint, then any other placed room it opens onto, and
  only then hangs off a straight corridor that cuts through whatever lies between (as before; about as often as the old
  layout on the three stored maps). Old dungeons keep their old layout (no notches, no re-layout).
- **The compiled climax is commands that open it, one fact that ends it, and the resolution text.** No reactions
  inside it beyond what the Director and the story's own triggers do.

**Why deferred:** each is coverage or polish on a working loop; play will show which matter.

**Trigger to revisit:** a climax that waits long behind the screen; a guardian who should have turned back hostile; a
draft that misses the party's work with the challenge's cast; two plain small rooms side by side in play; a corridor cutting through a room; the
probe dropping below Castle Black's score.

**Progress log:**
- 2026-10-30 — entry created.
- 2026-10-30 — probe on local 20b (manifest-split/compare.ts): Castle Black 41/50, Sunken Shrine 42, Gallowmere Keep 46
  (the 10-23 range was 41-45); one way in held in all three, no shape clashes, every setback reused the rooms with no
  spawn. The Shrine's way in was a single arrival room with nothing in it: the entrance is now 2-3 rooms, the guardian's
  room is checked and filled by the engine, and a one-command setback is sent back.

---

### Runes: the Mystic has no shop yet — no buying or selling runes

**What we accepted:** runes (`shared/types/runes.ts`, `api/weaponRunes.ts`) are set and taken out from a weapon's detail
page: setting one (25 gp) and a whole removal (25 gp) are refused unless the character's group is inside a `mystic`
establishment (`insideKind`, read off the place's Kind); prying one out (Arcana DC 15, a failure breaks it) works
anywhere out of a fight. There is no shop system, so a Mystic can't sell runes (50 gp each, `RUNES[].cost`) or buy them
back, and there's no Mystic screen. Runes only come from loot for now: one on every boss's remains, 15% of ordinary
chests (`RUNE_CHEST_CHANCE`). Fees are paid from gold only (no change made from platinum or silver). The Mystic table's
Services row quotes the engine's prices as plain text, so it has to be edited if `RUNE_FEES` or a rune's cost changes.

**Why deferred:** a shop is its own system (stock, prices, buyback, a screen) that every trade establishment needs, not
just the Mystic. Building one only for runes would have to be redone.

**Trigger to revisit:** a shop system being built for any establishment; players asking a Mystic to sell or buy runes;
a player who can't afford a fee in gold but has platinum.

**Progress log:**
- 2026-10-31 — entry created alongside runes (five elemental 1d4 runes; one slot per Weapon Legend tier).
- 2026-11-01 — a change-making helper now exists (`payCoins` in shared characterTraits.ts — spends small coins
  first, breaks a big one, change in gp/sp/cp), used by rations and voyage fares. Reuse it for the gold-vs-platinum fee case.
- 2026-11-04 — trigger hit and mostly resolved: the shop system exists (CLAUDE-README "Shops"). A Mystic sells and buys
  runes (50 gp, lifestyle-scaled) and arcane/druidic focuses and cored wands. Still open: setting/removal fees are paid
  from gold only (weaponRunes.ts) — `payCoins` not yet used there.
- 2026-11-09 — runes are magic item designs now (CLAUDE-README "Magic items built from parts"). The ten built-in runes
  cost 400 gp (Uncommon), crafted runes are any price, and Mystics make rune templates to order. The Mystic table's
  Services row was updated to 400 gp. Fees are still gold only.

---

### NPC faces and frames: their lists are guarded by an in-process lock

**What we accepted:** `storage/npc-faces.json` (`api/npcFaces.ts`) is read-modify-written by generate and erase. Writes
go through one in-process promise queue (`updateFaceMap`), so two generations running at once (a minute each) can't
drop each other's set, but only within one API process. Faces are picked once at dungeon build and stored on the NPC's
block as `portraitSrc`. An erased face leaves older dungeons pointing at a 404, and the token falls back to the
no-image draw (`Canvas.tsx`).

**Why deferred:** there's one API process and one admin. A cross-process lock, or moving the map to the campaign-data
store, isn't worth building before either of those changes.

**Trigger to revisit:** the API running more than one process or instance; a NoSQL migration of shared catalogues;
admins reporting lost face sets.

**Progress log:**
- 2026-10-31 — entry created alongside the NPC Faces admin page.
- 2026-10-31 — frames added: `npc-frames.json` (`api/npcFrames.ts`) uses the same in-process queue. A frame deleted while a
  campaign still picks it just draws no frame (the image 404s).

---

### Continents: islands are scenery

**What we accepted:** the landmass makes 25–45 small islands (`shared/landmass.ts`). They're drawn on the hex map and
the World view, but nothing is placed on them, voyages only go continent to continent, and the hex map has no boats —
so no island can be reached.

**Why deferred:** Max (2026-11-01) — continents first; islands make the world map read as a world.

**Trigger to revisit:** players asking to land on an island; a quest or rumour that wants an island; voyages feeling
like there's nothing between continents.

**Progress log:**
- 2026-11-01 — entry created with continents and voyages.

---

### Voyages: no fights aboard, fixed fares and speeds, whole party only

**What we accepted:** a voyage event (`api/voyage.ts`) is played by the DM as a narrated scene — the brief forbids
COMBAT_INIT, since there's no battle map of a ship deck. Fares and speeds are fixed (ship 48 mi/day at 1 sp/mile,
airship 192 mi/day at 1 gp/mile — 2014 PHB/DMG figures, not checked against 2024), distance is to the far continent's
near shore from its seed ellipse, and only the whole party can sail (refused while split). Nobody can own a ship. A
party that boards short of rations goes hungry every night after the last one — a long enough crossing kills; the card
warns, it doesn't refuse.

**Why deferred:** Max (2026-11-01): keep it simple — public passage like an aeroplane, no ownership yet.

**Trigger to revisit:** a hostile voyage event that the table wants to fight out; 2024 figures differing; split parties
wanting to sail separately; ship ownership.

**Progress log:**
- 2026-11-01 — entry created with continents and voyages.

---

### Continents built in play: outside the lobby's failure list, mirrored into a saved adventure's map

**What we accepted:** a continent generated when the party first sails there (`continentGen.ts`) keeps its failures in
its own `worldgen-<id>.json` — the lobby's development Failures tab and retry button only read `worldgen.json`. A failed
step is retried on the next server start (`resumeContinents`). Its places go into `map.json` through `updateWorldMap`,
which also writes them into the saved adventure's copy of the map, if the campaign came from one.

**Why deferred:** continents in play are new; the retry-on-start covers a failure, and saved adventures from
continent campaigns don't exist yet.

**Trigger to revisit:** a continent stuck half-built across restarts; a saved adventure built from a continent campaign.

**Progress log:**
- 2026-11-01 — entry created with continents and voyages.

---

### Placed area targets trust the client

**What we accepted:** the server re-checks who is inside a self-origin template (emanations, cones, lines —
`targetsInArea`, combatHelpers.ts), so a client can't list targets beyond them. A placed area (Sleep, Acid Splash,
Fog Cloud...) still takes the client's target list as sent.

**Why deferred:** the origin's convention isn't settled — the HUD sends `resolveAoeOrigin`'s continuous point, the
spell tests and older callers a grid cell — and checking against the wrong one drops real targets (Sleep's 5 ft
sphere lost its second sleeper). Found 2026-11-03 building Turn Undead.

**Trigger to revisit:** one origin convention agreed (and the tests moved to it); or a player reaching past a
placed area's template.

**Progress log:**
- 2026-11-03 — entry created; self-origin areas checked server-side.

---

### Wild Shape is a sheet swap with a short form list

**What we accepted:** Wild Shape writes the Beast's Str/Dex/Con, Speed and attack onto the druid's sheet and puts it
back after (`shared/types/wildShape.ts`); AC, size and spellcasting read `character.wildShape`. Simplified: one attack per
form, no riders (a Wolf's Prone, a snake's grapple), no beast skill proficiencies, eleven CR 0–1/4 forms only (none for
level 4/8 yet), a hero's token stays one cell even as a Large form, and the hours-long duration isn't timed — it ends at
the next rest instead. The form stat blocks were written from the 2024 SRD from memory, not copied from a source file.

**Why deferred:** level-2 pass (2026-11-04) — the swap needs no change at the ~60 sheet readers; riders and token sizes
are each their own system.

**Trigger to revisit:** a Druid reaching 4 (CR 1/2 forms, 6 known); a player leaning on a form's trick; a shaped druid
outlasting its hours in one long exploration stretch.

**Progress log:**
- 2026-11-04 — entry created with Wild Shape.

---

### Languages: who's speaking is known for one NPC per line

**What we accepted:** an NPC's words are scrambled per listener (speech.ts) only on a DM line whose speaker is known:
the `[[SPEAKING_AS]]` NPC, else the one the group is in a conversation with. A narration that quotes two NPCs at
once uses that one speaker for every quote. Dungeon creatures take their stat block's languages or their type's and
people's defaults (no checklist call); world NPCs are decided once by a classifier call (npcLanguages.ts). No written
text, sign language or Comprehend Languages/Tongues mechanics yet.

**Why deferred:** 2026-11-04 language build — one speaker per line covers conversations, which is where talk happens.

**Trigger to revisit:** a scene where two NPCs who speak different tongues talk in one reply; a player relying on
Comprehend Languages; a creature that should (or shouldn't) know Common getting it wrong in play.

**Progress log:**
- 2026-11-04 — entry created with the language system.

---

### Roll DCs: a requested DC waits for the next roll of that skill

**What we accepted:** a DC the DM sets (`[[REQUEST_CHECK:Name|Skill|16,13]]`) is kept until that player next rolls
that skill or save, however long that is (rollDcs.ts). The travel watch's Perception/Survival rolls stay off the roll
stages — they're secret, and a Tactical Mind offer would give them away. Prompt-constant lists (the dungeon builder's
peoples, character concepts) are pinned to the SRD whatever content sources are on, so the cached prompt prefix
never moves with an admin toggle.

**Why deferred:** 2026-11-04 roll pipeline build — no evidence yet of stale DCs biting.

**Trigger to revisit:** a roll measured against a DC from an old, unrelated request; a campaign that wants non-SRD
peoples in its dungeons.

**Progress log:**
- 2026-11-04 — entry created with the roll stages and content sources.

---

### Character files: an edited file brings in whatever stats and gear it says

**What we accepted:** a character's sheet Download tab (and the creator's "Character Created" page) hands out a
`.character` file — its creation snapshot (`party/<id>/character_creation_snapshot.json`, written once by POST /party)
XOR'd and base64'd (`client/src/character-creation/characterFile.ts`). The creator footer's Upload loads it straight into
the draft. The key ships in the client bundle, so the obfuscation only stops casual edits: anyone who decodes it can set
any stats, gold, gear, spells or feats, and the creator takes them as they are. The only check on upload is the attribute
method — stats are cleared when this game doesn't allow how they were made, or when the file came from the Test Battle's
uncapped point buy (`uncapped`, set by the server from the campaign, not the client). Gold and shop gear carry over even
when this game's starting gold differs (Max, 2026-11-04: fine for now). Max accepted the cheating risk for now.

**Trigger to revisit:** public or competitive games, or a report of an imported overpowered character. The fix then is
either signing the file on the server (HMAC over the snapshot, checked on upload) or re-validating the uploaded draft
against the creation rules (point-buy cost, standard array, starting gold, shop prices) before creating.

**Progress log:**
- 2026-11-04 — entry created with the character file download/upload.

### Shops: pass-1 corners (non-healing potions, pack items sold by the piece, shopkeeper temperament, DM vs. stock)

**What we accepted (2026-11-04, shop pass 1):**
- Apothecaries sell only the four healing potions — the only potions whose effect the engine applies (`healDice`).
  Climbing, Resistance, Heroism, Water Breathing etc. need their effects wired first.
- A pack item (arrows, lockpicks) sold to a shop is paid per piece and vanishes — it doesn't go back on the shelf,
  since stock lines are whole packs.
- Haggling reads the shopkeeper's saved temperament only; one never read (a keeper first met at the counter) haggles
  at greed/bargaining 0.5 — no model call to guess one.
- The DM narrates the shopkeeper with no sight of the stock (told not to list it), but can still invent an item or a
  price in prose that the overlay doesn't have.
- Haggle results are plain System lines; the DM doesn't narrate the keeper's reaction.

**Why deferred:** each needs its own system (a potion effect system; partial-pack stock lines; a temperament guess on
first meeting; the stock in the DM's live state, which costs prompt cache) and pass 1 was the shop itself.

**Trigger to revisit:** players asking for other potions; a bowyer visibly short of the arrows players sold it; every
haggle feeling the same; a DM line naming stock or prices the overlay contradicts.

**Progress log:**
- 2026-11-04 — entry created with shop pass 1.
- 2026-11-11: Alchemy (CLAUDE-README "Alchemy — potions built from parts") wires non-healing potion effects. Apothecaries now stock the Common and Uncommon potion templates and brew the rest to order. Poisons aren't sold.


### NPC naming: a placeholder takes the first new name its reply notes

**What we accepted (2026-11-04):** someone talked to before they're named ("the shopkeeper") becomes the person the
DM names (`session-processor/npcNaming.ts`). The signal is SPEAKING_AS switching to a new name, or failing that the
first NPC_BUILD for a name nobody has a record of. That fallback can't tell the speaker from a stranger they mention
in the same first reply ("Old Fenwick dropped it off" → the shopkeeper becomes Fenwick). A name that already has a
record is only taken from SPEAKING_AS, so known people are safe.

**Why deferred:** a dedicated "this speaker is now named X" tag is another thing the narrator must remember, and the
DM already names people through NPC_BUILD reliably; one bad rename is one NPC with the wrong name, not lost data.

**Trigger to revisit:** a shopkeeper or bystander taking the name of someone they mentioned; then add a naming tag
(or a cheap classifier check) and drop the NPC_BUILD fallback.

**Progress log:**
- 2026-11-26 — a talk opened with a placeholder ("the man") now tells the DM to name them in SPEAKING_AS from that reply (`actions.ts` talk): before, a DM that never named them left "the man" as the NPC for a whole sale.
- 2026-11-04 — entry created with the placeholder rename.

---

### Resolve meter: values tuned on paper, not on play

**What we accepted:** Heroic Inspiration is a full Resolve meter (`shared/rules/resolve.ts`, cap 500). Seventeen modes charge it at once in fights (`RESOLVE_GAINS`, `api/src/combat/stateEngine/hooks/ResolveHook.ts`), sized so a typical fight earns ~170, about one Heroic Inspiration per 3 fights. That pace is an estimate (≈4 turns, 3 hits dealt, 2 taken, a kill and a win per hero), never measured. Bulwark counts any AC raise that turns a hit into a miss (Mage Armor as much as Shield), not only a reaction taken. A broken body part's condition (head break) carries no source, so it pays Defiance but no Cunning. The per-mode tally Dev Tools shows is in memory: it resets on a server restart (the meter itself is saved).

**Why deferred:** Max (2026-11-05): "Sure for now go with that" — real play will show the pace.

**Trigger to revisit:** Dev Tools' Resolve panel shows heroes filling it much faster or slower than every ~3 fights, or one mode (Bulwark, Kinship) dominating the tally.

**Progress log:**
- 2026-11-05 — entry created with the first values.

---

### Resolve number reaches the player's browser

**What we accepted:** players never see the Resolve number in the UI — only whether Heroic Inspiration is ready (character sheet badge, the `character:inspiration:update` boolean). But the character record the client fetches still carries `resolve`, so it can be read from the browser's network tab. The Dev Tools panel's route (`/api/debug/resolve`) is DEBUG_MODE-only.

**Why deferred:** a curious player learning how close they are changes nothing mechanical; stripping one field from every character payload (`publicCharacter`) isn't worth it yet.

**Trigger to revisit:** players start gaming the meter from the number, or the character payload gets a server-only field list anyway.

**Progress log:**
- 2026-11-05 — entry created.

---

### Nemesis creation is loose: Max wants a 10-check gate (RESOLVED 2026-12-14: 20 questions, 15 to pass)

**What we accepted:** a nemesis is made whenever the DM emits `[[NEMESIS_CREATE]]` (`api/src/effects.ts`, the `nemesis_create` handler), capped only per target (`NEMESIS_CAP_PER_TARGET`). Max (2026-11-06): nemesis creation should run through 10 yes/no checks, and only a villain who passes all 10 becomes a nemesis. He hasn't defined the 10 checks yet. Until then, quest plans never create a nemesis: a villain who escapes a planned quest becomes an undiscovered follow-up quest instead (`quests/progress.ts` `settleQuest`).

**Why deferred:** the 10 checks are Max's design and aren't written down yet.

**Trigger to revisit:** Max defines the checks, or play produces a nemesis that clearly shouldn't be one.

**Progress log:**
- 2026-11-06: entry created while building quest plans. The quest loose-end path is the first caller that would use the gate.
- 2026-12-14: resolved. Max set the gate at 20 yes/no questions with 15 to pass (not 10 of 10), built as
  `api/src/nemesis/gate.ts` (CLAUDE-README "Nemesis gate"). It covers every AI path that makes a nemesis: after a
  fight, a boss fleeing its finale (no longer automatic), and session triage (which used to write nemesis files with no
  record). Quest villains stay follow-up quests by Max's choice. Still open from this: a nemesis made by triage gets the
  default stat block, and the gate judges only what the evidence and the triage reason say, so a triage pass that
  pins a scene's acts on the wrong thing gets that thing judged (seen on the local Qwen: the book in a scene was
  credited with the voice's acts and passed 17/20).

---

### Quest plans: what's simplified for now

**What we accepted** (`api/src/quests/`):
- **"The town remembers" is notes, not numbers.** The giver's `NPC_REL` gets +10 per hero, and a line goes into the giver's and the town's notes. There is no settlement or faction standing that changes prices or the help people give.
- **The haggle check isn't enforced by the engine.** `QUEST_REWARD` is capped at what the giver can pay (`capReward`), and the narrator is told the Persuasion DC needed to go above the offer (`haggleUpDc`). But the engine doesn't check that a roll passed before it accepts a higher amount.
- **The hard choice is read after the fact.** Which way the party chose is decided from the chat log when the dungeon ends, or when a quest whose loose end needs the villain free is signed off. There's no tag for it.
- **Walking out of a dungeon:** the quest stays at the climax stage, rewritten to say things got worse. Going back in reopens the stored dungeon, but its threads already ended as "Party abandoned mission", so the quest can only be closed with the DM's `QUEST_RESOLVE`.
- **Quality depends on the model's effort.** On the local 20b at low effort, every probe plan passes the engine checks (12 of 12, `experiments/quest-plan/probe.ts`). About a third still have a tangled truth or a choice that's really tactics. Medium effort reads clearly better at 2–3× the time (`report.openai_gpt_oss_20b.medium.md`).

**Why deferred:** each needs a design call or real play data first. The core loop (plan → leads → site → dungeon → next step → pay) works without them.

**Trigger to revisit:** players ask what their reputation is somewhere; a haggle goes past the offer with no roll; a dungeon is abandoned and its quest gets stuck; or playtests show muddled quest truths often enough to raise the effort for `questGeneration`.

**Progress log:**
- 2026-11-06: entry created with the first build.
- 2026-11-06 (later): the giver's ask is checked for errands. `checkPremise` rejects a `wants` built on chore verbs (`ERRAND` in `quests/plan.ts`: measure, carry, fetch, deliver, sign the…) and retries. It is a word list, so a fair ask that uses one of those words ("carry the relic past the wyrm") is retried too, and after 3 tries the quest has no plan. **Revisit** if `planning-stats.json` shows quest premises failing, or a playtest quest turns up unplanned: swap the list for a cheap classifier call. Old worldgen quests (written before `PARTY_JOB`) are still errand-shaped, and they're the ones most likely to hit this.

---

### Spell scrolls: what's simplified for now

**What we accepted (2026-11-07):**
- **The scroll's DC and attack bonus only last for the cast itself** (`readScroll`). A sustained spell's later turns, such
  as Witch Bolt's arc, use the reader's own numbers. Saves the hooks repeat use the DC captured when the spell was cast, so
  they're right.
- **Smites and other spells paid on the next hit can't be read from a scroll.** Their slot is spent after the scroll's
  cast is over.
- **Mystics stock any spell with combat metadata.** Above level 1, a spell may be only partly wired in the engine, so a
  scroll of it can cast less than its text says.
- **Reading a scroll out of a fight by chat spends no action**, the same as a cast typed in chat.
- **Last week's scrolls go when the week turns,** including one a player sold in, because a stock line doesn't record where
  it came from.
- **Character creation doesn't hand out Calligrapher's Supplies,** even to the Scribe or Sage backgrounds, which are
  proficient with them. They have to buy a set.

**Why deferred:** each is a corner of a working first pass, and play hasn't shown any of them mattering yet.

**Trigger to revisit:** a scroll-cast concentration spell visibly using the wrong DC; players wanting smite scrolls;
a scroll of a level 2+ spell doing nothing; or a Scribe asking where their supplies went.

**Progress log:**
- 2026-11-07: entry created with the scroll build.

---

### Crafting pass 1: what's simplified for now

**What we accepted (2026-11-07):**
- **Commissions can't be haggled.** They're paid at the shop's sell price.
- **Booksellers don't take commissions for Spell Scrolls.** Only the recipes in the catalogue can be ordered.
- **Alchemist's Fire, Antitoxin, Acid and poisons aren't craftable.** The engine applies no effect for them yet, so making
  them would hand out items that do nothing.
- **The tool-to-item mapping is from memory of the 2024 PHB's Craft lists, not checked against the book.** Every tool is
  made with Tinker's Tools, and the Shield with Smith's Tools.
- **Supplies show their base price in the Crafting overlay.** The shop charges its lifestyle price.
- **A town with no matching shop has nowhere to buy supplies.** This is intended (Max), not a gap.
- **Downtime runs only to 22:00 of the same day.** Several days in a row means taking Day repeatedly, with Long Rests between.

**Why deferred:** pass 1 is the loop of prepare, buy supplies, work, and collect. Each of these needs its own design or
real play first.

**Trigger to revisit:** players wanting to haggle on orders; a scroll commission asked for; a potion effect system being
built; a tool mapping that looks wrong at the table; or multi-day crafting feeling like a chore.

**Progress log:**
- 2026-11-07: entry created with crafting pass 1.
- 2026-11-11: Potion of Healing moved out of Consumables into the Alchemy tab. Alchemy can make ingested poisons now; Alchemist's Fire, Acid and Antitoxin as thrown or coated items still can't be made (no throw path; laterbase "Alchemy potions").

---

### Magic items from parts: what's simplified for now

**What we accepted (2026-11-07, crafting pass 2):**
- **Part costs and the rarity bands are calibrated on 8 templates only.** A free design can find a combination that's
  cheap for its strength (a big area plus a hard condition, for example). The cap stops the extremes.
- **Attuning is instant.** The 2024 rule that it takes a Short Rest isn't modelled; attuning is only refused in a fight.
- **Periapt of Wound Closure stabilizes on dropping to 0 HP.** The rules have it stabilize at the start of each dying turn.
  The "doubles Hit Dice healing" part is a narrative part the DM plays out.
- **A Flame Tongue's light is always on while it's working.** There's no bonus action to ignite it.
- **Out of a fight, powers and spells only spend the charge.** The DM narrates the effect; nothing applies mechanically.
- **Wondrous items don't use equipment slots.** Being carried loose counts as worn. The ten accessory slots on the sheet
  are still empty placeholders.
- **`requires` checks only the character's own tool and skill lists.** It doesn't count tools granted by class or
  background (`fixedTools`). rules/srd.ts can't load early enough for magicItemEffects.
- **Mystics don't sell template items, and the Planning VDM doesn't make loot from parts yet** (Max: keep it simple).
- **A design is lost when the page reloads.** It's kept while the overlay is closed, not saved.

**Why deferred:** each needs real play first, or is its own feature (accessory slots, loot from parts).

**Trigger to revisit:** a player finding a broken-cheap design; attunement being swapped mid-dungeon without
consequence; players asking Mystics for magic items; the DM wanting to drop loot built from parts.

**Progress log:**
- 2026-11-07: entry created with pass 2.


### Questline goals: what a small model's judge can't hold (2026-11-10)

**Accepted:** goals are checked by word lists (orders, the party as actor, pay, feelings — `quests/goalRules.ts`) and,
for a quest just taken, one small judge call (`quests/plan.ts writeGoals`: part of the job? checkable? not settling
up?). On gpt-oss-20b that leaves about 1 run in 4 with one goal a bit broad ("the feast proceeds without
interruption", "future discrepancies are prevented"). The checker's next-quest goals and the dungeon generator's
strand goals get the word lists only — no judge — to keep a call off every quest's end and every dungeon. After three
judge rounds, the last goals that passed the word lists stand rather than leaving the quest unplanned.

**Why deferred:** a stronger model for the goals pass and judge is a cost decision; the broad goals that slip through
still work for the checker (it can tell whether they came true).

**Trigger to revisit:** players seeing questlines that never complete because a goal reached past the job; a judge
`never passed` line showing up often in the debug log; the dungeon probe's strand goals reading as means, not ends.

**Progress log:**
- 2026-11-10: entry created with stage 3 (docs/QUESTLINES.md). 20b probe: 19/20 plans built, 14/19 with clean goals.
- 2026-11-11: stage 5 tuning. The checker's met/blocked confirmation is one extra call per questline goal it claims
  settled (up to three check rounds when one is sent back). Left on 20b, about 1 ending in 30 is still misread (a
  villain let go read as the questline done; a lost questline read as nothing) — the suites (`experiments/questlines/`)
  are where to watch it. "known to <someone>" goals now lose the "to …" instead of going back.


### Alchemy potions: what's simplified for now (2026-11-11)

**What we accepted:**
- **Potion effects with no engine yet:** climb and swim Speed, water breathing, and setting an ability score (Giant
  Strength) are recorded on the drinker and shown to the DM in the party summary, but nothing in the engine reads them
  (no Strength 21 on attack rolls). The same goes for the narrative parts (Growth's enlarge, Speed's haste action).
  Max: "get them in, log it, we'll get to it." Flying and darkvision are wired (2026-11-11).
- **Height is geometry now (2026-11-11), with these corners:**
  - Areas other than a sphere are a column, not true 3D: a cone doesn't widen as it rises.
  - Changing height on the dock costs no movement.
  - Ally targeting on the client is flat (allies are keyed by name); the server catches it.
  - Enemies can't fly.
- **A spell's lasting effect only lands on party members.** Fly or Darkvision cast on a creature or summon does nothing
  (the effect lives on the character sheet).
- **No throwing or splash (BG3), and no non-poison oils.** A poison can be drunk, given to a party member, or put on a
  weapon or ammunition. Slipping one into an NPC's drink is the DM's to narrate, with no engine roll.
- **Coatings ride the attack handler's hits only.** They don't ride Opportunity Attacks, and coating from chat
  ("I coat my blade") or by NPCs isn't wired. There's no choosing plain arrows over coated ones: coated fire first.
- **Invisibility doesn't end on attacking or casting.** It ends at its hour, the same as the Invisibility spell today.
- **Out of a fight, a poison can't drop anyone below 1 HP** (dying needs a fight's death saves). Its damage out of a
  fight also ignores the drinker's resistances.
- **Advantage parts cover ability checks only**, not saving throws (that needs a save-mode hook).
- **Potion hooks don't survive a server restart until the hero next joins a fight.** This is like spell buffs, but the
  potion entry itself persists. Out of a fight after a restart, a Bless die and check advantage are missing until then.
- **Crafted potions don't stack** in the pack: each project's potion has its own id.

**Why deferred:** each needs its own system (movement modes, senses, ability overrides, a thrown-item path) and pass 1
was the potion system itself.

**Trigger to revisit:** a player flying or seeing in the dark and the grid or lights not agreeing; players wanting to
throw or coat; a poison plot that needs an NPC to drink.

**Progress log:**
- 2026-11-11: entry created with the Alchemy tab (CLAUDE-README "Alchemy — potions built from parts").
- 2026-11-11: the server checks a player's weapon reach and range in full (flat and height, out to long range). A
  creature's attack keeps only the height floor: its flat reach is the tactics', and it never comes from a client.
- 2026-11-11: height counts for reach, range, Opportunity Attacks, areas, ground hazards and the AI (CLAUDE-README
  "Height counts in reach and range"); remaining corners listed above.
- 2026-11-11: flying (Flying condition, take off, fall on ending) and darkvision (`characterSenses`) wired for potions,
  wondrous items and the Fly and Darkvision spells; height-as-geometry and creature targets logged above.
- 2026-11-11: poisons can now coat weapons and ammunition (one hit, or dry after a minute); the coating limits above
  replace "drink only".
- 2026-11-12: an attack can now name the ammunition stack it fires (`ammoId`, special heads' inventory Fire button).
  Coated stacks still fire first by default; picking plain over coated can reuse `ammoId` when wanted.

### Special ammunition heads and Wet: what's simplified for now (2026-11-12)

**What was accepted:**
- **Lightning arcs only from a Lightning head.** Wet adds +1d4 to any Lightning hit, but the "arcs to every Wet creature
  within 10 ft" part is the head's own; Shocking Grasp, Witch Bolt and the rest don't arc.
- **No water on the ground.** Wet lives on creatures only: Rain soaks who is in the cube, nothing puddles, and a Water
  head leaves no surface. A creature walking into rain later isn't soaked.
- **Wet is combat-only in practice.** Its 2-round timer runs on fight rounds; Wet ends with the fight, and a Rain cast
  out of a fight wets nobody.
- **Create water (the container mode) doesn't soak anyone** — only Rain does (RAW: the container mode fills a container).
- **Burning ground from a Fire head is a save-on-entry hazard** (Dex 13 or 1d4 Fire), not the Burning condition itself.
- **No ammunition recovery** after a fight, for any ammunition; special heads would never be recoverable anyway.
- **Shop stock odds and counts for heads** (`SPECIAL_ODDS`/`SPECIAL_MOST` in api shops/state.ts) are a first guess.
- **Boss setbacks can soak heroes Wet.** `setback-pool.ts` (2026-11-12, 50 bosses): "wet" picked once in 95 setbacks,
  by a frost boss for its slippery ice (where prone would read truer); commands 90/95 first try, nothing broken.

**Why deferred:** each is its own system (water cells, spell-by-spell arcs, ammunition recovery); pass 1 was the heads
and the condition.

**Trigger to revisit:** players asking why their Shocking Grasp didn't arc; a water-heavy dungeon; the setback pool
showing models misuse "wet"; shops feeling too generous or too stingy with heads.

**Progress log:**
- 2026-11-12: entry created with the special heads (shared `types/ammoHeads.ts`, api `runtime/ammoHeads.ts`, `runtime/wet.ts`).
- 2026-11-12: setback pool re-run on gpt-oss-20b with Wet in the vocabulary (result above).

### Conditions: the parts the engine doesn't apply yet (2026-11-12)

**What was accepted:** writing the Info overlay's condition list (shared `types/conditionInfo.ts`) turned these up; each is
said in its "Here:" line rather than built now.
- **Paralyzed, Stunned, Unconscious, Petrified:** no automatic failure on Strength and Dexterity saves; no Advantage on
  attacks against them (`targetModeSources` only knows Prone, Restrained, Blinded, Dodging); no automatic Critical Hit
  from within 5 ft (Paralyzed, Unconscious). Petrified's resistance to all damage and Poison immunity aren't there either.
- **Incapacitated:** can't speak, and Disadvantage on Initiative, aren't enforced.
- **Charmed:** the charmer's Advantage on social checks is left to the table.

**Why deferred:** found while describing the conditions, outside the Info pass; each is a small engine change (a save
gate in `rollSavingThrow`, a line in `targetModeSources`, a crit check in the attack paths).

**Trigger to revisit:** Hold Person, Sleep or a Stun landing in play and the fight not feeling the condition; a player
reading the Info line and asking why.

**Progress log:**
- 2026-11-12: entry created with the Shortcuts and Info overlay.
- 2026-11-12: fixed the same day, at Max's ask. Str/Dex saves fail outright (`failsSaveOutright`, in `rollSavingThrow`
  and the spell-save loop); Advantage against the four (`targetModeSources`); a 5 ft hit on Paralyzed/Unconscious crits
  (`critsFromClose`, player weapon/spell, creature attack, Opportunity Attack); Petrified resists all damage and is
  immune to Poison and Poisoned; Unconscious adds Prone; Incapacitated rolls Initiative with Disadvantage and can't cast
  Verbal spells; a charmer's parley roll has Advantage. Left: an Unconscious creature keeps what it holds, and Charmed's
  social Advantage outside a fight is the DM's. Test: `api/src/combat/conditions.test.ts`.

### Autoplay: a weak player, a noisy judge, heuristic detectors (2026-11-22)

**What was accepted:** the background playtester (`packages/api/experiments/autoplay/`, plan in `docs/AUTOPLAY-PLAN.md`)
was built in one pass with these limits:
- The bot is the local 20b reading the chat as a player sees it. It finds mechanical breaks (tags dropped, effects that
  never land, stalls, errors) far better than taste problems; "this NPC line makes no sense" still needs a person.
- The judge (`judge.ts`) is the same 20b. Its findings are severity `judge`: leads, with false positives.
- Every run is on 20b with image generation, TTS and paid keys off (`localOnly.ts`). A finding may not reproduce on the
  paid chain, and a paid-only problem won't show up.
- `nameBeforeIntro`, `timeWithoutEvent`, `deadlineLapsed` and `boardNotMentioned` are regex heuristics. `deadlineLapsed`
  reads "HH:MM tonight/tomorrow" against world day 0, which only holds for quests written at world generation.
- The audit matches log lines by time window. A dev server writing to the same day log at the same time adds its own
  `[ERROR` lines to a run's report.
- The character loader (`characters.ts`) copies the creator's POST body by hand; a field added to
  `PlayerCreatePage.tsx` `handleCreate` is missing from bot characters until copied over. No portraits.
- Combat play (phase 3: one chat line per turn, then `combat:turn:end`) was not exercised by the stub dry run; it is
  first tested on a real 20b run. Polls are answered with their first option.

**Why deferred:** first pass at an unattended playtester (Max, 2026-11-22) — prove the loop finds real issues before
tuning any of it.

**Trigger to revisit:** a run's report is mostly false positives; a fight hangs the runner; the ledger fills with
`open` findings nobody triages; Max wants the audit to run after every real session (a hook in `endSession`).

**Progress log:**
- 2026-11-22: entry created with the build. Audit of veyr-c2's 2026-11-22 session: 17 findings, including the dropped
  QUEST_ADD, the dropped reward, the npcMemory digest crash, "Oren" before introduction, the Pell/Oren name clashes and
  three lapsed quest deadlines. Stub dry run of `play.ts`: 4 turns, session end and cleanup all ran.
- 2026-11-22: first live 20b run (veyr, Ifrit, haggler, 15 turns, 8.5 min). It found real bugs the first detector set
  missed — a quest opened three times, the classifier accepting notices nobody mentioned and handing over a potion
  unasked, coin taken from the hero while the words paid him, the scene restating one offer eight times. Added
  `duplicateQuest`, `repeatedReply`, `coinWrongWay`, `unseenCommand` (all four fire on that run, none on veyr-c2);
  the judge gained `repetition`, `stalled`, `tags_contradict` and sees DM tags (now catches the loop, still not the
  coin flip); the bot no longer repeats its own lines or leaves a "Name:" label inside quotes, and the haggler persona
  is the one being paid.
- 2026-11-22: second live run (same setup, 20 turns, 9.2 min). The DM answered three board reads with only a count
  ("a wooden board with 5 missives") and no notices, then argued with itself out of character about 5 vs 4; the
  classifier took Old Farmer Jorin's notice off a notice the bot had made up; a haul-for-coin offer ran as a recruit and
  `recruit:npcTemperament` crashed on a curly quote (same class as the npcMemory digest crash). Added `emptyBoardRead`;
  `repeatedReply` now counts OOC asides; `unseenCommand` matches whole words (it had read "old" in "gold" as a mention).
  The bot invented notice text: it's now told never to make up what a document says.
- 2026-11-23: game fixes from both runs. `parseLlmJson` falls back to the JSON inside a prose-wrapped answer (the
  npcMemory/recruit crashes — assumed prose around the JSON, the raw replies weren't logged); taking up an offered job
  again from the same person reuses the copy they gave (`quests/effects.ts`); the action classifier's accept and give
  are held to what the moment holds (`putToParty`, actionClassifier.ts: a job named in the recent talk or offered by the
  one talking, a notice just after a board read or with its poster named, a give only of an item the player named).
  Correction: "board read shows only a count" was the runner's gap, not the game's — the notices open in an overlay
  (`board:open`), which the bot now reads; `emptyBoardRead` removed. The coin flip was the bot offering to pay; a
  CURRENCY_ADD to an NPC is a no-op by design and no longer reported. Not fixed: a haul-for-coin offer classified as
  recruit, and the narrator repeating the same OOC question.
- 2026-11-23: run 4 (fights and dungeons skipped as won, `AUTOPLAY_NO_FIGHTS`): the fixes held. Found a clerk by the
  board dealing a notice's terms as if he'd posted it — narrator rule "Only the poster deals" (Missives section); and
  directions to the poster's house told as "in Cairnminster" (the notice's destination) — the directions line now names
  the town. Runner: waits for the DM's line after a roll or a player line; role names ("cart driver") no longer count
  for `nameBeforeIntro`.
- 2026-11-23: run 5. The poster rule held (a bystander sent the player to the poster). Found: the hidden-quest
  "someone else offering it" check compared the talk's name ("Oren Beck") to the quest's slug, so a giver offering his
  own job got a copy of it — fixed (`quests/effects.ts`, slugged); a notice was taken because the opening line said
  "missive board" — the gate now needs the game's own read line (`boardReadLine`); coin was given on a promise
  ("I'll pay you … once you finish" + CURRENCY_ADD) — currency rule now says handed over, not promised, and
  `coinTooSoon` reports it. Still seen, not fixed: the narrator calls the board empty and reads notices out despite its
  rules; a check rolled for wrestling a wagon (Perception) and the DM asking OOC what it was for.
- 2026-11-23/24: phase 4 scenario suite running (experiments/autoplay/suite.ts). board-read 3/3, missive-take 2/3.
  Game fixes from the runs: stale "(Nothing posted — improvise notices)" boards healed before the DM reads them and at
  session start (`healBoards`); classifier guards and backups in `fromClassifier` — a board read only when the words are
  about the board, a look over postings/flyers is a read, a read with a question on the end is still a read, use/give
  only of a named item, a notice taken only by name (`noticeNamed`, scored), commands de-duplicated (two takes raced),
  directions kept beside a board read, a notice named and taken on right after a read is accepted (MISSIVE_TAKE backup),
  "where can I find <Name>" runs directions (`whereTo`); a notice's quest stays its poster's whoever is being talked to;
  `resolverHere` compares slugs (hand-ins were dropped while talking to the giver); talking to a known NPC who lives
  elsewhere doesn't conjure them; a street named as a destination isn't a rolled building ("Mews" read as a stable);
  the narrator's own notes in its prose are asked again (`notesLeak`); planner: a quest tied to a wilderness site comes
  to a head there, and new sites never land on the map's origin. Backups added: QUEST_HANDIN (coin from the one a
  finished job is owed by is its hand-in), QUEST_REWARD (`rewardFromSpeech`: the giver's spoken price), EVENT_ADD
  (`repairMissedEvent`, one narrow model pass when a reply fixes a time). Accepted: `rewardFromSpeech` skips a giver
  with more than one open quest; the hand-in backup only fires when the narrator gives coin; CURRENCY_REMOVE still
  floors at 0 (losses), so the DM taking pay from an empty purse is a narrator-rule miss, not an engine one. Harness:
  one-run lock (two suites at once doubled every result), transcripts saved, split two-pass log lines read whole.
- 2026-11-24: session paused (usage). Last suite: board-read 3/3, missive-take 2/3, job-in-talk / directions /
  hand-in 1/1 each (hand-in passed through the QUEST_HANDIN backup). Added since, selfchecked but not yet re-run in
  the suite: QUEST_ADD backup (`COMMITS` — "I'll take it" / "deal" to the one giver being talked to accepts their
  offer); TRAVEL backup (`arrivedAt` in `townDirections.ts` — narration that walks the party into a known lit place of
  their town by name moves them there; wired after effects in `session.ts`); a `use` no longer removes the item twice.
  All touched selfchecks pass. Next-run list in `docs/AUTOPLAY-PLAN.md` ("Next run").
- 2026-11-25: rounds 1–2 on 20b. Round 1 0/6, round 2 haggle 1/1, the rest failing on new causes. Fixed since:
  seeking a present NPC by name starts a talk (not a Perception roll); RECRUIT backup (`COMES_ALONG` — "come with
  me", "you're coming with me"; threat = Intimidation; not yet talking, it starts the talk with the one named too);
  invented skill names map to real ones (`realSkill`: "Lockpick" rolled NaN); event repair never from the opening
  narration, "until about seven" read, a deadline told twice kept once; `arrivedAt` ignores quoted directions and
  passing by, and reads the place named in the next sentence; `whereTo` reads "where I can find"; more DM notes
  leaks caught; CONVERSATION:LEAVE backup (`partsFromTalk` in `actions.ts` — a goodbye, or the speaker waiting on
  their own till a time, ends the talk before the line is read, so the wait runs); a grab of a carried item held out
  to someone is a give, and a grab of what is already carried is dropped (two Brass Keys); an address ("number nine
  on Fern Anvil Row") is the place at that number or the street, never a rolled building; EVENT_ADD's fallback place
  reads the group's own scene while split. Harness: haggle/dungeon-quest wait for a reward set that step; the fixture
  rewrites Candle Court's and the Split Bell's stale hooks; `timeWithoutEvent` counts the repair; `coinTooSoon`
  allows an advance. Accepted: `partsFromTalk` ends a talk on any goodbye in the player's line, even one asked
  about; a grab of a second identical item needs "another/spare/extra" in the words.
- 2026-11-25 (round 3): haggle 1/1, items 1/1; meet-at-time, recruit, dungeon-quest, find-poster failed. Fixed since:
  a backup's command stands when the classifier's own command beside it fails validation (it took the recruit with
  it); WAIT backup (`selfWaitUntil` — "I'll wait … at 19:30 / 10 p.m. / until midnight" waits; "until ten" stays the
  classifier's, morning or night being the scene's); "any notice" on the board is a read; TRAVEL classifier backup
  (`placeGoneTo` — "I … head for <listed place>"); `arrivedAt` keeps a sign's few quoted words. Harness: dungeon-quest
  starts at Candle Court (from the Weigh House the bot took that board's jobs twice). Accepted: backups skip
  validation when they stand alone; a wait backup drops a talk or roll beside it.
- 2026-11-25 (round 4, `suite-20261125-064105`): 0/6. Harness race found: the missed-event repair runs after the
  reply, the runner checked first and deleted the scratch campaign, and the late event was dropped ("no place or
  person") — repairs now count in `state.repairsInFlight` and `settle` waits on them. Game fixes: GIVE backup (a carried
  thing named and held out, with no grab at all); USE backup (drinking/eating one's own usable thing by name — the
  narrator's ITEM_REMOVE spent the potion with no healing); recruit names who from the classifier's own talk; a notice
  taken by naming its poster away from the board needs the job in the words ("I glare at Mara" took her notice);
  `arrivedAt` skips "out from X"; RUMOR backup (`heardOf` — a world-map place not yet heard of, named in full, case kept).
  Noted, not fixed: the DM invents jobs with no giver (an unnamed guard's escort); Tessa paid the haggled 5 gp up
  front (CURRENCY_ADD at the deal) — the hand-in may pay twice; "I'll go alone" accepted the talked-with giver's job;
  "set off toward <street>" got directions + Perception and no move. Accepted: a give/use backup reads any word of
  the item's name (a "coin" line against a carried "coin purse").
- 2026-11-25 (round 5, `suite-20261125-084353`): find-poster 1/1; meet-at-time's event now lands (the race fix held).
  Fixed since: coin up front from the giver of the one open, unpaid job being talked over is an ADVANCE
  (`coinFromGiver` in quests/effects.ts, `QuestReward.advanceCp`) — kept, and taken off the hand-in; the haggle check
  now allows coin up front only as a recorded advance. WAIT backup waits for the next event (`until: 'event'`) on "I'll
  be waiting … when/until/for …" with no time; "safe travels" ends a talk. A notice taken by its poster's name needs the
  job in the words even right after a board read ("Safe travels, Mara" took her notice). The classifier scene lists
  the NPCs whose "Found at" is this place (the start scene names nobody, so "Mara Doss! Where are you?" at her own
  Weigh House never opened a talk). A give's receiver skips a talk "to anyone". Accepted: every classifier turn now
  reads every NPC profile in the campaign to find who lives here — fine at tens of NPCs, revisit when a campaign holds
  hundreds (see the NPC/faction size entry). Noted: "I follow your lead, Mara" was the classifier's own recruit.
- 2026-11-25 (round 6, `suite-20261125-102637`): haggle 1/1, recruit 1/1, find-poster 1/1 (2 in a row). Fixed since:
  someone here (in the scene, or living at this place) asked the way to or asked after by full name is met — the
  talk is with them, the directions and a stranger's talk dropped ("where might Mara Doss be?" at her own Weigh House
  walked the party to a made-up stall). Harness: meet-at-time's "a time was fixed" check reads "around"/"after" too.
  Noted, not fixed: the missed-event repair read "around six-thirty" said in the evening as 06:30 (a second repair
  next turn set 18:30) — an hour with no am/pm is the model's guess; the meet-at-time bot said "I shall be ready …"
  and never waited.
- 2026-11-25 (round 7, `suite-20261125-114948`): recruit 1/1 (2 in a row), items 1/1; dungeon-quest reached step 3.
  Fixed since: an accept of an offer id nobody listed is dropped, so the notice backup still takes the named one (20b
  made up an id and "I pull Oren Beck's notice free" came back as other); a notice named only by words of its text
  needs take-on words too ("I set myself down beside the beeswax wagon" took Mara's); a classifier recruit needs some
  words of asking along (`ASKS_ALONG` — "I follow your lead" and "if you know a ranger, I'll pay them double" each
  recruited the one talked with); WAIT backup: "I settle in to wait" waits, and an hour said without am/pm ("until
  half‑past eight") is the pending event's at that hour (`ClassifierScene.pending`); FIXES_TIME reads "half‑past"
  with any dash. Noted, not fixed: asked where the lamplighter went, Oren (a planned informant who knows Splitcap
  Cave) whispered a made-up clearing — unclear whether his "What they know" notes were in the narrator's context
  that turn; the haggle bot took an invented escort job from a nameless clerk.
- 2026-11-25 (round 8, stopped after haggle — moved to the classifier probe, docs/AUTOPLAY-PLAN.md): haggle failed for
  no QUEST_REWARD when Mara held firm at the fee already recorded — harness: the step now also passes when the giver
  says the recorded fee again. Noted, not fixed: Mara's first offer came with [[CURRENCY_ADD:10:silver]] before any
  quest existed — `coinFromGiver` only counts an advance on an open job, so that coin is paid outright and the hand-in
  would pay the 10 sp again. Revisit if a probe or play shows the narrator paying at the offer often.
  Update 2026-11-25 (narrator probe): seen 1 run in 5 at Tessa's offer; now mitigated — `coinFromGiver` takes coin from
  someone with no open job as an advance on their one planned job with set pay. Still paid outright when they have
  none planned, or more than one.
- 2026-11-25 (final `REPEAT=3`, `suite-20261125-135809`): 5/18 — recruit 2/3, items 2/3, haggle 1/3; find-poster and
  meet-at-time 0/3 each. Fixed since: the classifier scene listed only places *heard of* (`known`), not those shown on
  the town map (`revealed`) — "heading for the Split Bell", on the map from the start, had nowhere to go (find-poster
  0/3; rounds 5–6 passed only because their poster's place had been rumoured); WAIT backup reads staying put till
  something ("I'll remain near the door until sunset", "I settle into the chair … until our meeting"); a drink named
  only by its container is the one potion carried; just after a read, a line that speaks to someone is the talk, not
  another read; a travel beside a board read wins. Harness: a recruit refused outright (no chat line, the DM is told)
  counts by the game's own [recruit] log line; a giver who holds firm at the recorded fee passes the haggle steps
  (`heldFirm`, haggle and dungeon-quest). Noted, not fixed: dungeon-quest — Tessa paid 10 sp with her first offer and
  only tagged QUEST_ADD ten turns on; the site is still never named by an informant; the haggle bot dealt with a clerk
  speaking for Mara; a bot said "walk toward the inn" for a watch platform (an inn was rolled, as the words said).
- 2026-11-25 (re-run find-poster + meet-at-time `REPEAT=3`, `suite-20261125-154441`): 0/3 each, now on phrasing and
  narration rather than mechanics. Fixed since: a failed classifier call (bad JSON twice) still runs the backups; a cast
  needs its spell named or casting said ("I knock on the door and wait" was Cure Wounds); "step out onto/into" sets
  off; a wait for "the next event" stands only when an event is pending (else it skipped up to 8h for "wait for him to
  answer"). Not fixed, narration: the DM walks the party to an address in prose with no move ("heads toward number 1")
  and the bot then knocks on the door; the arrival backup moved the party to Candle Court just after Stone's House; the
  meet-at-time bot promises "I'll be here at seven" instead of waiting, and once waited at the Weigh House for a meeting
  set at the Split Bell; the missed-event repair also made an event from the bot's own vigil ("stops keeping vigil at
  19:30"). Probe on 20b before these: 27/29 cases, 143/145 runs.

### Custom image servers: what's simplified for now (2026-11-26)

**What we accepted:**
- **Sizes are asked for, not checked.** Every pipeline asks for an exact WIDTHxHEIGHT (atlas grids, the storyboard's
  8:3 sheet) and then stretches whatever comes back to that size (`sharp(...).resize(..., { fit: 'fill' })`). OpenAI's
  models honour any size divisible by 16; a local server that only draws fixed sizes (512/1024 squares) has its image
  stretched, so a non-square sheet comes out distorted and its grid cells crop wrong.
- **A card that can't take a reference image still gets a prompt written for one.** `buildStoryboardPrompt` and
  `buildNpcFacePrompt` are told a reference rides along before the chain picks a card; a custom server without the
  "Reference image" ability is sent the prompt alone, which still says "the attached portrait".
- **One OpenAI-compatible shape only.** Custom image servers must speak `/images/generations`, `/images/edits` and
  `/models` and answer `b64_json`/`url`. Automatic1111 and ComfyUI's own APIs need a shim in front.
- **No retry per card** (`providers/imageChain.ts`): the pipelines retry whole batches; a flaky card falls through to
  the next one instead of being tried again.

**Revisit when:** a local server's tilesets or storyboards come out cropped wrong (add a per-provider "sizes it draws"
list and request the nearest, then crop instead of stretch), or a storyboard from a local card shows a stranger instead
of the hero (build the prompt per card).

### Bug reports: what's simplified for now (2026-11-26)

**What we accepted:**
- **Files ride in the JSON body as base64** (`routes/bugReports.ts`), like the portrait uploads. Two 5 MB files make a
  ~14 MB request held in memory whole, just under the 15mb `express.json` limit in `state.ts`. Raising the file limit
  means raising that limit too, or moving to multipart / presigned S3 uploads.
- **No rate limit.** Any signed-in account can post reports and fill the media store with 10 MB each time.
- **Content type is the browser's word.** Stored files are never served yet; the bytes are not sniffed.
- **Version is typed, not read.** The web form pre-fills the web build's version; a desktop player must copy theirs from
  the game's home screen (bottom-right), and an older desktop build may report a version the web pre-fill overwrote.

**Revisit when:** a staff queue starts serving attachments (serve as downloads with `Content-Disposition: attachment`
and a sniffed type, never inline), one account posts many reports in a day, or reports need files bigger than 5 MB.

---

### Password reset and admin login: what's simplified for now (2026-11-27)

**What we accepted:**
- **No rate limit** on `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` or `POST /api/admin/auth`.
  Anyone can trigger reset emails to a known address over and over (cost on SES, inbox spam), and the admin login
  can be guessed at the speed bcrypt allows. The old shared admin password had no limit either.
- **Admin tokens are signed with a per-process random secret** (`api/src/adminAuth.ts`). A restart signs every
  admin out, and two api instances can't accept each other's tokens.
- **An issued admin token is not re-checked** against the license or the account for its 8 hours: revoking the
  license or changing the password stops new admin logins, not one already open.
- **Old reset-token rows are never cleaned up** (`password_reset_tokens`): spent and expired rows stay. Small rows,
  one per request.

**Why deferred:** one SaaS instance today, a single superadmin, and no sign of abuse. Each fix is cheap to add once it's needed.

**Revisit when:** SaaS runs more than one api instance (move the admin secret to config), SES bills or bounce reports
show repeated reset emails to one address, the admin login sees failed attempts in the logs, or
`password_reset_tokens` reaches tens of thousands of rows (delete rows past expiry on a schedule).

**Progress log:**
- 2026-11-27: built with the forgot-password flow and the account-password admin login.
- 2026-12-04: made worse. The co-GM lobby login (`POST /api/campaigns/:id/gm/login`, `api/src/coGm/gmLogin.ts`) checks
  an account password too, with no limit: on SaaS anyone with a co-GM game's lobby link can guess its owner's password,
  on desktop the license owner's. Its token, like a hero's, isn't re-checked when the password changes (a new GM login
  replaces it). Same trigger: failed GM logins in the logs, or the first rate limiter built for sign-in covers it too.

### Level-2 spell loop: what's simplified for now (2026-11-29)

- **Aid on a creature ally** (`runtime/hpBoost.ts`): the +5 maximum goes straight onto the creature's `hp` and isn't
  tracked, so it isn't replaced by a recast and lasts only as long as that fight's copy of the creature. Accepted
  because party allies rarely outlive the fight with the spell still mattering. Revisit if a companion that persists
  between fights (Find Steed, a familiar) should keep Aid for its full 8 hours.
- **Aiming a spell out of a fight needs a map** (client `explorationAim`, 2026-11-29): Aid, Longstrider, Arcane Lock
  and the like now start map targeting outside combat (they used to self-cast, so Aid only ever reached its caster). With
  no dungeon on screen (a town scene) there is nothing to click, the same as Snare already had. Revisit with a
  party-member picker in the cast modal if casting buffs off the map turns out to be common.
- **Exploration casts at party members don't check range server-side**: the fight branch refuses out-of-range targets
  (`spellRangeBlocker`), the exploration branch trusts the client's `allyAt` reach. Revisit if a client bypass matters.
- **Find Steed is a summoned ally, not yet a mount** (2026-11-29): the Otherworldly Steed joins with its scaled stat
  block and Slam, but there is no mounted-combat system (rider moving with the mount, controlled mount's actions), no
  Fly 60 ft from a 4th-level slot, no Fell Glare / Fey Step / Healing Touch bonus actions, no Life Bond, and it takes its
  own turn instead of sharing the caster's Initiative. Accepted to keep the overnight spell loop moving; revisit when a
  player rides one (Paladins get it always prepared at 5) — mounted combat is the big piece, the bonus actions are small.
- **See Invisibility is rules-only on the client** (2026-11-29): the server treats the caster as seeing Invisible
  creatures (no Disadvantage, targeting allowed), but every client hides Invisible tokens for everyone but their owner,
  so the caster can't click one on the map. Revisit with a per-viewer `combat:invisible` (the caster's socket told "visible")
  when a player actually casts it in a fight.
- **Rope Trick holds its creatures until the fight ends** (2026-11-29, `vanish` with `refuge`): a hero inside skips
  every turn and can't climb out or see out mid-fight; with every standing hero inside, `partyFled` ends the fight.
  Out of a fight it is only a DM ruling (no rest-danger system for it to gate). Revisit with a "climb down" feature
  spell for those inside if players use it as a mid-fight bunker rather than an escape.
- **Spider Climb's Climb Speed changes nothing on the map** (2026-11-29): it is on the sheet (`grantsLasting` climb)
  for the narrator and player, but the grid has no walls or ceilings to stand on. Revisit with wall/ceiling elevation if
  climbing above a fight becomes something players try.
- **Spike Growth isn't hidden and doesn't charge forced movement** (2026-11-29, `runtime/spikes.ts`): every client
  draws it (no Wisdom (Perception) check to notice it), the AI walks into it without weighing the damage, and a push
  through it costs nothing. Revisit if Druids/Rangers lean on it: AI path cost for `perStep` cells is the cheap half.
- **Level-3 spells, simplified for now** (2026-11-29, see `SPELL-LOOP.md` level 3 grid): Major Image from a 4th-level slot
  still needs concentration (no "until dispelled" path for a spell that normally concentrates); Dispel Magic can't target
  ground effects (zones, hazard cells, illusions); Counterspell only answers a creature's special action named for a
  spell; Tiny Hut stops attacks only by being opaque. Revisit each when a player hits it.
- **No domination control yet** (2026-11-29): Dominate Beast (and the later Dominate Person/Monster) leaves the target
  Charmed but on its own side — no switching teams, no taking the caster's commands. Revisit with a team switch held by
  the spell's hook (restore on its end) when a player leans on domination.

- **Levels 4-9, simplified for now** (2026-11-30, see `SPELL-LOOP.md` levels 4-9 grids — each spell's Assumptions cell): the
  big-area and world-scale spells (Control Water, Tsunami, Storm of Vengeance, Teleport, Plane Shift, Wish, Gate, Mirage
  Arcane, Forbiddance, Guards and Wards, Symbol…) are DM rulings with their numbers filled in, not engine effects — the map
  is one room. (The summon stat blocks were checked against the 2024 text on 2026-12-02: Ghoul and Giant Insect fixed.) Walls are straight lines of wall cells (no domes, globes or bent panels; they block sight even when RAW
  Invisible). Holy Aura and Foresight-style buffs are laid at the casting on those picked, not a moving aura. Polymorph's
  forms stop at CR 1 (the Wild Shape list). Revisit each when a player hits it; the stat blocks first if a summon feels
  wrong at the table.
- **Boss setbacks and the boss budget don't know the level 2-9 spell systems yet** (2026-11-30): per the root CLAUDE.md
  rule, new capabilities (rolling hazards with drift/heal/hold, walls, power words, polymorph, antimagic, max-HP drain,
  revival) should be offered to `setbackCommands.ts` / `bossKit.ts` `SETBACK_CAN`, and heroes' new damage counted in
  `measureHero`. Deferred to keep the overnight loop on spells; revisit before the next boss calibration run
  (`experiments/boss-build/calibrate.ts`) — the budget is the one that skews fights.
  - 2026-12-02 progress: `measureHero` now counts a caster's five best levelled damage spells over a fight (`slotSpells`;
    one target, a spell's own damage only — an area's other creatures, a hazard's later ticks and a summon's swings
    still aren't). Calibration checklist 1,745/1,800 (was 1,736). Setbacks gained `antimagic` (a field round the boss).
    Not yet offered to setbacks: walls, drifting/holding hazards, power words, polymorph, max-HP drain.
    Setback pool on 20b (10 bosses, 2026-12-02): concepts 10/10 and commands 15/16 first try, no fallbacks; none picked
    `antimagic` yet (offered, not pushed).

---

### Pay-as-you-go AI credits: what's simplified for now (2026-12-02)

**What we accepted** (packages/api `credits.ts`, `requestScope.ts`; packages/payments `purchases.ts`, `refunds.ts`):
- **Credits never expire.** OpenAI and Anthropic expire bought credits after 12 months, but with an email warning first,
  and some places (Canada, Taiwan) don't allow expiry at all. There's no email sender yet.
- **One ledger row per model call** (`credit_ledger`, kind `usage`). A session is hundreds of calls (25k usage lines over
  Nov 28–30 locally), so the table grows fast.
- **Calls with no game aren't charged.** Admin tools, the compendium, and any background job started outside a socket
  event or `/api/campaigns/:id` call run free and ungated. A job a request starts inherits its game (and its gate, checked
  again every 5 minutes).
- **A call whose provider reports no token counts is charged nothing** (logged as `credits:after`).
- **Pack refunds treat the whole bought balance as "unused"** (`creditPackRefund`, rules.ts): not tracked per pack, so
  someone with two packs who spent the first can refund the second in full.
- **New accounts start at 0 credits** (Max, 2026-12-02: no starter credits for now), so the free tier can't play until
  they buy a pack.
- **The markup is a code constant** (`CREDIT_MARKUP = 1.45`, shared `credits.ts`) sized so a $5 pack at 27% VAT plus
  the card fee breaks even; it isn't per region.
- **Model prices are a seeded table** (`model_prices`): no staff page, and re-running `pnpm seed` resets them.

**Why deferred:** the first version charges correctly and refuses safely. Each item above needs real usage data (or an
email provider) to be worth building.

**Trigger to revisit:** an email provider is added (expiry with warnings); `credit_ledger` passes ~10M rows or slows
the balance/billing pages (then roll usage rows up per day/campaign); untagged calls show up as real spend in
`pnpm --filter api usage`; a refund dispute over which pack was used; provider prices change (update `model_prices`).

**Progress log:**
- 2026-12-02: built: packs ($5/$10/$25), the Cloud subscription's 1,500-credit monthly allowance, per-request gate,
  in-game out-of-credits modal and menu counter, Billing card.

---

### Co-GM chunk 1: what's simplified for now (2026-12-03)

**What we accepted:**
- **The sync AI check needs the game's usage tags** (`coGm/gate.ts`). Socket handlers and `/api/campaigns/:id`
  requests carry them, and timers they start inherit them, but work started outside both (a boot-time resume)
  passes `hasFeatureProvider` / `imageFeatureOn` as if full AI. Text calls are still caught by the call-time backstop.
  **Image calls have no backstop.**
- **Voices are muted on the players' clients** (`narration.ts` `setGameVoices`), not on the server: the TTS routes
  (`routes/narration.ts`) don't know the game, so a modified client could still ask for speech.
- **The GM socket hears every player's private events** (reaction offers, toasts) because it sits in each player's
  socket room. The GM view only renders chat and the GM state for now.
- **Reserved sender names aren't reserved:** a character named "Game Master" (or "Virtual DM") would have their
  lines read to the VDM as narration.
- **Monster turns still run on engine tactics in a co-GM game** until chunk 2 hands them to the GM (monster sheet,
  uses and recharges). Their narration is gated.
- **The GM view has no map yet** (an empty world has nothing to show). Chunk 2/3 add it with the editors.
- **Co-GM games can't start from a module or saved adventure** yet: only an empty world.

**Why deferred:** chunk 1 is the foundation (Max, 2026-12-03: build co-GM bit by bit). Each item belongs to a later
chunk or needs evidence it matters.

**Trigger to revisit:** a co-GM game shows an image or text call in the usage log while its group is off (find the
untagged entry point); a GM asks to see private events, or finds them noisy; a player picks a reserved name; chunk
2 (GM live controls) starts; someone asks to GM a premade adventure.

**Progress log:**
- 2026-12-03: chunk 1 built: create route, per-game gate, GM socket seat, `gm:*` events, create journey, GM view.
- 2026-12-03: chunk 2a hands creature turns to the GM (that item is done) and gives the GM view a map. The map
  shows fights only; towns and dungeons wait for the editors.
- 2026-12-17: the switches became sections with areas. Voices are now muted per area, still only on the players'
  clients. Players' character-creation AI buttons still show while their area is off, and answer with an error naming it.

### Co-GM chunk 2a: running fights by hand, what's simplified (2026-12-03)

**What we accepted:**
- **One fight at a time for the GM.** With the party split into two fights, the GM's map, `gm:fight:end` and
  `gm:turn` follow the first open one (`coGm/fight.ts` `gmFight`, `creatureTurn.ts` `gmTurnNow`). The second fight's
  creature turns still wait, queued behind the first.
- **A GM fight takes every connected player not already fighting.** No picking who's in it.
- **Absent party members join as AI-controlled**, as `rollPlayerInitiatives` does in full AI.
- **A creature felled mid-walk** (an opportunity attack during `gm:creature:move`) ends its turn through `settle`.
  This path has no test of its own.
- **The GM's map plays no combat sounds or effects** (no `useCombatEffects` feed) and shows no token portraits.
  It is lit as a player's is, so a dark room is dark to the GM too (no fog, but the darkness tint stays).
- **Items to give come from the shops' list only** (`tradeGoods`): no magic items, no custom item.
- **GM-judged rolls offer no reroll-on-fail.** A check or save the GM asks for has no DC (`rollDcs.ts`
  `humanGmAtTable`), so features that trigger on a failed roll (Indomitable, Heroic Inspiration, Fate) are never
  offered on it. The player can't spend them after the GM calls it a fail.

**Why deferred:** 2a is the smallest version that lets a GM run a fight end to end (Max, 2026-12-03). Each item
needs a real GM table to show it matters.

**Trigger to revisit:** a GM runs two fights at once; a GM wants some players left out of a fight; a GM asks for
sounds or portraits on their map, or can't see a dark room; a creature's turn hangs after an opportunity attack;
a GM wants to give a magic item (the item editor, chunk 3); a player asks to spend Indomitable or Heroic Inspiration
on a roll the GM called a fail.

**Progress log:**
- 2026-12-03: built. The browser check found the GM seat's handlers ran untagged, so a won fight's aftermath and
  Auto's combat lines passed the co-GM gate as full AI (4 small model calls in the check). Fixed: the GM socket is
  scoped like a player's (`scopeSocketHandlers`), with tests.

### Co-GM chunk 2b: the arena editor, what's simplified (2026-12-03)

**What we accepted:**
- **A turned prop's footprint is the rectangle round its cells** (`shared/src/arenaCompile.ts` `footprintOf`). A
  prop turned off the quarter-turns blocks and covers a little more than its art does at the corners.
- **Every map change goes to the GM in full.** `broadcastDungeon` sends the GM's room the whole map on each edit,
  with players' copies sent separately. A big map edited stroke by stroke sends the whole map each time, to everyone.
- **Dressing furnishes the map's first room only** (`coGm/arenaAi.ts` `dressMap`). Right for arenas (one room); a
  generated dungeon's other rooms aren't dressed. The furnishing also keeps the room's centre clear (the party spawn
  area `furnishArena` reserves).
- **An arena from a brief is one open floor.** The model picks the ground, light and props; it lays out no inner
  walls. The GM erases walls in by hand.
- **The arena-from-a-brief prompt has had no local-model probe yet.** `experiments/arena-gen/brief-pool.ts` is
  written; the local model was unreachable when it was built.
- **Uploads are never cleaned up.** A deleted arena's images stay in the game's `uploads/` folder.

**Why deferred:** each needs real GM use to show it matters; the editor works without them.

**Trigger to revisit:** a GM sees a turned prop block a cell it doesn't touch; edits lag on large maps; a GM asks to
dress a dungeon room other than the first, or for walls in a generated arena; the probe shows the brief call
misreading sky, light or scenery; a game's uploads folder grows past a few hundred MB.

**Progress log:**
- 2026-12-03: built (steps 1–11 of the 2b blueprint), with tests.

### Co-GM chunk 2c: the boss builder, what's simplified (2026-12-04)

**What we accepted:**
- **No portrait from the builder.** The Images helper for a GM boss wasn't built; it fights with no portrait.
- **The brick prices shown go stale.** After buying or selling, each brick's "spent / next" is the last Price's
  until the GM prices again (by design, Max: reprice only on click), so the row can read wrong for a moment.
- **Deleting a boss asks nothing.** The library's ✕ deletes at once; there is no undo.
- **A GM-queued legendary action it can't do falls back to the engine's pick** rather than telling the GM why.
- **A GM boss's damage dice and numbers are only fitted at Price.** A boss saved without pricing keeps whatever the
  GM typed (e.g. a blank boss's 10 HP).
- **Recharge rolls twice on an Auto turn.** `offerGmTurn` rolls a creature's recharges and Auto's `runEnemyAI` rolls
  them again (from 2a; 2c added the set-piece landing to `offerGmTurn`, which Auto then finds already landed).

**Why deferred:** each needs real GM use to show it matters; the builder and the fight controls work without them.

**Trigger to revisit:** GMs ask for boss art; a GM is confused by stale brick prices or loses a boss to a misclick;
a GM reports a queued legendary action "not happening"; a recharge ability returns noticeably often on Auto turns.

**Progress log:**
- 2026-12-04: built (steps 1–11 of the 2c blueprint), with tests.
- 2026-12-05: Encounter Design (see its entry) adds a token picture for every creature, bosses included (upload or
  AI: Draw Token), so "No portrait from the builder" is mitigated. Bosses are now built inside an encounter; the
  library is reached by "Start from a saved boss".
### Co-GM Encounter Design: what's simplified (2026-12-05)

**What we accepted:**
- **Picking another creature drops the open one's unsaved edits.** The right column is a draft; there is no "unsaved
  changes" prompt.
- **Generate Whole Boss is one long request.** Six boss parts are written in a row inside one HTTP call, with only
  "Working…" to show for it; on the local model that can take minutes.
- **A GM unit's starting actions are priced as bought.** Full AI gives a role's kit actions free with the body
  (`Option.free`); Encounter Design counts every written action as a bought one, so an AI-generated caster unit prices
  a little above the same unit in a full-AI room.
- **No live probe of the new prompts yet.** The encounter and creature prompts reuse the full-AI roster format
  (`variantsFormat`) and were only run against the test stub.
- **The boss library has no UI of its own.** Saved bosses load through "Start from a saved boss"; renaming or deleting
  one needs the old routes.
- **Deleting an encounter asks nothing.**
- **Written attacks price as the strongest one, every swing** - as multiattack plays. No fixed mixes ("one Bite and two
  Claws"); see "Bosses: Multiattack and Recharge".
- **Only attacks deal several damage types.** Set pieces, lair actions and other area actions still deal one.
- **The prompt line offering a second damage type (`EXTRA_DAMAGE`) hasn't been probed** on the local model: it may be
  used on too many attacks, or never.

**Why deferred:** each needs real GM use to show it matters; designing, pricing, saving and running encounters work
without them.

**Trigger to revisit:** a GM loses work switching creatures; Generate Whole Boss times out or feels stuck; a GM notices
a generated unit priced over its purse; the local model writes unusable kinds for the GM prompts (run a probe first
when touching them); a GM asks to manage saved bosses; a GM loses an encounter to a misclick.

**Progress log:**
- 2026-12-05: built, with tests.
- 2026-12-17: attacks fitted or written by the GM, several damage types a hit, how many moved to the encounter list.
- 2026-12-17: a GM creature's CR follows its whole threat (`threatCr`). Full-AI dungeons still read HP and damage alone:
  switching them would about halve monster XP at level 1 and near double it at level 10, so XP needs retuning with it.

### Co-GM chunk 3: the world editors, the codex and GM magic items, what's simplified (2026-12-04)

**What we accepted:**
- **Faction membership is by name.** An NPC's faction line is the faction's name, as world gen writes it; renaming a
  faction leaves its members pointing at the old name, and the delete check matches names, not slugs.
- **A revealed entry that's later deleted stays in codex.json.** Players never see it (the codex skips entries that
  don't exist), but the key is left behind.
- **Moving an NPC re-renders their old and new place's profile** through the parser, which can reorder a VDM-made
  place's DM-notes lines (none are lost).
- **The codex is fetched whole** on every open and every reveal, to every connected player.
- **The AI helpers' probe hasn't run.** `experiments/world-edit/helper-pool.ts` needs the local model, which was
  unreachable (as for the arena probe).
- **`GamePage.tsx` is at 990 lines** after the Codex entry: the next addition there must split it first.
- **Deleting an entry or a magic item asks nothing**, as with bosses.

**Why deferred:** each needs real GM use to show it matters; the editors and the codex work without them.

**Trigger to revisit:** a GM renames a faction and its members drift; codex.json grows past a few hundred keys; a GM
notices a place's notes reordered; a party of many players reports a slow codex; the local model is up (run the
probe); anything new goes into GamePage.

**Progress log:**
- 2026-12-04: built (steps 1–11 of the chunk 3 blueprint), with tests.

### Co-GM chunk 4a: the world map editor, what's simplified (2026-12-04)

**What we accepted:**
- **The temperature range doesn't reshape the land.** Seeded terrain (deserts, the snowy north) still comes from the
  landmass's own heat; the range moves only the weather and the snow line. A GM wanting a frozen desert paints it.
- **Painting is one click per stroke** (brush 1, 7 or 19 hexes), no drag-painting.
- **A blank map's warmth runs north to south over its painted rows**, so painting a new northern island cools the rest.
- **pinNear looks 6 hexes out** and refuses past that ("paint some first").
- **Clear Map asks nothing**, like deleting a boss or an arena.
- **Seeded land's continents have no names** (`world.continents` empty): the World overlay shows no labels.
- **The probe (`world-edit/helper-pool.ts`, now with `places`) is not run yet**: the local model was down.
- **Arena stairs (chunk 2b) never worked**: the editor stores a whole arena as `linkTo`, the runtime reads it as a stairs
  id on the same map. 4c replaces them with paired stairs across maps.

**Why deferred:** each needs real GM use to show it matters; the editor works without them.

**Trigger to revisit:** a GM asks for terrain that follows the climate, or for drag-painting; a GM's island chain gets
odd weather; the local model is up (run the probe); 4c (stairs).

**Progress log:**
- 2026-12-04: built (steps 1–7 of the 4a blueprint), with tests.

### Co-GM chunk 4b: towns drawn by hand, what's simplified (2026-12-04)

**What we accepted:**
- **No street renaming.** The game names every street; a street whose two ends stay put keeps its name through edits,
  one redrawn end to end gets a new one.
- **No undo**, and **Clear Town asks nothing** (gates stay).
- **Building indices shift on unbuild**: anything keyed by a building index outside the town file (a premise try being
  shown) is dropped when the selection changes.
- **A premise's slug isn't reserved between Roll and Accept**: Accept rolls again from the same seed, so it saves what
  was shown, only the slug's number may differ.
- **Lines can't be edited point by point**: erase and redraw.
- **An accepted place's DM Notes still carry the full-AI "emit PLACE_NAME" line** (only read with the VDM tagged in).
- **The decor cache keeps one entry per town** (was one per building count): a full-AI town redraws its decor once
  when a building is claimed, as before.

**Why deferred:** each needs a GM drawing real towns to show it matters.

**Trigger to revisit:** a GM asks to name streets, undo, or edit a line's points; a premise saves something other than
what was shown.

**Progress log:**
- 2026-12-04: built (steps 1–7 of the 4b blueprint), with tests.

### Co-GM chunk 4c: scenes, what's simplified (2026-12-04)

**What we accepted:**
- **The GM's scene board re-reads every scene in the library** each time it's sent (`coGm/sceneBoard.ts`: after a
  group moves, stairs are paired, the library changes). Fine for a handful of scenes; slow for hundreds.
- **A library scene open in the GM's editor isn't refreshed** when stairs on another
  scene pair with it: the far side's pair shows the next time the GM opens it.
- **Someone standing on the far stairs** when a player lands there: they share the cell (same-scene stairs do the same).
- **A player can't take stairs to another scene mid-fight**, and a fight on a scene is fought by whoever stands on it
  — a group arriving by stairs during it isn't in it.
- **No offer for a split-off group's new place**: a group made by stairs is on a scene, so it's offered nothing until
  the GM takes it off.
- **Two stairs can share a cell** in the editor; a player's click takes the first one there, so a paired stairs
  under an unpaired one says "Those stairs don't lead anywhere."
- **A scene with only offline players on it unloads** (`leftBehind` counts connected players), though their group is
  still placed there. The GM's "Show Blue's scene" puts them back; nothing does it on its own when they reconnect.
- **`GamePage.tsx` is at 992 lines** and `shared/src/types/events.ts` at ~975: the next addition to either needs a
  split first (the 1000-line rule).

**Why deferred:** each needs a GM running real scenes to show it matters.

**Trigger to revisit:** a game with dozens of scenes feels slow to move groups; a GM asks to fight across scenes or for
stairs mid-fight; either file needs another line.

**Progress log:**
- 2026-12-04: built (steps 1–7 of the 4c blueprint), with tests.
- 2026-12-04: browser check (step 8). Fixed: stairs across scenes now save both scenes (the restart put the player
  back on the old one or lost them); the standing Enter button was unclickable under the HUD's pointer-events. Added
  the shared-cell stairs and offline-only scene items above.


### Co-GM chunk 5a: the catalog's own pool copies (2026-12-04)

**What we accepted:**
- **A game's copy is a snapshot**: the GM's first save copies the shared plot hook / puzzle pool into the game, so
  hooks or puzzles the admin adds to the shared pool later never reach that game.
- **The copy holds every shared entry** (whole-file copy, same format), so a big shared pool is duplicated per game
  that has a catalog.

**Why deferred:** a co-GM game's GM writes their own; merging the shared pool in on read would need per-entry
tracking.

**Trigger to revisit:** a GM asks for new shared hooks/puzzles to show up in an existing game, or the shared pools grow
large enough that per-game copies matter.

**Progress log:**
- 2026-12-04: built with tests.

### Co-GM chunk 5b: the storyboard builder (2026-12-04)

**What we accepted:**
- **Pictures replaced or removed stay on disk**: a picture's file is never deleted when the board stops using it
  (uploaded or redrawn). A board edited many times leaves its old pictures in the hero's or game's folder.
- **Full-AI hand-made boards need the image feature on to play**: the first-session gate stays as it was for full-AI
  games, so a player's hand-made board with only uploaded pictures doesn't play in a full-AI game where the admin has
  storyboard images off.
- **No per-player limit on AI presses**: Write and Draw are billed per press, but nothing caps how often a player
  presses them.

**Why deferred:** full-AI behaviour stays as it was, and orphan pictures are small next to a game's other assets.

**Trigger to revisit:** game folders grow with unused `storyboard-*` files, a full-AI player reports their board not
playing, or storyboard AI spend per game shows up as an outlier.

**Progress log:**
- 2026-12-04: built with tests.
- 2026-12-04: old slideshow boards open as a film from their slides; their slides are kept on save. Layer fades and music added to the builder.

### Co-GM folders: the tree reads every item each time (2026-12-11)

**What we accepted:** `GET /gm/tree` (`api coGm/gmFolders.ts` `listItems`) lists every scene, person, faction, place,
settlement and encounter on each call — one profile read per entity — and the GM seat fetches it again on every change
it hears of (several times as the page loads, as each list arrives). A folder layout that outlives the items it files
is pruned only on read (the stale keys stay in `gm-folders.json`).

**Why deferred:** a co-GM game has tens of entities; the reads are cheap at that size, and one join on the server keeps
the client to one request.

**Trigger to revisit:** a campaign passes a few hundred entities, opening the GM seat or switching tabs feels slow, or
`gm-folders.json` grows past a few hundred stale keys. Fix then: cache the listing per campaign (invalidated on writes),
or send item changes over the GM socket instead of refetching.

**Progress log:**
- 2026-12-11: built with tests.

### Co-GM windows: up to three maps drawing at once (2026-12-11)

**What we accepted:** the GM seat's windows (docs/CO-GM.md, Windows) let the Game, World Map and Settlements windows
show side by side, so up to three map canvases draw at once (the table's 3D/2D map, the world hex map, the town map).
Hidden windows draw nothing, but nothing caps the visible ones, and the table map's canvas code keeps module-level
caches (lighting, VFX masks) that assume one map at a time. Only one table map (`GmMap`) is ever mounted, so the caches
aren't shared today.

**Why deferred:** the world and town canvases are light 2D; a GM who lays out three maps chose to.

**Trigger to revisit:** frame rate drops with several map windows up, or a second `GmMap` window is wanted (e.g. a
scene editor beside the live table) — that needs the module-level canvas caches made per-map first.

**Progress log:**
- 2026-12-11: built with tests.


### Co-GM folders: a settlement deleted from the tree leaves its town map (2026-12-11)

**What we accepted:** the folder tree's right-click Delete (docs/CO-GM.md, Folders) removes a settlement as its place
entity (`DELETE world/location/:slug`). Its drawn town map (`listTownMaps`) stays on disk: unlisted, since a settlement
needs its place to show, but never cleaned up. There's no settlement delete route.

**Why deferred:** a town map is small, and a GM deleting settlements is rare; a proper delete would also unpin it from
the world map and drop its grids.

**Trigger to revisit:** town maps piling up in a game's storage, or a settlement re-made with the same slug picking up
the old drawn map — then add a settlement delete that removes the town map and its pin.

**Progress log:**
- 2026-12-11: accepted with the folder tree's right-click menu.

### Co-GM Discord bot (2026-12-12)

**What we accepted:**
- **The 30-minute fallback lives in memory** (`api/src/discord/voicePipeline.ts holdForVoice`): the session's parts and
  END are files (`voiceStore.ts`), so a restart loses none of them and an END arriving after it still runs triage. Only
  a restart *and* no END (the bot gone too) leaves the session untriaged, its files kept, and its chat in `chat.json`
  until the next session ends.
- **An END after the 30 minutes is refused**: the session was already triaged on the parts that came, and its files
  removed. The bot keeps its local file.
- **A bot that crashes mid-session** loses, game-side, the lines heard since its last part (up to 10 minutes); they're
  in its local file. On restart it carries on numbering parts after the ones already in.
- **A session started during the wait** joins the last one's archive: triage reads `chat.json` when the wait ends, so
  early lines of a session started inside those 30 minutes are archived with the previous one.
- **The merge is by each side's clock**: the bot stamps lines with its machine's time and the game its own. On desktop
  they're the same machine; on SaaS a skewed clock interleaves the call and the typed chat a little out of order.
- **Audio downsampling keeps every third frame** with no filter first (`discord-bot/src/audio.ts`): some aliasing.
  Whisper reads speech fine through it.
- **The record pass is for voice sessions only**: a co-GM game played in text chat with the GM narrating by hand (no
  call, VDM not tagged in) still writes no NPC memory or feelings, since no live DM tags fire and triage leaves them
  to those tags.
- **`/setup` is open to anyone with Manage Server** on the Discord server (`register.ts`), not tied to the game's
  owner. The bot key already ties the bot to one game.
- **`client/src/GamePage.tsx` is at 996 lines** after the Discord Bot menu entry: the next addition there needs a split.

**Why deferred:** each is rare at the scale tables play today, and the fixes (persisting the wait, a voice-only
triage, clock sync, a filter) cost more than the cases they cover.

**Trigger to revisit:** a table reports a session's call missing from its notes after an API restart or a late upload;
transcripts read muddy; co-GM text-only tables ask why NPCs don't remember them.

**Progress log:**
- 2026-12-12: built with tests; strip and record prompts probed on the local 20b.
- 2026-12-13: mitigated. The bot sends parts every 10 minutes and an END OF SCRIPT mark; the game keeps them on disk
  and runs aggregate → triage → cleanup on END. The in-memory wait (`voiceWait.ts`) is gone; only the 30-minute
  fallback timer is still in memory. In development nothing runs by itself (`pnpm --filter api voice …`).

---

### Co-GM Chronicle (2026-12-14)

**What we accepted** (`api/src/coGm/chronicle.ts`, docs/CO-GM.md "Records and the Chronicle"):
- **Every ask reads the whole campaign.** The index and each page re-read every entity, nemesis, hero, quest and
  session to work out links and backlinks; nothing is cached or stored, so nothing can go stale. Measured 2026-12-14:
  the largest local campaign (89 pages, 320 links) takes about 0.4 s for the index and 0.2 s a page.
- **"Mentioned" links are name matches**: a name of 4+ letters found in another page's text links them. A common
  word used as a name, or two people sharing one, links things that aren't related.
- **A session's Virtual DM notes are matched by time** (written after its last line, before the next session's first):
  `notes.json` entries carry no session id. Several sessions ended close together can swap notes.
- **The graph lays out every linked page at once** (an O(n²) force step, 300 steps, in the browser): fine at ~100
  pages, slow at many hundreds.

**Why deferred:** each is fine at the size campaigns are today, and the fixes (an index kept as triage writes, a
session id on notes, a graph that loads by neighbourhood) cost more than these cases.

**Trigger to revisit:** the Chronicle takes over a second to open a page, a campaign passes ~400 pages, the GM sees
wrong "mentioned" links often, or a session page shows another session's notes.

**Progress log:**
- 2026-12-14: built with tests; checked read-only against the largest local campaign.
- 2026-12-16: records moved into each thing's own window (docs/CO-GM.md "Records and the Chronicle"). Slightly worse: a
  record is read again on each save of a person, faction, scene or encounter, and a questline with several quests reads
  one each, every read going over the whole campaign. Still 0.2 s a read on the largest local one.
