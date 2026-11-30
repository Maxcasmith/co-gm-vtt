// What creature type spells and other magical effects take a creature to be (2024 Arcanist's / Nystul's Magic Aura, Mask: "Spells
// and other magical effects treat the target as if it were a creature of the chosen type"). Every spell-side type check reads
// spellTypeOf: target-type refusals, affectsOnly / autoSavesIf, effect gates (Divine Smite's Fiend/Undead), splash and senses.
import type { CreatureType } from 'shared';
import { getStateEngine } from '@/state.ts';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { Participant } from '@/domain/encounter.ts';

/** The Mask: query-only, read by spellTypeOf. */
export class MagicAuraHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly maskType: CreatureType;

  constructor(props: HookProps & { maskType: CreatureType }) {
    super(props);
    this.maskType = props.maskType;
  }

  matches(): boolean { return false; }
  apply(): void {}
}

/** The creature's real type (a hero is a Humanoid). */
export const trueTypeOf = (p: Pick<Participant, 'isPlayer' | 'creature'>): CreatureType => (p.isPlayer ? 'Humanoid' : (p.creature?.creatureType ?? 'Humanoid')) as CreatureType;

/** The type spells and magical effects treat `id` as: a Mask's, else `actual`. */
export function maskedType(cid: string, id: string, actual: CreatureType | undefined): CreatureType {
  const mask = getStateEngine(cid).getHooksOwnedBy(id, 'magicAura').find((h): h is MagicAuraHook => h instanceof MagicAuraHook);
  return mask?.maskType ?? actual ?? 'Humanoid';
}

/** maskedType for a fight participant (a hero is a Humanoid). */
export const spellTypeOf = (cid: string, p: Pick<Participant, 'id' | 'isPlayer' | 'creature'>): CreatureType => maskedType(cid, p.id, trueTypeOf(p));
