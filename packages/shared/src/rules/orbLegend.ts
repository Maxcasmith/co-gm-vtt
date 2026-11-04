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

/** A held orb or rod trades spell attack precision for utility or control: -1, never more, whatever mix is in hand. */
export function focusAttackLines(char: Pick<Character, 'inventory' | 'equipment'>): RollModifier[] {
  const label = [heldOrbs(char).length && 'Orb', heldLadderFoci(char, 'rod').length && 'Rod'].filter(Boolean).join(' / ');
  return label ? [{ label, value: -1 }] : [];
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

// Laddered foci (Max, 2026-11-04): the orb's half-price combat twins. Half the orb's spell levels (cantrip, 1, 2, 3 against
// cantrip, 3, 3, 5), cast through the normal combat engine with no slot, never upcast; each leveled spell once per Long
// Rest (the item's `focusSpent`, cleared by applyLongRest). Share the orb's `orbLegend` meter.
// Crystal blasts (-1 spell save DC while held); Rod controls (-1 spell attack rolls while held).
export const FOCUS_LADDERS = {
  crystal: ['Ray of Frost', 'Magic Missile', 'Scorching Ray', 'Lightning Bolt'],
  rod: ['Shocking Grasp', 'Entangle', 'Hold Person', 'Slow'],
} as const satisfies Record<string, readonly string[]>;
export type LadderKind = keyof typeof FOCUS_LADDERS;
const LADDER_NAMES: Record<string, LadderKind> = { crystal: 'crystal', rod: 'rod' };

/** The ladder a focus climbs — read off its kind, else (an item from before focusKind) its catalogue id or name. */
export function ladderKind(item: Item): LadderKind | undefined {
  if (item.focusKind && item.focusKind in FOCUS_LADDERS) return item.focusKind as LadderKind;
  return item.spellcastingFocus && !item.focusKind ? LADDER_NAMES[item.id] ?? LADDER_NAMES[(item.iconName ?? item.name).toLowerCase()] : undefined;
}
export function heldLadderFoci(char: Pick<Character, 'inventory' | 'equipment'>, kind?: LadderKind): Item[] {
  return (char.inventory ?? []).filter(i => {
    const k = ladderKind(i);
    return !!k && (!kind || k === kind) && [char.equipment?.mainHand, char.equipment?.offHand].includes(i.id);
  });
}
// Non-null below: both run on heldLadderFoci, whose items all have a ladder.
const rungOf = (item: Item, name: string): number => (FOCUS_LADDERS[ladderKind(item)!] as readonly string[]).indexOf(name);

/** Multiple crystals don't stack the penalty. */
export const crystalDcPenalty = (char: Pick<Character, 'inventory' | 'equipment'>): number => heldLadderFoci(char, 'crystal').length ? 1 : 0;
export function ladderSpellNames(char: Pick<Character, 'inventory' | 'equipment'>): string[] {
  return [...new Set(heldLadderFoci(char).flatMap(i => FOCUS_LADDERS[ladderKind(i)!].slice(0, legendTier(orbLegend(i)) + 1)))];
}
/** The held focus whose Legend reaches `name`. */
export function ladderFocusFor(char: Pick<Character, 'inventory' | 'equipment'>, name: string): Item | undefined {
  return heldLadderFoci(char).find(i => { const rung = rungOf(i, name); return rung >= 0 && legendTier(orbLegend(i)) >= rung; });
}
/** The held focus that can still cast `name` this Long Rest without a slot — none for a cantrip, which never needs one. */
export function ladderChargeFor(char: Pick<Character, 'inventory' | 'equipment'>, name: string): Item | undefined {
  return heldLadderFoci(char).find(i => { const rung = rungOf(i, name); return rung > 0 && legendTier(orbLegend(i)) >= rung && !i.focusSpent?.includes(name); });
}
/** A spell the caster has only through a focus: no slot fallback, no upcasting. A spell they also know keeps both. */
export const ladderOnly = (char: Pick<Character, 'inventory' | 'equipment' | 'spells'>, name: string): boolean =>
  !!ladderFocusFor(char, name) && !(char.spells ?? []).includes(name);
