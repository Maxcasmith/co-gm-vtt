import type { ClassProgression } from "./common.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, HALF_CASTER_PREPARED, steps, subclassLevel } from "./common.ts";

// Artificer is not in SRD 5.2.1 (Eberron: Forge of the Artificer, 2025) — the whole class is
// dev-only (NON_SRD_CLASSES in srd.ts) and has no subclass yet, so its level-3 pick is skipped.
export const artificer: ClassProgression = {
  cantrips: steps([2, 1], [3, 10], [4, 14]),
  prepared: HALF_CASTER_PREPARED,
  columns: [
    { label: "Plans Known", values: steps<string | number>(["—", 1], [4, 2], [5, 6], [6, 10], [7, 14], [8, 18]) },
    { label: "Magic Items", values: steps<string | number>(["—", 1], [2, 2], [3, 6], [4, 10], [5, 14], [6, 18]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Spellcasting", description: "You've studied the workings of magic and can cast Artificer spells. Intelligence is your spellcasting ability. You prepare spells from the Artificer spell list each long rest." },
        { name: "Tinker's Magic", description: "You know the Mending cantrip. As a Magic action while holding Tinker's Tools, you can create one mundane item (Rope, Caltrops, a Grappling Hook, and more) in an unoccupied space within 5 feet of yourself. The item lasts until you finish a Long Rest, then vanishes. Usable a number of times equal to your Intelligence modifier (minimum of once) per Long Rest." },
      ],
    },
    2: { features: [{ name: "Replicate Magic Item", description: "You learn plans for magic items and can create them during a Long Rest with Tinker's Tools. The Plans Known and Magic Items columns show how many plans you know and how many of your items can exist at once." }] },
    3: subclassLevel("Artificer"),
    4: ASI_LEVEL,
    5: { features: [] },
    6: { features: [{ name: "Magic Item Tinker", description: "You can charge a magic item you made by expending a spell slot, drain one into a spell slot, or transmute it into another item from your plans." }] },
    7: { features: [{ name: "Flash of Genius", description: "When you or a creature within 30 feet fails an ability check or saving throw, you can take a Reaction to add your Intelligence modifier to the roll. Uses equal to your Intelligence modifier (minimum 1) per Long Rest." }] },
    8: ASI_LEVEL,
    9: { features: [] },
    10: { features: [{ name: "Magic Item Adept", description: "You can attune to up to four magic items at once." }] },
    11: { features: [{ name: "Spell-Storing Item", description: "You can store a level 1-3 Artificer spell in a weapon or Spellcasting Focus; a creature holding it can cast the stored spell a number of times equal to twice your Intelligence modifier." }] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [{ name: "Advanced Artifice", description: "You can attune to up to five magic items at once, and you regain a use of Flash of Genius when you finish a Short Rest." }] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Magic Item Master", description: "You can attune to up to six magic items at once." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Soul of Artifice", description: "You gain +1 to all saving throws per magic item you're attuned to, and when you're reduced to 0 Hit Points you can end one attunement to drop to 1 Hit Point instead." }] },
  },
};
