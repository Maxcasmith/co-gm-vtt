import type { DamageContext, TurnContext } from 'shared';
import { illuminationAt } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightDungeon, fightOf } from '@/state.ts';
import { litAt } from '@/combat/runtime/environment.ts';
import { cellOfId } from '@/combat/runtime/proximity.ts';
import { clearCondition } from '@/combat/runtime/statusEffects.ts';

const NIGHT_SPIRIT = 'Boon of the Night Spirit';
/** The place's own light from which a cell is Bright (lightFor's line, dungeon/obstacle.ts). */
const BRIGHT = 0.7;

/** Whether this creature stands in Dim Light or Darkness: no light reaches its cell and the place's own light there isn't bright. */
export function inShadow(cid: string, id: string): boolean {
  const fight = fightOf(cid, id);
  const dungeon = fight && fightDungeon(cid, fight);
  const at = cellOfId(cid, id);
  if (!dungeon || !at) return false;
  return !litAt(dungeon, dungeon.positions ?? {}, at.gx, at.gy) && illuminationAt(dungeon, at.gx, at.gy) < BRIGHT;
}

/**
 * Epic Boon of the Night Spirit — Merge with Shadows' end: the Invisible condition ends right after the hero takes an action,
 * a Bonus Action or a Reaction (Participant.shadowActed, set by trySpend). ponytail: it ends at the end of the turn that
 * happened in, so every attack of one Attack action keeps it (as RAW) — but so does a Bonus Action attack after it.
 */
export class MergeWithShadowsHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;

  matches(): boolean {
    return true; // whoever's turn it was: a Reaction on another's turn ends it too
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const me = fightOf(engine.campaignId, this.ownerId)?.findParticipant(this.ownerId);
    if (!me?.shadowMerged || !me.shadowActed) return;
    me.shadowMerged = false;
    me.shadowActed = false;
    await clearCondition(engine.campaignId, this.ownerId, 'Invisible');
  }
}

/**
 * Epic Boon of the Night Spirit — Shadowy Form: in Dim Light or Darkness, Resistance to every damage type but Psychic and
 * Radiant. Runs after the other Resistances (priority below them), so damage already resisted isn't halved twice.
 */
export class ShadowyFormHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;

  constructor(props: HookProps) {
    super({ priority: -3, ...props });
  }

  matches(ctx: DamageContext): boolean {
    const type = ctx.damageType?.toLowerCase();
    return ctx.targetId === this.ownerId && ctx.amount > 0 && !!type && type !== 'psychic' && type !== 'radiant';
  }

  apply(ctx: DamageContext, engine: StateEngine): void {
    const type = ctx.damageType!.toLowerCase(); // matches() checked it
    if (ctx.resistances?.some(r => r.label.toLowerCase().includes(`${type} resistance`)) || !inShadow(engine.campaignId, this.ownerId)) return;
    const before = ctx.amount;
    ctx.amount = Math.floor(ctx.amount / 2);
    (ctx.resistances ??= []).push({ label: `Shadowy Form (${ctx.damageType} resistance)`, before, after: ctx.amount });
  }
}

/** Fight join: the boon's two hooks, deterministic ids like the reaction brokers. */
export function registerNightSpirit(engine: StateEngine, charId: string): void {
  engine.register(new MergeWithShadowsHook({ id: `night-spirit:merge:${charId}`, ownerId: charId, source: NIGHT_SPIRIT }));
  engine.register(new ShadowyFormHook({ id: `night-spirit:form:${charId}`, ownerId: charId, source: NIGHT_SPIRIT }));
}
