// Runes' server side (rules: shared/types/runes.ts), for weapons and armor alike. A Mystic sets a rune and takes one out whole, each for a fee in
// gold, only while the character's group is inside one; anyone can pry a rune out themself on an Arcana check, out of a
// fight, and a failure breaks it. The owner gets their inventory back and a line in chat; a refusal is told the same way.
import { randomUUID } from 'node:crypto';
import { runRoll } from './combat/runtime/rollPipeline.ts';
import { RUNE_FEES, RUNE_REMOVE_DC, extractRune, runeItemOf, flattenInventory, implantRune, isRuneHolder, type Character, type Item, type RuneRequest } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { io, fightOf, getStateEngine, playerSocketIds } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { insideKind } from '@/establishments/place.ts';
import { fmtMod, keptDie } from '@/combat/dice.ts';
import { rollCheck } from '@/combat/runtime/rolls.ts';

const notice = (cid: string, char: Character, text: string) =>
  postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [char.name]);

/** Writes the new inventory (and gold, when a Mystic was paid) and sends the owner both. */
async function commit(cid: string, char: Character, inventory: Item[], fee: number): Promise<void> {
  await updateCharacter(cid, char.id, c => ({ ...c, inventory, ...(fee ? { gold: (c.gold ?? 0) - fee } : {}) }));
  const sid = playerSocketIds.get(char.id);
  if (!sid) return;
  io.to(sid).emit('character:inventory:set', { characterId: char.id, inventory });
  if (fee) io.to(sid).emit('character:currency:update', { characterId: char.id, denom: 'gold', amount: -fee });
}

/** Carries out `req` for `charId`. Returns why it was refused, or null once it's done (and told). */
export async function serviceRune(cid: string, charId: string, req: RuneRequest): Promise<string | null> {
  const char = await getCharacter(cid, charId);
  if (!char) return 'No such character.';
  if (fightOf(cid, char.id)) return 'Not in the middle of a fight.';
  const inventory = char.inventory ?? [];
  const holder = inventory.find(i => i.id === req.itemId);
  if (!holder || !isRuneHolder(holder)) return 'No such weapon or armor.';

  const atMystic = req.kind === 'implant' || req.safe;
  const fee = atMystic ? RUNE_FEES[req.kind === 'implant' ? 'implant' : 'removal'] : 0;
  if (atMystic && await insideKind(cid, char.name) !== 'mystic') return 'Only a Mystic can do that. Find one in town.';
  if (fee > (char.gold ?? 0)) return `The Mystic wants ${fee} gp. You have ${char.gold ?? 0}.`;

  if (req.kind === 'implant') {
    const next = implantRune(inventory, req.itemId, req.runeItemId);
    if (typeof next === 'string') return next;
    const rune = flattenInventory(inventory).find(i => i.id === req.runeItemId)!; // implantRune found it
    await commit(cid, char, next, fee);
    await notice(cid, char, `The Mystic sets the ${rune.name} into ${holder.name} for ${fee} gp.`);
    return null;
  }

  const entry = holder.runes?.[req.index];
  if (!entry) return `${holder.name} has no rune there.`;
  const name = runeItemOf(entry).name;
  if (req.safe) {
    const next = extractRune(inventory, req.itemId, req.index, randomUUID(), true);
    if (typeof next === 'string') return next;
    await commit(cid, char, next, fee);
    await notice(cid, char, `The Mystic lifts the ${name} out of ${holder.name} whole, for ${fee} gp.`);
    return null;
  }

  const { breakdown } = await runRoll(cid, { rollerId: char.id, rollerName: char.name, kind: 'check', label: 'Arcana', skill: 'Arcana', ability: 'int', dcs: [RUNE_REMOVE_DC] },
    () => rollCheck(getStateEngine(cid), char.id, char.stats, char, char, 'int', 'Arcana'));
  const intact = breakdown.total >= RUNE_REMOVE_DC;
  const next = extractRune(inventory, req.itemId, req.index, randomUUID(), intact);
  if (typeof next === 'string') return next;
  await commit(cid, char, next, 0);
  const roll = `Arcana ${keptDie(breakdown)}${fmtMod(breakdown.total - keptDie(breakdown))} = ${breakdown.total} vs DC ${RUNE_REMOVE_DC}`;
  await postChat(cid, {
    text: intact ? `${char.name} pries the ${name} out of ${holder.name} whole (${roll}).` : `${char.name} tries to pry the ${name} out of ${holder.name}, and it cracks (${roll}). It's broken.`,
    senderName: 'System', timestamp: Date.now(), breakdown,
  }, [char.name]);
  return null;
}
