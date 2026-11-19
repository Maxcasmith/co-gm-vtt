import { featurePick, featureSource, fightingStyles, huntersPrey, type Character } from 'shared';
import { Hook } from './Hook.ts';
import { fightOf } from '@/state.ts';
import { RECKLESS } from '@/combat/conditions/rollModeFor.ts';
import type { StateEngine } from './StateEngine.ts';
import { OnHitBonusDamageHook } from './hooks/OnHitBonusDamageHook.ts';
import { GrantAdvantageHook } from './hooks/GrantAdvantageHook.ts';
import { AcModifierHook } from './hooks/AcModifierHook.ts';
import { cunningStrike } from '@/combat/stateEngine/cunningStrike.ts';
import { HeroicRallyHook, HeroicWarriorHook, SelfRestorationHook } from '@/combat/stateEngine/hooks/TurnFeatureHooks.ts';

/**
 * A class feature that's always "on" rather than player-triggered (Sneak Attack, Fighting
 * Style, ...) — the counterpart to AbilityDef (abilities.ts) for features with no explicit
 * activation. Registered every time the owner's turn starts (see registerPassiveClassHooks,
 * called from runTurnStart) using a deterministic id, so StateEngine.register's existing
 * dedup-by-id no-ops the call when the hook is still active and re-adds it when the hook
 * unregistered itself (consumeOnUse) — that's what gives an on-hit passive its "once per turn"
 * limit for free, no new engine code needed. A hook with no consumeOnUse just stays registered
 * turn over turn, which is exactly what a permanent passive (Fighting Style) wants too.
 */
export interface PassiveHookDef {
  /** Class or subclass feature that grants it (featureSource) — any subclass listing the feature gets the hook. */
  feature: string;
  /** A further gate on the sheet, read at registration (Hunter's Prey's pick). */
  when?: (char: Pick<Character, 'class' | 'level' | 'classes' | 'featureChoices'>) => boolean;
  source: string;
  /** casterLevel: the level of the class whose table grants the feature (a Fighter 4 / Rogue 1 rolls 1d6 Sneak Attack). */
  build: (ownerId: string, casterLevel: number) => Hook;
}

/** Raging: Rage's hooks are on (registered under the ability's label, combatAbility.ts) — what Primal Knowledge and Frenzy read. */
export function isRaging(engine: StateEngine, ownerId: string): boolean {
  return engine.getHooksOwnedBy(ownerId, 'damageResistance').some(h => h.source === 'Rage' && h.activeNow(engine));
}

/** Populated per-feature as each is wired up (see build audit) — empty is a valid, fully-functional state. */
export const PASSIVE_HOOK_DEFS: PassiveHookDef[] = [
  {
    feature: 'Sneak Attack',
    source: 'Sneak Attack',
    // 2024 PHB: 1d6 at level 1, +1d6 every odd level. Requires Advantage (or a non-Incapacitated
    // ally within 5ft of the target, absent Disadvantage) and a Finesse/Ranged weapon — see
    // requiresSneakAttackConditions in OnHitBonusDamageHook.
    build: (ownerId, casterLevel) => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:sneakAttack`,
      ownerId,
      source: 'Sneak Attack',
      kind: 'onHitBonusDamage',
      casterLevel,
      slotLevel: 0,
      consumeOnUse: true,
      requiresSneakAttackConditions: true,
      beforeRoll: (engine, ctx, dice) => cunningStrike(engine, ctx, ownerId, dice),
      scaling: {
        mode: 'cantrip',
        base: '1d6',
        tiers: [
          { atLevel: 3, value: '2d6' }, { atLevel: 5, value: '3d6' }, { atLevel: 7, value: '4d6' },
          { atLevel: 9, value: '5d6' }, { atLevel: 11, value: '6d6' }, { atLevel: 13, value: '7d6' },
          { atLevel: 15, value: '8d6' }, { atLevel: 17, value: '9d6' }, { atLevel: 19, value: '10d6' },
        ],
      },
    }),
  },
  {
    feature: 'Frenzy',
    source: 'Frenzy',
    // 2024 PHB Berserker 3: raging and using Reckless Attack, the first target you hit on your turn with a
    // Strength-based attack takes extra d6s equal to your Rage Damage bonus (2 / 3 at 9 / 4 at 16). Once per
    // turn (consumeOnUse, re-armed at turn start); an Opportunity Attack on someone else's turn doesn't count.
    build: (ownerId, casterLevel) => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:frenzy`,
      ownerId,
      source: 'Frenzy',
      kind: 'onHitBonusDamage',
      casterLevel,
      slotLevel: 0,
      consumeOnUse: true,
      ownTurnOnly: true,
      weaponOnly: true,
      requiresAttackAbility: 'str',
      requires: engine => isRaging(engine, ownerId) && !!fightOf(engine.campaignId, ownerId)?.findParticipant(ownerId)?.activeEffects.includes(RECKLESS),
      scaling: { mode: 'cantrip', base: '2d6', tiers: [{ atLevel: 9, value: '3d6' }, { atLevel: 16, value: '4d6' }] },
    }),
  },
  {
    feature: "Hunter's Prey",
    when: c => huntersPrey(c, 'Colossus Slayer'),
    source: 'Colossus Slayer',
    // 2024 PHB Hunter 3, Hunter's Prey — Colossus Slayer: once per turn, a weapon hit on a creature missing any of its
    // Hit Points takes an extra 1d8. ponytail: re-armed at the ranger's turn start, like Sneak Attack — one spent on an
    // Opportunity Attack is gone until then.
    build: ownerId => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:colossusSlayer`,
      ownerId,
      source: 'Colossus Slayer',
      kind: 'onHitBonusDamage',
      casterLevel: 1,
      slotLevel: 0,
      consumeOnUse: true,
      weaponOnly: true,
      requires: (engine, ctx) => {
        const t = fightOf(engine.campaignId, ownerId)?.findParticipant(ctx.targetId);
        return !!t && (t.creature ? t.creature.currentHp < t.creature.hp : t.currentHp < t.maxHp);
      },
      scaling: { mode: 'cantrip', base: '1d8', tiers: [] },
    }),
  },
  // 2024 PHB Cleric 7 Blessed Strikes — Divine Strike, and Druid 7 Elemental Fury — Primal Strike: once on each of your
  // turns, a weapon hit (a Beast form's attack is the weapon in hand) deals an extra 1d8. ponytail: the type is the pick's
  // first (Radiant; Thunder) and only labels the line — a bonus is resisted by the hit's own type, like every bonus here.
  // Cleric 14 Improved Blessed Strikes / Druid 15 Improved Elemental Fury: the die becomes 2d8 (`casterLevel` is the class level).
  ...([['Blessed Strikes', 'Divine Strike', 'Radiant', 14], ['Elemental Fury', 'Primal Strike', 'Thunder', 15]] as const).map(([feature, option, damageType, twoAt]): PassiveHookDef => ({
    feature,
    when: c => featurePick(c, feature, option),
    source: option,
    build: (ownerId, casterLevel) => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:${option}`,
      ownerId,
      source: option,
      kind: 'onHitBonusDamage',
      slotLevel: 0,
      consumeOnUse: true,
      ownTurnOnly: true,
      weaponOnly: true,
      damageType,
      casterLevel,
      scaling: { mode: 'cantrip', base: '1d8', tiers: [{ atLevel: twoAt, value: '2d8' }] },
    }),
  })),
  // 2024 PHB Ranger 17 Precise Hunter: Advantage on attack rolls against the creature your Hunter's Mark is on — every attack
  // path reads it through hookAttackModeSources.
  {
    feature: 'Precise Hunter',
    source: 'Precise Hunter',
    build: ownerId => new GrantAdvantageHook({ id: `passive:${ownerId}:preciseHunter`, ownerId, source: 'Precise Hunter', kind: 'grantAdvantageSelf', self: true, huntersMarkOnly: true }),
  },
  // 2024 PHB Paladin 11 Radiant Strikes: every hit with a Melee weapon or an Unarmed Strike deals an extra 1d8 Radiant.
  {
    feature: 'Radiant Strikes',
    source: 'Radiant Strikes',
    build: ownerId => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:radiantStrikes`, ownerId, source: 'Radiant Strikes', kind: 'onHitBonusDamage',
      casterLevel: 1, slotLevel: 0, weaponOnly: true, damageType: 'Radiant',
      requires: (_engine, ctx) => !!ctx.isMelee,
      scaling: { mode: 'cantrip', base: '1d8', tiers: [] },
    }),
  },
  // Champion 10 Heroic Warrior, Monk 10 Self-Restoration: turn-start / turn-end features (TurnFeatureHooks.ts).
  { feature: 'Heroic Warrior', source: 'Heroic Warrior', build: ownerId => new HeroicWarriorHook({ id: `passive:${ownerId}:heroicWarrior`, ownerId, source: 'Heroic Warrior' }) },
  // Champion 18 Survivor's Heroic Rally (its Defy Death half is in the death save, deathSaves.ts).
  { feature: 'Survivor', source: 'Heroic Rally', build: ownerId => new HeroicRallyHook({ id: `passive:${ownerId}:heroicRally`, ownerId, source: 'Heroic Rally' }) },
  { feature: 'Self-Restoration', source: 'Self-Restoration', build: ownerId => new SelfRestorationHook({ id: `passive:${ownerId}:selfRestoration`, ownerId, source: 'Self-Restoration' }) },
];

export function registerPassiveClassHooks(engine: StateEngine, ownerId: string, char: Pick<Character, 'class' | 'level' | 'classes' | 'featureChoices'>): void {
  for (const def of PASSIVE_HOOK_DEFS) {
    const source = featureSource(char, def.feature);
    if (source && (def.when?.(char) ?? true)) engine.register(def.build(ownerId, source.level));
  }
}

export interface PassiveFightingStyleDef {
  style: string;
  source: string;
  build: (ownerId: string) => Hook;
}

/**
 * Defense and Dueling, the two Fighting Styles expressible with today's hooks. Archery (+2 to hit)
 * and Great Weapon Fighting (reroll low damage dice) are resolved inline in resolvePlayerAttack
 * instead — they modify a single roll rather than sitting passively on the participant. Protection
 * and Two-Weapon Fighting aren't "always on" passives either (reaction offer / bonus-action attack).
 */
export const PASSIVE_FIGHTING_STYLE_HOOK_DEFS: PassiveFightingStyleDef[] = [
  {
    style: 'Defense',
    source: 'Fighting Style: Defense',
    build: ownerId => new AcModifierHook({
      id: `passive:${ownerId}:defense`,
      ownerId,
      source: 'Fighting Style: Defense',
      kind: 'acModifier',
      value: 1,
      requiresArmor: true,
    }),
  },
  {
    style: 'Dueling',
    source: 'Fighting Style: Dueling',
    // Gated to a one-handed Melee weapon hit with no other weapon equipped, per RAW — see
    // DamageContext's isMelee/weaponTwoHanded/hasOffhandWeapon (set only by the weapon-attack
    // path in resolvePlayerAttack) and OnHitBonusDamageHook's requiresOneHandedMeleeNoOffhand.
    // No consumeOnUse: Dueling's +2 applies to every qualifying hit, not once per turn.
    build: ownerId => new OnHitBonusDamageHook({
      id: `passive:${ownerId}:dueling`,
      ownerId,
      source: 'Fighting Style: Dueling',
      kind: 'onHitBonusDamage',
      casterLevel: 1,
      slotLevel: 0,
      scaling: { mode: 'cantrip', base: '0d4+2', tiers: [] },
      requiresOneHandedMeleeNoOffhand: true,
    }),
  },
];

/** Every style the character has (fightingStyles: the first pick, a later class's, any taken as a feat). */
export function registerPassiveFightingStyleHooks(engine: StateEngine, ownerId: string, char: Character): void {
  const styles = fightingStyles(char);
  for (const def of PASSIVE_FIGHTING_STYLE_HOOK_DEFS) {
    if (!styles.includes(def.style)) continue;
    engine.register(def.build(ownerId));
  }
}
