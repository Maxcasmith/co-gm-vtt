// A weapon made magic for a while (2024 Magic Weapon, meta `enchantsWeapon`): the nonmagical weapon in the target hero's
// main hand carries `spellBonus` (+N to attack and damage, shared weaponPlus) until the world clock passes it
// (advanceClock → expireWeaponBoosts). It lives on the item, so it goes where the weapon goes. Casting it again ends the
// caster's earlier one, wherever that weapon is now.
import type { Character, Spell, Weapon } from 'shared';
import { isMagicWeapon, isWeapon, spellDurationSecs } from 'shared';
import { getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { playerSocketIds, io } from '@/state.ts';

const heldWeapon = (char: Character | null | undefined): Weapon | undefined => {
  const item = char?.inventory?.find(i => i.id === char.equipment?.mainHand);
  return item && isWeapon(item) ? item : undefined;
};

const targetOf = (casterId: string, targetIds: string[]) => targetIds[0] ?? casterId;

/** Why the spell can't take: no weapon in the target's hand, or it is magic already. */
export async function magicWeaponBlocker(cid: string, casterId: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  if (!spell.combat?.enchantsWeapon) return undefined;
  const weapon = heldWeapon(await getCharacter(cid, targetOf(casterId, targetIds)));
  if (!weapon) return `${spell.name} needs a nonmagical weapon in hand.`;
  return isMagicWeapon(weapon) ? `${spell.name}: ${weapon.name} is already magic.` : undefined;
}

async function setBoost(cid: string, charId: string, weaponId: string, spellBonus: Weapon['spellBonus']): Promise<void> {
  await updateCharacter(cid, charId, c => ({
    ...c,
    inventory: (c.inventory ?? []).map(i => i.id === weaponId && isWeapon(i) ? ({ ...i, spellBonus } as typeof i) : i),
  }));
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
}

/** Every weapon carrying `match`'s boost, by owner. */
async function boostedWeapons(cid: string, match: (b: NonNullable<Weapon['spellBonus']>) => boolean): Promise<{ charId: string; weaponId: string }[]> {
  return (await listCharacters(cid)).flatMap(c => (c.inventory ?? [])
    .filter(i => isWeapon(i) && i.spellBonus && match(i.spellBonus))
    .map(i => ({ charId: c.id, weaponId: i.id })));
}

/** Lays the bonus on the target's held weapon: +bonus, one more at each `plusOneAtSlots` slot level reached. */
export async function enchantWeapon(cid: string, casterId: string, spell: Spell, slotLevel: number, targetIds: string[]): Promise<void> {
  const e = spell.combat?.enchantsWeapon;
  const charId = targetOf(casterId, targetIds);
  const weapon = heldWeapon(await getCharacter(cid, charId));
  if (!e || !weapon) return;
  for (const w of await boostedWeapons(cid, b => b.source === spell.name && b.casterId === casterId)) await setBoost(cid, w.charId, w.weaponId, undefined);
  const bonus = e.bonus + (e.plusOneAtSlots ?? []).filter(l => slotLevel >= l).length;
  const expiresAtSecs = (await getWorldTimeSecs(cid)) + (spellDurationSecs(spell) ?? 3600);
  await setBoost(cid, charId, weapon.id, { source: spell.name, casterId, bonus, expiresAtSecs });
}

/** Ends the spell on one weapon early (Dispel Magic). */
export async function endWeaponBoost(cid: string, charId: string, weaponId: string): Promise<void> {
  await setBoost(cid, charId, weaponId, undefined);
}

/** Takes every boost the world clock has passed off its weapon. */
export async function expireWeaponBoosts(cid: string, nowSecs: number): Promise<void> {
  for (const w of await boostedWeapons(cid, b => b.expiresAtSecs <= nowSecs)) await setBoost(cid, w.charId, w.weaponId, undefined);
}
