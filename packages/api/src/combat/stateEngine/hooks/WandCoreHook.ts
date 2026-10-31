import { setTempHp, wandCoreDrain, wandCorePerk, type Character, type DamageContext } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { findSpell } from '@/routes/spells.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { campaignRoom, fightOf, io } from '@/state.ts';
import { applyHealingToPlayer, grantTempHpToPlayer } from '@/combat/runtime/damage.ts';
import { sameTeam } from '@/combat/runtime/spellEnd.ts';

/** The perk of the wand its owner holds right now, for the spell dealing this damage — the wand can change hands mid-fight. */
async function damageBonusFor(engine: StateEngine, ownerId: string, ctx: DamageContext): Promise<number> {
  const char = await getCharacter(engine.campaignId, ownerId);
  return char ? wandCorePerk(char, findSpell(ctx.sourceName)?.school, 'damageBonus') : 0;
}

/**
 * Dragon Horn: +1 on every damage roll its owner's evocation spells make — each Magic Missile dart, each creature in a
 * Fireball. Priority 10 runs it ahead of resistance (0), so a fire-immune target still takes nothing.
 */
export class WandCoreDamageHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 10, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const bonus = await damageBonusFor(engine, this.ownerId, ctx);
    if (!bonus) return;
    ctx.amount += bonus;
    ctx.bonusSources = [...(ctx.bonusSources ?? []), { sourceName: this.source, amount: bonus, damageType: ctx.damageType }];
  }
}

/** Wraith Ash: its owner regains 1 HP for each enemy they deal necrotic damage to, from any source — every creature a Circle of Death hurts. */
export class WandCoreDrainHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.targetId !== this.ownerId && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    if (sameTeam(cid, this.ownerId, ctx.targetId)) return;
    const char = await getCharacter(cid, this.ownerId);
    const drain = char ? wandCoreDrain(char, ctx.damageType) : 0;
    const owner = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!drain || !owner || owner.isDown()) return;
    applyHealingToPlayer(cid, owner, this.ownerId, drain, this.source);
  }
}

/**
 * Wraith Ash: casting a necromancy spell gives 1 Temporary HP, in a fight or out of one (set, not stacked — False
 * Life's own grant then tops it). Called once the cast is paid for.
 */
export async function grantWandCoreCastTempHp(cid: string, char: Character, school: string | undefined): Promise<void> {
  const amount = wandCorePerk(char, school, 'castTempHp');
  if (!amount || (char.currentHp ?? 1) <= 0) return;
  const caster = fightOf(cid, char.id)?.findParticipant(char.id);
  if (caster) { if (caster.isPlayer && !caster.isDown()) grantTempHpToPlayer(cid, caster, amount); return; }
  const updated = await updateCharacter(cid, char.id, c => ({ ...c, tempHp: setTempHp(c.tempHp, amount) }));
  io.to(campaignRoom(cid)).emit('combat:player:tempHp', { characterId: char.id, characterName: char.name, tempHp: updated?.tempHp ?? 0 });
}
