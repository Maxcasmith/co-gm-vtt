// A conjured weapon that lasts only as long as its spell's concentration (Flame Blade): gone, and out of the hand, when the
// concentration ends (breakConcentration calls dropConjuredWeapons). Produce Flame's and Magic Stone's aren't concentration
// spells and keep their own endings.
import { IMBUED_PREFIX, type Weapon } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { dungeonOf, io, playerSocketIds } from '@/state.ts';
import { recomputeLightSources } from '@/combat/runtime/environment.ts';

export async function dropConjuredWeapons(cid: string, casterId: string, spellName: string): Promise<void> {
  const tag = `${IMBUED_PREFIX}${spellName}`;
  const char = await getCharacter(cid, casterId);
  const gone = (char?.inventory ?? []).filter(i => i.type === 'weapon' && (i as Weapon).properties?.includes(tag));
  if (!char || !gone.length) return;
  const ids = new Set(gone.map(i => i.id));
  await updateCharacter(cid, casterId, c => {
    const equipment = { ...c.equipment };
    if (ids.has(equipment.mainHand ?? '')) delete equipment.mainHand;
    if (ids.has(equipment.offHand ?? '')) delete equipment.offHand;
    return { ...c, inventory: (c.inventory ?? []).filter(i => !ids.has(i.id)), equipment };
  });
  const sid = playerSocketIds.get(casterId);
  if (sid) for (const id of ids) io.to(sid).emit('character:inventory:remove', { itemId: id, quantity: 0 });
  await recomputeLightSources(cid, dungeonOf(cid, char.name));
}
