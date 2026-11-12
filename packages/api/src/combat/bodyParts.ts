import type { BodyPartKind, EnemyStatBlock } from 'shared';
import { PART_KIND_RULES, partSpecsFor } from 'shared';

/**
 * Body parts — a targeted attack ("I swing at the goblin's sword arm") hits a part and the body together: the part's
 * own HP runs down, and every point also comes off the creature's HP (the body never has a part of its own). At 0 the
 * part breaks, once, and its kind's effects land on the whole creature (combat/runtime/damage.ts breakPart).
 *
 * Everything numeric comes from the kind, never from a stat block: a model only names parts and says which abilities
 * they carry (a boss's eye stalk holds its Petrifying Ray). Pure — no engine, safe for Creature to import.
 */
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

/** Its parts (shared partSpecsFor) with HP and AC modifier from their kinds. */
export function partsFor(block: Pick<EnemyStatBlock, 'bodyPlan' | 'creatureType' | 'parts' | 'hp' | 'weakness'>): BodyPart[] {
  const specs = partSpecsFor(block);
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

/** The part a hit lands on: the one aimed at, else (an untargeted hit) an unbroken part at random. Absent = the body alone. */
export function partStruck(parts: BodyPart[], aimed: BodyPart | undefined): BodyPart | undefined {
  if (aimed) return aimed;
  const whole = parts.filter(p => !p.broken);
  return whole[Math.floor(Math.random() * whole.length)];
}
