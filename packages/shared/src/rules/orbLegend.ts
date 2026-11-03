import type { Character } from '../types/character.ts';
import type { Item } from '../types/items.ts';
import type { RollModifier } from '../types/combat.ts';
import { WEAPON_LEGEND, legendTier } from './weaponLegend.ts';

export const ORB_SPELLS = ['Message', 'Clairvoyance', 'Sending', 'Scrying'] as const;
export const isOrb = (item: Item): boolean => item.focusKind === 'orb' || (!!item.spellcastingFocus && (item.id === 'orb' || (item.iconName ?? item.name) === 'Orb'));
export const orbLegend = (item: Item): number => Math.max(0, Math.min(WEAPON_LEGEND.max, item.orbLegend ?? 0));
export function heldOrbs(char: Pick<Character, 'inventory' | 'equipment'>): Item[] {
  return (char.inventory ?? []).filter(i => isOrb(i) && [char.equipment?.mainHand, char.equipment?.offHand].includes(i.id));
}

/** A held orb trades spell attack precision for utility. Multiple orbs don't stack the penalty. */
export function orbAttackLines(char: Pick<Character, 'inventory' | 'equipment'>): RollModifier[] {
  return heldOrbs(char).length ? [{ label: 'Orb', value: -1 }] : [];
}
export function orbSpellNames(char: Pick<Character, 'inventory' | 'equipment'>): string[] {
  return [...new Set(heldOrbs(char).flatMap(i => ORB_SPELLS.slice(0, legendTier(orbLegend(i)) + 1)))];
}
/** Day boundaries at 06:00, in campaign time; uses travel with the orb. */
export const orbDay = (secs: number): number => Math.floor((secs - 6 * 3600) / 86400);
export function orbForSpell(char: Pick<Character, 'inventory' | 'equipment'>, name: string): Item | undefined {
  const tier = ORB_SPELLS.indexOf(name as typeof ORB_SPELLS[number]);
  return tier < 0 ? undefined : heldOrbs(char).find(i => legendTier(orbLegend(i)) >= tier);
}

export function orbSpellAvailable(item: Item, name: string, day: number): boolean {
  return name === 'Message' || item.orbSpellDays?.[name] !== day;
}
