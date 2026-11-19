import type { Character } from "./character.ts";
import { resourceCurrent } from "./character.ts";
import type { HookSpec, Spell } from "./spells.ts";
import { actionCostFromCastingTime, parseRangeFeet } from "./spells.ts";
import { SPELL_MATERIALS } from "./spellComponents.ts";
import { hasFeature } from "../rules/features.ts";

/**
 * 2024 PHB Sorcerer Metamagic — one option per spell (two with Sorcery Incarnate while Innate Sorcery is active), paid in Sorcery Points. A spell rewrite where the option changes
 * the spell itself (Distant's range, Quickened's casting time, Subtle's components, Twinned's extra target, Transmuted's
 * damage-type pick, Extended's durations); the rest are read off `combat.metamagic` where the cast resolves (Careful and
 * Heightened at the save, Empowered at the damage roll, Seeking at the attack roll).
 * ponytail: Quickened's "not if you've cast a level 1+ spell this turn" isn't tracked; Extended doubles hook durations
 * and the duration text, not Concentration-save Advantage.
 */
export const METAMAGIC_COST: Record<string, number> = {
  "Careful Spell": 1, "Distant Spell": 1, "Empowered Spell": 1, "Extended Spell": 1, "Heightened Spell": 2,
  "Quickened Spell": 2, "Seeking Spell": 1, "Subtle Spell": 1, "Transmuted Spell": 1, "Twinned Spell": 1,
};
export const TRANSMUTABLE = ["Acid", "Cold", "Fire", "Lightning", "Poison", "Thunder"];

/** The Metamagic options picked at level-up. */
export function knownMetamagic(character: Pick<Character, "featureChoices">): string[] {
  return (character.featureChoices?.["Metamagic"] ?? []).filter(o => o in METAMAGIC_COST);
}

/** Why `option` can't shape this spell, or undefined if it can. */
export function metamagicBlocker(spell: Spell, option: string): string | undefined {
  const c = spell.combat;
  const damage = c?.onHit?.filter(e => e.type === "damage") ?? [];
  const range = spell.range.trim().toLowerCase();
  switch (option) {
    case "Careful Spell": case "Heightened Spell": return c?.save ? undefined : `${spell.name} forces no saving throw`;
    case "Distant Spell": return range !== "touch" && parseRangeFeet(spell.range) < 5 ? `${spell.name} has no range to extend` : undefined;
    case "Empowered Spell": return damage.length ? undefined : `${spell.name} deals no damage`;
    case "Extended Spell": return /\d+\s*(round|minute|hour)/i.test(spell.duration) ? undefined : `${spell.name} has no duration to extend`;
    case "Quickened Spell": return actionCostFromCastingTime(spell.castingTime) === "action" ? undefined : `${spell.name} isn't cast as an action`;
    case "Seeking Spell": return c?.resolution === "attack" ? undefined : `${spell.name} makes no attack roll`;
    case "Subtle Spell": return undefined;
    case "Transmuted Spell": return damage.some(e => TRANSMUTABLE.includes(e.damageType ?? "")) ? undefined : `${spell.name} has no Acid, Cold, Fire, Lightning, Poison or Thunder damage`;
    case "Twinned Spell": return c?.targetsScaleWithSlot ? undefined : `${spell.name} can't take one more target`;
    default: return `${option} isn't a Metamagic option`;
  }
}

const doubleDuration = (text: string) => text.replace(/(\d+)\s*(round|minute|hour)(s?)/i, (_m, n: string, unit: string) => {
  const doubled = Number(n) * 2;
  return unit.toLowerCase() === "hour" && doubled > 24 ? "24 hours" : `${doubled} ${unit}${doubled === 1 ? "" : "s"}`;
});
const doubleHook = (h: HookSpec): HookSpec => ({
  ...h,
  duration: h.duration.until === "rounds" ? { ...h.duration, rounds: (h.duration.rounds ?? 1) * 2 }
    : h.duration.until === "gameTime" ? { ...h.duration, gameSecs: Math.min(86400, (h.duration.gameSecs ?? 0) * 2) } : h.duration,
});

/** The spell as `option` shapes it — call metamagicBlocker first. */
export function applyMetamagic(spell: Spell, option: string): Spell {
  const c = spell.combat ?? { resolution: "none" as const };
  const tagged = { ...c, metamagic: [...(c.metamagic ?? []), option] };
  switch (option) {
    case "Distant Spell": {
      const touch = spell.range.trim().toLowerCase() === "touch";
      return { ...spell, range: touch ? "30 feet" : `${parseRangeFeet(spell.range) * 2} feet`, combat: tagged };
    }
    case "Quickened Spell": return { ...spell, castingTime: "Bonus Action", combat: { ...tagged, actionCostOverride: "bonusAction" } };
    case "Subtle Spell": {
      const costly = !!SPELL_MATERIALS[spell.name]?.cost;
      const kept = spell.components.split(",").map(p => p.trim()).filter(p => costly && p.startsWith("M"));
      return { ...spell, components: kept.join(", "), combat: tagged };
    }
    case "Twinned Spell": return { ...spell, combat: { ...tagged, targetsMax: (c.targetsMax ?? 1) + 1 } };
    case "Transmuted Spell":
      return { ...spell, combat: { ...tagged, onHit: c.onHit?.map(e => e.type === "damage" && TRANSMUTABLE.includes(e.damageType ?? "") ? { ...e, damageTypeOptions: TRANSMUTABLE } : e) } };
    case "Extended Spell": return { ...spell, duration: doubleDuration(spell.duration), combat: { ...tagged, hooks: c.hooks?.map(doubleHook) } };
    default: return { ...spell, combat: tagged };
  }
}

/** The spell as every option in `options` shapes it, in order. */
export const applyMetamagics = (spell: Spell, options: readonly string[]): Spell => options.reduce(applyMetamagic, spell);

/**
 * Why the character can't use these options on this spell right now, or undefined. One option, or two different ones
 * with Sorcery Incarnate (Sorcerer 7) while Innate Sorcery is active (`innateActive`); the points cover them all.
 */
export function metamagicPlanBlocker(character: Character, spell: Spell, options: readonly string[], innateActive: boolean, freeOne = false): string | undefined {
  if (options.length > 2 || (options.length === 2 && !(hasFeature(character, "Sorcery Incarnate") && innateActive))) return "Only one Metamagic option per spell";
  if (new Set(options).size !== options.length) return "Pick two different Metamagic options";
  for (const o of options) {
    const refusal = metamagicCastBlocker(character, spell, o, freeOne);
    if (refusal) return refusal;
  }
  const cost = metamagicCost(options, freeOne);
  return resourceCurrent(character, "sorceryPoints") < cost ? `Those options need ${cost} Sorcery Points` : undefined;
}

/** The Sorcery Points these options cost; `freeOne` (Sorcerer 20 Arcane Apotheosis) takes the dearest off the bill. */
export function metamagicCost(options: readonly string[], freeOne = false): number {
  const costs = options.map(o => METAMAGIC_COST[o] ?? 0);
  return costs.reduce((a, b) => a + b, 0) - (freeOne && costs.length ? Math.max(...costs) : 0);
}

/** Why the character can't use `option` on this spell right now (not known, no points, doesn't fit), or undefined. */
export function metamagicCastBlocker(character: Character, spell: Spell, option: string, free = false): string | undefined {
  if (!knownMetamagic(character).includes(option)) return `You don't know ${option}`;
  const cost = METAMAGIC_COST[option]!;
  if (!free && resourceCurrent(character, "sorceryPoints") < cost) return `${option} needs ${cost} Sorcery Point${cost === 1 ? "" : "s"}`;
  return metamagicBlocker(spell, option);
}
