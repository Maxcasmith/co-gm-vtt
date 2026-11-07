// A magic item's power (types/magicItems.ts ItemEffect) as a one-off spell, so the spell engine casts it — targeting on the
// map, saves, damage, conditions, repeat saves — exactly as it does a spell. Built the same on both sides: the client
// aims it, the server rebuilds it from the item's design (never the client's copy) and casts it, paid by a charge.
import type { EffectSpec, HookSpec, Spell, SpellCombatMeta } from "../types/spells.ts";
import type { ItemDesign, ItemEffect, ItemPart } from "../types/magicItems.ts";

/** The save DC of an item's effects; its attack bonus is DC − 8 (the DMG's scroll and wand pairing). */
export const itemDc = (d: Pick<ItemDesign, "dc">) => d.dc ?? 13;

const flat = (dice: string) => ({ mode: "spell-slot" as const, base: dice, tiers: [] });

/** The spell an effect casts as — named after the item and the power. */
export function effectSpell(itemName: string, label: string, effect: ItemEffect, action: "action" | "bonusAction" = "action"): Spell {
  const onHit: EffectSpec[] = [
    ...(effect.damage ? [{ type: "damage" as const, damageType: effect.damage.type, scaling: flat(effect.damage.dice) }] : []),
    ...(effect.heal ? [{ type: "heal" as const, scaling: flat(effect.heal) }] : []),
    ...(effect.tempHp ? [{ type: "tempHp" as const, scaling: flat(effect.tempHp) }] : []),
    // A condition with no repeat save lasts its rounds; one with a repeat save rides the recurring hook below.
    ...(effect.condition && !effect.repeatSave ? [{ type: "condition" as const, condition: effect.condition, duration: { value: effect.rounds ?? 1, unit: "round" as const } }] : []),
  ];
  const hooks: HookSpec[] = effect.condition && effect.repeatSave && effect.save
    ? [{ type: "recurringDamage", conditionName: effect.condition, saveToEnd: { ability: effect.save }, recurringStage: "afterTurn", duration: { until: "rounds", rounds: effect.rounds ?? 10 } } as unknown as HookSpec]
    : [];
  const fromSelf = !effect.rangeFt;
  const combat: SpellCombatMeta = {
    resolution: effect.save ? "save" : effect.target === "self" || effect.heal || effect.tempHp ? "none" : "auto",
    ...(effect.save ? { save: { ability: effect.save, halfOnSave: !!effect.damage } } : {}),
    ...(effect.target === "area" && effect.area ? { area: { shape: effect.area.shape, size: effect.area.sizeFt, origin: fromSelf ? "self" as const : "point" as const } } : {}),
    ...(onHit.length ? { onHit } : {}),
    ...(hooks.length ? { hooks } : {}),
    ...(effect.target === "ranged" || effect.target === "touch" ? { targetsMin: 1, targetsMax: 1 } : {}),
  } as SpellCombatMeta;
  const range = effect.target === "self" ? "Self" : effect.target === "touch" ? "Touch" : effect.target === "area" && fromSelf ? "Self" : `${effect.rangeFt ?? 30} feet`;
  return {
    name: `${itemName}: ${label}`, source: "Item", level: 1, levelLabel: "1st", castingTime: action === "bonusAction" ? "Bonus Action" : "Action",
    duration: effect.rounds && effect.rounds > 1 ? `${Math.round(effect.rounds / 10) || 1} minute` : "Instantaneous", school: "Evocation",
    range, components: "", classes: [], text: label, atHigherLevels: "", isRitual: false, combat,
  };
}

/** A power part's spell. */
export const powerSpell = (itemName: string, p: Extract<ItemPart, { kind: "power" }>) => effectSpell(itemName, p.name, p.effect, p.action);
