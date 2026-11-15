import type { AuraDef, Character, Condition, CoverDegree, DamageContext, RollModifier } from 'shared';
import { aurasOf } from 'shared';
import { fightOf, getStateEngine, engineSetups } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { restrictionsOf } from '@/combat/conditions/restrictions.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';

/**
 * Every aura (shared rules/auras.ts AURA_DEFS) covering `targetId`: each hero in the fight whose sheet radiates one, not
 * Incapacitated, within its radius (their cells, height included), and on the side it reaches. Out of a fight there are no
 * positions: only `targetId`'s own auras, if they include their holder.
 */
export async function aurasOn(cid: string, targetId: string): Promise<{ def: AuraDef; holder: Character }[]> {
  const fight = fightOf(cid, targetId);
  const target = fight?.findParticipant(targetId);
  const holders = fight && target ? fight.teams.flatMap(t => t.participants).filter(p => p.isPlayer && !p.isDown()) : [{ id: targetId, teamId: '' }];
  const out: { def: AuraDef; holder: Character }[] = [];
  for (const p of holders) {
    const char = await getCharacter(cid, p.id);
    if (!char || restrictionsOf(char.conditions).noActions) continue;
    for (const def of aurasOf(char)) {
      if (def.whileSource && !getStateEngine(cid).hasHookFromSource(p.id, def.whileSource)) continue; // a temporary aura that's down
      const self = p.id === targetId;
      if (self ? !def.includesHolder : !reaches(def, p.teamId === target?.teamId) || !withinFt(cid, p.id, targetId, def.radiusFt(char))) continue;
      out.push({ def, holder: char });
    }
  }
  return out;
}

const reaches = (def: AuraDef, sameSide: boolean): boolean => def.affects === 'all' || (def.affects === 'allies') === sameSide;

/** The save-bonus auras on `rollerId`, one line per aura name (the best holder's), and a Half Cover aura's +2 on a Dexterity
 * save — what every save path adds (rollSave's extraModifiers). */
export async function auraSaveLines(cid: string, rollerId: string, ability?: string): Promise<RollModifier[]> {
  const best = new Map<string, number>();
  for (const { def, holder } of await aurasOn(cid, rollerId)) {
    if (def.effect.kind === 'saveBonus') best.set(def.name, Math.max(best.get(def.name) ?? -Infinity, def.effect.value(holder)));
    if (def.effect.kind === 'halfCover' && ability === 'dex') best.set(def.name, 2);
  }
  return [...best].filter(([, v]) => v !== 0).map(([label, value]) => ({ label, value }));
}

/** An aura on `targetId` makes it immune to `condition` (Aura of Devotion's Charmed, Aura of Courage's Frightened). */
export async function auraImmuneTo(cid: string, targetId: string, condition: Condition): Promise<boolean> {
  return (await aurasOn(cid, targetId)).some(({ def }) => def.effect.kind === 'conditionImmunity' && def.effect.conditions.includes(condition));
}

/** At least Half Cover from an aura (Nature's Sanctuary) — what an attack against `targetId` adds to its AC. */
export async function auraCover(cid: string, targetId: string, cover: CoverDegree): Promise<CoverDegree> {
  if (cover !== 'none') return cover;
  return (await aurasOn(cid, targetId)).some(({ def }) => def.effect.kind === 'halfCover') ? 'half' : cover;
}

/**
 * An aura's Resistance (Nature's Sanctuary's ward): halves damage of its type, after the target's own resistances — and not
 * again if one of them already did (resistances don't stack). One hook for every campaign.
 */
class AuraResistanceHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: -1, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.amount > 0 && !!ctx.damageType;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const type = ctx.damageType!.toLowerCase(); // matches() checked it
    if (ctx.resistances?.some(r => r.label.toLowerCase().includes(`${type} resistance`))) return;
    const ward = (await aurasOn(engine.campaignId, ctx.targetId)).find(({ def, holder }) => def.effect.kind === 'resistance' && def.effect.types(holder).some(t => t.toLowerCase() === type));
    if (!ward) return;
    const before = ctx.amount;
    ctx.amount = Math.floor(ctx.amount / 2);
    (ctx.resistances ??= []).push({ label: `${ward.def.name} (${ctx.damageType} resistance)`, before, after: ctx.amount });
  }
}

engineSetups.push(engine => engine.register(new AuraResistanceHook({ id: 'aura-resistance', ownerId: 'system', source: 'Auras' })));
