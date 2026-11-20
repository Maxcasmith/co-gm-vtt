// Every class and level, played the way LevelUpScreen plays it: pick into each section (optional swaps too), pruning after
// every click. Catches picks that vanish (an option that stops being offered once chosen), dead-end sections and apply crashes.
// `npx tsx src/rules/levelUp.sweep.selfcheck.ts` from packages/api.
import assert from "node:assert";
import type { Character, LevelUpContext, PickSection, Picks } from "shared";
import { ABILITIES_ID, ALL_SOURCES, CLASSES, SUBCLASSES, applyLevelUp, levelUpComplete, levelUpPicksError, levelUpSections } from "shared";
import { ALL_SPELLS } from "../routes/spells.ts";

const prune = (sections: PickSection[], picks: Picks): Picks => Object.fromEntries(sections.flatMap(s => {
  const kept = (picks[s.id] ?? []).filter(v => s.kind === ABILITIES_ID || s.options.some(o => o.name === v));
  return kept.length ? [[s.id, kept]] : [];
}));

let runs = 0;
for (const className of CLASSES) {
  const subclass = (SUBCLASSES[className] ?? [])[0]?.name;
  for (let from = 1; from < 20; from++) {
    const character = {
      id: "c", campaignId: "x", name: "H", species: "Human", background: "Soldier", class: className,
      classes: [{ class: className, level: from, ...(from >= 3 && subclass ? { subclass } : {}) }], level: from,
      stats: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 }, skillProficiencies: ["Arcana"], password: "", portraitPath: "", tokenPath: "", createdAt: "",
    } as Character;
    const ctx: LevelUpContext = { character, classes: character.classes!, className, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const where = `${className} ${from}→${from + 1}`;
    let picks: Picks = {};
    for (let pass = 0; pass < 12; pass++) {
      const sections = levelUpSections(ctx, picks);
      const open = sections.find(s => s.id !== ABILITIES_ID && (picks[s.id]?.length ?? 0) < s.count && s.options.some(o => !o.disabledReason && !picks[s.id]?.includes(o.name)));
      if (!open) break;
      for (const o of open.options.filter(o => !o.disabledReason).slice(0, open.count - (picks[open.id]?.length ?? 0))) {
        const next = { ...picks, [open.id]: [...(picks[open.id] ?? []), o.name] };
        const kept = prune(levelUpSections(ctx, next), next);
        assert.ok(kept[open.id]?.includes(o.name), `${where}: picking ${o.name} in "${open.title}" vanished`);
        picks = kept;
      }
    }
    const sections = levelUpSections(ctx, picks);
    // ASI-style sections: fill with the first allowed scores.
    const asi = sections.find(s => s.kind === ABILITIES_ID);
    if (asi) picks = { ...picks, [asi.id]: asi.options.slice(0, 1).flatMap(o => Array(asi.count).fill(o.name) as string[]) };
    const final = levelUpSections(ctx, picks);
    const error = levelUpPicksError(final, picks);
    assert.ok(!error || /still missing/.test(error) && !levelUpComplete(final, picks), `${where}: ${error}`);
    if (!error) { applyLevelUp(ctx, picks); runs++; }
  }
}
console.log(`levelUp.sweep: ${runs} level-ups played clean`);
