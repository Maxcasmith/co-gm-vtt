import type { BodyPartKind, BodyPartSpec, BodyPlan, CreatureType, EnemyStatBlock } from 'shared';
import { BODY_PART_KINDS } from 'shared';

/**
 * Body parts — a targeted attack ("I swing at the goblin's sword arm") hits a part and the body together: the part's
 * own HP runs down, and every point also comes off the creature's HP (the body never has a part of its own). At 0 the
 * part breaks, once, and its kind's effects land on the whole creature (combat/runtime/damage.ts breakPart).
 *
 * Everything numeric comes from the kind, never from a stat block: a model only names parts and says which abilities
 * they carry (a boss's eye stalk holds its Petrifying Ray). Pure — no engine, safe for Creature to import.
 */
export interface PartKindRules {
  /** Share of the creature's max HP the part has. */
  hpShare: number;
  /** Added to AC for an attack aimed at it — a small fast target is harder to hit. */
  acMod: number;
  /** Whole-creature AC change once broken (a crippled creature is easier to hit everywhere). */
  acOnBreak: number;
  /** Speed multiplier once broken; absent = speed untouched. */
  speedOnBreak?: number;
  /** Disadvantage once broken: 'attacks' on every attack roll, 'weapon' on weapon attacks only. */
  disadvantageOnBreak?: 'attacks' | 'weapon';
}

export const PART_KIND_RULES: Record<BodyPartKind, PartKindRules> = {
  head:      { hpShare: 0.25, acMod: 5, acOnBreak: -2, disadvantageOnBreak: 'attacks' },
  arm:       { hpShare: 0.25, acMod: 2, acOnBreak: -1, disadvantageOnBreak: 'weapon' },
  leg:       { hpShare: 0.3,  acMod: 1, acOnBreak: -1, speedOnBreak: 0.5 },
  wing:      { hpShare: 0.25, acMod: 2, acOnBreak: -1, speedOnBreak: 0.5 },
  tail:      { hpShare: 0.2,  acMod: 2, acOnBreak: -1 },
  appendage: { hpShare: 0.15, acMod: 3, acOnBreak: 0 },
};

const ANATOMY: Record<BodyPlan, BodyPartSpec[]> = {
  biped: [
    { name: 'head', kind: 'head' },
    { name: 'left arm', kind: 'arm' }, { name: 'right arm', kind: 'arm' },
    { name: 'left leg', kind: 'leg' }, { name: 'right leg', kind: 'leg' },
  ],
  quadruped: [
    { name: 'head', kind: 'head' },
    { name: 'left front leg', kind: 'leg' }, { name: 'right front leg', kind: 'leg' },
    { name: 'left back leg', kind: 'leg' }, { name: 'right back leg', kind: 'leg' },
    { name: 'tail', kind: 'tail' },
  ],
  winged: [
    { name: 'head', kind: 'head' },
    { name: 'left wing', kind: 'wing' }, { name: 'right wing', kind: 'wing' },
    { name: 'left leg', kind: 'leg' }, { name: 'right leg', kind: 'leg' },
    { name: 'tail', kind: 'tail' },
  ],
  serpent: [{ name: 'head', kind: 'head' }, { name: 'tail', kind: 'tail' }],
  amorphous: [],
};

const PLAN_BY_TYPE: Record<CreatureType, BodyPlan> = {
  Humanoid: 'biped', Giant: 'biped', Fiend: 'biped', Celestial: 'biped', Fey: 'biped', Undead: 'biped', Construct: 'biped',
  Beast: 'quadruped', Monstrosity: 'quadruped',
  Dragon: 'winged',
  Ooze: 'amorphous', Elemental: 'amorphous', Plant: 'amorphous', Aberration: 'amorphous',
};

/** Its own plan, else a guess from its type (a stat block written before body plans existed). */
export function bodyPlanFor(block: Pick<EnemyStatBlock, 'bodyPlan' | 'creatureType'>): BodyPlan {
  return block.bodyPlan ?? PLAN_BY_TYPE[block.creatureType ?? 'Humanoid'];
}

export interface BodyPart {
  name: string;
  kind: BodyPartKind;
  maxHp: number;
  hp: number;
  acMod: number;
  /** attacks[] / actions[] names this part carries — gone once it breaks. */
  holds: string[];
  broken: boolean;
}

/** The anatomy for its plan, with a boss's own parts laid over it: same name replaces, a new name is added. */
export function partsFor(block: Pick<EnemyStatBlock, 'bodyPlan' | 'creatureType' | 'parts' | 'hp' | 'weakness'>): BodyPart[] {
  const specs = [...ANATOMY[bodyPlanFor(block)]];
  for (const own of block.parts ?? []) {
    if (!BODY_PART_KINDS.includes(own.kind)) continue;
    const at = specs.findIndex(s => s.name.toLowerCase() === own.name.toLowerCase());
    if (at >= 0) specs[at] = own; else specs.push(own);
  }
  // A boss weak in one part (dungeon/bossKit.ts) has it break at half the usual HP.
  const fragile = block.weakness?.kind === 'part' ? block.weakness.part.toLowerCase() : undefined;
  return specs.map(s => {
    const maxHp = Math.max(1, Math.round(block.hp * PART_KIND_RULES[s.kind].hpShare * (s.name.toLowerCase() === fragile ? 0.5 : 1)));
    return { name: s.name, kind: s.kind, maxHp, hp: maxHp, acMod: PART_KIND_RULES[s.kind].acMod, holds: s.holds ?? [], broken: false };
  });
}

/** The part a free-text name means ("its sword arm" → right arm is the model's job; this matches the exact or contained name). */
export function findPart(parts: BodyPart[], name: string | undefined): BodyPart | undefined {
  const want = name?.trim().toLowerCase();
  if (!want || want === 'body' || want === 'torso') return undefined;
  return parts.find(p => p.name.toLowerCase() === want) ?? parts.find(p => want.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(want));
}
