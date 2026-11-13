# Class & subclass development — how a level gets built

The flow used for the level-2 and level-3 passes. Re-use it for every later level. Rules source: **2024 PHB / SRD 5.2.1**
(root `CLAUDE.md`).

## The loop (one feature at a time, one class at a time, alphabetical)

1. **Read RAW.** List every mechanical clause of the feature — action cost, trigger, gates (raging, own turn, once per
   turn, weapon/ability kind), scaling, what it costs, what it doesn't apply to.
2. **Find the plug point** (table below). Reuse a hook or field before adding one. Grep for an existing equivalent.
3. **Build it.** Data in `shared/src/rules/classes/<class>.ts` (feature text, choices, granted spells); mechanics keyed
   by **feature name** (below).
4. **Test it** — `packages/api/src/combat/classes/<class><level>.test.ts`, vitest on the spell fixture
   (`@/spells/fixture.ts`): happy path, every gate, multiclass, one level below, scaling, crit if it adds dice.
   `LLM_STUB=1 npx vitest run src/combat/classes/<file>` from `packages/api`.
5. **Mutation-check the positives** — break each gate in the source, confirm a test fails, restore.
6. **Review against RAW.** Not right → fix → back to 4. Only then the next feature.
7. **LLM in the path?** (combat chat intent, AI tactics, the DM asking for a roll) — probe on local gpt-oss-20b only
   (`experiments/combat-intent/run.ts`). Never a paid API.
8. **Engine duties** (root `CLAUDE.md`): new combat capability → boss setback vocabulary
   (`combat/setbackCommands.ts`, `dungeon/bossKit.ts`); changes hero damage → `measureHero`
   (`dungeon/bossBudget.ts`) + re-run `experiments/boss-build/calibrate.ts` and `src/dungeon/encounterBudget.selfcheck.ts`.
9. **Regression:** `npx vitest run src/combat/classes src/spells/level1 src/spells/cantrips`.
10. **Check in with Max after each class.**

A granted spell above level 1 (subclass spell lists): make sure it's in `Spells.csv` and has an override entry so it can
be granted and cast; filling its mechanics out is a separate spell pass (`packages/api/storage/spells/CLAUDE-README.md`).

## Subclasses plug in by data — mechanics are feature-keyed

A subclass is a `Subclass` object (`shared/src/rules/classes/common.ts`) in `SUBCLASSES`
(`shared/src/rules/classProgression.ts`), with `source` gating who may pick it. Engine code never checks a subclass
name: it asks **`hasFeature(char, "Frenzy")`** / **`featureSource(char, "Frenzy")`** (`shared/src/rules/features.ts`),
which read every class's and subclass's feature tables up to the character's level in it. So:

- **New homebrew / PHB subclass** = one `Subclass` object. Any feature it lists by an existing name (Frenzy, Wholeness
  of Body) gets that mechanic for free. A new mechanic = one feature-keyed entry at a plug point below.
- **Swapping a subclass** swaps its mechanics with it — nothing else to touch.
- Feature names are the key: keep them unique per mechanic. A same-named feature with different rules needs its own name.
- Class features (not subclass) may still gate on `classLevel(char, 'Barbarian') >= N` — they don't swap.

## Plug points

| Feature shape | Where | Gate field |
|---|---|---|
| Player-triggered action (Rage, Cunning Action) | `ABILITY_DEFS` — `shared/src/types/abilities.ts` | `feature` (or `class` + `minLevel`) |
| Limited-use pool | `RESOURCE_DEFS` — `shared/src/types/characterResources.ts` | `feature` (or `class` + `minLevel`) |
| Plays like a spell (save/area/heal) | `FEATURE_SPELLS` — `shared/src/types/featureSpells.ts` | its own `usable` |
| Always-on combat passive (Sneak Attack, Frenzy) | `PASSIVE_HOOK_DEFS` — `api/src/combat/stateEngine/passiveClassHooks.ts` | `feature`; re-armed every turn start (once-per-turn = `consumeOnUse`) |
| d20 roll modifiers (checks/saves) | `api/src/combat/runtime/rolls.ts` (`rollCheck`, `rollSave`, `checkModifiers`) | `hasFeature` inline |
| Level-up pick | the level's `choices` (`LevelChoice`) | — |
| Always-prepared spells | the level's `spells` | — |
| "Whenever you gain a level, you can replace …" | `replacementSections` in `shared/src/rules/levelUp.ts` (`replace:<what>` → `replaceWith:<what>`) | class |
| Fighting Style mechanic | `hasFightingStyle(char, name)` — never `char.fightingStyle` alone (a style can come from a feat or a 2nd class) | — |
| Origin feat mechanic | `hasOriginFeat(char, name)` — background, Human pick, or `feats` (taken at an ASI) | — |
| Attacks per Attack action | `attacksPerAction(char, weaponId)` (features.ts) — Extra Attack / Two / Three Extra Attacks, Thirsting Blade; spent through `trySpendAttack` (combatHelpers.ts), never `trySpendAction('action')` for an attack | `feature` name |
| "Expend a spell slot to regain a use" / the reverse | `AbilityDef.slotForUse` / `useForSlot` (abilities.ts) | `feature` |
| Ask before an on-hit bonus rolls (forgo dice) | `OnHitBonusDamageHook.beforeRoll` (Cunning Strike) | — |

Passive hooks can also gate on the sheet (`PassiveHookDef.when` — Hunter's Prey's pick). Hook toolbox worth knowing: `OnHitBonusDamageHook` (`requiresAttackAbility`, `weaponOnly`, `ownTurnOnly`,
`consumeOnUse`, `requires` predicate; crit doubles its dice), `AbilityCheckModeHook` (`checkAbility`, `alsoSaves`),
`isRaging(engine, id)`. Reactions on an enemy's hit: add options to `RerollOfferHook` / `ReactionOfferHook` (one sidebar,
one Reaction) and register the brokers in `registerReactionOffers` (`lifecycle.ts`) — see `cuttingWords.ts`.

## Simplifications taken (level 3)

- **Primal Knowledge** — "can make … as Strength checks": taken automatically when Strength's modifier is at least the
  skill's own (Rage's Advantage then applies).
- **Frenzy** — fires while raging *and* Reckless are both on at the hit; RAW wants Reckless used while already raging
  (Reckless first, Rage after, still counts here).
- **Cutting Words** — offered on an enemy's *hit* (attack roll, or the damage that hit deals). Enemy ability checks and
  damage outside an attack (a save-for-half breath) aren't offered — no reaction broker on those stages yet. Like Silvery
  Barbs, it's offered to a connected player only (an AI-run bard doesn't use it).
- **Disciple of Life** — counted on combat slot heals (the engine's only heal roll); out of a fight healing is the DM's.
  Aid's HP-maximum raise isn't counted (it isn't "restoring" HP).
- **Preserve Life** — the pool fills targets in pick order, each to half its max (RAW: any split the cleric likes). The AI
  doesn't pick it (no heal roll for the scorer to read).
- **Land's Aid** — the heal goes to the most-hurt creature on the druid's side in the sphere (RAW: the druid's choice);
  "creatures of your choice" for the damage = enemies only (`excludesAllies`).
- **Improved Critical** — a 19 (or 18 with Superior Critical) is a Critical Hit, so it hits whatever the AC
  (`resolveHit`'s `critOn`). `critThreshold(char)` is the one place that reads it.
- **Remarkable Athlete** — the post-crit half-Speed move is granted on her own turn only (a crit on a Reaction has no turn
  to move in); it's a `freeMoveFt` budget that steps inside it spend instead of provoking.
- **Deflect Attacks** — the redirect goes back at the attacker (RAW: any creature in range). Like every reaction prompt,
  only a connected player is offered it.
- **Open Hand Technique** — picked from the reaction sidebar (no Reaction spent); an AI-run monk Topples (Pushes a
  Prone target).
- Fixed on the way: a creature's 10-ft reach attack counted as ranged (`ai.ts` isMelee `<= 5` → `<= 10`).
- **Divine Sense** — one reading at the use (like Detect Evil and Good), not tracked for 10 minutes; Hallow sites aren't
  modelled. Out of a fight it's used from the sheet's Channel Divinity row (feature spells with `explorationCastable`).
- **Sacred Weapon** — Radiant when that's the better type for the target (RAW: the paladin's pick per hit).
- Fixed on the way: a feature spell cast out of a fight skipped its pool and trusted the client's copy — it's now rebuilt
  from the sheet up front and pays from its pool there too (`spendFeaturePool`, combatSpellCast.ts).
- **Hunter's Lore** — told once when the mark lands (and on each move of it), not a live readout.
- **Colossus Slayer** — re-armed at the ranger's own turn start (like Sneak Attack): one spent on an Opportunity Attack is
  gone until then. **Horde Breaker** — offered from the sidebar after the attack (hit or miss); an AI-run ranger takes
  the first creature in reach.
- **Steady Aim** — "haven't moved" is the server's `movedThisTurn` (any step on her own turn). Fixed on the way: a
  player's Speed-0 hook never stopped them moving (`canMove` looked hooks up by token name, not id).
- **Fast Hands** — an action-cost item (Utilize, a Lockpick or Trap Disarm Kit) takes the Bonus Action whenever one is
  left (RAW: the thief's choice). Magic item powers cost no action in this engine, so nothing to change there.
- **Second-Story Work** — climbing and jumping aren't modelled; the narrator's party summary says it (entitySummaries
  `NARRATED_FEATURES`, keyed by feature — add other narrated features there).
- **Draconic Resilience** — HP through `featureHitPoints` (level-up adds the change; `levelUpHitPoints`' `after`). AC: the
  unarmored block now takes the best of every unarmored feature held (Barbarian, Monk, Draconic). Fixed on the way: a
  Monk with a Shield kept Unarmored Defense.
- **Draconic / Fiend / Life / Land spells above level 1** are castable but several are still stubs in the overrides
  (Alter Self, Dragon's Breath, Aid, Lesser Restoration, Suggestion) — the level-2 spell pass fills them in.
- **Dark One's Blessing** — run from `creatureDied` (every kill goes through it), before the corpse leaves the map.
- **Evocation Savant** — a `spell` choice with `toSpellbook` (+ `minLevel: 1`): picks go into the spellbook, not the
  prepared spells; one more at Wizard 5/7/9/11/13/15/17. **Potent Cantrip** — a made save or a missed attack roll with a
  cantrip deals half (a miss is `missed: true`, so nothing that rides a hit).

## Level 4 (2026-11-13)

Every class: the Ability Score Improvement — ASI feat (+2 / +1+1, cap 20), a General feat (SRD: Grappler), any Origin
feat not held (Skilled repeats; Magic Initiate by list), or a Fighting Style feat for a class with the feature. Origin
feats bring their picks on the same screen (`originFeatSections`). HP: `levelUpHitPoints`' `after` carries the new stats
and feats, so a Con increase or Tough catches up the levels already had. Per class: Weapon Mastery +1 (Barbarian,
Fighter), a cantrip (every full caster + Warlock), the Prepared column, Druid's two new forms (`newForms`, CR 1/2), Monk
Slow Fall (`offerFallReactions` returns the reduction; taken off the roll before Resistance). Replacements on gaining a
level (2024): Fighter's Fighting Style, one cantrip (Bard, Cleric, Druid, Sorcerer, Warlock — Wizard's is a Long Rest),
one Metamagic, one invocation (not one another needs; a dropped one takes its granted spells). Tests:
`api/src/combat/classes/level4.test.ts` (one file, a block per class — the level is mostly shared rules).

- **Slow Fall** — like every reaction prompt, offered to a connected player only.
- **CR 1/2 Wild Shape forms** (Ape, Black Bear, Crocodile, Giant Goat, Warhorse) — one attack each, like the rest; land
  movers only (no swim-only Reef Shark).

## Level 5 (2026-11-13)

Extra Attack is the level's big one: `Participant.attacksLeft` holds what's left of the Attack action once its first attack
spends the action (`trySpendAttack`); Grapple, Shove and Pact of the Chain's familiar attack take one of them; Booming Blade
(the Magic action) doesn't. The AI loop (`runTurn`) treats a left attack as payable; the HUD keeps weapon buttons live off
`attacksLeft` in `combat:player:resources`. `measureHero` multiplies each hit by it (Cleave and once-a-turn riders stay
single), and a weaponless hero now counts Unarmed Strikes (a monk's Martial Arts die) instead of falling to a cantrip.
Per class: Fast Movement (`speedFt`), Bardic Inspiration's die by Bard level (it was always a d6), Font of Inspiration and
Wild Resurgence (slot↔pool abilities), Sear Undead (Turn Undead's `onHit`), Tactical Shift (Second Wind's `freeMoveFt`),
Stunning Strike (`monkTechniques.ts`), Uncanny Dodge (`uncannyDodge.ts`, a reaction broker), Cunning Strike
(`cunningStrike.ts`, Sneak Attack's `beforeRoll`), Faithful Steed (already wired — tested), Sorcerous Restoration (Short Rest,
`rest.ts`). Tests: `api/src/combat/classes/level5.test.ts`.

- **Thirsting Blade** — the extra attack is the pact weapon's: a first swing with another weapon leaves none.
- **Wild Resurgence** — "once on each of your turns" isn't tracked; the empty-pool gate stops a repeat unless a use is spent
  between. Font of Inspiration / Wild Resurgence are combat-HUD abilities (no action); out of a fight the rests refill anyway.
- **Stunning Strike** — "once per turn" keyed by round + whose turn, so an Opportunity Attack on an enemy's turn can use it.
  Not offered against a target already Stunned. An AI-run monk uses it on every eligible hit while Focus lasts.
- **Uncanny Dodge** — "an attacker you can see" isn't checked. Halves after flat cuts (Deflect, wards), before Resistance.
- **Cunning Strike** — asked as Sneak Attack fires, before its dice; Poison needs a Poisoner's Kit in the inventory, Trip a
  Large-or-smaller target, Withdraw is a `freeMoveFt` grant. An AI-run rogue keeps the damage.
- **Sorcerous Restoration** — taken by itself at a Short Rest, only when it restores its full half-level (RAW: the
  sorcerer's choice).
- **Tactical Shift / Withdraw** — like Remarkable Athlete, a connected player's move; an AI-run hero doesn't take it.

