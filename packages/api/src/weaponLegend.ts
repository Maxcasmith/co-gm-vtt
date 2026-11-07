// Weapon and Armor Legend's server side (rules: shared/rules/weaponLegend.ts, armorLegend.ts) — moves the meter on the
// items a character's kill, hit taken or win picked out, saves them, and tells the holder when one reaches a new +N.
import { ARMOR_LEGEND, WEAPON_LEGEND, armorLegend, armorLegendTier, equippedArmor, heldOrbs, isArmor, isOrb, heldLadderFoci, ladderKind, orbLegend, equippedWeapons, isMageStaff, isWeapon, legendTier, weaponLegend, withArmorLegend, withLegend, type Character } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';
import { logDebug } from '@/logger.ts';

/** How a killing blow was dealt — the weapon swung, a spell (credited to a mage staff in hand), or a typed stunt with
 * no weapon of its own (chat.ts: credited to the weapon in hand, main hand first). */
export type KillVia = { weaponId: string } | 'spell' | 'held';

/** Moves the legend of each of `charId`'s weapons and armor `pick` names by `delta`, in one write. */
export async function addLegend(cid: string, charId: string, delta: number, pick: (c: Character) => string[]): Promise<void> {
  const changed: { name: string; before: number; after: number; was: number; now: number }[] = [];
  const updated = await updateCharacter(cid, charId, c => {
    const ids = new Set(pick(c));
    return {
      ...c,
      inventory: (c.inventory ?? []).map(i => {
        if (!ids.has(i.id)) return i;
        if (isOrb(i) || ladderKind(i)) return { ...i, orbLegend: Math.min(WEAPON_LEGEND.max, orbLegend(i) + Math.max(0, delta)) };
        if (isArmor(i)) {
          const next = withArmorLegend(i, delta);
          const [before, after] = [armorLegend(i), armorLegend(next)];
          changed.push({ name: i.name, before, after, was: armorLegendTier(before), now: armorLegendTier(after) });
          return next;
        }
        if (!isWeapon(i)) return i;
        const next = withLegend(i, delta);
        const [before, after] = [weaponLegend(i), next.legend!]; // withLegend always sets legend
        changed.push({ name: i.name, before, after, was: legendTier(before), now: legendTier(after) });
        return next;
      }),
    };
  });
  if (!updated) return;
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
  for (const { name, before, after, was, now } of changed) {
    logDebug(`[legend] ${updated.name}'s ${name}: ${before} ${delta > 0 ? '+' : ''}${delta} → ${after}`);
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

/** An attack that hit `charId`, whatever its damage: every piece of armor worn gains. */
export function creditHit(cid: string, charId: string): Promise<void> {
  return addLegend(cid, charId, ARMOR_LEGEND.hit, c => equippedArmor(c).map(a => a.id));
}

/** A won fight for `charId`: every weapon in hand and piece of armor worn gains. */
export function creditWin(cid: string, charId: string): Promise<void> {
  return addLegend(cid, charId, WEAPON_LEGEND.win, c => [...equippedWeapons(c), ...heldOrbs(c), ...heldLadderFoci(c), ...equippedArmor(c)].map(w => w.id));
}
