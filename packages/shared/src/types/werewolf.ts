import type { Character } from "./character.ts";
import { statMod } from "./character.ts";
import type { Item } from "./items.ts";

/**
 * Cursed Blood (homebrew Origin feat, the Lycanthrope background): the werewolf form. Like Wild Shape (wildShape.ts) it
 * swaps onto the sheet — Claws in both hands, so the Action swing and the Bonus Action off-hand swing both use them —
 * and puts back what it replaced when it ends. AC reads `character.werewolf` (calcACBreakdown). The combat side
 * (resistance, regeneration, losing control) is api combat/runtime/werewolf.ts.
 */
export const CURSED_BLOOD = "Cursed Blood";
/** The natural weapon the form puts in both hands. */
export const WEREWOLF_CLAWS_ID = "werewolf-claws";
/** Claws' Mastery property — usable without a Weapon Mastery pick (activeMastery). */
export const WEREWOLF_CLAWS_MASTERY = "Vex";

export interface WerewolfState {
  /** Below half HP the curse has the wheel: the engine plays the turn (attacking the nearest creature, friend or foe). */
  forced: boolean;
  original: { mainHand: string | undefined; offHand: string | undefined };
}

/** 10 + Con + Dex while in werewolf form. */
export function werewolfAc(character: Pick<Character, "stats">): number {
  return 10 + statMod(character.stats.con) + statMod(character.stats.dex);
}

/** At or below this the curse takes over: under half the Hit Point maximum. */
export function belowHalfHp(currentHp: number, maxHp: number): boolean {
  return currentHp < maxHp / 2;
}

/** The sheet in werewolf form: Claws (1d6 Slashing, Finesse + Light, Vex) in both hands. */
export function enterWerewolfPatch(character: Character, forced: boolean): Pick<Character, "inventory" | "equipment" | "werewolf"> {
  if (character.werewolf) return { inventory: character.inventory, equipment: character.equipment, werewolf: { ...character.werewolf, forced } };
  const claws = {
    id: WEREWOLF_CLAWS_ID, type: "weapon", name: "Werewolf Claws", description: "Cursed Blood: the werewolf's claws.", quantity: 2,
    damage: "1d6", damageType: "Slashing", attackBonus: 0, range: 5, properties: ["natural", "light", "finesse"], isFinesse: true,
    mastery: WEREWOLF_CLAWS_MASTERY,
  } as unknown as Item;
  return {
    inventory: [...(character.inventory ?? []).filter(i => i.id !== WEREWOLF_CLAWS_ID), claws],
    equipment: { ...character.equipment, mainHand: WEREWOLF_CLAWS_ID, offHand: WEREWOLF_CLAWS_ID },
    werewolf: { forced, original: { mainHand: character.equipment?.mainHand, offHand: character.equipment?.offHand } },
  };
}

/** The real sheet back: hands as they were, the Claws gone. */
export function leaveWerewolfPatch(character: Character): Character {
  const ww = character.werewolf;
  if (!ww) return character;
  const { werewolf: _gone, ...rest } = character;
  return {
    ...rest,
    inventory: (character.inventory ?? []).filter(i => i.id !== WEREWOLF_CLAWS_ID),
    equipment: { ...character.equipment, mainHand: ww.original.mainHand, offHand: ww.original.offHand },
  } as Character;
}
