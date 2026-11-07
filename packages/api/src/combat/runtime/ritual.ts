import type { Character, Spell } from 'shared';
import { canCastRituals, hasClassLevel, ritualTimeSecs, spellComponentBlocker, castingBlocker } from 'shared';
import { advanceClock } from '../../effects.ts';
import { burnSpellMaterial } from './resources.ts';
import { postChat } from '../../partyGroups.ts';

/**
 * Casts a spell as a Ritual: no slot, the spell's own casting time plus 10 minutes of world time. Components still count (a costed or
 * consumed material is still burned). Returns why it can't be done, or null when it went ahead and the time has passed. Only out of a fight:
 * the caller refuses it in one, where the same spell is cast normally with a slot.
 */
export async function tryRitualCast(cid: string, charId: string, char: Character, spell: Spell): Promise<string | null> {
  if (!spell.isRitual) return `${spell.name} isn't a ritual`;
  if (!canCastRituals(char)) return 'Only a Bard, Cleric, Druid or Wizard can cast a spell as a ritual';
  // Prepared, or (Wizard Ritual Adept) anywhere in the spellbook.
  if (!char.spells?.includes(spell.name) && !(hasClassLevel(char, 'Wizard') && char.spellbook?.includes(spell.name))) return `${spell.name} isn't prepared`;
  const blocker = castingBlocker(char) ?? (spell.level === 1 ? spellComponentBlocker(char, spell) : null);
  if (blocker) return blocker;
  await burnSpellMaterial(cid, charId, char, spell.name);
  await advanceClock(cid, ritualTimeSecs(spell));
  void postChat(cid, { text: `${char.name} casts ${spell.name} as a ritual: ${Math.round(ritualTimeSecs(spell) / 60)} minutes pass and no spell slot is spent.`, senderName: 'System', timestamp: Date.now() }, [charId]);
  return null;
}
