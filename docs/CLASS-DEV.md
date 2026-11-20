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
| An aura (Aura of Protection, Devotion, Courage — or a homebrew one) | one `AURA_DEFS` entry (`shared/src/rules/auras.ts`): `feature`, `radiusFt(holder)`, `affects` allies / enemies / all, `includesHolder`, and an `effect` (`saveBonus` — negative for a penalty — or `conditionImmunity`). Read by `aurasOn` (`api/combat/runtime/auras.ts`): `auraSaveLines` goes into every save path's `extraModifiers`, `auraImmuneTo` into `applyCondition`. A new effect kind = a reader there | `feature` |
| "Add a die after you see a check/save" | a system `afterRoll` hook like `TacticalMindHook` / `DarkOnesOwnLuckHook` (imported in `socketHandlers/index.ts`) | `hasFeature` + pool |
| Flat damage on your own spells | an entry in `SPELL_DAMAGE_BONUSES` (`hooks/SpellDamageBonusHook.ts` — Elemental Affinity, Potent Spellcasting), registered at fight join and read by `measureHero`; `spellClassFor(char, spell)` says whose spell it is | `applies` |
| A level-up pick's mechanic (Divine Strike, Escape the Horde) | `featurePick(char, feature, option)` (features.ts) — the feature held *and* that option picked | — |
| Damage halved on a save | `damageAfterSave` / `evades` (`combat/runtime/evasion.ts`) — every save-for-half site goes through it (spells, boss set pieces, traps, creature area attacks) | `hasFeature` |
| A reaction on your side's failed save | an offer in the after-save broker (`RerollOfferHook`, like `countercharm.ts`); the save's `againstConditions` say what it's against | `hasFeature` |
| Decided before an attack roll (forgo Advantage) | a pre-roll ask in `resolvePlayerAttack` like `brutalStrikeAsk` (`stateEngine/brutalStrike.ts`) — the reaction sidebar, no Reaction spent | `hasFeature` |
| Swap a hit's Weapon Mastery | `tacticalMaster` (`stateEngine/tacticalMaster.ts`), asked before `masteryOnHit` | `hasFeature` |
| Reroll a failed save | a system `afterRoll` hook like `IndomitableHook` (sets `ctx.d20`; the pipeline reconciles) | `hasFeature` + pool |
| "Only an action or a Bonus Action" each turn | `linkedActionEconomy` hook with `everyTurn` (Abjure Foes; once: Wardaway) | — |
| Turn-start / turn-end feature | a `PASSIVE_HOOK_DEFS` entry whose `build` returns a `beforeTurn` / `afterTurn` hook (`TurnFeatureHooks.ts`: Heroic Warrior, Self-Restoration) | `feature` |
| A feature's condition immunity | `applyCondition`'s checks (`statusEffects.ts`): an aura via `auraImmuneTo`, a plain feature via `hasFeatureOn` (Nature's Ward) | `hasFeature` |
| A pick from a few tiles at a moment (Self-Restoration) | a reaction offer of one option per tile, `locked` for the ones that don't apply; `ReactionPrompt` draws them with `PickTile` (`characterSheet/DamageTypeTiles.tsx`, the damage-type pick's tile) | — |
| A feature's damage resistance | `characterDamageResistances` (characterTraits.ts) — read off the sheet's picks (Elemental Affinity, Fiendish Resilience, Nature's Ward's land) | `hasFeature` |
| "Cast any spell of a list once" | `AbilityDef.spellListChoice` + `Character.divineIntervention` — the HUD picks from the catalogue (`spellListAllows`), `freeCastKeyForSpell` pays it | pool |
| A bonus on attacks *against* a creature (Blade Ward's −, Sundering Blow's +5) | a `rollModifier` spec with `appliesToAttacker` (kind `rollModifierVsAttacker`), read by `bladeWardPenalty(cid, target, attacker)` on every attack path; `flatBonus` for a fixed number, `notByCaster` to skip its caster, `consumeOnUse` for the next attack only | — |
| Disadvantage on a creature's next save | `NextSaveDisadvantageHook` (attackModeSources.ts), used up by `hookSaveModeSources` | — |
| A feature spell with a fallback pool | `FeatureSpell.altResourceKey` (Intimidating Presence's Rage use) — read at both spend sites in `combatSpellCast.ts`, the HUD and the AI | — |
| "Every die at its maximum" for one cast | run the cast inside `maxDamageDice.run(true, …)` (`combat/maxDamage.ts`, AsyncLocalStorage) — `rollApplicableDamage` reads it (Overchannel) | — |
| A temporary aura (while a feature is active) | an `AURA_DEFS` entry with `whileSource`: on only while its holder has a hook from that source (Nature's Sanctuary's castMarker). Effect kinds now include `halfCover` (`auraCover` in the attacks on heroes, +2 Dex saves) and `resistance` (`AuraResistanceHook`) | `feature` |
| An ability that puts a condition on (Flying, Invisible) | `AbilityDef.grantsCondition` (+ a `recurringDamage` hook with `conditionNames` to end it) | — |
| "Reroll a failed save" | a `SAVE_REROLLS` entry (`hooks/IndomitableHook.ts`): Indomitable, Disciplined Survivor | `feature` + pool |
| Taking a creature off the battlefield (Banishment, Blink, Hurl Through Hell) | `vanish` / `reappear` (`combat/runtime/vanish.ts`) — never a stand-in condition; see the spells README "Vanishing" | — |
| "Out of uses: pay with another pool" | `AbilityDef.paidWhenEmpty` (Sorcery Incarnate's Innate Sorcery for 2 Sorcery Points) | `feature` |
| Allies save outright, take nothing (Careful Spell, Sculpt Spells) | the `careful` set in the spell-save loop (`combatSpellCast.ts`) | — |
| A spell's free cast once a rest by source | `SOURCE_POOLS` in `freeCastKeyForSpell` (Wild Companion, Natural Recovery's circle spell) | the pool's `feature` |
| Slots back on a Short Rest | a `restChoiceFeatures` entry with target `arcaneRecovery` + its `resource` (Arcane / Natural Recovery); `applyShortRest` picks for an offline hero | pool |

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


## Level 6 (2026-11-13)

Class features: Empowered Strikes (`empoweredStrikeType`, beside Sacred Weapon's type pick), Aura of Protection
(`auras.ts`), Roving (`speedFt`, with Fast Movement), Rogue Expertise and Fighter's ASI (data, tested). Subclasses: Mindless
Rage (`applyCondition` refuses Charmed/Frightened while raging; entering a Rage clears them), Magical Discoveries (data),
Blessed Healer (`healRiders.ts`), Natural Recovery (free circle-spell cast + Short Rest slots), Wholeness of Body (an
`ABILITY_DEFS` heal, `healAbility`), Elemental Affinity (Resistance in `characterDamageResistances`, Cha in
`SpellDamageBonusHook` + `measureHero`), Dark One's Own Luck (`DarkOnesOwnLuckHook`, reaction kind `darkLuck`), Sculpt Spells
(the careful set). Fixed on the way: Second Wind added character level, not Fighter level (a class ability's heal now reads
its class level); `resourceCurrent` read a stored count for a pool the sheet doesn't own (a Druid 5 with a stale
Natural Recovery count) — now 0. Tests: `api/src/combat/classes/level6.test.ts`.

- **Aura of Protection** — 10 ft from the paladin's cells, height included (`withinFt`); out of a fight (no positions) only
  the paladin's own saves. Two auras don't stack (the best counts).
- **Elemental Affinity** — "one damage roll": once per spell per target each turn — an area spell's targets each get it, a
  second ray at the same target doesn't. Registered at fight join, so a mid-fight subclass change waits for the next fight.
- **Dark One's Own Luck** — offered only when the roll is short of its highest DC (no DC known, no offer), like Tactical
  Mind; a connected player only. The use is spent once taken, hit or miss.
- **Sculpt Spells** — spares the evoker's own side among the targets, up to 1 + the slot level (RAW: any creatures seen).
- **Natural Recovery** — the circle spell's free cast is spent first, like Magic Initiate (RAW: the druid's choice), at the
  slot level asked for. Slots: the rest overlay, budget half the Druid level rounded up, none above 5th.
- **Roving** — the Climb and Swim Speeds are narrated (`NARRATED_FEATURES`); the engine has neither.
- **Mindless Rage** — Charmed/Frightened applied through `applyCondition` only; a spell that checks immunity before its
  save (none today) wouldn't see it.

## Level 7 (2026-11-13)

Class features: Feral Instinct (Initiative Advantage beside Remarkable Athlete), Instinctive Pounce (half Speed granted with
Rage), Countercharm (`countercharm.ts`), Blessed Strikes / Elemental Fury (Divine / Primal Strike are once-a-turn passive
`OnHitBonusDamageHook`s; Potent Spellcasting is a `SPELL_DAMAGE_BONUSES` entry), Evasion (`evasion.ts`, every save-for-half
site), Reliable Talent (`rollCheck`), Sorcery Incarnate (`paidWhenEmpty`; `combat.metamagic` is now a list — two options with
Innate Sorcery active, `metamagicPlanBlocker`; the HUD's second picker shows for any Sorcery Incarnate sorcerer and the
server refuses it without Innate Sorcery). Subclasses: Additional Fighting Style (already read by `fightingStyles`), Aura of
Devotion (`applyCondition`, `auraHolders`), Defensive Tactics (Escape the Horde in the Opportunity Attack roll, Multiattack
Defense via `Participant.hitThisTurnBy` in the creature attack roll); Life / Draconic / Fiend level-4 spells granted (their
mechanics are the level-4 spell pass). Tests: `api/src/combat/classes/level7.test.ts`.

- **Divine Strike / Primal Strike** — the type is fixed (Radiant; Thunder): a bonus line is resisted by the hit's own type,
  like every bonus. Primal Strike on a Beast form works because the form's attack is the weapon in hand.
- **Countercharm** — only saves rolled in the spell-save loop carry `againstConditions`; a re-save at a turn's end isn't
  offered. Own side only; a connected player only.
- **Aura of Devotion** — entering the aura doesn't end a Charm already on.
- **Multiattack Defense** — creature attacks only (`resolveCreatureAttack`); an enemy player's swing isn't tracked.
- **Instinctive Pounce** — the move is ordinary movement (it provokes), granted like Dash's.

## Level 8 (2026-11-13)

Every class: the Ability Score Improvement (the level-4 machinery — tested again at 8, HP catch-up for seven levels). Druid:
Beast Shapes' third step — `newForms(8)` (two more, eight known), CR 1 forms and flyers added to `WILD_SHAPE_FORMS`
(`wildShapeLimits` already opened them at 8). A flying form puts the Flying condition on (`applyWildShape`) and its
`speedFt` is the Fly Speed; leaving it, or shaping into a land form, clears Flying (and brings the druid down). Tests:
`api/src/combat/classes/level8.test.ts`.

- **New forms' stat blocks** (Brown Bear, Dire Wolf, Giant Hyena, Lion, Tiger, Eagle, Owl, Giant Owl, Giant Eagle) — one
  attack each, like the rest; numbers written from the SRD 5.2.1 Beasts, not read from the SRD file here.

## Level 9 (2026-11-13)

Brutal Strike (asked before a Reckless Strength attack: no Advantage, +1d10 on the hit, Forceful Blow pushes 15 ft or
Hamstring Blow −15 ft Speed; once a turn — `Participant.brutalStrikeTurn`), Indomitable (`IndomitableHook`), Tactical Master
(Push/Sap/Slow on the hit), Abjure Foes (a Channel Divinity feature spell: Wis save or Frightened, ends on damage, and
`linkedActionEconomy` every turn), Supreme Sneak (Cunning Strike's Stealth Attack: `restoreHide` puts back the Hide the attack
ended, and a turn-end check reveals the rogue unless every enemy has Three-Quarters or Total Cover to them), Acrobatic
Movement (narrated), Contact Patron (already the `contactPatron` free cast — tested), Bard and Ranger Expertise (data). 5th
slots and the subclass spells at 9 are tested as data. Tests: `api/src/combat/classes/level9.test.ts`.

- **Brutal Strike** — Forceful Blow's "move half your Speed toward it" isn't granted. AI-run barbarians don't use it.
- **Abjure Foes** — RAW makes moving one of the three choices; movement isn't limited.
- **Tactical Master** — asked on every hit with a mastered weapon (a player only); declined keeps the weapon's own.
- Fixed on the way: "this turn" keys (Hide reveals, spell-damage bonuses) now carry the fight's id, so a new fight's round 1
  can't match an old one's.

## Level 10 (2026-11-13)

Retaliation (an option in the after-damage broker — `RetaliationOfferHook` — swinging with the Opportunity Attack resolver,
now exported), Magical Secrets (already in level-up), Divine Intervention (pick any Cleric spell of levels 1-5 from the HUD;
it goes on the sheet as `divineIntervention`, is castable though unprepared, needs no slot or Material component, and is
cleared when cast), Nature's Ward (Poisoned immunity + the land's Resistance), Heroic Warrior (a full Resolve meter at turn
start), Heightened Focus (three Flurry strikes; Patient Defense with Focus gives two Martial Arts dice of Temporary HP),
Self-Restoration (ends one of Frightened/Charmed/Poisoned at turn end), Aura of Courage (Frightened immunity in the aura),
Tireless (Magic action Temporary HP; the Short Rest half now reads the feature), Fiendish Resilience (a level-10 pick, swapped
on any rest), Empowered Evocation (a `SPELL_DAMAGE_BONUSES` entry — `measureHero` counts it on an Evocation cantrip).
Weapon Mastery, Metamagic and the Rogue's feat at 10 are data (tested). Tests: `api/src/combat/classes/level10.test.ts`.

- **Divine Intervention** — the pick is made from the combat HUD; out of a fight there's no picker. A pick left uncast at a
  Long Rest stays (the pool refills, so it's the same as picking again).
- **Heightened Focus** — Step of the Wind's "carry a willing creature" isn't modelled (no carried movement).
- **Self-Restoration** — a connected player picks from three condition tiles (the damage-type pick's look; ones not on them
  greyed out); an AI-run monk ends the first it has, Frightened first. The no-Exhaustion-from-hunger half has nothing to touch:
  the food pot never gives Exhaustion.
- **Auras** (2026-11-14) are data: `AURA_DEFS` in shared `rules/auras.ts`. Aura Expansion (Paladin 18) is already its radius.
  Holders are heroes only — a creature's aura (a boss's) would need its stat block to carry entries.
- **Retaliation** — a connected player only, like every reaction prompt.

## Level 11 (2026-11-14)

Relentless Rage (`applyDamageToPlayer`, before the Orc's Relentless Endurance: a Con save at 10 + 5 per use, the count in
`resourceUses.relentlessRageUses` — not a pool, cleared by any rest in `applyResourceRestRegain`), Two Extra Attacks (already
`attacksPerAction`, tested), Fleet Step (`Participant.fleetStep` / `fleetStepReady`: any Bonus Action spent arms a free Step of
the Wind — `AbilityDef.fleetStep` — and the HUD keeps its button live off `fleetStepReady` in `combat:player:resources`),
Radiant Strikes (a passive `OnHitBonusDamageHook` on every melee hit; `measureHero` adds it per hit), Superior Hunter's Prey
(`SuperiorHuntersPreyHook`, after damage: the hit carried Hunter's Mark's bonus — the mark's 1d6 Force to a second creature
within 30 ft, picked from the sidebar, once a turn), Improved Cunning Strike (Cunning Strike asks a second time, the first
pick gone), Mystic Arcanum (6th) and the 6th-level slots (data). Tests: `api/src/combat/classes/level11.test.ts`.

- **Relentless Rage** — taken by itself (declining never helps). Test note: a solo hero at 0 is a wipe, and a wipe ends the
  session — keep an ally in any test fight that drops the hero.
- **Superior Hunter's Prey** — "a creature you can see" isn't checked. An AI-run ranger takes the first one in range.
- **Fleet Step** — a Step of the Wind taken with its own Bonus Action never arms another.

## Level 12 (2026-11-14)

The Ability Score Improvement only, for every class (the level-4 machinery; tested at 12 with HP catch-up for eleven levels).
The columns that step at 12 were already right and are now tested: Rage 5 uses, an eighth Eldritch Invocation, 12 Sorcery and
Focus Points. No code changed. Tests: `api/src/combat/classes/level12.test.ts`.

## Level 13 (2026-11-14)

Improved Brutal Strike (Staggering Blow: Disadvantage on the next save + no Opportunity Attacks until the barbarian's next turn;
Sundering Blow: the next attack by another creature against it +5), Studied Attacks (a miss — weapon or spell attack — gives
Vex's one-target Advantage), Deflect Energy (already in Deflect Attacks; tested), Relentless Hunter (`checkConcentration`
skips Hunter's Mark), Use Magic Device (Thief: any Spell Scroll, four attuned items, a d6 of 6 keeps an item's charges),
Mystic Arcanum (7th), 7th-level slots and the Devotion spells (data). Tests: `api/src/combat/classes/level13.test.ts`.

- Fixed on the way: reading any Spell Scroll was given to every Rogue 13 — it's the Thief's Use Magic Device.
- Gotcha: `registerSpellHooks` clears what the source already has on the target first — register a hand-made hook of the
  same source after it, not before (Staggering Blow lost its save Disadvantage that way).
- **Use Magic Device** — the charge roll is taken by itself (RAW "you can roll"; rolling never costs anything).

## Level 14 (2026-11-14)

Intimidating Presence (a Berserker feature spell — Wis save or Frightened, repeating at its turn's end; once a Long Rest, then a
Rage use via `altResourceKey`), Peerless Skill (an afterRoll hook on checks and attack rolls — the Bardic die, spent only if it
turns the roll), Improved Blessed Strikes (Divine Strike 2d8 from Cleric 14; Potent Spellcasting's cantrip damage gives twice
Wisdom in Temporary HP), Nature's Sanctuary (a Wild Shape use raises a temporary aura: Half Cover + the land's Resistance), Fighter
ASI, Disciplined Survivor (every save proficient; a Focus Point rerolls a failed one), Restoring Touch (Lay on Hands' cure names
its condition — `cureCondition` is now a `Condition`, picked from condition tiles in the HUD), Nature's Veil (Invisible until the
end of the next turn), Devious Strikes (Daze 2d6, Knock Out 6d6, Obscure 3d6 — Cunning Strike options now cost their own dice),
Dragon Wings (Flying; again for 3 Sorcery Points), Hurl Through Hell (after an attack-roll hit: Cha save or Incapacitated until
the end of the warlock's next turn, then 8d10 Psychic; its use or a Pact slot), Overchannel (armed from the HUD; the next level
1-5 Wizard damage spell rolls every die at its maximum; from the second use a Long Rest, 2d12 Necrotic per spell level, +1d12
each time). Tests: `api/src/combat/classes/level14.test.ts`.

- Fixed on the way: Cunning Strike's effects landed before the Sneak Attack's own damage — Knock Out's "ends if it takes damage"
  ended at once. They now land after it (`CunningEffectsHook`).
- **Hurl Through Hell** — the creature vanishes (`combat/runtime/vanish.ts`, 2026-11-14 — Max: vanishing is its own thing):
  off the map, untargetable, no turns, back at the end of the warlock's next turn.
- **Nature's Sanctuary** — around the druid, 10 feet (RAW: a 15-foot Cube placed within 120 feet, movable).
- **Improved Blessed Strikes** — the Temporary HP go to the cleric (RAW: them or a creature within 60 feet).
- **Dragon Wings** — lasts the fight (RAW: an hour).
- **Intimidating Presence** — "out of sight and 60 feet away, it ends" isn't checked.

## Level 15 (2026-11-18)

Persistent Rage and Perfect Focus (`initiativeFeatures` in `runtime/resources.ts` — every "when you roll Initiative" feature,
run one after another off the sheet the last one left: Uncanny Metabolism, then Perfect Focus only if it didn't fire, then
Persistent Rage; `persistentRage` pool), Improved Elemental Fury (Primal Strike 2d8 beside Divine Strike's; Potent
Spellcasting's +300 ft is `asCastBy(char, spell)` (named `withFeatureRange` until level 18) in shared `features.ts` — the cast paths, the chat-intent range check
and the client's `castSpell` read the stretched copy), Superior Critical (already `critThreshold` — tested), Smite of Protection
(an `AURA_DEFS` halfCover entry with `whileSource`; a `castMarker` until the paladin's next turn is put on at the Divine Smite
hit in `combatAttack.ts`), Superior Hunter's Defense (`superiorHuntersDefense.ts`, a beforeDamage reaction broker — reaction kind
`huntersDefense`), Slippery Mind (`proficientSaves(char)` in shared `features.ts` — now the one reader of save proficiency for
combat saves, the sheet's save lines and `measureHero`; Disciplined Survivor moved into it). Bardic d12, 8th-level slots,
Mystic Arcanum (8th), the ninth invocation, Evocation Savant and 15 Focus are data (tested). Tests:
`api/src/combat/classes/level15.test.ts`.

- **Persistent Rage** — taken by itself once half or more of the Rage uses are gone (RAW "you can"; spending the once-a-day
  refill on one use wastes it). "Lasts 10 minutes" is already true: Rage here lasts the fight. Ending on Unconscious isn't
  modelled (no Rage ends early yet).
- **Perfect Focus** — Uncanny Metabolism is taken first whenever a Focus Point is spent (as before); Perfect Focus covers the
  fights after it's used.
- **Smite of Protection** — the marker goes on at any Divine Smite hit; the aura entry's `feature` gate makes it do nothing for a
  paladin without the feature.
- **Superior Hunter's Defense** — not offered for damage already resisted (Resistance doesn't stack). The type is remembered on
  the broker for the turn it was taken in (`fight id:round:actor`), so later damage of that type that turn is halved without a
  second ask. A connected player only, like every reaction prompt.
- The sheet's save lines now read `proficientSaves` too, so Disciplined Survivor and Slippery Mind show there.

## Level 16 (2026-11-18)

The Ability Score Improvement for every class (the level-4 machinery; tested at 16 with HP catch-up for fifteen levels), plus
the columns that step at 16: Rage Damage +4, the Fighter's sixth Weapon Mastery, 16 Sorcery and Focus Points. Tests:
`api/src/combat/classes/level16.test.ts`.

- Fixed on the way: a class ability's hooks scaled by character level, not the class's (`combatAbility.ts`) — a Barbarian 15 /
  Fighter 1 got Rage Damage +4. They now read the class level, like the ability's heal already did. `measureHero` was already
  right (`rageDamage(levelIn('Barbarian'))`).

## Level 17 (2026-11-19)

Improved Brutal Strike at 17 (`brutalStrike.ts`: from Barbarian 17 the offer is every pair of two different blows, 2d10 — the
ask returns the blows picked; `measureHero` 11), Supreme Healing (`rollApplicableHeal`'s `maxDice`, on a spell's heal),
Quivering Palm (`monkTechniques.ts`: set on an Unarmed Strike hit for 4 Focus — reaction kind `quiveringPalm`, kept on
`Participant.quiveringPalm`; ended by the `quiveringPalm` ability, which costs one attack of the Attack action through the new
`AbilityDef.oneAttack` — the HUD gates it on `attackUsable`; `measureHero` counts it once a fight), Precise Hunter (a passive
self `GrantAdvantageHook` with `huntersMarkOnly`, read by every attack path through `hookAttackModeSources`), Thief's Reflexes
(`Encounter.reflexes` + `advanceTurn`: the second round-1 turn is handed out when the order passes the thief's Initiative − 10,
through `currentActor`, without moving the order's index). Rage 6, Action Surge ×2, Indomitable ×3, Martial Arts d12, two
Metamagic, 9th-level slots (5th for half casters), Mystic Arcanum (9th), Evocation Savant and the Devotion spells are data
(tested). Tests: `api/src/combat/classes/level17.test.ts`.

- Fixed on the way: Brutal Strike's prompt always said "+1d10" and described Staggering and Sundering Blow as Hamstring Blow —
  it now reads the dice from the offer and each blow's effect from `BRUTAL_BLOW_EFFECT` (ReactionPrompt.tsx).
- **Improved Brutal Strike** — one blow alone isn't offered at 17 (a second costs nothing). AI-run barbarians still don't use it.
- **Supreme Healing** — spell heals in a fight (the one heal roll); Channel Divinity heals here are fixed amounts (Preserve Life).
- **Quivering Palm** — a connected player sets it (an AI-run monk doesn't); the vibrations last the fight (RAW: days). The End
  button is always on the HUD for a Monk 17 Open Hand; the server refuses it with nothing to end.
- **Precise Hunter** — not counted in `measureHero` (nothing there models Advantage — Reckless, Vex).
- **Thief's Reflexes** — the turn-order strip doesn't show the second turn. Not saved with the encounter (a restart mid-round 1
  drops it). A thief who dies on that turn, last in the order, wraps to the top without starting round 2 (`shortcut:` note).

## Level 18 (2026-11-19)

Indomitable Might (`indomitableMight` in `rolls.ts`, on `rollCheck` and `rollSave` — a Strength total below the score becomes
it), Superior Inspiration (`initiativeFeatures`: Bardic Inspiration up to two), Beast Spells (`castingBlocker` lets a Beast Spells
druid cast in Wild Shape; `spellComponentBlocker` there skips Somatic and refuses only a costly or consumed Material), Survivor
(Defy Death in `runDeathSave`: Advantage, an 18-20 counts as a 20; Heroic Rally a turn-start passive — `HeroicRallyHook`),
Superior Defense (an ability: 3 Focus through the new `AbilityDef.resourceAmount`, Resistance to every type but Force for 10
rounds), Aura Expansion (already `paladinAuraFt` — tested), Feral Senses (Blindsight 30 in `characterSenses`; a hero's senses
are now put on `Participant.senses` at fight join, so `canSeeSubject` sees the Invisible with them), Elusive (`elusive()` in
`rollModeFor.ts` drops every Advantage source on a creature's attack or an Opportunity Attack against the rogue, unless
Incapacitated), Dragon Companion (`dragonCompanion` pool through `freeCastKeyForSpell`, `freeOfMaterial`, and `asCastBy` —
renamed from `withFeatureRange` — gives Summon Dragon its 1-minute, no-Concentration duration), Spell Mastery (`spellMastery()`:
free at the spell's own level in `trySpendSpellSlot`/`spellCastBlocker`; the HUD offers its own level first and doesn't grey it
out without slots; the level-up pick is action spells only — `LevelChoice.actionOnly`). Channel Divinity 4, Divine Spark 4d8,
Unarmored Movement +30, 18 Sorcery/Focus Points are data (tested). Tests: `api/src/combat/classes/level18.test.ts`.

- Fixed on the way: the Warlock's tenth Eldritch Invocation came at 17 — it's 18 (2024 PHB: nine at 15-17).
- Gotcha: api tests and `tsx` scripts import `shared` from `packages/shared/dist` — run `npx tsc` in `packages/shared` after a
  shared edit (and between mutation checks of shared code), or the tests run the old build.
- **Superior Defense** — usable any time on the monk's turn (RAW: its start); becoming Incapacitated doesn't end it early.
- **Beast Spells** — only level-1 spells have Material data (the Laterbase's V/S/M entry), so a costly Material above level 1
  isn't refused in a beast form either.
- **Elusive** — creature attacks and Opportunity Attacks; a hostile hero's attack (player vs player) isn't filtered.
- **Dragon Companion** — Summon Dragon is still a stub (`resolution: none`) until the level-5 spell pass; the free cast, the
  Material and the Concentration rule are in. The no-Concentration version is always taken (RAW: the caster's pick each cast).
- **Survivor** — Defy Death's Advantage isn't checked separately by a test (pinned dice roll both d20s the same).

## Level 19 (2026-11-19)

Every class: the Epic Boon. **Feats count as features now** — `hasFeature` also reads `feats`, so a boon plugs into the same
feature-keyed points (`ABILITY_DEFS.feature`, `RESOURCE_DEFS.feature`, …); `featureSource` still means a class table only.
Per boon:
- **Combat Prowess** — `combatProwess` (resources.ts) after Lucky's reroll: a missed weapon attack becomes a hit
  (`Participant.combatProwessUsed`, cleared by `refillResources` — the start of the hero's turn). Reaction kind `combatProwess`.
- **Dimensional Travel** — `dimensionalTravel` (combatHelpers.ts): the Attack action (`trySpendAttack`) or an action-cast spell
  gives 30 ft of non-provoking movement (`freeMoveFt` + `movement:granted`, Tactical Shift's shape).
- **Energy Resistance** — two types picked on the boon's level-up screen (`option:Boon of Energy Resistance` →
  `featureChoices`), resisted (`characterDamageResistances`), changed on a Long Rest (`restChoices.ts`); Energy Redirection is
  `EnergyRedirectionHook` (after-damage, a Reaction: Dex save or 2d12 + Con, reaction kind `energyRedirection`).
- **Fate** — `FateHook` (system afterRoll): ±2d4 on a save or check within 60 ft — + on an own-side failure, − on another
  side's success; once a fight (`Participant.fateUsed`). Reaction kind `fate`.
- **Fortitude** — +40 in `featureHitPoints`; `Participant.fortitudeHeal` adds Con to one healing a turn (`applyHealingToPlayer`).
- **Irresistible Offense** — `Participant.ignoresPhysicalResistance` (DamageResistanceHook skips B/P/S Resistance from them);
  `overwhelmingStrike(char)` on a natural 20 (weapon and spell attacks), counted in `measureHero`.
- **Recovery** — Last Stand in `applyDamageToPlayer` after Relentless Endurance (`lastStand` pool); Recover Vitality an ability
  spending d10s from `recoverVitality` (`AbilityDef.amountDie`; the amount modal reads "Dice to Spend").
- **Skill** — `applyLevelUp` gives every skill; an Expertise pick on the same screen.
- **Speed** — +30 in `speedFt`; Escape Artist (a Bonus Action Disengage, `AbilityDef.endsGrappled`).
- **Spell Recall** — `trySpendSpellSlot`: a level 1-4 slot cast rolls 1d4, the slot's level keeps it (the feat's text was
  wrong — fixed to the 2024 rule).
- **Night Spirit** — `runtime/nightSpirit.ts`: Merge with Shadows (`AbilityDef.mergesWithShadows`, only in Dim Light or
  Darkness — `inShadow`), Shadowy Form (`ShadowyFormHook`, Resistance to all but Psychic/Radiant in the dark).
- **Truesight** — 60 ft in `characterSenses` (read by `canSeeSubject` through `Participant.senses`).
Columns at 19 (second 6th / 5th slots, 19 Focus and Sorcery Points) are data (tested). Tests: `api/src/combat/classes/level19.test.ts`.

- **Spell Recall** isn't offered to a class with no Spellcasting (the feat's prerequisite — tested).
- **Dimensional Travel** — a move, not a teleport: the client sends a destination and the server checks a path, so it can't
  cross walls. An aimed hero teleport needs a map pick (none yet).
- **Combat Prowess** — weapon attacks only (the spell-attack path has no after-miss offer yet); an AI-run hero takes it.
- **Fate** — saves and checks only: attack rolls don't go through the afterRoll stage. Out of a fight there's no participant
  to hold the use. A connected holder only.
- **Energy Redirection** — Total Cover isn't checked (seesWithin's walls and doors are).
- **Night Spirit** — Merge with Shadows ends at the end of the turn an action, Bonus Action or Reaction was spent in (RAW:
  right after it), so a Bonus Action attack after the Attack action keeps Invisible too.
- **Irresistible Offense** — Overwhelming Strike adds the higher of Strength and Dexterity (the score raised isn't stored).

## Level 20 (2026-11-19)

The capstones:
- **Primal Champion / Body and Mind** — `CAPSTONE_STATS` in `levelUp.ts` (keyed by feature): +4 to two scores, cap 25, when the
  level is taken; HP catches up through `levelUpHitPoints`' `after`, and `measureHero` reads the higher scores.
- **Words of Creation** — `asCastBy`: Power Word Heal / Kill take two targets within 10 ft (`targetsMax`, `targetsWithinFt`).
- **Greater Divine Intervention** — `spellListChoice.extra` adds Wish to the pick (`spellListAllows(choice, spell, char)`, HUD and
  server); casting it through Divine Intervention rolls `GREATER_DI_LOCKOUT` (2d4) — each Long Rest counts one off and the pool
  stays spent until the last (`applyResourceRestRegain`).
- **Archdruid** — Evergreen Wild Shape in `initiativeFeatures` (one expended use back on every Initiative — the 2024 text; the
  data said "with none left", fixed); Nature Magician an ability (`AbilityDef.wildShapeToSlot`, picks `Level 2/4/6/8`, once a
  Long Rest — `natureMagician` pool): two Wild Shape uses a slot level pair, one slot more than the table (Font of Magic's way).
- **Three Extra Attacks** — already `attacksPerAction` (tested).
- **Holy Nimbus** — an ability (Bonus Action, a castMarker for 100 rounds) + `HolyNimbusHook` (an enemy starting its turn in the
  aura takes Cha + PB Radiant), `holyNimbusSlot` buys the use back with a level 5+ slot (`slotForUse.minLevel`); counted in
  `measureHero`.
- **Foe Slayer** — `asCastBy`: Hunter's Mark's die a d10; Superior Hunter's Prey's leap too.
- **Stroke of Luck** — `StrokeOfLuckHook` (afterRoll: a failed check or save's d20 becomes 20) and `strokeOfLuckAttack` (a missed
  attack becomes a natural 20, a Critical Hit). Reaction kind `strokeOfLuck`.
- **Arcane Apotheosis** — `metamagicCost(options, freeOne)`: with Innate Sorcery up, one Metamagic option a turn costs nothing
  (`Participant.apotheosisTurn`); `metamagicPlanBlocker`'s new `freeOne` waives its points check.
- **Eldritch Master** — Magical Cunning brings back every Pact slot.
- **Signature Spells** — `signatureSpell1/2` pools (Short/Long Rest), paid through `freeCastKeyForSpell` by pick order; the server
  takes the free cast only at level 3 (`trySpendSpellSlot`), so an upcast spends its slot. Tests: `api/src/combat/classes/level20.test.ts`.

- **Holy Nimbus** — Holy Ward (Advantage on saves a Fiend or Undead forces) and the sunlight aren't modelled: a save doesn't know
  its source, and lights are the dungeon's.
- **Arcane Apotheosis** — the HUD still checks Sorcery Points before arming an option (a sorcerer with too few can't arm the free one there).
- **Signature Spells** — the HUD's slot pick defaults to the lowest slot; with none left at 3rd, the client sends the spell's level.
- **Words of Creation / Greater Divine Intervention** — Power Word Heal, Power Word Kill and Wish are stubs until the level-9
  spell pass. Gotcha: Wish's stub (no resolution, an onHit damage line) reads as a smite armed for the next hit when aimed at
  oneself (`armsOnNextHit`) — the spell pass should give it a real shape.

## Homebrew: Hunter Hunter's Echo (2026-11-19)

An opt-in homebrew feature for the Hunter (Ranger 3), shown only while the **Homebrew** content source is on.

- **Opt-in:** `ENEMY_SKILL_CHOICE` in `shared/rules/classes/ranger.ts` — an `option` choice with `source: "homebrew"` (a
  `LevelChoice.source` is skipped by `choiceSections` when that source is off). Enable/Decline is stored in
  `featureChoices["Hunter's Echo"]`; chosen only at the Hunter 3 subclass pick, never swapped later.
  Held = `hasEnemySkill(char)` (`shared/rules/enemySkill.ts`): the choice is on the character's level table *and* "Enable"
  is picked — a subclass swap drops it.
- **Seen moves:** `Creature.usedMoves` (combat-scoped, keys `hunterId:moveId`), filled on the creature's own turn in
  `combat/tactics/creatureKit.ts` — its attacks[] and its non-summon actions[], and only while a Hunter's Mark is on it
  (`combat/runtime/huntersMark.ts`, one key per marking Hunter); legendary, lair and battlefield actions never go through there.
- **Study:** `socketHandlers/enemySkill.ts` — `combat:study:open` (refused unless the Hunter's Mark is still on that
  creature) lists the moves seen under it with `studyDc` (8 + Proficiency Bonus + CR, under 1 counts 0, +2 special/recharge) and `studyChance` (5–95%); `combat:study:learn` spends the Action and rolls an Int check +
  half the Ranger level; full slots (Proficiency Bonus) → `combat:study:full` → `combat:study:keep`. Client:
  `StudySidebar.tsx` (the Study action's token pick arrives as `vtt:combat:study`; the illusion check stays one button away).
- **Casting:** a learned move is a feature spell named `Hunter's Echo: <move> (<creature>)` — `featureSpellFor` builds it off
  `char.enemySkills` (`enemySkillSpell`): the creature's damage/area/range, the Ranger's spell attack and save DC, a
  `favoredEnemy` use, no slot. Spell attacks go through `resolvePlayerSpellAttack`, which now rebuilds and pays feature
  spells too. Client: `FavoredEnemyModal.tsx` opens from the Hunter's Mark button once a move is learned.
- **Not done:** no damage cap (Max's call); not counted in `measureHero`; no boss setback vocabulary.
- **Tests:** `combat/classes/enemySkill.test.ts`, `shared/src/rules/enemySkill.selfcheck.ts`, the Hunter's Echo block in
  `api/src/rules/levelUp.selfcheck.ts`, `usedMoves` in `creatureKit.selfcheck.ts`.
