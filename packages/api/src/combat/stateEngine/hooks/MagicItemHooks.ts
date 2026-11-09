import { workingDesigns, type DamageContext, type DeathContext, type Item, type ItemDesign, type ItemEffect, type ItemPart, type TurnContext, type WorkingDesign } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { getCharacter } from '@/storage.ts';
import { fightOf } from '@/state.ts';
import { rollDice } from '@/combat/dice.ts';
import { applyDamageToCreature, applyHealingToPlayer, grantTempHpToPlayer } from '@/combat/runtime/damage.ts';
import { stabilizeParticipant } from '@/combat/runtime/deathSaves.ts';
import { castItemEffect } from '@/combat/runtime/magicItems.ts';

// Magic items built from parts (shared types/magicItems.ts): one broker per hero and kind, registered when they join a
// fight next to the runes' (lifecycle.ts). Each reads the hero's working designs when it fires (rules/magicItemEffects.ts:
// wondrous items, and the runes in what they hold and wear), so equipping or attuning outside the fight is all it takes.

type Worn = Item & { design: ItemDesign };
const working = async (engine: StateEngine, ownerId: string): Promise<WorkingDesign[]> => {
  const char = await getCharacter(engine.campaignId, ownerId);
  return char ? workingDesigns(char) : [];
};
/** Each part of `kind`, with what it acts as: the item and the design it's from (a rune's is its weapon's or armour's name). */
const partsOf = <K extends ItemPart['kind']>(designs: WorkingDesign[], kind: K) =>
  designs.flatMap(w => w.design.parts.filter((p): p is Extract<ItemPart, { kind: K }> => p.kind === kind).map(part => ({ ...w, part, item: { ...w.item, design: w.design } as Worn })));

/** Fires a trigger's effect: on its wearer when it's theirs, else cast like a power, from where they stand. */
async function fire(engine: StateEngine, ownerId: string, item: Worn, effect: ItemEffect): Promise<void> {
  const cid = engine.campaignId;
  const me = fightOf(cid, ownerId)?.findParticipant(ownerId);
  if (effect.target !== 'self') { await castItemEffect(cid, ownerId, item, effect, []); return; }
  if (!me) return;
  if (effect.stabilize && me.currentHp <= 0) await stabilizeParticipant(cid, me);
  if (effect.heal) applyHealingToPlayer(cid, me, ownerId, rollDice(effect.heal), item.name, ownerId);
  if (effect.tempHp) grantTempHpToPlayer(cid, me, rollDice(effect.tempHp));
}

/** Extra dice on its wielder's weapon hits from a worn item, on any hit (a rune's ride only its own weapon: RuneDamageHook). */
export class MagicItemHitHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  constructor(props: HookProps) { super({ priority: 10, ...props }); }
  matches(ctx: DamageContext): boolean { return ctx.sourceId === this.ownerId && !!ctx.weaponId && !ctx.missed; }
  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    for (const { item, part, slot } of partsOf(await working(engine, this.ownerId), 'onHit')) {
      if (slot !== undefined) continue;
      const bonus = rollDice(part.dice);
      ctx.amount += bonus;
      ctx.bonusSources = [...(ctx.bonusSources ?? []), { sourceName: item.name, amount: bonus, damageType: part.damageType }];
    }
  }
}

/** Damage back at a creature that hits its wearer in melee. */
export class MagicItemRetaliateHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  matches(ctx: DamageContext): boolean { return ctx.targetId === this.ownerId && ctx.amount > 0 && ctx.sourceId !== this.ownerId && !!ctx.isMelee; }
  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const attacker = fightOf(cid, ctx.sourceId)?.findParticipant(ctx.sourceId);
    if (!attacker || attacker.isPlayer || attacker.isDead()) return;
    for (const { part } of partsOf(await working(engine, this.ownerId), 'retaliate')) {
      await applyDamageToCreature(cid, attacker.id, rollDice(part.dice), { sourceId: this.ownerId, damageType: part.damageType, via: 'spell' });
    }
  }
}

/** "At the start of your turn" triggers. */
export class MagicItemTurnHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.participantId === this.ownerId; }
  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    for (const { item, part } of partsOf(await working(engine, this.ownerId), 'trigger')) if (part.when === 'turnStart') await fire(engine, this.ownerId, item, part.effect);
  }
}

/** Triggers on its wearer dropping to 0 HP, and on a creature they finish off. */
export class MagicItemDownHook extends Hook<'onDown'> {
  readonly stage = 'onDown' as const;
  matches(ctx: DeathContext): boolean { return ctx.participantId === this.ownerId; }
  async apply(_ctx: DeathContext, engine: StateEngine): Promise<void> {
    for (const { item, part } of partsOf(await working(engine, this.ownerId), 'trigger')) if (part.when === 'onDown') await fire(engine, this.ownerId, item, part.effect);
  }
}
export class MagicItemKillHook extends Hook<'onKill'> {
  readonly stage = 'onKill' as const;
  matches(ctx: DeathContext): boolean { return ctx.sourceId === this.ownerId && ctx.participantId !== this.ownerId; }
  async apply(_ctx: DeathContext, engine: StateEngine): Promise<void> {
    for (const { item, part } of partsOf(await working(engine, this.ownerId), 'trigger')) if (part.when === 'onKill') await fire(engine, this.ownerId, item, part.effect);
  }
}

/** The hero's brokers, when they join a fight (lifecycle.ts) — deterministic ids, so joining twice replaces them. */
export function registerMagicItemHooks(engine: StateEngine, ownerId: string): void {
  for (const [kind, Broker] of [['hit', MagicItemHitHook], ['retaliate', MagicItemRetaliateHook], ['turn', MagicItemTurnHook], ['down', MagicItemDownHook], ['kill', MagicItemKillHook]] as const) {
    engine.register(new Broker({ id: `magic-item:${kind}:${ownerId}`, ownerId, source: 'Magic items' }));
  }
}
