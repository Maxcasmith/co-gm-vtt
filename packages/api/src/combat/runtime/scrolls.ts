// Reading a Spell Scroll (2024 DMG): the spell it names is cast through the ordinary cast path, paid by the scroll instead of
// a slot, with no Material components and the scroll's own save DC and attack bonus (SCROLL_TIERS). A spell above any slot
// the reader has needs an Arcana check (DC 10 + level); failing it crumbles the scroll. Rules: shared rules/spellScrolls.ts.
import type { Character, Spell } from 'shared';
import { flattenInventory, scrollArcanaDc, scrollReadBlocker, scrollSpellName, scrollTier, useUpItem } from 'shared';
import { getCharacter, getHouseRules, updateCharacter } from '../../storage.ts';
import { playerSocketIds, io } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';
import { noteItemGone } from '../../dungeon/facts.ts';
import { rollSkillCheck } from './rolls.ts';
import { spendCharges } from './magicItems.ts';
import { endScrollCast, scrollCastFor, startScrollCast } from './scrollCasts.ts';

/** Removes one of the scroll from wherever it's carried and tells its reader's sheet. */
async function useUpScroll(cid: string, charId: string, itemId: string): Promise<void> {
  let name: string | undefined;
  const updated = await updateCharacter(cid, charId, c => {
    name = flattenInventory(c.inventory ?? []).find(i => i.id === itemId)?.name;
    return { ...c, inventory: useUpItem(c.inventory ?? [], itemId) };
  });
  const sid = playerSocketIds.get(charId);
  if (sid && updated) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
  if (updated && name) await noteItemGone(cid, updated.name, name);
}

/**
 * Casts `spell` off the reader's scroll `scrollId`: checks the scroll, the reader and the Arcana check, then runs the cast
 * (`run`) with the scroll standing in for the slot. Returns the refusal, or null once the cast was run. The scroll is used
 * up when the cast pays (spendScrollCast, from trySpendSpellCast), so a cast refused before then (range, no action) keeps it.
 */
export async function readScroll(cid: string, casterId: string, scrollId: string, spell: Spell, run: () => Promise<unknown>): Promise<string | null> {
  const char = await getCharacter(cid, casterId);
  if (!char) return 'No such character';
  const item = flattenInventory(char.inventory ?? []).find(i => i.id === scrollId);
  if (!item || scrollSpellName(item, findSpell)?.toLowerCase() !== spell.name.toLowerCase()) return `You don't have a scroll of ${spell.name}`;
  // A reaction spell is cast from its trigger's offer, never by hand; one waiting on the next hit is refused in the cast.
  if (spell.combat?.reactionTrigger) return `${spell.name} can't be read from a scroll`;
  const blocker = scrollReadBlocker(char, spell, (await getHouseRules(cid)).anyoneReadsScrolls);
  if (blocker) return blocker;
  const dc = scrollArcanaDc(char, spell);
  if (dc) {
    const check = await rollSkillCheck(cid, casterId, 'Arcana', dc);
    if (!check.succeeded) {
      await useUpScroll(cid, casterId, scrollId);
      return `The scroll of ${spell.name} crumbles — Arcana ${check.total} vs DC ${dc}.`;
    }
  }
  const tier = scrollTier(spell.level);
  startScrollCast(casterId, spell.name, { itemId: scrollId, dc: tier.dc, attack: tier.attack });
  try {
    await run();
  } finally {
    // ponytail: the scroll's DC and attack last only for the cast itself; a sustained spell's later turns (Witch Bolt's arc)
    // use the reader's own numbers. Keep the override for the concentration if that ever matters.
    endScrollCast(casterId, spell.name);
  }
  return null;
}

/** Pays for a cast with the scroll being read, if one is — true when it did (trySpendSpellCast's first branch). */
export async function spendScrollCast(cid: string, char: Pick<Character, 'id'>, spellName: string): Promise<boolean> {
  const cast = scrollCastFor(char.id, spellName);
  if (!cast) return false;
  if (!cast.paid) await (cast.cost === undefined ? useUpScroll(cid, char.id, cast.itemId) : spendCharges(cid, char.id, cast.itemId, cast.cost));
  cast.paid = true;
  return true;
}
