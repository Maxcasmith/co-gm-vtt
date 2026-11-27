import { CURSED_BLOOD, belowHalfHp, enterWerewolfPatch, hasOriginFeat, leaveWerewolfPatch } from 'shared';
import { getCharacter, updateCharacter } from '../../storage.ts';
import { fightOf, getStateEngine, io, campaignRoom, toFightOf } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';
import { SilverBaneHook, WEREWOLF_SOURCE, WerewolfRegenHook } from '@/combat/stateEngine/hooks/WerewolfHooks.ts';

/**
 * Cursed Blood (homebrew Origin feat, Lycanthrope background) — the werewolf form in a fight. The sheet swap (Claws in
 * both hands, AC 10 + Con + Dex) is shared werewolf.ts; here: the form's hooks (nonmagical B/P/S resistance, turn-start
 * regeneration, silver's healing block), the automatic changes on HP (werewolfHpCheck) and the token badge. `forced`
 * = the curse took over below half HP: the engine plays those turns (feralTurn.ts). Combat only — endCombat drops it.
 */

// One change at a time per character: a hit and a heal landing together must not both enter (or leave) the form.
const queue = new Map<string, Promise<void>>();
function serial(charId: string, run: () => Promise<void>): Promise<void> {
  const next = (queue.get(charId) ?? Promise.resolve()).then(run, run);
  queue.set(charId, next.catch(() => undefined));
  return next;
}

function registerFormHooks(cid: string, charId: string): void {
  const engine = getStateEngine(cid);
  engine.unregisterBySource(charId, WEREWOLF_SOURCE);
  const base = { ownerId: charId, source: WEREWOLF_SOURCE };
  for (const damageType of ['Bludgeoning', 'Piercing', 'Slashing']) {
    engine.register(new DamageResistanceHook({ ...base, kind: 'damageResistance', damageType, mode: 'resistance', nonmagicalOnly: true }));
  }
  engine.register(new WerewolfRegenHook({ ...base, kind: 'werewolfRegen' }));
  engine.register(new SilverBaneHook({ ...base, kind: 'silverBane' }));
}

/** Into werewolf form (or, already in it, `forced` updated). The caller has spent any Bonus Action. */
export function enterWerewolf(cid: string, charId: string, forced: boolean): Promise<void> {
  return serial(charId, () => enter(cid, charId, forced));
}
async function enter(cid: string, charId: string, forced: boolean): Promise<void> {
  const char = await getCharacter(cid, charId);
  if (!char || char.wildShape) return;
  const was = char.werewolf;
  if (was?.forced === forced) return;
  await updateCharacter(cid, charId, c => ({ ...c, ...enterWerewolfPatch(c, forced) }));
  if (!was) registerFormHooks(cid, charId);
  toFightOf(cid, charId).emit('combat:werewolf', { targetId: charId, targetName: char.name, active: true });
  io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: charId }); // the sheet refetches its hands and AC
  const text = !forced ? `${char.name} lets the wolf out.`
    : was ? `${char.name} loses hold of the wolf — the curse has them now.`
    : `${char.name}'s blood boils over — the curse tears them into a werewolf.`;
  void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [charId]);
}

/** Back to their own shape: hooks gone, hands restored, the badge off. */
export function leaveWerewolf(cid: string, charId: string): Promise<void> {
  return serial(charId, () => leave(cid, charId));
}
async function leave(cid: string, charId: string): Promise<void> {
  const char = await getCharacter(cid, charId);
  if (!char?.werewolf) return;
  await updateCharacter(cid, charId, c => leaveWerewolfPatch(c));
  getStateEngine(cid).unregisterBySource(charId, WEREWOLF_SOURCE);
  toFightOf(cid, charId).emit('combat:werewolf', { targetId: charId, targetName: char.name, active: false });
  io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: charId });
  void postChat(cid, { text: `${char.name} returns to their own shape.`, senderName: 'System', timestamp: Date.now() }, [charId]);
}

/**
 * The curse reacting to HP — run after every change to a Cursed Blood hero's HP in a fight. 0 HP: the form drops.
 * Below half: the curse takes over (into the form, or a chosen form becomes forced). Back to half or more: a forced
 * form drops (a chosen one stays).
 */
export function werewolfHpCheck(cid: string, charId: string): Promise<void> {
  // Queued like a change, so awaiting it (emitTurn) also waits out any change a hit or heal just queued.
  return serial(charId, async () => {
    const me = fightOf(cid, charId)?.findParticipant(charId);
    if (!me?.isPlayer) return;
    const char = await getCharacter(cid, charId);
    if (!char || !hasOriginFeat(char, CURSED_BLOOD)) return;
    if (me.currentHp <= 0) { if (char.werewolf) await leave(cid, charId); return; }
    if (belowHalfHp(me.currentHp, me.maxHp)) { if (!char.werewolf?.forced) await enter(cid, charId, true); return; }
    if (char.werewolf?.forced) await leave(cid, charId);
  });
}
