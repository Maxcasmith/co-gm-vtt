import type { EnemyStatBlock } from 'shared';
import type { Participant } from '../../domain/encounter.ts';
import { io, fightOf, positionsOf, playerSocketIds } from '../../state.ts';
import { getCharacter, listCharacters, loadPartyAllies, removePartyAlly, updateCharacter } from '../../storage.ts';
import { postChat } from '../../partyGroups.ts';
import { applyDamageToCreature } from './damage.ts';
import { trySpendAction } from '../../socketHandlers/combat.ts';

/** How a saved ally's summoning-spell rules reach its fight participant — undefined for an ordinary recruited ally. */
export function summonOf(sb: Pick<EnemyStatBlock, 'summonedBy' | 'commanded' | 'leashFt'>): Participant['summon'] {
  return sb.summonedBy ? { spell: sb.summonedBy, ...(sb.commanded ? { commanded: sb.commanded } : {}), ...(sb.leashFt !== undefined ? { leashFt: sb.leashFt } : {}) } : undefined;
}

/** Ends a summoned ally: off the roster, and out of the fight it is in (it drops to 0 Hit Points there, so it leaves the turn order and its hooks go). */
export async function endSummon(cid: string, allyId: string, why?: string): Promise<void> {
  await removePartyAlly(cid, allyId);
  const p = fightOf(cid, allyId)?.findParticipant(allyId);
  if (p?.creature && !p.creature.isDead()) await applyDamageToCreature(cid, allyId, p.creature.hp);
  if (why) void postChat(cid, { text: why, senderName: 'System', timestamp: Date.now() }, [allyId]);
}

/** Its owner died: every summon that disappears with them (`endsOnOwnerDeath`: Find Steed) goes. */
export async function endSummonsOfDead(cid: string, ownerId: string): Promise<void> {
  for (const a of (await loadPartyAllies(cid)).filter(x => x.ownerId === ownerId && x.endsOnOwnerDeath)) await endSummon(cid, a.id, `${a.name} vanishes.`);
}

/**
 * Everything a spell conjured for a while that has now run out on the world clock (called wherever it advances): Goodberry's uneaten
 * berries, and a summoned ally (Unseen Servant's hour).
 */
export async function expireSpellCreations(cid: string, nowSecs: number): Promise<void> {
  for (const c of await listCharacters(cid)) {
    const gone = (c.inventory ?? []).filter(i => i.expiresAtSecs !== undefined && i.expiresAtSecs <= nowSecs);
    if (!gone.length) continue;
    await updateCharacter(cid, c.id, cur => ({ ...cur, inventory: (cur.inventory ?? []).filter(i => !gone.some(g => g.id === i.id)) }));
    const sid = playerSocketIds.get(c.id);
    if (sid) for (const item of gone) io.to(sid).emit('character:inventory:remove', { itemId: item.id, quantity: 0 });
    void postChat(cid, { text: `${c.name}'s ${gone.map(i => i.name).join(', ')} fade${gone.length === 1 ? 's' : ''} away.`, senderName: 'System', timestamp: Date.now() }, [c.id]);
  }
  for (const ally of await loadPartyAllies(cid)) {
    if (ally.expiresAtSecs !== undefined && ally.expiresAtSecs <= nowSecs) await endSummon(cid, ally.id, `${ally.name} fades away — ${ally.summonedBy} has run out.`);
  }
}

const distFt = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;

/** Start of the owner's turn: whatever they commanded last turn is theirs to command again. */
export function resetCommands(cid: string, ownerId: string): void {
  for (const p of fightOf(cid, ownerId)?.turnOrder ?? []) {
    if (p.ownerId === ownerId && p.summon?.commanded) { p.commandedThisTurn = false; p.commandMoveLeftFt = 0; }
  }
}

/**
 * A move of a summoned creature its owner drags (Unseen Servant: "Once on each of your turns as a Bonus Action, you can mentally command the
 * servant to move up to 15 feet"). In a fight the first drag of the owner's turn is the command — it spends their Bonus Action — and each drag then
 * draws on that 15 feet; on anyone else's turn it can't be commanded at all. Out of a fight there is no turn to count, so it moves freely. Either way,
 * a move that would carry it past its leash ("more than 60 feet away from you") ends the spell instead. Returns a reason to refuse the move, 'ended'
 * when the spell ended, or undefined to let it through. ponytail: the move's length is the straight-line distance, not the walked path.
 */
export async function summonMoveGate(
  cid: string, tokenId: string, ownerId: string, from: { gx: number; gy: number } | undefined, to: { gx: number; gy: number },
): Promise<string | undefined> {
  const fight = fightOf(cid, tokenId);
  const p = fight?.findParticipant(tokenId);
  const ally = p ? undefined : (await loadPartyAllies(cid)).find(a => a.id === tokenId);
  const summon = p?.summon ?? (ally ? summonOf(ally) : undefined);
  if (!summon) return undefined;

  if (summon.commanded && fight && p) {
    const owner = fight.findParticipant(ownerId);
    if (fight.currentActor?.id !== ownerId) return `${p.name} acts only when you command it, on your turn`;
    const steps = from ? distFt(from, to) : 0;
    if (!p.commandedThisTurn) {
      if (steps > summon.commanded.moveFt) return `${p.name} can move only ${summon.commanded.moveFt} ft when commanded`;
      if (!trySpendAction(cid, ownerId, 'bonusAction')) return `Commanding ${p.name} takes your Bonus Action`;
      p.commandedThisTurn = true;
      p.commandMoveLeftFt = summon.commanded.moveFt;
      if (owner) void postChat(cid, { text: `${owner.name} commands ${p.name}.`, senderName: 'System', timestamp: Date.now() }, [ownerId]);
    } else if (steps > p.commandMoveLeftFt) {
      return `${p.name} has only ${p.commandMoveLeftFt} ft left to move this turn`;
    }
    p.commandMoveLeftFt -= steps;
  }

  if (summon.leashFt !== undefined) {
    const owner = fight?.findParticipant(ownerId);
    const ownerName = owner?.name ?? (await getCharacter(cid, ownerId))?.name;
    const at = ownerName ? positionsOf(cid, ownerName)[ownerName] : undefined;
    if (at && distFt(at, to) > summon.leashFt) {
      await endSummon(cid, tokenId, `${p?.name ?? ally?.name ?? 'It'} would be carried more than ${summon.leashFt} feet from ${ownerName} — ${summon.spell} ends.`);
      return 'ended';
    }
  }
  return undefined;
}
