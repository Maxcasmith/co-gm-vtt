import type { Character } from 'shared';
import { WILD_SHAPE_FORMS, classLevel, enterWildShapePatch, leaveWildShapePatch, setTempHp } from 'shared';
import { getCharacter, updateCharacter } from '../../storage.ts';
import { fightOf, io, campaignRoom } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import { grantTempHpToPlayer } from './damage.ts';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';

/**
 * Druid Wild Shape (2024 PHB): into `form`, or back to the druid's own shape (`form` null). The form is swapped onto
 * the sheet itself (shared wildShape.ts), so every reader of Str/Dex/Con, Speed and the weapon in hand sees the Beast
 * with no special case; AC, size and spellcasting read `character.wildShape`. Entering grants Temporary Hit Points
 * equal to the Druid level. The caller has already spent the action and the use. Returns why it didn't happen, if so.
 */
export async function applyWildShape(cid: string, charId: string, form: string | null): Promise<string | undefined> {
  const char = await getCharacter(cid, charId);
  if (!char) return 'No such character';
  if (form === null && !char.wildShape) return 'Not in Wild Shape';
  const patch = form === null ? leaveWildShapePatch(char) : enterWildShapePatch(char, form);
  if (!patch) return `You don't know the ${form} form`;
  const tempHp = form === null ? undefined : classLevel(char, 'Druid');
  await updateCharacter(cid, charId, c => {
    const next = form === null ? leaveWildShapePatch(c) : { ...c, ...enterWildShapePatch(c, form) } as Character;
    return tempHp !== undefined ? { ...next, tempHp: setTempHp(c.tempHp ?? 0, tempHp) } : next;
  });
  const participant = fightOf(cid, charId)?.findParticipant(charId);
  if (participant && tempHp !== undefined) grantTempHpToPlayer(cid, participant, tempHp);
  // A flyer's shape (Druid 8+) flies: the Flying condition on while it's worn, off (and down) when it ends.
  const flies = !!(form && WILD_SHAPE_FORMS[form]?.fly);
  const flew = !!(char.wildShape && WILD_SHAPE_FORMS[char.wildShape.form]?.fly);
  if (flies && !flew) await applyCondition(cid, charId, 'Flying', charId);
  if (flew && !flies) await clearCondition(cid, charId, 'Flying');
  io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: charId }); // the sheet refetches its swapped stats
  void postChat(cid, { text: form === null ? `${char.name} returns to their own shape.` : `${char.name} takes the shape of a ${form}.`, senderName: 'System', timestamp: Date.now() }, [charId]);
  return undefined;
}

/** Wild Shape ends on its own — Incapacitated, a rest, a level-up: back to the druid's shape, if shaped. */
export async function endWildShape(cid: string, charId: string): Promise<void> {
  if ((await getCharacter(cid, charId))?.wildShape) await applyWildShape(cid, charId, null);
}
