// Magic items built from parts, in play (shared types/magicItems.ts, rules/magicItemSpells.ts): charges and their
// recharge, and casting a power or a spell off an item — the scroll path (scrolls.ts) with a charge paying instead of
// the scroll, at the item's own DC. Triggers that reach past their wearer cast the same way, for free.
import { randomUUID } from 'node:crypto';
import type { Character, Item, ItemDesign, ItemEffect, Spell } from 'shared';
import { effectSpell, flattenInventory, itemDc, itemIdle, meetsRequirement, powerSpell } from 'shared';
import { getCharacter, updateCharacter } from '../../storage.ts';
import { fightOf, io, playerSocketIds, positionsOf } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';
import { rollDice } from '../dice.ts';
import { getWorldTimeSecs } from './environment.ts';
import { endScrollCast, startScrollCast } from './scrollCasts.ts';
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

/** Every charged item a character carries, brought up to date (at use, and on a rest). */
export async function rechargeAll(cid: string, charId: string, rest?: 'short' | 'long'): Promise<void> {
  const day = Math.floor(await getWorldTimeSecs(cid) / DAY);
  const walk = (items: Item[]): Item[] => items.map(i => i.design?.charges ? recharged(i, day, rest) : 'contents' in i && Array.isArray(i.contents) ? { ...i, contents: walk(i.contents as Item[]) } as Item : i);
  await updateCharacter(cid, charId, c => ({ ...c, inventory: walk(c.inventory ?? []) }));
}

/** Takes `cost` charges off the item and tells its holder's sheet. */
export async function spendCharges(cid: string, charId: string, itemId: string, cost: number): Promise<void> {
  if (cost <= 0) return;
  const updated = await updateCharacter(cid, charId, c => ({ ...c, inventory: (c.inventory ?? []).map(i => (i.id === itemId ? { ...i, charges: Math.max(0, chargesOf(i) - cost) } : i)) }));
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

/** Why `char` can't use this part of this item now, or null: carried and working, its requirements met, the charges there. */
export function useBlocker(char: Character, item: Item | undefined, part: number): string | null {
  if (!item?.design) return 'You are not carrying it.';
  const idle = itemIdle(char, item);
  if (idle) return `${item.name}: ${idle.toLowerCase()}.`;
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
  const item = flattenInventory(char.inventory ?? []).find(i => i.id === itemId);
  const blocked = useBlocker(char, item, part);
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
  const spell = effectSpell(item.name, `${item.name} ${randomUUID().slice(0, 4)}`, effect);
  const at = positionsOf(cid, char.name)[char.name];
  const everyone = [...fight.players, ...fight.enemies].filter(p => p.id !== ownerId && !p.isDead()).map(p => p.id);
  const dc = itemDc(item.design);
  startScrollCast(ownerId, spell.name, { itemId: item.id, dc, attack: dc - 8, cost: 0, paid: true });
  try {
    await resolvePlayerSpellCast(cid, { casterId: ownerId, casterName: char.name, spell, slotLevel: 1, targetIds: targetIds.length ? targetIds : everyone, ...(at ? { originGx: at.gx, originGy: at.gy } : {}) });
  } finally { endScrollCast(ownerId, spell.name); }
}

