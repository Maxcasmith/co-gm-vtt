// A building's premise (docs/CO-GM.md, chunk 4b): one roll on the establishment tables for a building the GM drew — the
// same tables a full-AI town rolls when the party walks in somewhere (establishments/). Seeded by the town, the building
// and the try, so a premise reads the same until the GM rolls again, and accepting it saves exactly what was shown.
import { seededRandom, type TownMap } from 'shared';
import { exterior, labelOf, randomType, rollEstablishment } from '../establishments/index.ts';

export interface Premise { type: string; label: string; lifestyle: string; exterior: string }

/** Try `n` of building `building`'s premise: its kind and everything rolled for it. */
export function rollPremise(town: Pick<TownMap, 'seed' | 'tier'>, building: number, n: number) {
  const key = `${town.seed}:premise:b${building}:${n}`;
  const type = randomType(seededRandom(key));
  return { type, est: rollEstablishment(key, type, town.tier) };
}

/** What the GM is shown: "a cafe (wealthy) — sound, … — …". */
export function premiseFor(town: Pick<TownMap, 'seed' | 'tier'>, building: number, n: number): Premise {
  const { type, est } = rollPremise(town, building, n);
  return { type: type.type, label: labelOf(type), lifestyle: est.lifestyle, exterior: exterior(est) };
}
