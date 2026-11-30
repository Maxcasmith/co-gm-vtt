// Time-limited raises to a Hit Point maximum (2024 Aid: "Hit Point maximum and current Hit Points increase by 5 for the
// duration"). Not temporary HP: the maximum itself goes up, and so do current HP. A hero's boost lives on the sheet
// (Character.hpBoosts) and is folded into `maxHp` while it lasts, so every reader of the maximum sees it for free; it is
// taken back off when the world clock passes it (advanceClock → expireHpBoosts), and current HP above the restored
// maximum drops to it. The same source again replaces the older one (2024: the same spell's effects don't combine).
import { rollDice } from '@/combat/dice.ts';
import { randomUUID } from 'node:crypto';
import type { Character, HpBoost, Spell } from 'shared';
import { spellDurationSecs } from 'shared';
import { getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { campaignRoom, fightOf, io, playerSocketIds, toFightOf } from '@/state.ts';
import { calcMaxHp } from '@/combat/dice.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';

/** Moves a hero's maximum by `delta` (current HP up with it on a raise; clamped to the new maximum on a drop), in the
 * fight they are in and on the sheet. `boosts` is the sheet's new boost list. */
async function shiftHero(cid: string, char: Character, delta: number, boosts: HpBoost[]): Promise<void> {
  const me = fightOf(cid, char.id)?.findParticipant(char.id);
  if (me) {
    me.maxHp += delta;
    if (delta > 0) me.heal(delta); // a hero at 0 comes back up: their current HP rises with the maximum
    else me.currentHp = Math.min(me.currentHp, me.maxHp);
  }
  const updated = await updateCharacter(cid, char.id, c => {
    const maxHp = calcMaxHp(c) + delta;
    const currentHp = me ? me.currentHp : delta > 0 ? (c.currentHp ?? maxHp - delta) + delta : Math.min(c.currentHp ?? maxHp, maxHp);
    return { ...c, maxHp, currentHp, hpBoosts: boosts, ...(me && delta > 0 ? { deathSaves: me.deathSaves } : {}) };
  });
  if (me) io.to(campaignRoom(cid)).emit('combat:player:heal', { characterId: char.id, characterName: char.name, healAmount: Math.max(0, delta), currentHp: me.currentHp, maxHp: me.maxHp, sourceName: boosts.at(-1)?.source ?? 'Hit Point maximum' });
  const sid = playerSocketIds.get(char.id);
  if (sid && updated) io.to(sid).emit('character:reward:update', { characterId: char.id });
}

/**
 * Raises `targetId`'s Hit Point maximum and current HP by `amount` for `secs` of world time. A hero keeps it on the sheet
 * until it runs out; a creature in the fight (an ally) keeps it for the fight.
 */
export async function boostMaxHp(cid: string, targetId: string, b: { source: string; casterId: string; amount: number; secs: number }): Promise<void> {
  const char = await getCharacter(cid, targetId);
  if (char) {
    const old = (char.hpBoosts ?? []).filter(x => x.source === b.source);
    const kept = (char.hpBoosts ?? []).filter(x => x.source !== b.source);
    const boost: HpBoost = { id: randomUUID(), source: b.source, casterId: b.casterId, amount: b.amount, expiresAtSecs: (await getWorldTimeSecs(cid)) + b.secs };
    // The older casting comes off first (its current HP with it, clamped), then the new one goes on.
    const removed = old.reduce((n, x) => n + x.amount, 0);
    if (removed) await shiftHero(cid, char, -removed, kept);
    await shiftHero(cid, (await getCharacter(cid, targetId))!, b.amount, [...kept, boost]);
    return;
  }
  // shortcut: a creature's boost isn't tracked or replaced, it lasts its fight (8 hours outlasts any fight); upgrade if a
  // creature ally that outlives the fight should keep it.
  const creature = fightOf(cid, targetId)?.findCreature(targetId);
  if (!creature) return;
  creature.hp += b.amount;
  creature.heal(b.amount);
  toFightOf(cid, targetId).emit('creature:update', { id: targetId, currentHp: creature.currentHp, maxHp: creature.hp, effects: creature.effects });
}

/** Ends one source's boost on a hero early (Dispel Magic). */
export async function endHpBoost(cid: string, charId: string, source: string): Promise<void> {
  const char = await getCharacter(cid, charId);
  const gone = (char?.hpBoosts ?? []).filter(b => b.source === source);
  if (!char || !gone.length) return;
  await shiftHero(cid, char, -gone.reduce((n, b) => n + b.amount, 0), (char.hpBoosts ?? []).filter(b => b.source !== source));
}

/** Takes every boost the world clock has passed off its hero. */
export async function expireHpBoosts(cid: string, nowSecs: number): Promise<void> {
  for (const char of await listCharacters(cid)) {
    const done = (char.hpBoosts ?? []).filter(b => b.expiresAtSecs <= nowSecs);
    if (!done.length) continue;
    await shiftHero(cid, char, -done.reduce((n, b) => n + b.amount, 0), (char.hpBoosts ?? []).filter(b => !done.includes(b)));
  }
}

/** A spell's `maxHpBoost` (Aid) on each creature it reached, for the spell's duration, scaled by the slot. */
export async function grantSpellHpBoost(cid: string, casterId: string, spell: Spell, slotLevel: number, ownerIds: string[]): Promise<void> {
  const b = spell.combat?.maxHpBoost;
  if (!b) return;
  const secs = b.secs ?? spellDurationSecs(spell) ?? 3600;
  for (const id of ownerIds) {
    const amount = (b.dice ? rollDice(b.dice) : b.amount) + (b.perSlotAbove ?? 0) * Math.max(0, slotLevel - spell.level); // Heroes' Feast rolls for each
    await boostMaxHp(cid, id, { source: spell.name, casterId, amount, secs });
  }
  if (!spell.combat?.hooks?.length) return;
  // The rest of what it grants (Heroes' Feast's Poison resistance and fearlessness), for the same span.
  const [{ registerSpellHooks }, { getStateEngine }, { getWorldTimeSecs }] = await Promise.all([import('@/combat/stateEngine/registerSpellHooks.ts'), import('@/state.ts'), import('@/combat/runtime/environment.ts')]);
  const now = await getWorldTimeSecs(cid);
  for (const id of ownerIds) await registerSpellHooks(getStateEngine(cid), spell.combat.hooks, spell.name, { ownerId: id, casterId, casterLevel: 1, slotLevel, currentRound: 1, currentWorldTimeSecs: now });
}
