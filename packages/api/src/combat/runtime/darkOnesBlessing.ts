import { classLevel, hasFeature, statMod } from 'shared';
import type { Encounter } from '@/domain/encounter.ts';
import { getCharacter } from '@/storage.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { grantTempHpToPlayer } from '@/combat/runtime/damage.ts';
import { postChat } from '@/partyGroups.ts';

/**
 * Fiend Patron 3, Dark One's Blessing (2024 PHB): when you reduce an enemy to 0 Hit Points, you gain Temporary Hit Points
 * equal to your Charisma modifier + Warlock level (minimum 1) — and when someone else reduces an enemy within 10 feet of
 * you to 0. Run from creatureDied before the corpse leaves the map. Temporary HP don't stack (the higher stays).
 */
export async function darkOnesBlessing(cid: string, encounter: Encounter, deadId: string, killerId: string | undefined): Promise<void> {
  const dead = encounter.findParticipant(deadId);
  if (!dead) return;
  for (const p of encounter.turnOrder.concat(encounter.players).filter((x, i, all) => x.isPlayer && all.indexOf(x) === i)) {
    if (p.isDown() || p.isDead() || p.teamId === dead.teamId) continue;
    if (p.id !== killerId && !withinFt(cid, p.id, deadId, 10)) continue;
    const char = await getCharacter(cid, p.id);
    if (!char || !hasFeature(char, "Dark One's Blessing")) continue;
    const amount = Math.max(1, statMod(char.stats.cha) + classLevel(char, 'Warlock'));
    if (amount <= p.tempHp) continue;
    grantTempHpToPlayer(cid, p, amount);
    void postChat(cid, { text: `Dark One's Blessing: ${p.name} gains ${amount} Temporary Hit Points as ${dead.name} falls.`, senderName: 'System', timestamp: Date.now() }, [p.id]);
  }
}
