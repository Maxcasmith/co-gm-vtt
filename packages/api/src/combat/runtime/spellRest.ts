// A spell that gives a Short Rest (2024 Prayer of Healing: "gain the benefits of a Short Rest and also regain 2d8 Hit
// Points"), and spells a creature can't be affected by again until it finishes a Long Rest (Character.spellRestLocks,
// emptied by applyLongRest). The Short Rest is the real one an offline party member takes (restWithoutChoices: the rest
// hooks, Hit Dice spent for them, Arcane Recovery and the like), then the spell's own heal.
import type { Spell } from 'shared';
import { resolveSpellDamageDice } from 'shared';
import { getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { campaignRoom, io } from '@/state.ts';
import { calcMaxHp, rollDice } from '@/combat/dice.ts';
import { restWithoutChoices } from '@/socketHandlers/rest.ts';

/** The targets this spell can still affect: a hero who has it locked until a Long Rest is left out. */
async function eligible(cid: string, spell: Spell, targetIds: string[]): Promise<string[]> {
  if (!spell.combat?.oncePerLongRest) return targetIds;
  const out: string[] = [];
  for (const id of targetIds) if (!(await getCharacter(cid, id))?.spellRestLocks?.includes(spell.name)) out.push(id);
  return out;
}

/** Why the cast is refused before anything is spent: a fight for a `notInCombat` spell, or no target it can still affect. */
export async function spellRestBlocker(cid: string, spell: Spell, targetIds: string[], inFight: boolean): Promise<string | undefined> {
  if (inFight && spell.combat?.notInCombat) return `${spell.name} takes ${spell.castingTime.toLowerCase()} — cast it out of a fight.`;
  if (spell.combat?.oncePerLongRest && targetIds.length && !(await eligible(cid, spell, targetIds)).length) return `${spell.name} can't affect them again until they finish a Long Rest.`;
  return undefined;
}

/** A `grantsShortRest` spell on its targets (as many as it allows — the caller slices): the Short Rest, then the heal, then the lock. */
export async function resolveSpellRest(cid: string, spell: Spell, casterLevel: number, slotLevel: number, targetIds: string[]): Promise<void> {
  const c = spell.combat;
  if (!c?.grantsShortRest) return;
  const heal = c.onHit?.find(e => e.type === 'heal');
  const party = await listCharacters(cid);
  for (const id of await eligible(cid, spell, targetIds)) {
    const char = party.find(p => p.id === id);
    if (!char) continue; // shortcut: heroes only — a creature has no rest to take; upgrade if allies should be prayed for
    await restWithoutChoices(cid, char, 'short', true, party);
    const dice = heal && (resolveSpellDamageDice(heal.scaling, casterLevel, slotLevel) ?? heal.scaling?.base);
    const amount = dice ? rollDice(dice) : 0;
    const updated = await updateCharacter(cid, id, f => ({
      ...f,
      currentHp: Math.min(calcMaxHp(f), (f.currentHp ?? calcMaxHp(f)) + amount),
      ...(c.oncePerLongRest ? { spellRestLocks: [...(f.spellRestLocks ?? []), spell.name] } : {}),
    }));
    if (updated) io.to(campaignRoom(cid)).emit('combat:player:heal', { characterId: id, characterName: char.name, healAmount: amount, currentHp: updated.currentHp ?? 0, maxHp: calcMaxHp(updated), sourceName: spell.name });
  }
}
