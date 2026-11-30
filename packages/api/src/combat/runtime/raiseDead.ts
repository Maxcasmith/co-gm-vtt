// Raise Dead and Reincarnate (meta `raisesDead`): a dead hero (not permadead) back at 1 HP, out of a fight (an hour's casting),
// if it died no more than `withinDays` ago (Character.death.diedAtSecs). Raise Dead leaves `d20Penalty` on every D20 Test
// (Character.revivalPenalty — dice.ts exhaustionLine), 1 off each Long Rest (restHooks.ts); Reincarnate rolls the new body's
// species on the 2024 table and tells the DM.
import type { Spell } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { reviveCharacter } from '@/combat/runtime/deathSaves.ts';

const SPECIES = ['Aasimar', 'Dragonborn', 'Dwarf', 'Elf', 'Gnome', 'Goliath', 'Halfling', 'Human', 'Orc', 'Tiefling'];

export async function raiseDeadBlocker(cid: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  const meta = spell.combat?.raisesDead;
  if (!meta) return undefined;
  const target = await getCharacter(cid, targetIds[0] ?? '');
  if (!target) return `${spell.name} needs a fallen companion.`;
  if (target.deathState !== 'dead') return `${target.name} ${target.deathState ? 'is beyond saving.' : 'is not dead.'}`;
  const died = target.death?.diedAtSecs;
  if (died !== undefined && await getWorldTimeSecs(cid) - died > meta.withinDays * 86400) return `${target.name} died more than ${meta.withinDays} days ago — ${spell.name} can't reach them.`;
  return undefined;
}

export async function raiseDead(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[]): Promise<void> {
  const meta = spell.combat?.raisesDead;
  const targetId = targetIds[0];
  if (!meta || !targetId) return;
  await reviveCharacter(cid, casterId, targetId, spell.name);
  if (meta.d20Penalty) await updateCharacter(cid, targetId, c => ({ ...c, revivalPenalty: meta.d20Penalty }));
  if (meta.fullHp) await updateCharacter(cid, targetId, c => ({ ...c, currentHp: c.maxHp ?? c.currentHp ?? 1 })); // Resurrection: every Hit Point
  if (!meta.newBody) return;
  const species = SPECIES[rollDice('1d10') - 1] ?? 'Human';
  const name = (await getCharacter(cid, targetId))?.name ?? 'They';
  void postChat(cid, { text: `${casterName}'s ${spell.name}: ${name} wakes in a new body — ${species}. (DM: it loses its old species' traits and gains the ${species}'s, making that species' choices; it keeps its memories and its other capabilities. The DM may pick another playable species instead.)`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** A Long Rest: the toll of coming back eases by one. */
export async function easeRevival(cid: string, charId: string): Promise<void> {
  if (!(await getCharacter(cid, charId))?.revivalPenalty) return;
  await updateCharacter(cid, charId, c => ({ ...c, revivalPenalty: Math.max(0, (c.revivalPenalty ?? 0) - 1) }));
}
