// Weapon Legend's server side (rules: shared/rules/weaponLegend.ts) — moves the meter on the weapons a character's
// kill or win picked out, saves them, and tells the holder when one reaches a new +N.
import { WEAPON_LEGEND, heldOrbs, isOrb, heldLadderFoci, ladderKind, orbLegend, equippedWeapons, isMageStaff, isWeapon, legendTier, weaponLegend, withLegend, type Character } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';
import { logDebug } from '@/logger.ts';

/** How a killing blow was dealt — the weapon swung, a spell (credited to a mage staff in hand), or a typed stunt with
 * no weapon of its own (chat.ts: credited to the weapon in hand, main hand first). */
export type KillVia = { weaponId: string } | 'spell' | 'held';

/** Moves the legend of each of `charId`'s weapons `pick` names by `delta`, in one write. */
export async function addLegend(cid: string, charId: string, delta: number, pick: (c: Character) => string[]): Promise<void> {
  const changed: { name: string; before: number; after: number }[] = [];
  const updated = await updateCharacter(cid, charId, c => {
    const ids = new Set(pick(c));
    return {
      ...c,
      inventory: (c.inventory ?? []).map(i => {
        if (!ids.has(i.id)) return i;
        if (isOrb(i) || ladderKind(i)) return { ...i, orbLegend: Math.min(WEAPON_LEGEND.max, orbLegend(i) + Math.max(0, delta)) };
        if (!isWeapon(i)) return i;
        const next = withLegend(i, delta);
        changed.push({ name: i.name, before: weaponLegend(i), after: next.legend! }); // withLegend always sets legend
        return next;
      }),
    };
  });
  if (!updated) return;
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
  for (const { name, before, after } of changed) {
    logDebug(`[legend] ${updated.name}'s ${name}: ${before} ${delta > 0 ? '+' : ''}${delta} → ${after}`);
    const [was, now] = [legendTier(before), legendTier(after)];
    if (was === now || !sid) continue;
    const text = `Your ${name}'s legend grows. It is Rank +${now} now, with ${now === 1 ? 'a rune slot' : `${now} rune slots`}.`;
    io.to(sid).emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
  }
}

/** A kill by `charId`: +1 on the weapon that dealt it, the mage staff in hand for a spell, or the weapon in hand for a stunt. */
export function creditKill(cid: string, charId: string, via: KillVia): Promise<void> {
  return addLegend(cid, charId, WEAPON_LEGEND.kill, c => {
    if (via === 'spell') return [...equippedWeapons(c).filter(isMageStaff), ...heldOrbs(c), ...heldLadderFoci(c)].map(w => w.id);
    if (via === 'held') {
      const held = equippedWeapons(c);
      const weapon = held.find(w => w.id === c.equipment?.mainHand) ?? held[0];
      return weapon ? [weapon.id] : [];
    }
    return [via.weaponId];
  });
}

/** A won fight for `charId`: every weapon in hand gains. */
export function creditWin(cid: string, charId: string): Promise<void> {
  return addLegend(cid, charId, WEAPON_LEGEND.win, c => [...equippedWeapons(c), ...heldOrbs(c), ...heldLadderFoci(c)].map(w => w.id));
}
