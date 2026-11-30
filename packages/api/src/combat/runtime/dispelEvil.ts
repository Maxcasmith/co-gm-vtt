// Dispel Evil and Good's special functions (2024 PHB, 5th-level Abjuration; meta `dispelsEvil` on its modes): each is a Magic
// action while the spell is held, at no slot (`sustainedActions`), and ends it. Break Enchantment frees a creature touched of
// Charmed and Frightened; Dismissal sends a creature of the spell's types within 5 ft home on a failed Charisma save — out of
// the fight alive, as a creature that fled (parley.ts applyParley), so it counts toward victory and its XP.
import type { Spell } from 'shared';
import { fightOf } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { cellOfId } from '@/combat/runtime/proximity.ts';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { breakConcentration, isConcentratingOn } from '@/combat/runtime/concentration.ts';
import { clearCondition } from '@/combat/runtime/statusEffects.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyParley } from '@/combat/parley.ts';

/** Refused before anything is spent: not held, or a Dismissal at a creature of another type or out of reach. */
export async function dispelEvilBlocker(cid: string, casterId: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  const meta = spell.combat?.dispelsEvil;
  if (!meta) return undefined;
  if (!(await isConcentratingOn(cid, casterId, spell.name))) return `${spell.name}'s ${meta.mode === 'dismiss' ? 'Dismissal' : 'Break Enchantment'} needs the spell already up.`;
  if (meta.mode !== 'dismiss') return undefined;
  const target = fightOf(cid, casterId)?.findParticipant(targetIds[0] ?? '');
  if (!target) return 'Dismissal needs a creature to send away.';
  if (!meta.types.includes(spellTypeOf(cid, target))) return `${target.name} isn't a ${meta.types.join(', ')} — Dismissal can't send it away.`;
  const a = cellOfId(cid, casterId), b = cellOfId(cid, target.id);
  if (a && b && Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) > 1) return `${target.name} is out of reach — Dismissal needs it within 5 ft.`;
  return undefined;
}

/** The function used: its effect, then the spell ends. */
export async function resolveDispelEvil(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[], dc: number): Promise<void> {
  const meta = spell.combat?.dispelsEvil;
  const fight = fightOf(cid, casterId);
  const target = fight?.findParticipant(targetIds[0] ?? '');
  await breakConcentration(cid, casterId);
  if (!meta || !target) return;
  const say = (text: string) => void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
  if (meta.mode === 'break') {
    for (const name of ['Charmed', 'Frightened'] as const) await clearCondition(cid, target.id, name);
    say(`${casterName} touches ${target.name}: the enchantment on them breaks.`);
    return;
  }
  const { saved, breakdown } = await rollSavingThrow(cid, target.id, 'cha', dc, [], [], true);
  emitCombatRoll(cid, target.id, { actorName: target.name, label: `CHA save vs ${spell.name}`, dc, success: saved, breakdown });
  if (saved) { say(`${target.name} resists ${casterName}'s Dismissal.`); return; }
  say(`${casterName} dismisses ${target.name} — it is sent back to its home plane.`);
  applyParley(cid, fight!, { id: target.teamId, name: target.name }, 'flee', [target]);
}
