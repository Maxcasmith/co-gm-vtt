// A flame on the object the caster holds (2024 Continual Flame, meta `lightsHeldObject`): the held item (main hand, else
// off hand) sheds light for good — its `lightEmissionRangeFt` becomes the spell's (bright + dim), which every carried-light
// reader already counts (characterLightRangeFt → Dungeon.lightSources). Nothing held: refused before anything is spent.
import type { Spell } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { dungeonOf, io, playerSocketIds } from '@/state.ts';
import { recomputeLightSources } from '@/combat/runtime/environment.ts';
import { postChat } from '@/partyGroups.ts';

const heldId = (c: { equipment?: { mainHand?: string | undefined; offHand?: string | undefined } }) => c.equipment?.mainHand ?? c.equipment?.offHand;

export async function heldLightBlocker(cid: string, casterId: string, spell: Spell): Promise<string | undefined> {
  if (!spell.combat?.lightsHeldObject) return undefined;
  const char = await getCharacter(cid, casterId);
  return char && heldId(char) ? undefined : `${spell.name} lights an object you touch — hold the one you want lit.`;
}

export async function lightHeldObject(cid: string, casterId: string, casterName: string, spell: Spell): Promise<void> {
  const ft = spell.combat?.lightsHeldObject?.ft;
  if (!ft) return;
  const updated = await updateCharacter(cid, casterId, c => {
    const id = heldId(c);
    return { ...c, inventory: (c.inventory ?? []).map(i => i.id === id ? { ...i, lightEmissionRangeFt: Math.max(i.lightEmissionRangeFt ?? 0, ft) } : i) };
  });
  const item = updated?.inventory?.find(i => i.id === (updated && heldId(updated)));
  await recomputeLightSources(cid, dungeonOf(cid, casterName));
  const sid = playerSocketIds.get(casterId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: casterId });
  await postChat(cid, { text: `${casterName} casts ${spell.name}: ${item?.name ?? 'the object'} burns with a flame that gives no heat and never goes out.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
