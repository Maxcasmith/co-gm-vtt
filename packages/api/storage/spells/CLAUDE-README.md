# Spells — what to review when building a spell into the game

Built from a full review of the 81 level-1 spells (2026-09-27). Use it as the checklist for
level 2+ spells: every system a level-1 spell touches is listed here with where it lives, and
which level-1 spells already exercise it. If a spell needs something not listed, that's new
engine work — say so rather than forcing it into the wrong field.

**Auditing a batch of spells?** Follow `docs/SPELL-AUDIT.md` (the flow, the starter prompt, the pitfalls).

**New engine capability from a spell?** Boss setbacks compose from the same combat hooks
(`packages/api/src/combat/setbackCommands.ts`). If a spell adds a hook, condition or effect a boss could
use when badly hurt, add it to the setback vocabulary in the same pass (see root `CLAUDE.md`).

Rules source is the **2024 PHB** (see root `CLAUDE.md`). `Spells.csv` mixes sources (PHB'24,
PHB'14-era XGE/TCE, AI, FRHoF...); prefer the PHB'24 text when both exist.

---

## 1. Where a spell's data comes from

| Piece | File | Notes |
|---|---|---|
| Name, level, school, casting time, range, **components**, duration, classes, text | `Spells.csv` | Loaded once at startup by `loadSpells()` in `packages/api/src/routes/spells.ts` (`ALL_SPELLS`, `findSpell`). `(ritual)` is stripped from the school into `isRitual`. |
| Engine metadata (`SpellCombatMeta`) | `overrides/<level>-level-<school>.json` (e.g. `first-level-evocation.json`) | Keyed by exact spell name, merged onto the CSV row as `spell.combat`. Schema + per-field docs: `packages/shared/src/types/spells.ts` (`SpellCombatMeta`, `EffectSpec`, `HookSpec`, `Scaling`). |
| Material component as an item | `SPELL_MATERIALS` in `packages/shared/src/types/spellComponents.ts` | Required for every spell with an `M (...)`. See §3. |
| Class spell lists / what's learnable at creation | `packages/client/src/character-creation/srd.ts`, `SpellsTab.tsx` | Also feat/species/invocation grants (`FEAT_SPELL_GRANTS`, `INVOCATION_SPELLS` in `shared/types/character.ts`). |

Every level-1 spell has an override entry (even pure-narrative ones: `resolution: "none"` plus
`explorationCastable`). Keep that true for new levels — a spell with no entry has no mechanics.

---

## 2. Per-spell checklist (work through in order)

1. **RAW (2024).** Read the CSV text. Note every mechanical clause; anything you can't model
   goes in the override's `todo` (GM/engine-only note, never player-facing) — be specific about
   *why* (which system is missing), like the existing level-1 todos in §6.
2. **Components (V/S/M)** — §3. Add the `SPELL_MATERIALS` entry and extend the self-check.
3. **Casting time → action economy.** `actionCostFromCastingTime` (`shared/types/spells.ts`):
   Action / Bonus Action / Reaction; anything longer (1 minute, 1 hour) costs a full action mid-fight
   (combat.ts, "Longer casting times") and is usually `explorationCastable` too. Override with
   `actionCostOverride` when the resolved cast should cost more than the casting time says
   (Produce Flame). Reactions need `reactionTrigger` (§4.6).
4. **Range and targets.** `parseRangeFeet` (Self→0, Touch→5). Multi-target: `targetsMin`/`targetsMax`,
   `targetsScaleWithSlot` (+1 per upcast level), read by `spellTargetCount` (shared) and Canvas
   targeting. ⚠️ `isBundledSmite` (`client/src/characterSheet/spellCasting.ts`) classifies any spell
   with **range 0 + onHit damage + no `save` + not `resolution:"attack"`** as a "next weapon hit"
   smite. A new Self-range damage spell without a save will be misrouted — check it.
5. **Resolution branch** (`resolution`) — decides which code path in
   `packages/api/src/socketHandlers/combat.ts` (`combat:spell:cast` / `combat:spell:attack`) runs.
   See §4.1.
6. **Effects** (`onHit`/`onSave`, `EffectSpec`) and **scaling** (`Scaling`) — §4.2.
7. **Persistent behaviour → hooks** (`hooks`, `HookSpec`) — §4.3. Reuse an existing `HookType`
   before adding one; the HookType doc comment in `spells.ts` explains each.
8. **Duration** — §4.4. Concentration comes from the CSV `duration` text ("Concentration, ...").
9. **Conditions** — §4.5. New condition = add to `CONDITIONS` and check every consumer.
10. **Area / battlefield objects** — §4.7 (areas, terrain, obscurement, traps, illusions, summons,
    following objects, granted items).
11. **Out-of-combat casting** — §4.8 (`explorationCastable`, `journalOnly`, gameTime durations,
    the AI GM's `CAST_SPELL` tag).
12. **Cast-time choices** (damage type, Command word, skill) — §4.9 client pickers.
13. **Name-based special cases** — §5. If a spell needs one, prefer a data field instead.
14. **Enemy casters** — §4.10.
15. **Tests** — §7. Run `spellComponents.selfcheck.ts` + the hook/roll self-checks.
16. **Docs** — record intentional simplifications in root `CLAUDE-README.md`, deferred risks in
    `ADD-IT-TO-THE-LATERBASE.md`, and gaps in the spell's own `todo`.

---

## 3. Components — V / S / M (enforced for level 1 only today)

- **Parser:** `parseComponents()` in `shared/types/spellComponents.ts` reads the CSV string
  (`V, S, M (…)`). Cost = `N gp` / `N+ GP` in the M text; consumed = "consumes".
- **Rules (2024 RAW):** a focus replaces an M only if it has **no cost and isn't consumed**.
  Costed/consumed materials are hard-required; consumed ones are burned on cast
  (`consumeSpellMaterial`, searches inside containers).
  - **V:** blocked by the `Silenced` condition (Silence applies it).
  - **S:** needs a free hand (`equipment.mainHand/offHand`; two-handed weapons fill both) or a
    held item with `spellcastingFocus`.
  - **M:** material item (name match, `cost` ≥ required; uncosted DM/AI-given items are trusted)
    anywhere in inventory incl. containers, else any focus if not hard-required.
- **Server gate:** `trySpendSpellCast` (`api/src/combat/runtime/resources.ts`) — components →
  slot → burn material. Every slot-spending cast path calls it (5× combat.ts, Reaction/Retaliation
  OfferHooks, `resolveSpellCast` in effects.ts). Components gated on `spell.level === 1`; the slot is
  spent at any level.
- **Client gate:** `componentBlockReason` → `castBlocked` (`client/.../spellCasting.ts`), used by
  both the sheet's Cast button and the combat hotbar (greyed + reason). Gated on `spell.level === 1`.
- **Foci:** `itemCatalog.ts` (Orb/Wand/Crystal/Rod, Holy Symbol, Druidic Focus, Lute,
  ComponentPouch). Any class may use any focus (deliberate simplification).
- **Character creation:** `grantComponentPouch` (POST `/party` in `routes/campaigns.ts`) puts one
  use of every material for the picked spells into a Component Pouch (not sold in the shop).
- **Level 2+ TODO when slots arrive:** add every M spell to `SPELL_MATERIALS` (the self-check
  asserts entry ⇔ M component), then lift the `=== 1` gates in `trySpendSpellCast` and
  `componentBlockReason`. Note Revivify's Diamond is still its own check (`deathSaves.ts`
  `isRevivifyDiamond`, 300 GP floor) — fold it in or keep the name/cost consistent.

Level-1 hard-required materials: Bless (Holy Symbol 5 GP), Chromatic Orb (Diamond 50 GP),
Identify (Pearl 100 GP), Ceremony (Powdered Silver 25 GP, consumed), Find Familiar (Incense 10 GP,
consumed), Illusory Script (Ink 10 GP, consumed), Protection from Evil and Good (Holy Water 25 GP,
consumed), Snare (Rope, consumed).

---

## 4. Systems a spell can touch

### 4.1 Resolution paths (`combat.ts`)

| `resolution` | Path | Level-1 users |
|---|---|---|
| `attack` | `combat:spell:attack` → `resolvePlayerSpellAttack` (one roll per entry in `targetIds`; Chaos Bolt/Chromatic Orb leap re-queue via `pickChainTarget`) | Chaos Bolt, Chromatic Orb, Guiding Bolt, Ice Knife, Ray of Sickness, Spellfire Flare, Witch Bolt |
| `save` | save branch of `combat:spell:cast` (`rollSavingThrow`, DC from `spellSaveDc` (8 + PB + ability + `dcBonusFor` + the held wand's core and its respect tier, `shared/types/wandCores.ts`)), `halfOnSave` | 29 spells (Burning Hands, Thunderwave, Sleep, Entangle, Bane, …) |
| `none` + `autoHit` | caster-owned hooks (marks/curses), concentration linked to caster | Hex, Hunter's Mark, Magic Missile |
| `none` (plain) | each **target** owns its buff hooks; concentration linked to the targets | Bless, Heroism, Shield of Faith, Sanctuary, Longstrider, … |
| `none`, range 0, onHit damage | **bundled smite** — armed for the caster's next weapon hit this turn (`pendingWeaponBonuses`); `save` + `gatedBySave` resolve when the weapon lands | Divine Smite, Searing/Thunderous/Wrathful Smite, Booming Blade, Green-Flame Blade (the client bundles these into the swing as `bonusSpell`; both paths build the same `pendingBonusFor` payload) |
| `none` + self buff | registers immediately (tempHp + hooks) | Armor of Agathys, False Life, Mage Armor, Expeditious Retreat |

A held Harpy Feather wand marks every enemy an enchantment targets (both the save loop and the no-save hooks loop end with `markWandCoreTargets`, WandCoreHook.ts): a flat −1 `rollModifier` (`RollModifierHook.flat`) until the caster's next turn starts.

Special branches in the same handler, in order: `journalOnly`, exploration-castable, Revivify,
Breath Weapon, free recast (already concentrating on it), Favored Enemy (Hunter's Mark), traps,
self-buffs/summons, autoHit/plain, save.

### 4.2 Effects and scaling (`EffectSpec`, `Scaling`)

- Types: `damage` (27 spells), `heal` (Cure Wounds, Healing Word), `tempHp` (Armor of Agathys,
  False Life), `condition` (Earth Tremor, Grease, Snare, Thunderous Smite), `push` (Thunderwave,
  Thunderous Smite), `pull` (cantrips only so far).
- Fields used at level 1: `damageTypeOptions` (Absorb Elements, Chaos Bolt, Chromatic Orb → client
  picker), `appliesIf.creatureType` (Divine Smite vs Fiend/Undead), `gatedBySave` (Hail of Thorns,
  Thunderous Smite), `distance`.
- **Scaling:** `spell-slot` tiers (`atLevel` 2–9) are applied from the cast's `slotLevel` (upcasting). `ability-mod` for flat mod values
  (Heroism). Flat numbers use the `1d1+N` idiom (Armor of Agathys).
- Splash: `splashRadiusFt` (Hail of Thorns, Ice Knife → `resolveSplashAoE`, measured from the target's whole space); `splashOnHit`
  (Green-Flame Blade, cantrip). An attack-resolution spell with `splashRadiusFt` gets the client's splash selector (white
  outline round the hovered creature, caught tokens ringed — `canvas/aoe.ts` `inSplash`/`drawSplashOutline`); special
  ammunition heads use the same one (`shared/types/ammoHeads.ts`, api `runtime/ammoHeads.ts`).
- Healing/damage application: `api/src/combat/runtime/damage.ts` (`applyDamageToPlayer/Creature`,
  `applyHealingTo*`, `grantTempHpToPlayer`).

### 4.3 Hooks (StateEngine)

Spec → class: `hookFromSpec` in `api/src/combat/stateEngine/registerSpellHooks.ts`; classes in
`stateEngine/hooks/`; engine + stages (`beforeTurn`, `afterAttackRoll`, `afterDamage`, `afterSave`,
…) in `StateEngine.ts` / `shared/types/combat-hooks.ts`. `SpellHookContext` freezes caster
level, slot, DC, ability mod, round, world time and cast-time choices at registration.

| HookType | Class | Level-1 users |
|---|---|---|
| `recurringDamage` (also conditions, saveToEnd, escapeSkillCheck, tempHp ticks, endsIfCasterDamages / endsIfAllyDamages / endsIfDamaged, resavesOnDamage, escalatesTo, endsIfShaken) | RecurringDamageHook | Animal Friendship, Cause Fear, Charm Person, Color Spray, Ensnaring Strike, Entangle, Heroism, Ray of Sickness, Searing Smite, Sleep, Tasha's Caustic Brew, Tasha's Hideous Laughter, Wrathful Smite |
| `onHitBonusDamage` (`weaponAttacksOnly`, `consumeOnUse`, `spentWithAttack`, `ownTurnOnly`) | OnHitBonusDamageHook | Divine Favor, Hex, Hunter's Mark, Zephyr Strike |
| `grantAdvantage` (`self`, `consumeOnUse`, `speedBonusOnUseFt`, `exceptCaster`, `anyD20Test`) | GrantAdvantageHook | Faerie Fire, Guiding Bolt, Zephyr Strike, Compelled Duel (Disadvantage), Silvery Barbs (next d20 test) |
| `acModifier` | AcModifierHook | Shield, Shield of Faith. A positive value gets the caster's held wand core on top (`wandCorePerk(…, 'acBonus')`, Unicorn Hair +1 on abjurations), here and in ReactionOfferHook's boost |
| `acOverride` (`baseValue`, `requiresUnarmored`) | AcOverrideHook | Mage Armor (+ held wand core, same as acModifier) |
| `damageResistance` (`resistanceMode`, `spellName`) | DamageResistanceHook | Feather Fall, Shield (vs Magic Missile) |
| `rollModifier` (`dieSize`, `sign`) | RollModifierHook | Bane, Bless |
| `speedModifier` (`multiplier`, `bonusFt`) | SpeedModifierHook | Longstrider, Magnify Gravity, Wardaway |
| `actionUnlock` (`action`, `oncePerTurn`, `grantsMovementFt`) | ActionUnlockHook (+ `ACTION_UNLOCKS` in CombatDock.tsx). A `serverOwned` row (Jump) is used through `combat:unlock:use`, which the server counts and answers with `movement:granted` | Expeditious Retreat, Jump |
| `provokeImmunity` | ProvokeImmunityHook (read by `checkOpportunityAttacks`) | Zephyr Strike |
| `retaliateDamage` | RetaliationDamageHook | Armor of Agathys |
| `attackerDisadvantage` (`creatureTypes`) | AttackerDisadvantageHook (checked pre-roll in `runtime/ai.ts`) | Protection from Evil and Good |
| `sanctuaryWard` | SanctuaryWardHook (`checkSanctuary`/`breakSanctuaryOn`, runtime/statusEffects.ts) | Sanctuary |
| `linkedActionEconomy` | LinkedActionEconomyHook | Wardaway |
| `reactionLock` | ReactionLockHook | Arms of Hadar |
| `conditionImmunity` | ConditionImmunityHook (read by `applyCondition`) | Heroism |
| `illusionTag` (needs `ctx.dc`) | IllusionTagHook (`investigateIllusion`, runtime/rolls.ts) | Disguise Self |
| `forcedTurn` (`forcedMove`, `dropsHeld`, `forcedCondition`) | ForcedTurnHook — acts at the start of the owner's next turn, then that turn is over (§4.14) | Command |
| `tether` (`tetherFt`, `endsIfAllyDamages`, `endsOnCasterTargetsOthers`) | TetherHook — query-only, read by `runtime/tether.ts` (§4.14) | Compelled Duel |
| `abilityCheckMode` (`advantage`, `onTarget`) | AbilityCheckModeHook — read by `hookCheckModeSources` when a check is rolled | Hex |

Not yet used at level 1 (cantrip/feature only): `dcModifier`, `movementDamage`,
`illuminationSource`, `weaponAttackOverride`. Hook-spec gates worth knowing: `gatedBySave`,
`appliesIf` (Cause Fear), `recurringStage: "afterTurn"` for "repeat the save at the end of each
of its turns".

**Who owns the hook matters:** caster-owned (autoHit curses, self buffs) vs target-owned (plain
buffs, failed-save debuffs). It decides what concentration breaks and whose turn a
`beforeTurn` hook fires on. Read the combat.ts branch comments before choosing.

### 4.4 Durations and concentration

`HookDuration.until` (`shared/types/combat-hooks.ts`):
- `rounds` — most combat spells (10 rounds = 1 minute; 2 = "until end of its next turn" cap).
- `startOfOwnerTurn` (Shield, Arms of Hadar), `startOfCasterNextTurn` (Wardaway).
- `endOfCombat` — self-managed / "lasts the fight" (Armor of Agathys, Hex, Hunter's Mark).
- `gameTime` + `gameSecs` — anything castable out of combat that must actually run out
  (Mage Armor 8h, Longstrider/Charm Person/Disguise Self 1h, Shield of Faith/PfE 10 min, Animal
  Friendship 24h); swept by `sweepGameTimeExpiries` (runtime/environment.ts).

Concentration: `requiresConcentration(spell)` (duration text) → `startConcentrating` /
`breakConcentration` / `checkConcentration` on damage (`runtime/concentration.ts`), `Concentrating`
condition carries a `ConcentrationLink` (spell + target ids). Casting a new concentration spell
breaks the old one **before** registering new hooks (see combat.ts comments — ordering bug risk).
Free recast/redirect of a sustained spell (Hunter's Mark, Witch Bolt, Hex) spends no slot —
`isConcentratingOn` server-side, `isFreeRecast` client-side.
Concentration outlasts the fight: `endCombat` drops the hooks but not the `Concentrating`
condition, so a Hunter's Mark carried into the next fight is moved there for free. It ends when
lost, cancelled, or when the world clock passes `ConcentrationLink.expiresAtSecs` (the spell's
"up to N" duration, `concentrationSecs`; swept by `expireConcentration` on every clock advance).
**Breaking concentration ends the whole spell** (`breakConcentration`, 2026-09-29): each linked
target's hooks from that spell are torn down with `RecurringDamageHook.forceEnd` (clearing the
conditions they hold: Entangle's Restrained, Tasha's Prone + Incapacitated, Sleep, Cause Fear), and
every condition the spell applied *without* a hook is cleared from `ConcentrationLink.conditions`.
Those are recorded at cast by the save branch (Hold Person, Web, Hypnotic Pattern…), and by
`linkConcentrationCondition` when a concentration smite lands later (Banishing/Shining Smite). A new
cast path that applies a condition for a concentration spell must link it the same way.
Condition writes go through `conditionsHolder(...).update(fn)`, which applies `fn` to the conditions
as they are inside the write lock. Never write back a list read earlier: that brought a broken
`Concentrating` back to life, and with it a free Hunter's Mark recast.

### 4.5 Conditions

`CONDITIONS` in `shared/types/conditions.ts`. Applied/cleared via `applyCondition`/`clearCondition`
(`runtime/statusEffects.ts`, respects `conditionImmunity`). Roll-mode effects of conditions:
`api/src/combat/conditions/` (`rollModeFor.ts`, `Poisoned`, `Restrained`, `Concentrating`).
Adding a condition: update `CONDITIONS`, any roll-mode class, the spell-component blocker if it
blocks casting (Silenced blocks V), and the AI GM prompt if it should narrate it.

Level-1 conditions used: Blinded (Color Spray), Charmed (Animal Friendship, Charm Person),
Frightened (Cause Fear, Wrathful Smite), Incapacitated (Sleep, Tasha's Hideous Laughter), Poisoned
(Ray of Sickness), Prone (Earth Tremor, Grease, Thunderous Smite, Tasha's Hideous Laughter),
Restrained (Ensnaring Strike, Entangle, Snare), Burning (Searing Smite).

### 4.6 Reactions

`reactionTrigger` on the spell: `beingHit` → ReactionOfferHook (afterAttackRoll; Shield),
`takingDamage` → RetaliationOfferHook (afterDamage; Hellish Rebuke `retaliate`, Absorb Elements
`resist`). Player choice via `combat:reaction:respond`, prompt in `stateEngine/reactionPrompt.ts`.
Both hooks spend through `trySpendSpellCast` and silently drop the offer if components/slot fail.
`d20Success` → RerollOfferHook (afterAttackRoll + afterSave brokers; Silvery Barbs, §4.14).
**One sidebar per moment:** everything one player could react with at the same moment goes in a single
offer (they pick one, then Confirm). An attack on the player themselves is ReactionOfferHook's: it puts
Shield and Silvery Barbs (`rerollOffer`, exported from RerollOfferHook.ts) in one offer, and the
afterAttackRoll RerollOfferHook skips attacks on its own owner. Feather Fall-style `falling` spells are
one offer per reactor too. A new reaction at an existing moment joins that moment's broker, not a new hook.

### 4.7 Battlefield effects

| Field | What / where | Level-1 users |
|---|---|---|
| `area` (sphere/cone/cube/line/cylinder/emanation, origin point/self) | Client templates `client/src/canvas/aoe.ts`, Canvas targeting; server `participantsNearPoint` | 18 spells |
| `difficultTerrain` + `hazardVisual` | `placeHazardCells` → `Dungeon.hazardCells` (one cell per centre the shared `inArea` template reaches, tagged `spell` so `clearHazardsOf` removes it when concentration breaks); movement cost is **client-side** (Canvas drag cost) | Entangle, Grease |
| `obscuresArea` (+ `areaGrowthPerSlotFt`) | Heavily Obscured cells; Disadvantage via line crossing (`isLineObscured`, `hazards.ts`) on a player's weapon/spell attack, a creature's attack and an Opportunity Attack — combat only | Fog Cloud |
| `placesTrap` (+ `trapRadiusFt`) | `placeTrapSpell`, fires through `checkTrapAt` (`runtime/traps.ts`) | Snare, Alarm |
| `placesIllusion` | `placeIllusionMarker` — static labelled object | Silent Image |
| `followingObject` | `placeFollowingObject` / `updateFollowingObjects` (`followsId` is the token key `token:move` uses — a player's *name*; expires with the spell via `sweepGameTimeExpiries`) | Tenser's Floating Disk |
| `grantsCompanion` | `grantCompanion` (party-ally pipeline) stamps `summonedBy` + `expiresAtSecs`; Find Familiar's animal shape (`FAMILIAR_FORMS`) and spirit kind via `companionFor` + `FindFamiliarModal`; `commanded` / `leashFt` for a servant; ends via `runtime/summons.ts` (0 HP, leash, `expireSpellCreations`) | Find Familiar, Unseen Servant |
| `grantsItem` | `grantItem` → inventory Consumable with `expiresAtSecs` (the spell's duration), swept by `expireSpellCreations`; optional `foodPoints` puts it in a Long Rest's food pot (shared `rules/food.ts`) | Goodberry |
| `grantsLasting` (2026-11-11) | `grantSpellLasting` (`runtime/potions.ts`) → an `activePotions` entry on each party member reached (as many as the slot buys), for the spell's duration; `from` its caster and spell, ended by `breakConcentration` (`endLastingFrom`). Parts are Alchemy's: a fly `movement` lays Flying (falling when it ends aloft), `darkvision` feeds `characterSenses`. Both cast branches (exploration and fight) take it first | Fly, Darkvision |
| push/pull | `resolveForcedMovement` (`shared/types/dungeon.ts`) | Thunderwave, Thunderous Smite |
| visuals `auraColor`/`impactColor`/`auraStyle`/`impactStyle` | `impactVisualFor`, pending weapon bonus aura | smites, Faerie Fire, Tasha's Caustic Brew |

### 4.8 Out of combat

- `explorationCastable` (21 level-1 spells): skips the action gate outside combat, still spends a
  slot. Client `castBlocked` honours it; server branch in `combat:spell:cast`.
- `journalOnly` (Ceremony): never resolves mechanically, blocked while combat is active.
- Journal/exploration cast: `spell:cast:exploration` (`socketHandlers/rolls.ts`) and the AI GM's
  `[[CAST_SPELL:Player:Spell]]` tag (`session-processor/prompts.ts`, applied by `effects.ts`) both go
  through `resolveSpellCast` → `trySpendSpellCast`.
- Anything that should persist after the cast out of combat needs a `gameTime` duration, not
  `rounds` (rounds never advance outside an encounter).

### 4.9 Client surfaces

- `client/src/characterSheet/spellCasting.ts` — shared cast gate (`castBlocked`, slots,
  components, smites, free recast) and dispatch (`castSpell`) for sheet + hotbar.
- `characterSheet/SpellsTab.tsx` (sheet), `CombatDock.tsx` (hotbar: action/bonus-action spells
  only; Hunter's Mark/Favored Enemy button), `characterSheet/SpellOptions.tsx` (cast-time pickers
  for `damageTypeOptions`, `commandOptions`, `skillOptions`), `FindFamiliarModal.tsx`.
- `Canvas.tsx` — targeting (multi-target accumulation, AoE origin click, trap placement cell),
  `canvas/tokenIcons.ts` (marked-target icon for Hex/Hunter's Mark).
- Sheet AC — a spell's `acOverride` / `acModifier` hook on a PC is pushed as `character:acEffects` whenever their hooks
  change and on join (`api/src/combat/acEffects.ts`, via `StateEngine.onChange`), and summed by shared
  `calcACBreakdown(character, effects)` — the same sum `AcOverrideHook` uses at the attack, so sheet and roll agree. A
  new AC spell shows on the sheet for free if it uses those two hook types.

### 4.10 Enemy spellcasting

Minimal: `api/src/combat/ai/roleTemplates.ts` names a few spells by role (Bless, Cure Wounds,
Hex). There is no general enemy spell system — which is why several PfE/Charm todos are blocked.
Check whether a new spell should be in an enemy template.

---

### 4.11 Engine systems added by the evocation cantrip audit (2026-10-02)

Each is generic (no spell names), data-driven from the override JSON, and has a runnable check. A
spell that needs one declares a field; it never reaches into the system.

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Turn restrictions** — what a condition takes from a turn (actions, reactions, Speed 0). One table, `BY_CONDITION`; add a row for a new restricting condition | `combat/conditions/restrictions.ts` (pure), `enforceActionLocks` / `restrictionsFor` / `effectiveSpeedFor` in `runtime/statusEffects.ts` | none — it is the condition itself | Sleep, and any Incapacitated/Stunned/Paralyzed/Unconscious/Restrained/Grappled source. Consumers: enemy + player turn loops (via zeroed action economy), `canMove`, opportunity attacks, grapples |
| **Effective speed** — conditions + `speedModifier` hooks, one function | `effectiveSpeedFor` (`statusEffects.ts`), both tactics kits | `speedModifier` hook (`multiplier`, `bonusFt`) | Ray of Frost, Sleep (Speed 0), Command (Halt) |
| **Hook attack modes** — spell-hook Advantage/Disadvantage on an attack roll, for every attacker | `combat/stateEngine/attackModeSources.ts` | `grantAdvantage` (+ `self`, `disadvantage`, `selfSpellAttacksOnly`) | Frostbite on enemies, Faerie Fire, Zephyr Strike |
| **Light radius** — a spell glows around its bearer exactly like an equipped torch | `computeLightSources` / `recomputeLightSources` (`runtime/environment.ts`) → `Dungeon.lightSources` | `illuminationSource` hook, `illuminationRadiusFt` | Light, Dancing Lights, Starry Wisp |
| **`spellRangeFeet(spell)`** — use instead of `parseRangeFeet(spell.range)` | `shared/types/spells.ts` | `rangeFtOverride` | Lightning Lure (Self, reaches 15 ft) |
| **Exploding dice** | `rollDiceExploding`, `rollApplicableDamage` (`combat/dice.ts`) | `explodeOnMaxDie` on a damage effect | Sorcerous Burst |
| **"Creatures of your choice"** — allies left out of an area | save branch of `combat:spell:cast` | `excludesAllies` | Word of Radiance, Sleep |
| **Bundled weapon-attack spell** — one path whether the client bundles the spell into the swing or an earlier cast queued it | `pendingBonusFor` + the hit block in `combat:attack` | `onHit` (empty `base: ""` = no dice yet), `hooks`, `splashOnHit` | Booming Blade, Green-Flame Blade, smites |
| **Cover** (2024 PHB: Half +2 / Three-Quarters +5 AC and Dex saves, Total = no direct target; creatures give Half at most, props by footprint and `coverHeight`: flat none, low Half, tall/wall up to Three-Quarters) | `shared/types/cover.ts` (geometry), `runtime/cover.ts` (reads the live map) | `ignoresCover` | every weapon/spell/creature attack and Opportunity Attack; Dex saves from the effect's origin point; Sacred Flame ignores it |
| **Objects as targets** (DMG AC by material, HP by size; props are never worn or carried) | `shared/types/objects.ts`, `runtime/objects.ts` | `targetsObjects`, `ignitesFlammable` | Fire Bolt, Eldritch Blast, Sorcerous Burst, Starry Wisp |
| **Burning** (2024 hazard: 1d4 Fire at the start of each turn/round; an action to drop Prone and roll puts it out) | `runtime/burning.ts` (creatures), `runtime/objects.ts` (props) | any `condition: "Burning"` without its own hook gets the standard tick | burning props; Searing Smite keeps its own 1d6 hook |
| **Wet** (our own: 2 rounds; douses and blocks Burning; Fire halved and dries it; Cold that lands, unless from a save it made, freezes it — Restrained to the end of its next turn; Lightning +1d4) | `runtime/wet.ts` (one `beforeDamage` hook, its round timer), `applyCondition`/`clearCondition` | `modeEffects[…].wets`, any `condition: "Wet"` | Create or Destroy Water (Rain), Water ammunition head, boss setbacks |
| **Prone** (2024 PHB: Disadvantage on its own attacks; Advantage against it within 5 ft, Disadvantage beyond; crawling costs double; standing costs half Speed and can't be done at Speed 0) | `combat/conditions/Prone.ts` + `targetModeSources(…, attackerDistanceFt)` in `rollModeFor.ts`; `combat/runtime/prone.ts` (`standUp`, `autoStandUp`); client crawl cost + Stand up button; `combat:stand` | any `condition: "Prone"` effect | Sapping Sting, Thunderwave, Grease, Earth Tremor, Command (Grovel), Tasha's Laughter. Creatures and AI-run party members stand at the start of their turn |
| **Healing block** — "can't regain Hit Points" | `HealingBlockHook`; `healingBlocked()` asked by `applyHealingToPlayer/Creature` and the potion path | `healingBlock` hook | Chill Touch |
| **Range that grows with level** | `spellRangeFeet(spell, casterLevel)` | `rangeFtByLevel` | Spare the Dying |
| **Once per turn** — a hook that works on the first match each turn (round + whose turn) | `DamageResistanceHook` `oncePerTurn` (no fight = no cap) | `oncePerTurn` on a `damageResistance` hook | Resistance |
| **Refuse before spending** — a spell with a legal-target rule checks it first (`stabilizeBlocker`, `revivifyBlocker`) | `combat:spell:cast` | `stabilizesTarget`, `revivesTarget` | Spare the Dying, Revivify |
| **Size gates** — an effect that only works on creatures up to a size | `effectApplies(effect, type, size)` | `appliesIf.maxSize` | Thorn Whip (Large), Gust (Medium) |
| **Held-weapon gate + weapon-bound spell** — cast only while holding certain weapons; the effect belongs to that weapon and ends when it's put down | `heldWeaponBlocker` (shared, also greys the client's Cast button), `WeaponAttackOverrideHook.weaponId`, dropped by the equipment handler in `inventory.ts` | `requiresHeldWeapon`; `weaponAttackOverride` hook with `damageTypeOptions` | Shillelagh |
| **Imbued thrown weapons** — a stack of weapons that attack with the spell's casting ability and are spent one per throw | `grantWeapon`, `IMBUED_PREFIX` (shared), the imbued branch in `combat:attack` | `grantsWeapon` | Magic Stone |
| **Mode menu** — a utility spell with several effects; the picked one may act on the map | cast-time `chosenMode` (client picker → `combat:spell:cast`), the mode branch of the cast handler; `extinguishArea`, `clearHazardCells` | `modeOptions` (labels), `modeEffects` (`difficultTerrain`, `clearsDifficultTerrain`, `extinguishes`) | Mold Earth, Control Flames |
| **Narrative flag** — a utility spell with no map effect never asks for a target | `narrative` on the meta; client self-cast + the self branch of the cast handler | `narrative` | Mage Hand, Druidcraft, Elementalism, Message, Mending, Prestidigitation, Shape Water, Thaumaturgy, Encode Thoughts |
| **Spell Scroll** — any spell cast off a scroll: no slot, no Material components, never upcast, the scroll's own DC and attack (`SCROLL_TIERS`); refused for a reaction spell or one paid on the next hit | `combat/runtime/scrolls.ts` (`readScroll`, `spendScrollCast`), `scrollCasts.ts` (read by `trySpendSpellCast`, `spellCastBlocker`, `spellSaveDc` and the spell attack's to-hit lines); `scrollId` on `combat:spell:cast` / `combat:spell:attack` / `resolveSpellCast` | none — works off the spell as it is | any spell; tests in `src/spells/scrolls.spell.test.ts` |
| **Save-on-entry ground** — a patch of map that makes you save when you move in and at end of turn (damage and/or a condition); ends with the caster's concentration | `combat/runtime/hazards.ts` (`triggerHazards`, `triggerHazardsAtTurnEnd`, `clearHazardsOf`), `Dungeon.hazardCells[].saveEffect` + `.spell`, hooked into `checkMovementTriggers`, `advanceTurn`, `breakConcentration` | `hazardSave` (`condition`, `oncePerTurn`; damage comes from the spell's own `onHit`) | Create Bonfire (burns, once a turn), Grease (Prone, every entry) |
| **Held and escapable** — a hook that holds a creature (Restrained) which an action's skill check can break: its own, or a creature within reach; a success frees it, or ends the whole spell | `runtime/escape.ts` (`resolveHoldEscape`, `autoEscape` — an AI-run creature or party member spends its turn's action on it when nobody is in reach), `combat:condition:escape` / `combat:condition:free` | `escapeSkillCheck`, `escapeHelpers`, `escapeEndsSpell` on a `recurringDamage` hook | Entangle (own check, spell goes on), Ensnaring Strike (anyone in reach, success ends it) |
| **Armed hit with no damage of its own** — a Self spell whose payload is save-gated hooks on the next weapon hit; size Advantage on the save, a passed save ends the spell, the target joins the caster's concentration, an unused arming lapses at the end of the turn (taking its concentration with it) | self branch of the cast handler (queue), `pendingBonusFor`, the hit block in `resolvePlayerAttack`, `linkConcentrationTarget`, `dropArmedBonus` (`advanceTurn`) | `save` + a `gatedBySave` hook, `saveAdvantageIfSize`, `endsOnSave`, `requiresRangedHit` | Ensnaring Strike, Hail of Thorns (Ranged weapons only) |
| **Summons that run out** — a conjured ally/item/object is gone at the end of the spell: world clock, 0 HP, leash; a commanded summon takes no turn and moves only when its owner drags it (first drag of their turn = their Bonus Action, 15 ft) | `runtime/summons.ts` (`summonOf`, `endSummon`, `expireSpellCreations`, `summonMoveGate`, `resetCommands`), `Participant.summon`, `EnemyStatBlock.summonedBy/expiresAtSecs/commanded/leashFt`, `Item.expiresAtSecs` | `grantsCompanion` (+ `commanded`, `leashFt`), `grantsItem`, `followingObject` | Find Familiar, Unseen Servant, Goodberry, Tenser's Floating Disk |
| **Casts on the caster** — one click on the sheet or hotbar, no target to pick | `castsOnSelf` (shared; client `castSpell` and the server's self branch both read it) | Self range, `grantsCompanion`, `grantsItem`, `followingObject`, `narrative` | Goodberry (Touch), Tenser's Floating Disk, summons |
| **Charmed is enforced** — a charmed creature can't target its charmer; early-ending charms | `charmerIds` (`statusEffects.ts`) read by `livingOpposing` and the player attack paths; `endHostilityCharms` / `endCharm` (`damage.ts`) | `endsIfDamaged`, `endsOnCasterHostility` (attack roll, damage, forcing a save), `revealsOnEnd` on a `recurringDamage` hook | Friends, Charm Person, Animal Friendship |
| **Save gates** — automatic success against the wrong target | save branch of `combat:spell:cast` | `affectsOnly` (types), `autoSavesIfHostile`, `cooldownGameSecs` (a `castMarker` hook per target) | Friends |
| **Random forced step** — one 5 ft step in a d4 compass direction, if the target can move | `randomForcedStep` (shared) | `randomDirection` on a `push` effect | Infestation |
| **Weapon-only vs any-attack Disadvantage** | `AttackContext.attackKind`; `grantDisadvantageSelfWeapon` vs `grantDisadvantageSelf` | `weaponAttacksOnly` | Frostbite (weapon only), Vicious Mockery (any) |
| **Spell-driven weapon swings** — the bundled swing can use the casting ability and offer a damage-type pick | `weaponUsesCastingAbility`, `weaponDamageTypeOptions` (client picker → `bonusSpellDamageType`) | the same names | True Strike |
| **Conjured reusable weapon** — a thrown weapon that stays in hand, scales with level, adds no modifier | `grantsWeapon.reusable` / `damageScaling` / `addsModToDamage` | `grantsWeapon` | Produce Flame (Magic Stone is the consumed, modifier-adding one) |
| **Studying an illusion** — Investigation vs the caster's DC; success makes it faint to that creature only | `Dungeon.entities[].illusion`, the investigate handler, client click on the marker | `placesIllusion` | Minor Illusion, Silent Image |

### 4.12 Engine systems added by the level-1 evocation audit (2026-10-02)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Bundled spells are paid for on the hit** — the client sends the slot it picked (`bonusSpellSlotLevel`); the server spends it (`trySpendSpellCast`) when the swing hits, so a miss is free, no slot left = the weapon hits and the spell doesn't, and the picked level sets the dice. A critical hit rolls the smite's dice twice (second pass maxed under Perkins Crit). A queued smite (cast earlier, `pendingWeaponBonuses`) was already paid at cast | `resolvePlayerAttack` hit block (`combat.ts`), `castSpell` (`spellCasting.ts`) | `bonusSpellSlotLevel` on `combat:attack` | Divine Smite, Searing Smite (bundled); Thunderous Smite (queued) |
| **Melee-only riders** — a smite is refused before the swing is spent if the weapon fires ammunition (2024: a thrown Melee weapon is still Melee; checked via isRangedWeapon); an armed (queued) one waits for a melee hit | `requiresMeleeHit`, `PendingWeaponBonus.requiresMeleeHit` | `requiresMeleeHit` | Divine, Searing, Thunderous Smite |
| **Sustained beam** — a concentration spell whose later turns deal automatic damage to the *same* target for a Bonus Action, never on the turn it was cast; locked on the target hit or miss; ends (concentration breaks) when the target is out of range or has Total Cover. Casting it at a different target is a new casting (a slot) | `resolvePlayerSpellAttack` (`combat.ts`), `concentrationLinkOf` + `ConcentrationLink.startedRound` (`concentration.ts`) | `sustainedBeam: { damage, damageType, actionCost }` | Witch Bolt |
| **Reactions upcast** — a leveled reaction is offered once per slot level you can pay with (`key` `Spell@level` on the offer option); the pick sets the dice and spends that slot | `RetaliationOfferHook`, `ReactionPrompt.tsx`, `ReactionOfferOption.key/slotLevel` | none — every `takingDamage` reaction gets it | Hellish Rebuke (and Absorb Elements' bonus) |
| **Area reaches props** — the cast carries where the template is aimed (`aimGx/aimGy`); the AoE geometry (`inArea`) now lives in `shared/types/areas.ts` so the server can tell which props a cone/cube/line covers | `igniteObjectsInArea` (`runtime/objects.ts`), save branch of `combat:spell:cast` | `ignitesFlammable` on an area spell | Burning Hands (Create Bonfire keeps its own cube) |
| **Target count is enforced server-side** — a client can't send more darts/blasts than `spellTargetCount` allows (autoHit branch and attack path) | `combat.ts` | `targetsMax` (+ `targetsScaleWithSlot`) | Magic Missile, Spellfire Flare, Bless… |
| **Covered attack rolls** — a spell attack roll can ignore Half/Three-Quarters Cover (Total still shields) | attack path of `resolvePlayerSpellAttack` | `ignoresCover` (now also read on attack rolls, not only saves) | Spellfire Flare, Sacred Flame |
| **Radiating effects leave the caster out** | save branch | `excludesCaster` | Earth Tremor |
| **Chromatic Orb leaps** — at most as many times as the slot's level (2024) | `chainCap` in `resolvePlayerSpellAttack` | name-based (see §5) | Chromatic Orb |

### 4.13 Engine systems added by the level-1 abjuration audit (2026-10-02)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Party-placed traps have a life, a size gate, and hooks** — `expiresAtSecs` (the spell's own duration via `spellDurationSecs`) removes the trap when sprung late *and* when the world clock passes it (`sweepGameTimeExpiries`); `maxTriggerSize` ignores creatures that are too big; `hooks` are registered on whoever fails the save (like a spell's own) | `placeTrapSpell` (`combat.ts`), `checkTrapAt` (`runtime/traps.ts`), `TrapEffect.maxTriggerSize/hooks`, `DungeonEntity.expiresAtSecs` | `trapMaxSize`, `hooks` on a `placesTrap` spell | Snare (Large or smaller, end-of-turn Dex save, Arcana escape, 8 h), Alarm (8 h) |
| **Alert spells are not used up** — a party-placed alert (no save, no effect) sounds every time and ignores the caster's own side | `checkTrapAt` (`spellAlert`) | none — a `placesTrap` spell with no `save`/`onHit` | Alarm |
| **Retaliation upcasts, answers melee attack rolls only, and ends with the temp HP** — the hook takes the cast's slot/level, reads `DamageContext.isMelee` (now set for creature attacks too: reach 5 ft), and goes once the owner has had no temp HP since the previous hit | `RetaliationDamageHook`, `ai.ts` | `retaliateDamage` (+ `duration: gameTime` so it outlasts the fight) | Armor of Agathys |
| **Armed-for-your-next-turn bonuses** — a queued weapon bonus can be tied to the owner's own next turn (`validOnRound`: this round if they haven't acted, else the next); it can't be used on another creature's turn, and is gone once the round passes | `PendingWeaponBonus.validOnRound`, `resolveResist` (`RetaliationOfferHook`), the hit block in `resolvePlayerAttack` | `requiresMeleeHit` on a `reactionTrigger.resolve: 'resist'` spell | Absorb Elements |
| **Reaction spells are offer-only** — a spell with `reactionTrigger` is refused by `combat:spell:cast` and `combat:spell:attack` (it used to fire free, with no Reaction spent, if cast by hand on your own turn) and greyed out in the client (`castBlocked`) | `combat.ts`, `spellCasting.ts` | `reactionTrigger` | Shield, Hellish Rebuke, Absorb Elements |
| **AI party members cast through the same handlers a click reaches** — `resolvePlayerSpellCast` (the `combat:spell:cast` body, now an exported function) for save/heal/buff/self spells, `resolvePlayerSpellAttack` for attack rolls. `aiCastRoute(spell)` (shared) says which (`attack`, `target`, `self`, `area`), or `undefined` when the spell needs a click shape the AI can't give (a trap, an illusion, a mode pick, a trigger, a swing to ride, a companion); the AI tab only lists castable spells. **Area spells:** `bestAreaPlacement` (`tactics/areaCast.ts`) tries every legal way to put the template down — a point-origin shape centred on every cell in range and in sight, a directional one aimed at every creature and round the compass — using the same `resolveAoeOrigin`/`inArea` the targeting UI uses (both in `shared/types/areas.ts`), and keeps the one that catches the most enemies net of friends (then the most damage). A wall shelters whoever is behind it. Everyone inside is a target — its own side, the party and (for a point origin) the caster included, exactly as for a human; `areaPlan` (`scorer.ts`) values a placement as damage to the other side minus damage to ours and won't cast one that nets nothing. The directive's own target is only a hint. Before this every AI cast was an attack roll, so a save spell did full damage on a hit with no save | `executionLoop.ts`, `aiCastRoute` (`shared/types/spells.ts`), `AITab.tsx` | derived from the fields above | Wardaway, Cure Wounds, Armor of Agathys, Witch Bolt, Burning Hands (not smites, reactions, Snare, Alarm) |
| **A picker means a real choice** — `damageTypeOptions` makes the sheet show a damage-type picker, so it is only set where the caster really picks (Chromatic Orb). Chaos Bolt's type is its d8 and has none; Absorb Elements' list is just which hits trigger it | override JSON | `damageTypeOptions` | Chromatic Orb |
| **Auto-success by creature type** — an allow-list in `affectsOnly` (list every type that *can* be affected) | save branch | `affectsOnly` | Wardaway (Constructs and Undead), Friends |

### 4.14 Engine systems added by the level-1 enchantment audit (2026-10-03)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Legal target types** — a creature of another type is refused before anything is spent; players count as Humanoids | `targetTypeBlocker` (shared `spells.ts`), checked in `resolvePlayerSpellCast` | `targetsOnly` | Animal Friendship (Beast), Charm Person (Humanoid) |
| **Advantage on the save when you are fighting it** — the target is hostile to the caster in a fight | save branch | `advantageIfFighting` | Charm Person |
| **Targets that cannot fail** by species or creature type ("don't sleep", Exhaustion-immune) | save branch (`autoSaveReason`, also sets `SaveContext.autoSucceeds` so a reroll reaction doesn't offer) | `autoSavesIf: { species, creatureTypes }` | Sleep (Undead, Constructs) |
| **Save branch caps targets like every other path** — a client can't send more than `spellTargetCount` | save branch (`savePicked`) | `targetsMax`, `targetsScaleWithSlot` | Animal Friendship, Bane, Charm Person, Command, Tasha's |
| **Early-ending effects** — ending one target's share of a spell; the caster stops concentrating once no target holds any of it; a charm tells the target | `endSpellEarly`, `sameTeam` (`runtime/spellEnd.ts`); damage endings in `checkDamageEndings` (`runtime/damage.ts`) | `endsIfDamaged` (anyone), `endsIfCasterDamages` (the caster), `endsIfAllyDamages` (a creature of the caster's side that isn't the caster), `revealsOnEnd` | Friends, Animal Friendship, Charm Person (caster **and** allies), Sleep, Compelled Duel |
| **Save again when hurt** — each damage prompts the same save, with Advantage if the spell says so; a success ends the spell | `RecurringDamageHook.resaveOnDamage` | `resavesOnDamage: { advantage }` (with `saveToEnd`, `recurringStage: afterTurn`) | Tasha's Hideous Laughter |
| **Helpless conditions** (2024 PHB) — Paralyzed, Petrified, Stunned, Unconscious fail Str/Dex saves outright and are attacked with Advantage; a hit from within 5 ft on Paralyzed/Unconscious is a Critical Hit; Petrified resists all damage, immune to Poison/Poisoned; Unconscious adds Prone (a woken sleeper is left Prone) | `combat/conditions/restrictions.ts` (`failsSaveOutright`, `critsFromClose`, `HELPLESS`), `rollSavingThrow` + the spell-save loop, `targetModeSources`, the four attack paths, `applyCondition` (Petrified hooks, Unconscious → Prone) | any condition effect | Hold Person, Sleep |
| **Two-stage conditions** — the first failed save swaps the conditions and stops saving | `RecurringDamageHook.escalate` (the spell's expiry clears both sets) | `escalatesTo` | Sleep (Incapacitated → Unconscious). 2024 Incapacitated does not zero Speed; Unconscious does |
| **Held-down Prone** — `standUp` / `autoStandUp` refuse while a hook holds Prone | `runtime/prone.ts` | any `recurringDamage` hook with Prone in `conditionNames` | Tasha's |
| **Shake awake** — an action, within 5 ft, ends a sleeper's spell | `resolveShake` (`combat.ts`), socket `combat:condition:wake` (no button yet — see the Laterbase) | `endsIfShaken` | Sleep |
| **An order for the next turn** — at the start of the owner's next turn it gains a condition, drops what it holds, or walks toward/away from the caster with its Speed; then no action, Bonus Action or movement that turn (it can still react). The lock is read through `restrictionsFor` / `effectiveSpeedFor`, so enemy turns, player turns (the turn is passed) and AI-run party members all obey it | `ForcedTurnHook` (`turnOrdered` in `statusEffects.ts`), `compelledWalk` (`runtime/forcedMove.ts`, built on `walkParticipant`), `dropHeldItems` (`inventory.ts`, shares `commitEquipment` with the equip handler) | `forcedTurn` hook; per-word `commandEffects`, first of `commandOptions` is the default; a word outside the list is refused | Command |
| **Compelled movement on a Reaction** — a failed save spends the target's Reaction (if it has one) to run to the farthest cell it can reach, as a walk that provokes no Opportunity Attacks | `compelledWalk(..., { safely: true })` | `reactionMove` effect | Dissonant Whispers |
| **Tether** — can't willingly step more than N ft from the caster (player drags and AI walks; a compelled walk ignores it); ends if the caster ends a turn that far away, attacks or casts on an enemy other than the target, or an ally damages it | `TetherHook`, `runtime/tether.ts` (`tetherBlocks`, `endTethersOnCasterTargets`, `endTethersAtTurnEnd`), `token:move`, `walkParticipant`, `advanceTurn` | `tether` hook; `grantAdvantage` with `exceptCaster` for the Disadvantage on attacks against anyone else | Compelled Duel |
| **Ability checks and saves read hooks too** — Disadvantage on checks with one chosen ability; "Advantage on your next d20 test" is used up by whichever of attack roll, check or save comes first | `hookCheckModeSources` / `hookSaveModeSources` (`attackModeSources.ts`), called by `rollCheck` / `rollSave` | `abilityCheckMode` + cast-time `abilityOptions` (`chosenAbility` in the payload and `SpellHookContext`), `onTarget` (an autoHit spell's hook that belongs to the marked creature); `grantAdvantage` with `anyD20Test` | Hex, Silvery Barbs |
| **A mark moves only when its target is down** | `resolvePlayerSpellCast` (refused before anything is spent) | `autoHit` + concentration | Hex, Hunter's Mark |
| **Concentration that lasts longer from a bigger slot** | `concentrationSecsAt` (shared), `startConcentrating(…, durationSecs)` | `concentrationSecsBySlot` | Hex |
| **Reroll reaction** — an enemy's hit or made save can be made to reroll, keeping the lower die; one option per creature that could get the Advantage | `RerollOfferHook` (stage-parametrised broker, registered per player in `registerReactionOffers`; an attack on the owner goes through `ReactionOfferHook` so it shares Shield's sidebar), `SaveContext.autoSucceeds`; the save branch re-derives the outcome after `afterSave` | `reactionTrigger: { on: 'd20Success', resolve: 'reroll' }` | Silvery Barbs |
| **Roll dice reach every attacker** — Bless, Bane and Bardic Inspiration were only added to *player* attacks; creature attack rolls and Opportunity Attacks ignored them | `attackRollMods` (`RollModifierHook.ts`): player weapon + spell attacks, `resolveCreatureAttack`, both Opportunity Attack branches | `rollModifier` | Bless, Bane |
| **A condition immunity clears what is already there** | `registerSpellHooks` | `conditionImmunity` | Heroism |
| **'ability-mod' scaling is the modifier, not modifier + 1** (`1d1+N` was N+1; Heroism gave 4 temp HP to a +3 caster; none at all for a modifier of 0 or less) | `resolveSpellDamageDice`, `RecurringDamageHook` | `scaling.mode: 'ability-mod'` | Heroism |
| **A picker offers only what the rules give** — Command's "Or your own word…" box is gone; its five words are the whole list | `SpellOptions.tsx` | `commandOptions` | Command |

Mode split (dungeon vs exploration): every system above is the practical, in-fight version. Exploration
stays narrative — a spell reaches it through `explorationCastable` plus a `gameTime` hook (Light still
sheds light after an hour counts down); nothing ticks, rolls cover or burns outside a fight.

---

### 4.15 Engine systems added by the level-1 transmutation audit (2026-10-03)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Weapon-only riders** — an extra on "your attacks with weapons" is not spent or applied by a spell attack or a spell's damage (weapon-hit damage contexts set `isMelee`; a spell's never does). The Advantage registers as `grantAdvantageSelfWeapon`, which the spell-attack sites never read | `OnHitBonusDamageHook.weaponOnly`, `registerSpellHooks`, `hookAttackModeSources` | `weaponAttacksOnly` on `onHitBonusDamage` / `grantAdvantage` | Divine Favor, Zephyr Strike |
| **A one-attack package** — hooks spent when the attack ends, hit or miss (the extra damage goes with the Advantage on a miss) | `StateEngine.spendAttackBound`, called at the end of `resolvePlayerAttack` | `spentWithAttack` | Zephyr Strike |
| **Own turn only** — a hook that does nothing on a Reaction taken in someone else's turn (Opportunity Attacks) and keeps its charge | `Hook.activeNow(engine)`: `hookAttackModeSources`, `GrantAdvantageHook.apply`, `OnHitBonusDamageHook.apply` | `ownTurnOnly` | Zephyr Strike |
| **Movement that does not provoke** | `ProvokeImmunityHook`; `checkOpportunityAttacks` returns first | `{ type: 'provokeImmunity' }` | Zephyr Strike |
| **An Opportunity Attack is a melee weapon attack** — its damage context sets `isMelee`, so Divine Favor's die rides it | `resolveOpportunityAttack` (`movement.ts`) | | Divine Favor |
| **Casting is also a Dash** — and every Dash adds Speed *as it stands* (Longstrider's +10, a slowing), not the printed number | `dashFtFor` (`combat.ts`): the Dash action, Adrenaline Rush and the cast | `dashOnCast` | Expeditious Retreat |
| **An unlocked action used once per turn** — the server counts it: `combat:unlock:use` checks the `actionUnlock` hook is active, refuses a second use (`Used <action>` on the participant's `activeEffects`, cleared with the rest at the start of its next turn, so a reload can't reset it) and grants `grantsMovementFt`. The movement pool itself is still client-owned (the 10 ft cost is spent client-side) | `socketHandlers/combat.ts` (`combat:unlock:use`), `ActionUnlockHook`, client `CombatDock` (`unlockUsed`) | `actionUnlock` + `oncePerTurn` + `grantsMovementFt` | Jump |
| **A reaction that answers a fall** — offered to every player on the faller's side with the Reaction, the spell and 60 ft; the hooks land on the faller; the one that negates the fall is spent by it ("the spell ends for that creature") | `offerFallReactions` (`runtime/fallReaction.ts`), called by `applyElevationChange` (not for a Flying creature); `ReactionOfferOption.kind: 'fall'`; `DamageResistanceHook.consumeOnUse` | `reactionTrigger: { on: 'falling' }` + `damageResistance` (`spellName: 'Falling'`, `consumeOnUse`) | Feather Fall |
| **"Until the end of its next turn"** — expires at the end of the *owner's* next turn; laid on during its own turn, that one does not count | `EndOfOwnerTurnExpiryHook` (`expiryFor`) | `duration: { until: 'endOfOwnerNextTurn' }` | Magnify Gravity |
| **Mode menu: dispersing fog, and a cube that grows with the slot** — the cube a mode acts on is `area.size + areaGrowthPerSlotFt × levels above the spell's own`; Destroy fog removes obscuring cells (and only those), Mold Earth's Normal terrain removes ground (and only that) | mode branch of the cast handler, `clearHazardCells(…, kind)` | `modeEffects[…].clearsObscurement`, `.wets`, `areaGrowthPerSlotFt` | Create or Destroy Water |
| **A thrown object** — pick a loose 1x1 prop and the creature to throw it at; it flies in a straight line (`straightLine`, shared) past anyone who saves, stops at the first who fails or at a wall/shut door; the creatures in the line are the targets, in flight order (the client's list is ignored), the object lands beside whoever stopped it and takes the same damage; a wall counts as something struck. Refused before anything is spent without a legal object, a creature, or range | `runtime/launch.ts` (`launchBlocker`, `planLaunch`, `landObject`), the save loop of the cast handler (`launchStruck`, stops after the first failure), `moveObject` (`objects.ts`); AI never casts it (`aiCastRoute`) | `launchesObject: { rangeFt }`, `targetsMin/Max: 2`, `targetsObjects` | Catapult |
| **Exploration casts reach their targets** — an hour-long buff cast out of a fight lands on the creatures picked (as many as the slot buys), not on the caster | exploration branch of the cast handler | `explorationCastable` + `targetsScaleWithSlot` | Longstrider |

### 4.16 Engine systems added by the level-1 illusion audit (2026-10-03)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Blinded is enforced** — its own attacks have Disadvantage, attacks against it Advantage (every attack site reads `conditionModeSources` / `targetModeSources`) | `combat/conditions/Blinded.ts`, registered in `rollModeFor.ts` | the `Blinded` condition | Color Spray (and any later source) |
| **"Until the end of YOUR next turn"** said by a caster of an effect on someone else — expires when the *caster's* turn ends (the cast turn does not count), clears the condition the hook applied | `EndOfOwnerTurnExpiryHook` (`anchorId`, `clearCondition`), `expiryFor` | `duration: { until: 'endOfCasterNextTurn' }` | Color Spray |
| **A placed illusion** — a labelled prop the size of the spell's cube, centred on the aim, ended by the spell's concentration, studied by clicking it (Study action; the caster never Studies their own), moved by its caster with a Magic action within range | `runtime/illusions.ts` (`placeIllusion`, `clearIllusionsOf`, `moveIllusion`), `breakConcentration`, `combat:illusion:move`, `Canvas.tsx` (click your own image, then the destination cell) | `placesIllusion`, `movesIllusion: { rangeFt }`, `area` | Silent Image, Minor Illusion |
| **Study a disguised creature** spends the Action whether or not there is a disguise (a free refusal would give it away) and tells the investigator in chat (the party's chat shows it; the roll card is theirs alone). The dock's Study button starts an `ability` targeting with key `study`; clicking a creature or party token (within 60 ft) sends `combat:illusion:investigate`, and the server turns a player's token name into their id | `combat:illusion:investigate`, client `CombatDock` (`handleStudy`) + `Canvas` click | `illusionTag` hook (the DC is `ctx.dc`: a self-cast in a fight must pass it) | Disguise Self |

### 4.17 Engine systems added by the level-1 necromancy audit (2026-10-03)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **Frightened is enforced** — Disadvantage on the frightened creature's attack rolls and ability checks while the source of the fear is in line of sight; it can't willingly step closer to the source (the AI's walk and a dragged token both refuse; a drag is held to every step of the shortest route, `fearBlocks(…, via)`, not just where it ends). The source is whoever's hook put the condition on (`conditionSourcesOf`); a Frightened with no hook behind it has no source and does nothing | `combat/runtime/fear.ts` (`frightenedModeSources`, `fearBlocks`, `conditionSourcesOf`); read by `hookAttackModeSources` / `hookCheckModeSources`, `walkParticipant`, `token:move`. `charmerIds` now uses `conditionSourcesOf` too | a `recurringDamage` hook with `conditionName: 'Frightened'` | Cause Fear, Wrathful Smite |
| **"Within 30 feet of each other"** — chosen targets must be that close to one another; refused before anything is spent | `targetClusterBlocker` (shared), checked beside `targetTypeBlocker` | `targetsWithinFt` | Cause Fear |
| **Temporary Hit Points laid on yourself out of a fight** — rolled, set (never added) on the sheet, ready for the next fight | exploration branch of the cast handler (`setTempHp`) | `onHit: tempHp` + `explorationCastable` | False Life |
| **"Until the end of your next turn"** (the caster's) on a condition a hit leaves behind | `endOfCasterNextTurn` (see §4.16) | `duration` | Ray of Sickness |

### 4.18 Engine systems added by the level-1 divination audit (2026-10-03)

| System | Where | Spell fields / hooks | Used by |
|---|---|---|---|
| **A die on initiative** — rolled fresh into the owner's initiative when a fight starts (a player, or a party ally); lasts on the world clock | `initiativeRollMods` (`RollModifierHook.ts`), read by `buildPlayerParticipant` and the ally join in `lifecycle.ts` | `rollModifier` + `forInitiative` (kind `rollModifierInitiative`) | Gift of Alacrity |
| **Advantage only near the caster, while the two see each other** — the linked creature's own attacks | `GrantAdvantageHook.appliesAgainst(targetId, engine)` (every query site and the consumption stage pass the engine); `combat/runtime/proximity.ts` (`withinFt`, `canSee`, `cellOfId`: the one line-of-sight / distance helper; `fear.ts` uses it too) | `grantAdvantage` + `self` + `nearCasterFt` | Beast Bond |
| **An Intelligence cap on targets** — refused before anything is spent | `targetTypeBlocker` (shared) | `targetsMaxInt` (with `targetsOnly`) | Beast Bond |
| **"You sense…"** — one reading at the cast of what lies within range and not behind a wall or shut door: creatures of listed types, creatures with a spell on them and its school, creatures that attack with poison. In a fight it reads the participants; out of one, the dungeon's placed creatures. The result is a chat line to the caster's chat (the party's chat shows it) | `combat/runtime/senses.ts` (`senseNearby`, `revealToCaster`), called from the exploration branch and the in-fight narrative self-cast of the cast handler | `senses: { rangeFt, creatureTypes?, spellEffects?, poisonous? }` | Detect Evil and Good, Detect Magic, Detect Poison and Disease |
| **"Which ongoing spells affect it"** — every hook a spell put on the creature (`StateEngine.sourcesOwnedBy` + `findSpell`) | `spellsAffecting`, `revealToCaster` | `revealsSpells` (with `narrative`, the sheet's one click reads you) | Identify |
| **A smite is paid by the hit** — a spell cast on yourself that waits for your next weapon hit (smites, Ensnaring Strike, Hail of Thorns) takes its slot when the hit lands (2024: "cast immediately after hitting"); arming only checks a slot is available, and a miss, a ranged swing or a lapsed turn costs nothing | `armsOnNextHit` (shared), `spellCastBlocker` (`resources.ts`), `PendingWeaponBonus.chargeOnHit`, the hit branch of `resolvePlayerAttack` | `onHit` / `save` + `gatedBySave` hooks on a Self spell | Thunderous, Wrathful, Searing and Divine Smite, Ensnaring Strike, Hail of Thorns |
| **Casting as a Ritual** — `/ritual <spell>` in chat, or the sheet's **Cast as Ritual** button (a `combat:spell:cast` with `ritual: true`): out of a fight only, no slot, the spell's casting time plus 10 minutes of world time (`advanceClock`), components still count (consumed material burned), caster must be a Bard, Cleric, Druid or Wizard who knows the spell and the spell must work on yourself, the spot you stand on, or be a rite the table narrates (`journalOnly`, Ceremony). In a fight it is refused (cast it normally). A ritual that has to be aimed at creatures (Water Breathing) is refused from chat and has no sheet route yet | `combat/runtime/ritual.ts` (`tryRitualCast`), `SpellCastPayload.ritual` in the exploration and journal branches of `resolvePlayerSpellCast`, the chat handler (`socketHandlers/chat.ts`), `canCastRituals` / `ritualTimeSecs` (shared) | the spell's `isRitual` flag (CSV `(ritual)`), `explorationCastable` or `journalOnly` | Detect Magic, Illusory Script, Alarm, Identify, Purify Food and Drink, … |
| **Concentration out of a fight** — a Concentration spell cast with `explorationCastable` ends the previous one and is held (timer from `concentrationSecsAt`), like in a fight | exploration branch of the cast handler (`breakConcentration` first, `startConcentrating` last) | `requiresConcentration` | Detect Evil and Good, Detect Magic, Detect Poison and Disease, Beast Bond, Blade Ward (its hooks also stay through the end of a fight while it is held — `endCombat`) |
| **Invisible is drawn** — `combat:invisible` (condition applied / cleared, replayed on join); other clients skip the token, yours is faint with an icon. Seen in a headless browser (pixel check of `drawScene`) | `applyCondition` / `clearCondition` (`statusEffects.ts`), `connection.ts`, client `useCombatEffects` → `drawScene` | the `Invisible` condition | Unseen Servant |
| **Invisible is a rule** — 2024: attacks against an unseen creature have Disadvantage, its own attacks have Advantage, both cancel, Advantage on its Initiative. A creature is unseen unless it is outlined (`outlines` on a `grantAdvantage` hook: Faerie Fire's target can't benefit from Invisible) or the viewer is a creature whose `senses` list Blindsight/Truesight reaching it; a Blinded viewer sees nothing. A spell whose text says "you can see" (`spellNeedsSight`) refuses an unseen target before anything is spent (area spells are exempt: they aim at a point, and an area click still carries the invisible id); the AI (`livingOpposing`, area aim points) skips unseen targets; an unseen mover provokes no Opportunity Attack and a Blinded reactor makes none. Players have no see-Invisible sense in the data | `combat/runtime/invisibility.ts` (`invisibleModeSources`, `hiddenFrom`, `canSeeSubject`, `sightBlocker`), read by `hookAttackModeSources`, both cast handlers, `livingOpposing`, `areaCast`, `checkOpportunityAttacks`; `rollInitiative` (dice.ts). Players' Invisible/Blinded are tracked in memory (`trackSightCondition`: `statusEffects.ts`, seeded in `connection.ts` and `lifecycle.ts`) because their conditions are only on the saved sheet. Client: invisible tokens are not drawn, clicked, hovered or listed in `TurnOrderBar`; area highlights skip them | `outlines` on `grantAdvantage`; `senses` on `EnemyStatBlock` | Faerie Fire (outline), Hex / Charm Person (sight gate), Unseen Servant |
| **Range is checked on the server** — a cast or spell attack is refused (nothing spent) when a target is beyond `spellRangeFeet`, or an area spell's aimed point is (Chebyshev, 5 ft a cell). Self, Sight and Unlimited have no distance; a thrown object has its own check (`launchBlocker`); a locked-on sustained beam still ends the spell instead (its own branch). Line of sight / "can see" is not part of it | `combat/runtime/range.ts` (`spellRangeBlocker`), called in `resolvePlayerSpellCast` (before Revivify) and `resolvePlayerSpellAttack` | `range` / `rangeFtOverride` / `rangeFtByLevel` | every ranged or Touch spell |

### 4.19 Cast visuals (VFX) and 3D dice (2026-10-08)

Two game settings (`HouseRules.vfx` = `basic` | `cinematic`, `HouseRules.dice3d`), each a lazily loaded WebGL module on one shared overlay (`client/src/canvas/vfx/overlay.ts`, three.js). Basic is today's 2D look and loads no three.js.

- **Giving a spell an effect:** add `"vfx": { "shape": "missile" | "explosion" | "cone" | "strike" | "line" }` to its override. The element comes from the damage type (the cast-time pick for Sorcerous Burst-style spells, else the first damage effect's, else the first damage hook's, as for Tasha's Caustic Brew): `spellVfxElement` (shared). Set `vfx.element` only to override that. Fire, cold, lightning, radiant, poison, necrotic, thunder, force, acid and psychic have an element. Slashing, piercing and bludgeoning keep the weapon-swing marks.
  - missile: a projectile from the caster to each target, then a small burst (lightning is an instant arc).
  - explosion: a burst at a placed area's origin, or at the caster for a Self emanation.
  - cone / line: spread from the aimed apex (the payload origin, else the caster) along the aim, sized by `area.size`.
  - strike: a burst on each target with no projectile (Sacred Flame, Frostbite, Toll the Dead, touch spells).
- **The event:** both cast paths call `emitSpellVfx` (`combat/runtime/shared.ts`) once the cost is paid (`socketHandlers/combat.ts`), and so does the retaliate reaction (`RetaliationOfferHook`, Hellish Rebuke). Chaos Bolt and Chromatic Orb emit once per bolt instead, as each resolves: the element is the rolled type and `fromId` is the target a leap jumped from. It sends `combat:spell:vfx` (`SpellVfxPayload`: caster, targets, origin/aim, `areaFt`, `fromSelf`). The client turns it into a `VfxCast` in `useCombatEffects` and hands it to whichever provider is plugged in (`useVfx`).
- **The hit flare:** `combat:damage:dealt` carries `damageType`, so every damage source (weapon, spell, hazard, trap, recurring tick, fall) flares its element on the token. `applyDamageToPlayer` / `applyDamageToCreature` take it in `opts`. Pass it from any new caller.
- **The look:** each element is one recipe (`cinematic/elements.ts`: colour ramp, texture, motion) and each shape has five variant builders (`cinematic/index.ts`), so a new element or shape works with all the others. Each cast picks a variant at random, never the one that shape played last; it is picked on each client, so two players can see different variants of one cast. Missile: comet, volley, lob, helix, charged shot. Strike: bloom, pincer, implosion, triple pop, shockwave. Explosion: blast, implode-then-blast, ripples, cluster, spiral bloom. Cone: gush, pulses, sweep, fan, wavefront. Line: stream, flare, fuse, helix, lance. The element colours were picked to be clearly distinct, one hue each: fire orange, radiant gold, acid chartreuse, poison green, cold ice cyan, lightning electric blue, force indigo, necrotic deep purple, psychic magenta, thunder slate.
- **Dice:** every d20 the party rolls (attacks, spell attacks, saves vs spells, checks, `combat:roll` saves, death saves), plus the damage dice of a party hit, from its `damageFormula`. Enemy rolls throw none. The roll is simulated invisibly first (cannon-es), the face that ends up on top is relabelled with the server's value, then the motion is played back. `canvas/vfx/dice/`; check: `npx tsx src/canvas/vfx/dice/dice.selfcheck.ts` (client).

Spells with an effect today: Fire Bolt, Ray of Frost, Poison Spray, Eldritch Blast, Starry Wisp and Sorcerous Burst (missile); Word of Radiance, Thunderclap, Sword Burst, Acid Splash and Create Bonfire (explosion); Sacred Flame, Frostbite, Toll the Dead, Sapping Sting, Chill Touch, Shocking Grasp, Lightning Lure, Infestation, Mind Sliver, Vicious Mockery and Primal Savagery (strike); Burning Hands (cone). Booming Blade and Green-Flame Blade get the hit flare only (they ride the weapon swing).

Level 1: Chaos Bolt, Chromatic Orb, Guiding Bolt, Spellfire Flare, Magic Missile, Ray of Sickness and Ice Knife (missile; Ice Knife sets `element: "cold"`, as its first damage is Piercing); Witch Bolt and Tasha's Caustic Brew (line); Burning Hands, Frost Fingers and Thunderwave (cone; Thunderwave's 15 ft Self cube reads as a wave); Arms of Hadar and Magnify Gravity (explosion); Hellish Rebuke, Dissonant Whispers, Inflict Wounds and Wardaway (strike). Left without a cast effect on purpose: spells whose damage lands on a later hit (the smites, Hex, Hunter's Mark, Divine Favor, Zephyr Strike, Hail of Thorns, Ensnaring Strike, Armor of Agathys), which get the hit flare when it lands, and Catapult and Earth Tremor (bludgeoning, no element). What is not covered yet is in the Laterbase entry "Cinematic VFX and 3D dice".

## 5. Name-based special cases in code (grep before adding more)

| Spell | Where | Why |
|---|---|---|
| Chaos Bolt, Chromatic Orb | combat.ts `resolvePlayerSpellAttack` | dice-triggered leap to another target |
| Find Familiar | combat.ts `companionFor`, CombatDock/SpellsTab (opens modal), `INVOCATION_SPELLS` | stored familiars, Pact of the Chain |
| Hunter's Mark | combat.ts (Favored Enemy), CombatDock, tokenIcons.ts | Ranger resource instead of slot |
| Hex | tokenIcons.ts, roleTemplates.ts | marked icon, enemy template |
| Jump | ActionUnlockHook.ts, CombatDock `ACTION_UNLOCKS` | HUD action |
| Mage Armor | `INVOCATION_SPELLS` (Armor of Shadows, self only, no slot) | invocation |
| Protection from Evil and Good | runtime/ai.ts | pre-roll disadvantage check |
| Revivify (L3) | combat.ts, effects.ts, deathSaves.ts | targets the dead |

---

## 6. Level-1 gaps already recorded (`todo` in the overrides)

Partial: Disguise Self (no token change), Find Familiar /
Unseen Servant (token control, not RAW link/tasks), Fog Cloud (600-round cap), Grease (no
enter/end-turn re-save), Hunter's Mark (no ability-check riders yet — Hex has them), Jump (a button, no
terrain to leap), Magnify Gravity (no object Strength check), Protection from Evil and Good (no
charm/fear immunity), Silent Image (static marker). Transmutation (audited 2026-10-03, §4.15): the rest is narrative or deferred on purpose; see the Laterbase's "Level-1 transmutation" entry.
Evocation (audited 2026-10-02, see `docs/SPELL-AUDIT.md`): the remaining gaps are narrative on purpose — Faerie Fire's outlined objects and the "attacker can see it" clause (the Invisible half is done), Earth Tremor's loose-earth terrain, Frost Fingers' frozen liquids, Thunderwave's pushed objects, Caustic Brew's scrape-off action (Laterbase has the entry).
Unimplemented: Beast Bond, Distort Value, Gift of Alacrity's initiative die.
Enchantment (audited 2026-10-03, §4.14): what remains is narrative or deferred on purpose — see the Laterbase's "Level-1 enchantment" entry.

**Possibly stale — re-check before relying on them:** Tenser's Floating Disk's todo and the
`followingObject` doc comment in `spells.ts` both say there's "no item-weight field anywhere" —
`Item.weight` now exists (added with containers), so the 500 lb cap could be modelled.

---

## 7. Checks to run

From `packages/api`:
- `npx tsx src/spellComponents.selfcheck.ts [School]` — V/S/M per spell (entry ⇔ M, costs,
  consumption, focus, Silenced, hands). Currently level 1 only (`s.level === 1` filter) — widen it
  as levels are added.
- `npx tsx src/combat/stateEngine/stateEngine.selfcheck.ts`,
  `src/combat/stateEngine/hooks/rollAndDcModifier.selfcheck.ts`,
  `src/combat/runtime/rolls.modifiers.selfcheck.ts`, `src/combat/conditions/conditions.selfcheck.ts`,
  `src/spellSlots.selfcheck.ts`, `src/resources.selfcheck.ts`.
- Cantrip engine (2026-10-02): `src/combat/runtime/turnRestrictions.selfcheck.ts`, `src/combat/stateEngine/attackModeSources.selfcheck.ts`,
  `src/combat/runtime/lightSources.selfcheck.ts`, `src/combat/dice.rollDiceExploding.selfcheck.ts`, `src/forcedMovement.selfcheck.ts`,
  `src/cover.selfcheck.ts`, and the socket end-to-end `pnpm --filter api test:spells` (vitest, one file per level and school under `src/spells/`)
  (casts the real overrides into a real fight with pinned dice; add a `check(...)` there for every new spell's outcome —
  `ONLY="Booming" ...` runs one, `VERBOSE=1` shows the server log).
- `npx tsx src/effects.integration.selfcheck.ts` (exploration cast / slots on real storage) and
  `LLM_STUB=1 npx tsx src/partyGroups.integration.selfcheck.ts` (sockets end-to-end).

---

## 8. Before level 2+ spells can work at all

- **Slots — done 2026-09-28.** Slots 1st-9th per the 2024 tables, Pact Magic as its own pool
  (`spellSlotTable`/`spellSlotsLeft`/`spendSpellSlot`/`castableSlotLevels` in
  `shared/types/character.ts`; used counts in `Character.spellSlotsUsed`/`pactSlotsUsed`).
  `trySpendSpellCast` spends exactly the chosen `slotLevel` (pact slot first when levels match);
  the client's upcast picker (`SpellOptions`) sends it, so `spell-slot` scaling tiers now apply.
  Mystic Arcanum / Paladin's Smite style free casts: `freeCastKeyForSpell`.
- **Components:** still level-1 spells only — extend `SPELL_MATERIALS` and lift the gates (§3). Logged in the Laterbase.
- **Level-up — done 2026-09-28:** picks up to each class's Prepared column (`classProgression.ts`),
  Mystic Arcanum, subclass always-prepared lists.
- **Preparation — done 2026-11-07:** prepared grids, Wizard spellbook, Long/Short Rest re-preparing, Memorize Spell,
  Arcane Recovery pick (`shared/rules/preparation.ts`, `restChoices.ts`; CLAUDE-README "Spell preparation"). A spell
  must be in `spells` (or a held crystal/rod, or a feature spell) to cast.

## Damage-type picks (2026-10-31)

A spell's own pick (`damageTypeOptions` on an onHit effect or hook, `weaponDamageTypeOptions`) and a held Mimic wand's
shifting share one picker: shared `damageTypeChoice(char, spell)` says what the cast modal's tiles show
(`client/src/characterSheet/DamageTypeTiles.tsx`, in `SpellCastModal`). A Mimic pick the spell doesn't offer itself is
applied server-side by `withWandDamageType` at the two cast entries (`resolvePlayerSpellCast`, `resolvePlayerSpellAttack`):
the spell is cast as a copy whose damage effects, recurring-damage hooks and sustained beam are all the chosen type.
A new damaging spell needs nothing extra to be shiftable; one channelled through a weapon (`armsOnNextHit`,
`weaponDamageTypeOptions`) is left alone.

## Vanishing (2026-11-14)

A creature that leaves the battlefield — Banishment's demiplane, Blink's Ethereal Plane, the Fiend warlock's Hurl Through
Hell — goes through `api/src/combat/runtime/vanish.ts`: `vanish(cid, id, plane, source)` takes its token off the map (its space
is free) and sets `Participant.vanished`; `reappear(cid, id)` puts it back in the space it left, or the nearest free one.
While gone it can't be targeted (`canonicalTargetIds` filters it out of every spell; a weapon attack is refused; a creature's
attack skips it; areas miss it — it has no position), it takes no turns (the AI skips a creature with no position; a hero's
turn is passed), and it's offered no reactions. A `VanishHook` from the source holds it: concentration ending
(`breakConcentration` → `forceEnd`) or the source's own return brings it back; the end of the fight brings everyone back.

- Spell data: hook `{ "type": "vanish", "plane": "…" }` (Banishment — with its Incapacitated onHit), hook `{ "type": "blink" }`
  (the d6 at the end of each of the caster's turns).
- Not yet: Banishment's "doesn't return" for an Aberration/Celestial/Elemental/Fey/Fiend kept a full minute; Blink's "a space
  of your choice within 10 feet" (it's the space left, or the nearest free); creatures that see or act on the Ethereal Plane.
