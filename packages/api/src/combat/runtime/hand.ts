// Bigby's Hand (2024 PHB, 5th-level Evocation): Spiritual Weapon's striking rolling hazard (`strike.hand`), acting on a foe within
// 5 ft when it appears and after each Bonus Action move — Clenched Fist is the strike itself (the spell's damage, no modifier);
// Forceful Hand pushes (a Str save, or 5 ft + 5 × the caster's modifier away from the hand, which follows); Grasping Hand grapples
// (a Dex save, or Grappled at the caster's DC — held by the hand, not the caster: `grappledBy` is HAND_GRAPPLER, kept by
// endBrokenGrapples and let go when the spell ends). Interposing Hand does nothing the engine reads (its Half Cover is narrated).
import type { DungeonEntity, Spell } from 'shared';
import { spellcastingAbilityFor, statMod } from 'shared';
import { fightOf, positionsOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import type { Participant } from '@/domain/encounter.ts';

/** The grappler id a hand's hold carries. */
export const handGrappler = (casterId: string, spellName: string) => `hand:${casterId}:${spellName}`;

/** The nearest living foe within 5 ft of the hand. */
export function foeBeside(cid: string, casterId: string, entity: DungeonEntity): Participant | undefined {
  const fight = fightOf(cid, casterId);
  const me = fight?.findParticipant(casterId);
  if (!fight || !me) return undefined;
  return fight.hostilesOf(me).filter(p => !p.isDown() && !p.isDead()).find(p => {
    const at = positionsOf(cid, tokenKey(p))[tokenKey(p)];
    return !!at && Math.max(Math.abs(at.gx - entity.x), Math.abs(at.gy - entity.y)) <= 1;
  });
}

/** The push or grapple of a Forceful or Grasping Hand. True when it was one of those (the strike itself is the caller's). */
export async function handActs(cid: string, casterId: string, spell: Spell, entity: DungeonEntity): Promise<boolean> {
  const s = entity.rolling?.strike;
  if (!s?.hand || s.hand === 'fist') return false;
  if (s.hand === 'interpose') return true;
  const target = foeBeside(cid, casterId, entity);
  const say = (text: string) => postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
  if (!target) { await say(`${spell.name}: no foe within 5 ft of it.`); return true; }
  const ability = s.hand === 'push' ? 'str' : 'dex';
  const dc = s.dc ?? 10;
  const { saved, breakdown } = await rollSavingThrow(cid, target.id, ability, dc, s.hand === 'grasp' ? ['Grappled'] : [], [], true);
  emitCombatRoll(cid, target.id, { actorName: target.name, label: `${ability.toUpperCase()} save vs ${spell.name}`, dc, success: saved, breakdown });
  if (saved) { await say(`${target.name} slips the ${spell.name}.`); return true; }
  if (s.hand === 'grasp') {
    const { grapple } = await import('@/combat/runtime/grapple.ts');
    await grapple(cid, target.id, handGrappler(casterId, spell.name), dc);
    await say(`${spell.name} seizes ${target.name}.`);
    return true;
  }
  const char = await getCharacter(cid, casterId);
  const ft = 5 + 5 * (char ? statMod(char.stats[spellcastingAbilityFor(char, spell.name)]) : 0);
  const { pushAway } = await import('@/combat/runtime/hazards.ts');
  const to = await pushAway(cid, target, { gx: entity.x, gy: entity.y }, ft);
  if (to) { // the hand stays beside it, on the side it pushed from
    entity.x = to.gx - Math.sign(to.gx - entity.x); entity.y = to.gy - Math.sign(to.gy - entity.y);
  }
  await say(`${spell.name} shoves ${target.name} ${ft} ft.`);
  return true;
}

/** The spell ended: whatever its hand held goes free. */
export async function releaseHandGrapples(cid: string, casterId: string, spellName: string): Promise<void> {
  const fight = fightOf(cid, casterId);
  if (!fight) return;
  const id = handGrappler(casterId, spellName);
  const { releaseGrapple } = await import('@/combat/runtime/grapple.ts');
  for (const p of fight.turnOrder) if (p.creature?.conditions.some(c => c.name === 'Grappled' && c.grappledBy === id)) await releaseGrapple(cid, p.id);
}
