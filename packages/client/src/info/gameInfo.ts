// The Info column of the Shortcuts and Info overlay (Max, 2026-11-12): the 2024 SRD rules the game runs on, in groups,
// then the Conditions and the body-part combat system. Every number the game owns is read from where the game keeps it
// (DC_TIERS, PART_KIND_RULES, WEAPON_MASTERIES, CONDITION_INFO, AMMO_HEADS), so this can't drift from the rules it
// describes. "Here:" lines say where this game plays a rule its own way. Change a line here when its rule changes.
import { AMMO_HEAD_COST, AMMO_HEADS, AMMO_HEAD_KEYS, BODY_PART_KINDS, CONDITION_INFO, DC_TIERS, PART_KIND_RULES, WEAPON_MASTERIES } from 'shared';

export interface InfoEntry { name: string; text: string; here?: string | undefined }
interface InfoGroup { title: string; entries: InfoEntry[] }

const tiers = Object.entries(DC_TIERS).map(([t, dc]) => `${t} ${dc}`).join(', ');

const pct = (n: number) => `${Math.round(n * 100)}%`;
const partLine = (kind: (typeof BODY_PART_KINDS)[number]) => {
  const r = PART_KIND_RULES[kind];
  const broken = [
    r.acOnBreak ? `AC ${r.acOnBreak}` : '',
    r.speedOnBreak ? `Speed ×${r.speedOnBreak}` : '',
    r.disadvantageOnBreak === 'attacks' ? 'Disadvantage on every attack' : r.disadvantageOnBreak === 'weapon' ? 'Disadvantage on weapon attacks, and loses what it held' : '',
  ].filter(Boolean).join(', ');
  return `HP ${pct(r.hpShare)} of the creature's, +${r.acMod} AC to aim at. Broken: ${broken || 'loses what it held'}.`;
};

export const GAME_INFO: InfoGroup[] = [
  {
    title: 'D20 Tests',
    entries: [
      { name: 'The roll', text: 'Ability checks, saving throws and attack rolls: roll a d20, add the ability modifier and your Proficiency Bonus if proficient, and meet or beat the target number (a DC, or an AC).' },
      { name: 'Advantage and Disadvantage', text: 'Advantage: roll two d20s and keep the higher. Disadvantage: keep the lower. Any number of each cancel out to a straight roll.' },
      { name: 'Difficulty', text: 'The DM sets a Difficulty Class for every check.', here: `Every roll has a DC, from four tiers — ${tiers} — and dim light or darkness where you stand raises it.` },
      { name: 'Natural 20 and 1', text: 'On an attack roll, a 20 on the die always hits (a Critical Hit) and a 1 always misses. Checks and saves have no automatic results.' },
    ],
  },
  {
    title: 'Your Turn',
    entries: [
      { name: 'Initiative', text: 'A fight begins with everyone rolling Initiative (a Dexterity check); turns go from highest to lowest, round after round.' },
      { name: 'What you get', text: 'On your turn: one action, one Bonus Action if something gives you one, and movement up to your Speed, split up as you like. Once per round, between turns, a Reaction.' },
      { name: 'Actions', text: 'Attack, Dash (double movement), Disengage (no Opportunity Attacks against you), Dodge (attacks against you have Disadvantage), Help, Hide (DC 15 Stealth), Influence, Magic (a spell or magic item), Ready, Search, Study, Utilize (an object).' },
    ],
  },
  {
    title: 'Attacks and Damage',
    entries: [
      { name: 'Critical Hits', text: "Roll the attack's damage dice twice and add the modifiers once." },
      { name: 'Cover', text: 'Half cover: +2 to AC and Dexterity saves. Three-quarters: +5. Total cover: you can\'t be targeted directly.' },
      { name: 'Ranged attacks up close', text: 'A ranged attack has Disadvantage while an enemy you can see is within 5 ft of you, and beyond a weapon\'s normal range (out to its long range).' },
      { name: 'Resistance and Vulnerability', text: 'Resistance halves damage of that type (rounded down); Vulnerability doubles it; Immunity stops it.' },
      { name: 'Weapon Mastery', text: Object.entries(WEAPON_MASTERIES).map(([m, t]) => `${m}: ${t}`).join(' ') },
      {
        name: 'Special ammunition',
        text: `Elemental heads for arrows, bolts, sling bullets and needles, ${AMMO_HEAD_COST} gp a piece. Fire one from your inventory with the weapon that shoots it: the burst goes off where it lands, hit or miss. ${AMMO_HEAD_KEYS.map(k => `${AMMO_HEADS[k].label}: ${AMMO_HEADS[k].effect}`).join(' ')}`,
      },
    ],
  },
  {
    title: 'Movement and Position',
    entries: [
      { name: 'Difficult terrain', text: 'Each foot of movement costs 1 extra foot.' },
      { name: 'Opportunity Attacks', text: 'Leaving a creature\'s reach lets it make one melee attack against you with its Reaction — unless you Disengaged, or something else moved you.' },
      { name: 'Grapple and Shove', text: 'In place of one attack: the target makes a Strength or Dexterity save against your DC (8 + Strength modifier + Proficiency Bonus) or is Grappled, or pushed 5 ft, or knocked Prone.' },
      { name: 'Height', text: 'A fall deals 1d6 Bludgeoning per 10 ft.', here: 'Height counts for reach, range, areas and ground hazards. A flyer is out of reach of what can\'t reach that high.' },
    ],
  },
  {
    title: 'Hit Points, Dying and Healing',
    entries: [
      { name: 'Hit Points', text: 'Damage takes Hit Points; healing gives them back, never above your maximum. Temporary Hit Points take damage first, don\'t stack, and are gone after a Long Rest.' },
      { name: 'Dropping to 0', text: 'You fall Unconscious and start Death Saving Throws: a d20 at the start of each turn, 10 or higher a success. Three successes and you stabilise; three failures and you die. A 20 brings you back with 1 HP; a 1 counts as two failures.' },
      { name: 'Instant death', text: 'Damage that leaves you at 0 with as much left over as your Hit Point maximum kills outright.' },
    ],
  },
  {
    title: 'Resting',
    entries: [
      { name: 'Short Rest', text: 'An hour: spend Hit Dice to heal, rolling each and adding your Constitution modifier.' },
      { name: 'Long Rest', text: 'Eight hours: regain all Hit Points, half your Hit Dice and your spell slots, and lose a level of Exhaustion.', here: 'The party eats from a shared food pot — a day\'s food per hero resting.' },
    ],
  },
  {
    title: 'Spellcasting',
    entries: [
      { name: 'Spell slots', text: 'A spell of level 1 or higher uses a slot of its level or higher; a higher slot can make it stronger. Cantrips cost nothing. Slots come back on a Long Rest.' },
      { name: 'Components', text: 'Verbal: you must speak. Somatic: a free hand. Material: the item, or a component pouch or spellcasting focus in its place — unless it has a cost or is used up.' },
      { name: 'Concentration', text: CONDITION_INFO.Concentrating.text },
      { name: 'Rituals', text: 'A spell with the Ritual tag can be cast without a slot by taking 10 minutes longer.' },
      { name: 'Areas', text: 'A cone, cube, cylinder, line, sphere or emanation: everyone in it is affected, usually with a save.' },
    ],
  },
  {
    title: 'Vision and Light',
    entries: [
      { name: 'Light', text: 'Bright light: you see normally. Dim light is Lightly Obscured: Disadvantage on Wisdom (Perception) checks that need sight. Darkness is Heavily Obscured: you are effectively Blinded looking into it.' },
      { name: 'Darkvision', text: 'Within its range you see dim light as bright and darkness as dim.' },
      { name: 'Unseen', text: 'Attacking someone you can\'t see gives Disadvantage; being unseen by your target gives Advantage.' },
    ],
  },
  {
    title: 'Conditions',
    entries: Object.entries(CONDITION_INFO).sort(([a], [b]) => a.localeCompare(b)).map(([name, c]) => ({ name, text: c.text, here: c.here})),
  },
  {
    title: 'Body-Part Combat',
    entries: [
      { name: 'Aiming', text: 'While aiming a weapon or an attack spell, right-click an enemy to pick a part: you roll against its AC plus the part\'s. A plain click rolls against the body, and a hit lands on a random unbroken part.' },
      { name: 'Damage', text: 'A hit on a part runs down the part\'s own HP and the creature\'s, for the full amount. At 0 the part breaks, once. A headshot on a two-legged creature deals 1d4 more.' },
      ...BODY_PART_KINDS.map(k => ({ name: k[0]!.toUpperCase() + k.slice(1), // kinds are non-empty words
        text: partLine(k) })),
    ],
  },
];

/** CC-BY 4.0 notice the SRD 5.2.1 asks for wherever its material is used. */
export const SRD_ATTRIBUTION = 'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';
