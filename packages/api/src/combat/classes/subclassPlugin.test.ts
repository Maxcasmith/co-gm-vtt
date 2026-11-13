// Feature-keyed subclass plug-in (shared/src/rules/features.ts): mechanics follow the feature, not the subclass name.
//   npx vitest run src/combat/classes/subclassPlugin.test.ts   (from packages/api)
import { describe, it } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ABILITY_DEFS, SUBCLASSES, featureSource, hasFeature, ownsAbility, resourceMax } from 'shared';

describe('subclass plug-in', () => {
  it('features, pools and abilities follow the feature a subclass lists', () => {
    const hero = (classes: Character["classes"]) => ({ class: classes![0]!.class, level: classes!.reduce((n, c) => n + c.level, 0), classes, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 10 } }) as Character;

    // SRD subclass: Berserker 3 has Frenzy, Berserker 2 (no subclass yet) and a Champion don't.
    assert.ok(hasFeature(hero([{ class: "Barbarian", level: 3, subclass: "Path of the Berserker" }]), "Frenzy"));
    assert.ok(!hasFeature(hero([{ class: "Barbarian", level: 2 }]), "Frenzy"));
    assert.ok(!hasFeature(hero([{ class: "Fighter", level: 3, subclass: "Champion" }]), "Frenzy"));
    // Class features count too, at the class's own level, from any class in a multiclass.
    const multi = hero([{ class: "Fighter", level: 4 }, { class: "Rogue", level: 1 }]);
    assert.deepStrictEqual(featureSource(multi, "Sneak Attack"), { class: "Rogue", level: 1 });
    assert.ok(!hasFeature(hero([{ class: "Barbarian", level: 1 }]), "Reckless Attack"));

    // A homebrew subclass plugs in by data alone: listing Frenzy and Wholeness of Body grants their pool and gates.
    SUBCLASSES["Barbarian"]!.push({
      name: "Path of the Test", short: "Test", class: "Barbarian", source: "srd", description: "Homebrew fixture.",
      levels: { 3: { features: [{ name: "Frenzy", description: "" }, { name: "Wholeness of Body", description: "" }] } },
    });
    const homebrew = hero([{ class: "Barbarian", level: 3, subclass: "Path of the Test" }]);
    assert.ok(hasFeature(homebrew, "Frenzy"));
    assert.ok(resourceMax(homebrew, "wholenessOfBody") > 0, "pool follows the feature");
    // Swapping the subclass swaps the mechanics.
    assert.strictEqual(resourceMax(hero([{ class: "Barbarian", level: 3, subclass: "Path of the Berserker" }]), "wholenessOfBody"), 0);
    assert.strictEqual(resourceMax(hero([{ class: "Monk", level: 6, subclass: "Warrior of the Open Hand" }]), "wholenessOfBody"), 2);
    assert.strictEqual(resourceMax(hero([{ class: "Monk", level: 5, subclass: "Warrior of the Open Hand" }]), "wholenessOfBody"), 0, "level gate comes from the table");
    SUBCLASSES["Barbarian"]!.pop();

    // AbilityDef.feature reads the same way.
    const fake = { ...ABILITY_DEFS["recklessAttack"]!, feature: "Frenzy" };
    assert.ok(ownsAbility(hero([{ class: "Barbarian", level: 3, subclass: "Path of the Berserker" }]), fake));
    assert.ok(!ownsAbility(hero([{ class: "Barbarian", level: 3 }]), fake));
  });
});
