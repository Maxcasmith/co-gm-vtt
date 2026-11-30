// Saves a spell's own text decides before any roll (meta `autoFailsIf`: Blight's Plant fails outright) — one beforeSave hook
// for every campaign, so the cast handler's save loop doesn't grow.
import type { DamageContext, SaveContext } from 'shared';
import { engineSetups, fightOf } from '@/state.ts';
import { findSpell } from '@/routes/spells.ts';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';

class AutoFailHook extends Hook<'beforeSave'> {
  readonly stage = 'beforeSave' as const;
  matches(ctx: SaveContext): boolean { return !!ctx.spellName && !ctx.autoSucceeds; }
  apply(ctx: SaveContext, engine: StateEngine): void {
    const types = findSpell(ctx.spellName ?? '')?.combat?.autoFailsIf?.creatureTypes;
    const target = types && fightOf(engine.campaignId, ctx.targetId)?.findParticipant(ctx.targetId);
    if (!target || !types!.includes(spellTypeOf(engine.campaignId, target))) return;
    ctx.saveBonus = -ctx.d20 - 1000; // nothing it rolls can meet the DC
  }
}

engineSetups.push(engine => engine.register(new AutoFailHook({ id: 'auto-fail-saves', ownerId: 'system', source: 'Spell saves' })));

/** Harm (meta `drainsMaxHp`): the damage of a failed save comes off the Hit Point maximum too, never below 1. */
class MaxHpDrainHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  matches(ctx: DamageContext): boolean { return ctx.amount > 0 && !ctx.saved && !!findSpell(ctx.sourceName)?.combat?.drainsMaxHp; }
  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const p = fightOf(engine.campaignId, ctx.targetId)?.findParticipant(ctx.targetId);
    if (!p) return;
    if (p.creature) {
      p.creature.hp = Math.max(1, p.creature.hp - ctx.amount);
      p.creature.currentHp = Math.min(p.creature.currentHp, p.creature.hp);
      return;
    }
    const { boostMaxHp } = await import('@/combat/runtime/hpBoost.ts'); // a lowered maximum is a negative boost, lasting until restored
    await boostMaxHp(engine.campaignId, p.id, { source: ctx.sourceName, casterId: ctx.sourceId, amount: -Math.min(ctx.amount, Math.max(0, p.maxHp - 1)), secs: 10 * 365 * 86400 });
  }
}

engineSetups.push(engine => engine.register(new MaxHpDrainHook({ id: 'max-hp-drain', ownerId: 'system', source: 'Spell drains' })));

/** Disintegrate (meta `disintegrates`): a hero its damage drops to 0 is gray dust — permadead, past Revivify and Raise Dead. */
class DustHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  matches(ctx: DamageContext): boolean { return ctx.amount > 0 && !!findSpell(ctx.sourceName)?.combat?.disintegrates; }
  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const p = fightOf(engine.campaignId, ctx.targetId)?.findParticipant(ctx.targetId);
    if (!p?.isPlayer || p.currentHp > 0) return;
    const { updateCharacter } = await import('@/storage.ts');
    await updateCharacter(engine.campaignId, p.id, c => ({ ...c, currentHp: 0, deathState: 'permadead' }));
    p.deathSaves = { successes: 0, failures: 3, stable: false };
  }
}

engineSetups.push(engine => engine.register(new DustHook({ id: 'disintegrate-dust', ownerId: 'system', source: 'Disintegrate' })));

