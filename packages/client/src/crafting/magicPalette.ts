// The magic item builder's palette: every part a design can take, grouped, each with the settings it starts at. The
// builder shows only what the base allows (shared partAllowed: a rune its kind's parts, a wondrous item no ward).
import type { ItemPart } from 'shared';

export interface PaletteEntry { kind: ItemPart['kind']; label: string; hint: string; make: () => ItemPart }

export const PALETTE: { group: string; entries: PaletteEntry[] }[] = [
  {
    group: 'Powers',
    entries: [
      { kind: 'bonus', label: 'Bonus', hint: '+1 to +3 to attacks, AC or saves', make: () => ({ kind: 'bonus', to: 'ac', amount: 1 }) },
      { kind: 'resistance', label: 'Resistance', hint: 'Half damage of one type', make: () => ({ kind: 'resistance', damageType: 'Fire' }) },
      { kind: 'immunity', label: 'Condition immunity', hint: "Can't be Frightened, Poisoned…", make: () => ({ kind: 'immunity', condition: 'Frightened' }) },
      { kind: 'speed', label: 'Speed', hint: 'More feet of movement', make: () => ({ kind: 'speed', ft: 10 }) },
      { kind: 'light', label: 'Light', hint: 'Sheds bright light', make: () => ({ kind: 'light', ft: 20 }) },
      { kind: 'onHit', label: 'Damage on hit', hint: 'Extra dice on weapon hits', make: () => ({ kind: 'onHit', dice: '1d6', damageType: 'Fire' }) },
      { kind: 'ward', label: 'Ward', hint: 'Cuts damage of one type you take', make: () => ({ kind: 'ward', dice: '1d4', damageType: 'Fire' }) },
      { kind: 'retaliate', label: 'Damage back', hint: 'Hurts whoever hits you in melee', make: () => ({ kind: 'retaliate', dice: '1d6', damageType: 'Cold' }) },
      { kind: 'container', label: 'Holding space', hint: 'Holds more than it weighs', make: () => ({ kind: 'container', lb: 250 }) },
    ],
  },
  {
    group: 'Activated',
    entries: [
      { kind: 'power', label: 'Power', hint: 'An action that spends charges', make: () => ({ kind: 'power', name: 'Burst', action: 'action', cost: 1, effect: { target: 'area', area: { shape: 'sphere', sizeFt: 15 }, save: 'dex', damage: { dice: '3d6', type: 'Fire' } } }) },
      { kind: 'castSpell', label: 'Casts a spell', hint: 'A spell for charges, no slot', make: () => ({ kind: 'castSpell', spell: 'Magic Missile', level: 1, cost: 1 }) },
      { kind: 'trigger', label: 'Trigger', hint: 'Fires on its own when something happens', make: () => ({ kind: 'trigger', when: 'onDown', effect: { target: 'self', heal: '2d4' } }) },
    ],
  },
  {
    group: 'Story',
    entries: [
      { kind: 'narrative', label: 'Narrative power', hint: 'Anything the DM can play out', make: () => ({ kind: 'narrative', tier: 1, text: '' }) },
    ],
  },
  {
    group: 'Limits',
    entries: [
      { kind: 'attunement', label: 'Requires attunement', hint: 'Cheaper; takes an attunement slot', make: () => ({ kind: 'attunement' }) },
      { kind: 'requires', label: 'Requires proficiency', hint: 'Cheaper; only some can use it', make: () => ({ kind: 'requires', proficiency: 'Arcana' }) },
    ],
  },
];
export const LABEL: Record<string, string> = Object.fromEntries(PALETTE.flatMap(g => g.entries.map(e => [e.kind, e.label])));
