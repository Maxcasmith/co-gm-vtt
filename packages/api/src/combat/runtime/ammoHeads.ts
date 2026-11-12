import type { AmmoHeadKey, EffectSpec, HookSpec } from 'shared';
import { AMMO_GROUND_ROUNDS, AMMO_HEAD_DC, AMMO_HEADS } from 'shared';
import { randomUUID } from 'crypto';
import { fightOf, getStateEngine, positionsOf } from '../../state.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { rollApplicableDamage } from '../dice.ts';
import { registerSpellHooks } from '../stateEngine/registerSpellHooks.ts';
import { applyDamageToCreature, applyDamageToPlayer } from './damage.ts';
import { applyCondition } from './statusEffects.ts';
import { igniteObjectsIn } from './objects.ts';
import { isWet } from './wet.ts';
import { nearbyParticipantIds, pickChainTarget, placeHazardCells, pushFrom, resolveSaveDamage } from '../../socketHandlers/combatHelpers.ts';

/**
 * A special ammunition head where it lands (shared types/ammoHeads.ts), called once per shot from resolvePlayerAttack:
 * the burst and its ground hit or miss, then on a hit the extra damage and the rider on the creature hit. Returns the
 * extra damage dealt to that creature, for the attack's own log line.
 */
export async function resolveAmmoHead(cid: string, a: {
  attackerId: string; attackerName: string; targetId: string; head: AmmoHeadKey; sourceName: string; hit: boolean; isCrit: boolean;
}): Promise<{ total: number; damageType: string } | undefined> {
  const h = AMMO_HEADS[a.head];
  const fight = fightOf(cid, a.targetId);
  const target = fight?.findParticipant(a.targetId);
  if (!fight || !target) return undefined;
  const at = positionsOf(cid, a.attackerName)[tokenKey(target)];
  const centre = at ? { gx: at.gx + 0.5, gy: at.gy + 0.5 } : undefined;
  const dc = AMMO_HEAD_DC;

  const b = h.burst;
  if (b) {
    const caught = nearbyParticipantIds(cid, a.targetId, b.radiusFt);
    if (b.wets) for (const id of caught) await applyCondition(cid, id, 'Wet', a.attackerId);
    if (b.save && b.dice && b.damageType) {
      const effects: EffectSpec[] = [{ type: 'damage', damageType: b.damageType, scaling: { mode: 'spell-slot', base: b.dice, tiers: [] } }];
      const outcomes = await resolveSaveDamage(cid, a.attackerId, a.attackerName, a.sourceName, caught, effects, b.save, false, dc, 1, 0);
      if (b.pushFt) {
        for (const o of outcomes.filter(o => !o.saved && !o.targetDead)) {
          // The creature aimed at stands at the centre: it goes straight back from the shooter; the rest away from it.
          if (o.targetId === a.targetId) { const from = positionsOf(cid, a.attackerName)[a.attackerName]; if (from) pushFrom(cid, a.attackerName, from, o.targetId, b.pushFt); }
          else if (at) pushFrom(cid, a.attackerName, at, o.targetId, b.pushFt);
        }
      }
      // Lightning arcs on: to every Wet creature near the one aimed at, else to the nearest one.
      if (h.arcFt) {
        const near = nearbyParticipantIds(cid, a.targetId, h.arcFt).filter(id => id !== a.targetId && !caught.includes(id));
        const wet = [];
        for (const id of near) if (await isWet(cid, id)) wet.push(id);
        const next = wet.length ? wet : [pickChainTarget(cid, a.targetId, new Set([a.targetId, ...caught]), h.arcFt)].filter((id): id is string => !!id);
        if (next.length) await resolveSaveDamage(cid, a.attackerId, a.attackerName, a.sourceName, next, effects, b.save, false, dc, 1, 0);
      }
    }
    if (centre && b.obscures) {
      placeHazardCells(cid, centre, { shape: 'sphere', size: b.radiusFt, origin: 'point' }, { obscures: true, durationRounds: AMMO_GROUND_ROUNDS }, fight,
        { casterId: a.attackerId, name: a.sourceName }, { style: 'smudge', color: '#d6d6d6' });
    }
    if (centre && h.ground) {
      const area = { shape: 'sphere' as const, size: b.radiusFt, origin: 'point' as const };
      const owner = { casterId: a.attackerId, name: a.sourceName };
      if (h.ground === 'fire') {
        placeHazardCells(cid, centre, area, { durationRounds: AMMO_GROUND_ROUNDS, saveEffect: { id: randomUUID(), ability: 'dex', dc, dice: '1d4', damageType: 'Fire', oncePerTurn: true } }, fight, owner,
          { style: 'smudge', color: 'rgba(255,110,20,0.6)', emission: 10 });
        if (at) await igniteObjectsIn(cid, fight, at, b.radiusFt * 2 + 5);
      } else {
        placeHazardCells(cid, centre, area, { multiplier: 2, durationRounds: AMMO_GROUND_ROUNDS, saveEffect: { id: randomUUID(), ability: 'dex', dc, condition: 'Prone', oncePerTurn: true } }, fight, owner,
          { style: 'smudge', color: 'rgba(170,220,255,0.55)' });
      }
    }
  }

  if (!a.hit || target.isDead()) return undefined;
  let extra: { total: number; damageType: string } | undefined;
  if (h.onHit) {
    const effects: EffectSpec[] = [{ type: 'damage', damageType: h.onHit.damageType, scaling: { mode: 'spell-slot', base: h.onHit.dice, tiers: [] } }];
    const type = target.isPlayer ? 'Humanoid' : (target.creature?.creatureType ?? 'Humanoid');
    // A Critical Hit rolls the head's dice twice, like any extra damage dice on the hit.
    const rolled = (rollApplicableDamage(effects, type, 1, 0)?.total ?? 0) + (a.isCrit ? rollApplicableDamage(effects, type, 1, 0)?.total ?? 0 : 0);
    const engine = getStateEngine(cid);
    const ctx = await engine.trigger('beforeDamage', { sourceId: a.attackerId, targetId: a.targetId, targetName: target.name, amount: rolled, damageType: h.onHit.damageType, sourceName: a.sourceName });
    const amount = Math.max(0, ctx.amount);
    if (target.isPlayer) await applyDamageToPlayer(cid, target, amount, { sourceId: a.attackerId, damageType: h.onHit.damageType });
    else await applyDamageToCreature(cid, a.targetId, amount, { sourceId: a.attackerId, damageType: h.onHit.damageType });
    await engine.trigger('afterDamage', ctx);
    extra = { total: amount, damageType: h.onHit.damageType };
  }
  if (h.rider && !target.isDead()) {
    await registerSpellHooks(getStateEngine(cid), [RIDERS[h.rider]], a.sourceName, {
      ownerId: a.targetId, casterId: a.attackerId, casterLevel: 1, slotLevel: 0, currentRound: fight.currentRound?.number ?? 1, dc,
      targetCreatureType: target.isPlayer ? 'Humanoid' : (target.creature?.creatureType ?? 'Humanoid'),
    });
  }
  return extra;
}

const UNTIL_END_OF_NEXT_TURN = { until: 'endOfOwnerNextTurn' } as const;
/** Each rider as the hook a spell already uses for it: Arms of Hadar's lock, an acModifier, Chill Touch's block, Faerie Fire's outline. */
const RIDERS: Record<NonNullable<(typeof AMMO_HEADS)[AmmoHeadKey]['rider']>, HookSpec> = {
  noReactions: { type: 'reactionLock', duration: UNTIL_END_OF_NEXT_TURN },
  acMinus1: { type: 'acModifier', value: -1, duration: UNTIL_END_OF_NEXT_TURN },
  noHealing: { type: 'healingBlock', duration: UNTIL_END_OF_NEXT_TURN },
  revealed: { type: 'grantAdvantage', outlines: true, duration: UNTIL_END_OF_NEXT_TURN },
};
