// A spell the DM plays out (meta `dmRuling`), with the numbers the engine knows filled in so the narrator never has to
// guess them: {caster}, {spell}, {answer} (the cast's `question`, from `asks`), {dc} (the caster's spell save DC) and
// {hours} (hoursBase + hoursPerSlot per slot level above the spell's). Told in the caster's chat, where the DM reads it.
import type { Spell } from 'shared';
import { postChat } from '@/partyGroups.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';

/** The ruling's text for this cast. */
export function dmRulingText(spell: Spell, v: { caster: string; answer: string; dc: number; slotLevel: number }): string {
  const r = spell.combat?.dmRuling;
  if (!r) return '';
  const hours = (r.hoursBase ?? 0) + (r.hoursPerSlot ?? 0) * Math.max(0, v.slotLevel - spell.level);
  return r.text.replaceAll('{caster}', v.caster).replaceAll('{spell}', spell.name).replaceAll('{answer}', v.answer.trim())
    .replaceAll('{dc}', String(v.dc)).replaceAll('{hours}', String(hours));
}

export async function tellDmRuling(cid: string, casterId: string, casterName: string, spell: Spell, answer: string, dc: number, slotLevel: number): Promise<void> {
  const chance = spell.combat?.dmRuling?.noAnswerChance;
  if (chance) { // Divination: each casting after the first before a Long Rest risks no answer (Character.spellCastsSinceLongRest)
    const before = (await getCharacter(cid, casterId))?.spellCastsSinceLongRest?.[spell.name] ?? 0;
    await updateCharacter(cid, casterId, c => ({ ...c, spellCastsSinceLongRest: { ...c.spellCastsSinceLongRest, [spell.name]: before + 1 } }));
    if (before > 0 && Math.random() < chance * before) {
      await postChat(cid, { text: `${casterName} casts ${spell.name} — no answer comes.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
      return;
    }
  }
  await postChat(cid, { text: dmRulingText(spell, { caster: casterName, answer, dc, slotLevel }), senderName: 'System', timestamp: Date.now() }, [casterId]);
}
