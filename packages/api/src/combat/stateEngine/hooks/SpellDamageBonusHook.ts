import type { Character, DamageContext, Spell } from 'shared';
import { featurePick, hasFeature, spellClassFor, statMod } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { findSpell } from '@/routes/spells.ts';
import { grantTempHpToPlayer } from '@/combat/runtime/damage.ts';

/** What a feature adds to one of its owner's spells' damage, or 0. */
type SpellBonus = (char: Character, spell: Spell, ctx: DamageContext) => number;
/** Temporary Hit Points the caster gets when the bonus lands (Improved Blessed Strikes' Potent Spellcasting), or 0. */
type TempHpAfter = (char: Character) => number;

/**
 * A flat bonus on the owner's own spell damage, read off the sheet at the hit. "One damage roll" of the spell: once per
 * spell for each creature it hurts this turn — an area spell's one roll lands on all of them, a second ray at the same
 * target gets none.
 */
export class SpellDamageBonusHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  private readonly bonus: SpellBonus;
  private readonly tempHpAfter: TempHpAfter | undefined;
  private readonly landed = new Set<string>();

  constructor(props: HookProps & { bonus: SpellBonus; tempHpAfter?: TempHpAfter | undefined }) {
    super({ priority: 10, ...props });
    this.bonus = props.bonus;
    this.tempHpAfter = props.tempHpAfter;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.amount > 0 && !ctx.weaponId;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const spell = findSpell(ctx.sourceName);
    const char = spell && await getCharacter(cid, this.ownerId);
    const bonus = char ? this.bonus(char, spell, ctx) : 0;
    const fight = fightOf(cid, this.ownerId);
    const key = `${fight?.id ?? ''}:${fight?.currentRound?.number ?? 0}:${fight?.currentActor?.id ?? ''}:${ctx.sourceName}:${ctx.targetId}`;
    if (bonus <= 0 || this.landed.has(key)) return;
    this.landed.add(key);
    ctx.amount += bonus;
    ctx.bonusSources = [...(ctx.bonusSources ?? []), { sourceName: this.source, amount: bonus, damageType: ctx.damageType }];
    const temp = this.tempHpAfter?.(char!) ?? 0; // char is set whenever bonus > 0
    const me = fight?.findParticipant(this.ownerId);
    if (temp > 0 && me) grantTempHpToPlayer(cid, me, temp);
  }
}

/**
 * The spell-damage features a character has, as bonuses: Draconic 6 Elemental Affinity (a Sorcerer spell of the picked
 * type adds Charisma), Evoker 10 Empowered Evocation (Intelligence), Cleric 7 Blessed Strikes / Druid 7 Elemental Fury's Potent Spellcasting (that class's cantrips add
 * Wisdom). Registered at fight join (buildPlayerParticipant); measureHero reads the same.
 */
export const SPELL_DAMAGE_BONUSES: { source: string; applies: (char: Character) => boolean; bonus: SpellBonus; tempHpAfter?: TempHpAfter }[] = [
  {
    source: 'Elemental Affinity',
    applies: c => hasFeature(c, 'Elemental Affinity') && !!c.featureChoices?.['Elemental Affinity']?.[0],
    bonus: (c, spell, ctx) => ctx.damageType?.toLowerCase() === c.featureChoices?.['Elemental Affinity']?.[0]?.toLowerCase() && spellClassFor(c, spell.name) === 'Sorcerer' ? statMod(c.stats.cha) : 0,
  },
  {
    // Evoker 10 Empowered Evocation: a Wizard Evocation spell adds Intelligence to one damage roll.
    source: 'Empowered Evocation',
    applies: c => hasFeature(c, 'Empowered Evocation'),
    bonus: (c, spell) => spell.school === 'Evocation' && spellClassFor(c, spell.name) === 'Wizard' ? statMod(c.stats.int) : 0,
  },
  ...(['Cleric', 'Druid'] as const).map(cls => ({
    source: `Potent Spellcasting (${cls})`,
    applies: (c: Character) => potentSpellcasting(c, cls),
    bonus: (c: Character, spell: Spell) => spell.level === 0 && spellClassFor(c, spell.name) === cls ? statMod(c.stats.wis) : 0,
    // Cleric 14 Improved Blessed Strikes: Potent Spellcasting's cantrip damage also gives twice Wisdom in Temporary HP.
    // ponytail: to the cleric (RAW: them or a creature within 60 feet).
    tempHpAfter: (c: Character) => (cls === 'Cleric' && hasFeature(c, 'Improved Blessed Strikes') ? 2 * Math.max(0, statMod(c.stats.wis)) : 0),
  })),
];

/** Potent Spellcasting picked under Blessed Strikes (Cleric 7) or Elemental Fury (Druid 7). */
export function potentSpellcasting(c: Character, cls: 'Cleric' | 'Druid'): boolean {
  return featurePick(c, cls === 'Cleric' ? 'Blessed Strikes' : 'Elemental Fury', 'Potent Spellcasting');
}

export function registerSpellDamageBonuses(engine: StateEngine, char: Character): void {
  for (const b of SPELL_DAMAGE_BONUSES) {
    if (b.applies(char)) engine.register(new SpellDamageBonusHook({ id: `spell-bonus:${b.source}:${char.id}`, ownerId: char.id, source: b.source, bonus: b.bonus, tempHpAfter: b.tempHpAfter }));
  }
}
