// Magic items built from parts, in play (shared types/magicItems.ts, rules/magicItemSpells.ts): charges and their
// recharge, and casting a power or a spell off an item — the scroll path (scrolls.ts) with a charge paying instead of
// the scroll, at the item's own DC. Triggers that reach past their wearer cast the same way, for free.
import { randomUUID } from 'node:crypto';
import type { Character, Item, ItemDesign, ItemEffect, Spell } from 'shared';
import { effectSpell, flattenInventory, hasFeature, isRuneHolder, itemDc, itemIdle, meetsRequirement, powerSpell, workingDesigns } from 'shared';
import { getCharacter, updateCharacter } from '../../storage.ts';
import { fightOf, io, playerSocketIds, positionsOf } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';
import { rollDice } from '../dice.ts';
import { getWorldTimeSecs } from './environment.ts';
import { endScrollCast, startScrollCast } from './scrollCasts.ts';
import { postChat } from '@/partyGroups.ts';
import { resolvePlayerSpellCast } from '../../socketHandlers/combatSpellCast.ts';

const DAY = 86400;
const full = (i: Item) => i.design?.charges?.max ?? 0;
export const chargesOf = (i: Item) => Math.min(full(i), i.charges ?? full(i));

/** The item with its charges back for every dawn since it last had them (rolling its dice each dawn), or for a rest. */
export function recharged(i: Item, day: number, rest?: 'short' | 'long'): Item {
  const c = i.design?.charges;
  if (!c) return i;
  let charges = chargesOf(i);
  if (c.recharge === 'dawn') for (let d = i.chargedDay ?? day; d < day && charges < c.max; d++) charges = Math.min(c.max, charges + (c.dice ? rollDice(c.dice) : c.max));
  if (rest && (c.recharge === 'short' || rest === 'long' && c.recharge === 'long')) charges = c.max;
  return { ...i, charges, chargedDay: day };
}

/** `items` with `fix` applied to every item that's carried — in a container, or a rune set in a weapon or armour, too. */
function mapCarried(items: Item[], fix: (i: Item) => Item): Item[] {
  return items.map(i => {
    const own = fix(i);
    if ('contents' in own && Array.isArray(own.contents)) return { ...own, contents: mapCarried(own.contents as Item[], fix) } as Item;
    if (isRuneHolder(own) && own.runes?.some(r => typeof r !== 'string')) return { ...own, runes: own.runes.map(r => (typeof r === 'string' ? r : fix(r))) };
    return own;
  });
}

/** A magic item a character has, by id: carried loose or packed, or a rune set in a weapon or armour (with that holder and slot). */
export function findMagicItem(char: Pick<Character, 'inventory'>, id: string): { item: Item; holder?: Item; slot?: number } | undefined {
  const inv = char.inventory ?? [];
  const loose = flattenInventory(inv).find(i => i.id === id);
  if (loose) return { item: loose };
  for (const holder of inv) {
    const slot = isRuneHolder(holder) ? (holder.runes ?? []).findIndex(r => typeof r !== 'string' && r.id === id) : -1;
    if (slot >= 0) return { item: (holder as { runes: Item[] }).runes[slot]!, holder, slot }; // found just above
  }
  return undefined;
}

/** Every charged item a character carries, set runes included, brought up to date (at use, and on a rest). */
export async function rechargeAll(cid: string, charId: string, rest?: 'short' | 'long'): Promise<void> {
  const day = Math.floor(await getWorldTimeSecs(cid) / DAY);
  await updateCharacter(cid, charId, c => ({ ...c, inventory: mapCarried(c.inventory ?? [], i => (i.design?.charges ? recharged(i, day, rest) : i)) }));
}

/** Takes `cost` charges off the item (a set rune's own too) and tells its holder's sheet. */
export async function spendCharges(cid: string, charId: string, itemId: string, cost: number): Promise<void> {
  if (cost <= 0) return;
  // Thief 13 Use Magic Device: a d6 each time an item's charges would go — on a 6, they don't.
  const user = await getCharacter(cid, charId);
  if (user && hasFeature(user, 'Use Magic Device') && rollDice('1d6') === 6) {
    void postChat(cid, { text: `${user.name}'s knack with magic items keeps the charges (Use Magic Device).`, senderName: 'System', timestamp: Date.now() }, [charId]);
    return;
  }
  const updated = await updateCharacter(cid, charId, c => ({ ...c, inventory: mapCarried(c.inventory ?? [], i => (i.id === itemId ? { ...i, charges: Math.max(0, chargesOf(i) - cost) } : i)) }));
  const sid = playerSocketIds.get(charId);
  if (sid && updated) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
}

/** The spell a power or spell part casts, and what it costs — rebuilt from the item's design. */
export function partCast(item: Item & { design: ItemDesign }, part: number): { spell: Spell; slotLevel: number; cost: number } | string {
  const p = item.design.parts[part];
  if (p?.kind === 'power') return { spell: powerSpell(item.name, p), slotLevel: 1, cost: p.cost };
  if (p?.kind === 'castSpell') {
    const spell = findSpell(p.spell);
    return spell ? { spell, slotLevel: Math.max(spell.level, p.level), cost: p.cost } : `${item.name} holds no spell called ${p.spell}`;
  }
  return 'That part has nothing to use';
}

/** Why `char` can't use this part of this item now, or null: carried and working (a rune: its weapon or armour equipped,
 * attuned if it asks), its requirements met, the charges there. */
export function useBlocker(char: Character, found: ReturnType<typeof findMagicItem>, part: number): string | null {
  const item = found?.item;
  if (!found || !item?.design) return 'You are not carrying it.';
  const holder = found.holder;
  if (holder) {
    const works = workingDesigns(char).some(w => w.item.id === holder.id && w.slot === found.slot);
    if (!works) return `${item.name}: ${Object.values(char.equipment ?? {}).includes(holder.id) ? `attune to ${holder.name} first` : `${holder.name} isn't equipped`}.`;
  } else {
    const idle = itemIdle(char, item);
    if (idle) return `${item.name}: ${idle.toLowerCase()}.`;
  }
  const unmet = item.design.parts.find(p => p.kind === 'requires' && !meetsRequirement(char, p));
  if (unmet?.kind === 'requires') return `${item.name} needs ${unmet.className ?? `proficiency with ${unmet.proficiency}`}.`;
  const cast = partCast(item as Item & { design: ItemDesign }, part);
  if (typeof cast === 'string') return cast;
  if (chargesOf(item) < cast.cost) return `${item.name} has ${chargesOf(item)} charge${chargesOf(item) === 1 ? '' : 's'} left.`;
  return null;
}

/** Casts part `part` of a carried item through the spell engine (`run` is the cast handler), paid by its charges. */
export async function castFromItem(cid: string, charId: string, itemId: string, part: number, run: (spell: Spell, slotLevel: number) => Promise<unknown>): Promise<string | null> {
  await rechargeAll(cid, charId);
  const char = await getCharacter(cid, charId);
  if (!char) return 'No such character';
  const found = findMagicItem(char, itemId);
  const blocked = useBlocker(char, found, part);
  const item = found?.item;
  if (blocked || !item?.design) return blocked;
  const cast = partCast(item as Item & { design: ItemDesign }, part) as Exclude<ReturnType<typeof partCast>, string>;
  const dc = itemDc(item.design);
  startScrollCast(charId, cast.spell.name, { itemId, dc, attack: dc - 8, cost: cast.cost });
  try { await run(cast.spell, cast.slotLevel); } finally { endScrollCast(charId, cast.spell.name); }
  return null;
}

/** A trigger's effect that reaches past its wearer (an area around them, a creature near): cast from where they stand, free. */
export async function castItemEffect(cid: string, ownerId: string, item: Item & { design: ItemDesign }, effect: ItemEffect, targetIds: string[]): Promise<void> {
  const char = await getCharacter(cid, ownerId);
  const fight = fightOf(cid, ownerId);
  if (!char || !fight) return;
  const made = effectSpell(item.name, `${item.name} ${randomUUID().slice(0, 4)}`, effect);
  // Free means no action too: a trigger fires on its own, a poison rides a hit the attack already paid for. The cast
  // handler skips the action economy only for a reaction.
  const spell = { ...made, combat: { ...made.combat!, actionCostOverride: 'reaction' as const } };
  const at = positionsOf(cid, char.name)[char.name];
  const everyone = [...fight.players, ...fight.enemies].filter(p => p.id !== ownerId && !p.isDead()).map(p => p.id);
  const dc = itemDc(item.design);
  startScrollCast(ownerId, spell.name, { itemId: item.id, dc, attack: dc - 8, cost: 0, paid: true });
  try {
    await resolvePlayerSpellCast(cid, { casterId: ownerId, casterName: char.name, spell, slotLevel: 1, targetIds: targetIds.length ? targetIds : everyone, ...(at ? { originGx: at.gx, originGy: at.gy } : {}) });
  } finally { endScrollCast(ownerId, spell.name); }
}

