// The magic item builder's palette: every part a design can take, grouped, each with the settings it starts at. The
// builder shows only what the base allows (shared partAllowed: a rune its kind's parts, a wondrous item no ward, a potion
// its own — POTION_PARTS).
import type { ItemPart } from 'shared';
import { LASTING_POTION_PARTS } from 'shared';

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
      { kind: 'darkvision', label: 'Darkvision', hint: 'See in the dark', make: () => ({ kind: 'darkvision', ft: 60 }) },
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
/** What happens the moment a potion is drunk. */
const WHEN_DRUNK: { group: string; entries: PaletteEntry[] } = {
  group: 'When drunk',
  entries: [
    { kind: 'drink', label: 'Draught', hint: 'Heals, temporary HP — or a poison', make: () => ({ kind: 'drink', effect: { target: 'self', heal: '2d4+2' } }) },
    { kind: 'cure', label: 'Cure', hint: 'Ends Poisoned, Blinded…', make: () => ({ kind: 'cure', conditions: ['Poisoned'] }) },
  ],
};
/** The potion-only lasting effects, each with the settings it starts at — picked through the Effect part's select. */
const POTION_EFFECTS: PaletteEntry[] = [
  { kind: 'rollBonus', label: 'Blessing', hint: 'A die on attacks and saves', make: () => ({ kind: 'rollBonus', die: 4 }) },
  { kind: 'advantage', label: 'Advantage', hint: 'On one ability\'s checks', make: () => ({ kind: 'advantage', ability: 'str' }) },
  { kind: 'acFloor', label: 'Barkskin', hint: "AC can't drop below a number", make: () => ({ kind: 'acFloor', ac: 16 }) },
  { kind: 'initiative', label: 'Initiative', hint: 'Act sooner in a fight', make: () => ({ kind: 'initiative', amount: 5 }) },
  { kind: 'invisible', label: 'Invisibility', hint: 'Unseen', make: () => ({ kind: 'invisible' }) },
  { kind: 'movement', label: 'Climb, swim or fly', hint: 'A new way to move', make: () => ({ kind: 'movement', mode: 'climb' }) },
  { kind: 'waterBreathing', label: 'Water breathing', hint: 'Breathe underwater', make: () => ({ kind: 'waterBreathing' }) },
  { kind: 'abilityScore', label: 'Giant strength', hint: 'An ability score set high', make: () => ({ kind: 'abilityScore', ability: 'str', score: 21 }) },
];
/** Every lasting effect a potion can have, by kind (shared LASTING_POTION_PARTS), in the select's order. */
export const EFFECT_CHOICES: PaletteEntry[] = LASTING_POTION_PARTS.map(k => [...PALETTE.flatMap(g => g.entries), ...POTION_EFFECTS].find(e => e.kind === k)!); // every lasting kind has an entry above

/** The Alchemy tab's palette: what happens when it's drunk, one Effect for whatever lasts, and story. */
export const ALCHEMY_PALETTE: { group: string; entries: PaletteEntry[] }[] = [
  WHEN_DRUNK,
  { group: 'While it lasts', entries: [{ ...EFFECT_CHOICES[0]!, label: 'Effect', hint: 'Resistance, speed, a blessing, flight… picked on its card' }] },
  PALETTE.find(g => g.group === 'Story')!, // a group of PALETTE's above
];
export const LABEL: Record<string, string> = Object.fromEntries([...PALETTE, WHEN_DRUNK, { group: '', entries: POTION_EFFECTS }].flatMap(g => g.entries.map(e => [e.kind, e.label])));
