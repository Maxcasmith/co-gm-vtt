// Level-up picks and the patch they produce (levelUp.ts) — no test framework in this repo, so this
// is the one runnable check: `npx tsx src/rules/levelUp.selfcheck.ts` from packages/api.
import assert from "node:assert";
import type { Character, CharacterClassLevel, LevelUpContext, Picks, Spell } from "shared";
import { ALL_SOURCES, ABILITIES_ID, ABILITY_DEFS, classOrderOf, effectiveArmorTraining, effectiveWeaponProfs, hitDiceLeft, hitDicePool, ownsAbility, spellcastingAbilityFor, applyLevelUp, levelUpComplete, levelUpHitPoints, levelUpPicksError, levelUpSections, proficiencyBonusForLevel } from "shared";

const spell = (name: string, level: number, classes: string[], extra: Partial<Spell> = {}): Spell => ({
  name, source: "", level, levelLabel: "", castingTime: "Action", duration: "", school: "Evocation", range: "60 feet",
  components: "V", classes, text: "", atHigherLevels: "", isRitual: false, ...extra,
});
const SPELLS: Spell[] = [
  spell("Fire Bolt", 0, ["Wizard", "Sorcerer"]), spell("Ray of Frost", 0, ["Wizard", "Sorcerer"]), spell("Mage Hand", 0, ["Wizard", "Warlock"]),
  spell("Sacred Flame", 0, ["Cleric"]), spell("Guidance", 0, ["Cleric", "Druid"]), spell("Light", 0, ["Cleric", "Wizard"]),
  spell("Magic Missile", 1, ["Wizard"]), spell("Shield", 1, ["Wizard", "Sorcerer"]), spell("Sleep", 1, ["Wizard"]),
  spell("Detect Magic", 1, ["Wizard", "Cleric"], { isRitual: true }), spell("Find Familiar", 1, ["Wizard"], { isRitual: true }),
  spell("Misty Step", 2, ["Wizard", "Sorcerer", "Warlock"]), spell("Mass Suggestion", 6, ["Warlock", "Wizard"]), spell("Eyebite", 6, ["Warlock"]),
  spell("Hex", 1, ["Warlock"]), spell("Eldritch Blast", 0, ["Warlock"]),
];

function char(classes: CharacterClassLevel[], extra: Partial<Character> = {}): Character {
  return {
    id: "c", campaignId: "x", name: "Hero", species: "Human", background: "Soldier", class: classes[0]!.class, classes,
    level: classes.reduce((a, c) => a + c.level, 0), stats: { str: 16, dex: 14, con: 14, int: 16, wis: 12, cha: 13 },
    skillProficiencies: ["Arcana", "Athletics", "History"], password: "", portraitPath: "", tokenPath: "", createdAt: "", ...extra,
  };
}
const ctx = (character: Character, className: string): LevelUpContext => ({ character, classes: character.classes!, className, allSpells: SPELLS, enabledSources: ALL_SOURCES });
const ids = (c: LevelUpContext, picks: Picks = {}) => levelUpSections(c, picks).map(s => s.id);

// Fighter 3 → 4: Ability Score Improvement, a fourth Weapon Mastery, and the optional Fighting Style swap. ASI is +2 total, the same score twice allowed.
{
  const c = ctx(char([{ class: "Fighter", level: 3, subclass: "Champion" }], { fightingStyle: "Defense", featureChoices: { "Weapon Mastery": ["Longsword", "Dagger", "Shortbow"] } }), "Fighter");
  assert.deepStrictEqual(ids(c), ["feat", "option:Weapon Mastery", "replace:Fighting Style"]);
  const masteryOptions = levelUpSections(c, {})[1]!.options.map(o => o.name);
  assert.ok(masteryOptions.includes("Greatsword") && !masteryOptions.includes("Longsword"), "a kind you've mastered isn't offered again");
  const featOptions = levelUpSections(c, {})[0]!.options.map(o => o.name);
  assert.ok(featOptions.includes("Grappler") && featOptions.includes("Archery"), "general feats + unowned Fighting Style feats");
  assert.ok(!featOptions.includes("Defense"), "a style you have isn't offered again");
  assert.ok(!featOptions.includes("Boon of Fate"), "Epic Boons wait for 19");
  const picks: Picks = { feat: ["Ability Score Improvement"] };
  assert.deepStrictEqual(ids(c, picks), ["feat", ABILITIES_ID, "option:Weapon Mastery", "replace:Fighting Style"]);
  assert.ok(!levelUpComplete(levelUpSections(c, picks), picks));
  const done = { ...picks, [ABILITIES_ID]: ["str", "str"], "option:Weapon Mastery": ["Greatsword"] };
  assert.ok(levelUpComplete(levelUpSections(c, done), done));
  const out = applyLevelUp(c, done);
  assert.deepStrictEqual(out.featureChoices?.["Weapon Mastery"], ["Longsword", "Dagger", "Shortbow", "Greatsword"]);
  assert.strictEqual(out.stats.str, 18);
  assert.deepStrictEqual(out.feats, ["Ability Score Improvement"]);
  assert.deepStrictEqual(out.classes, [{ class: "Fighter", level: 4, subclass: "Champion" }]);
  // Grappler: +1 Str or Dex.
  const grappler = applyLevelUp(c, { feat: ["Grappler"], [ABILITIES_ID]: ["dex"] });
  assert.strictEqual(grappler.stats.dex, 15);
  assert.deepStrictEqual(levelUpSections(c, { feat: ["Grappler"] })[1]!.options.map(o => o.name), ["str", "dex"]);
  // ASI caps at 20.
  const strong = ctx(char([{ class: "Fighter", level: 3 }], { stats: { str: 20, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }), "Fighter");
  assert.strictEqual(applyLevelUp(strong, { feat: ["Ability Score Improvement"], [ABILITIES_ID]: ["str", "str"] }).stats.str, 20);
}

// Fighter 2 → 3: subclass pick, stored on the class entry; Champion has no level-3 picks.
{
  const c = ctx(char([{ class: "Fighter", level: 2 }]), "Fighter");
  assert.deepStrictEqual(ids(c), ["subclass"]);
  assert.deepStrictEqual(applyLevelUp(c, { subclass: ["Champion"] }).classes, [{ class: "Fighter", level: 3, subclass: "Champion" }]);
}

// Paladin 1 → 2: Fighting Style or Blessed Warrior (→ two Cleric cantrips); Divine Smite always prepared as Paladin's Smite.
{
  const c = ctx(char([{ class: "Paladin", level: 1 }], { spells: ["Bless"], spellSources: { Bless: "Paladin" } }), "Paladin");
  assert.deepStrictEqual(ids(c), ["fs:Fighting Style (Paladin)", "spells"]);
  const bw: Picks = { "fs:Fighting Style (Paladin)": ["Blessed Warrior"] };
  assert.deepStrictEqual(ids(c, bw), ["fs:Fighting Style (Paladin)", "spell:Blessed Warrior", "spells"]);
  assert.deepStrictEqual(levelUpSections(c, bw)[1]!.options.map(o => o.name), ["Guidance", "Light", "Sacred Flame"]);
  const out = applyLevelUp(c, { ...bw, "spell:Blessed Warrior": ["Guidance", "Sacred Flame"], spells: [] });
  assert.strictEqual(out.fightingStyle, undefined, "Blessed Warrior isn't a fighting style");
  assert.deepStrictEqual(out.featureChoices?.["Fighting Style (Paladin)"], ["Blessed Warrior"]);
  assert.strictEqual(out.spellSources?.["Sacred Flame"], "Blessed Warrior");
  assert.strictEqual(out.spellSources?.["Divine Smite"], "Paladin's Smite");
  assert.ok(out.spells?.includes("Divine Smite") && out.spells.includes("Bless"));
  // A real style fills the mechanical field.
  assert.strictEqual(applyLevelUp(c, { "fs:Fighting Style (Paladin)": ["Defense"] }).fightingStyle, "Defense");
}

// Wizard 1 → 2: Scholar Expertise (from its list, and only skills you have) + 2 spellbook spells of level 1,
// and one more prepared slot (Prepared column 4 → 5) filled from the book.
{
  const c = ctx(char([{ class: "Wizard", level: 1 }], { spells: ["Magic Missile"], spellbook: ["Magic Missile", "Detect Magic"] }), "Wizard");
  const sections = levelUpSections(c, {});
  assert.deepStrictEqual(sections.map(s => s.id), ["expertise:2:0", "spells", "prepare"]);
  assert.deepStrictEqual(sections[0]!.options.map(o => o.name), ["Arcana", "History"]);
  assert.strictEqual(sections[1]!.count, 2);
  assert.ok(sections[1]!.options.every(o => !o.name.includes("Misty Step")), "no 2nd-level spells for a Wizard 2");
  assert.ok(!sections[1]!.options.some(o => o.name === "Magic Missile" || o.name === "Detect Magic"), "spellbook spells aren't offered again");
  assert.deepStrictEqual(sections[2]!.count, 1);
  assert.deepStrictEqual(sections[2]!.options.map(o => o.name), ["Detect Magic"]);
  const picks = { "expertise:2:0": ["Arcana"], spells: ["Shield", "Sleep"] };
  assert.deepStrictEqual(levelUpSections(c, picks)[2]!.options.map(o => o.name).sort(), ["Detect Magic", "Shield", "Sleep"], "this level's book picks can be prepared");
  const out = applyLevelUp(c, { ...picks, prepare: ["Shield"] });
  assert.deepStrictEqual(out.expertiseSkills, ["Arcana"]);
  assert.deepStrictEqual(out.spells, ["Magic Missile", "Shield"]);
  assert.deepStrictEqual(out.spellbook, ["Magic Missile", "Detect Magic", "Shield", "Sleep"]);
  assert.strictEqual(out.spellSources?.["Shield"], "Wizard");
  assert.strictEqual(out.spellSources?.["Sleep"], undefined, "an unprepared book spell has no castable source");
}

// Multiclass into Wizard: level 1 of the new class — 3 cantrips, 6 spellbook spells, no subclass.
{
  const c = ctx(char([{ class: "Fighter", level: 5 }]), "Wizard");
  const sections = levelUpSections(c, {});
  assert.deepStrictEqual(sections.map(s => [s.id, s.count]), [["cantrips", 3], ["spells", 6], ["prepare", 4]]);
  assert.deepStrictEqual(applyLevelUp(c, {}).classes, [{ class: "Fighter", level: 5 }, { class: "Wizard", level: 1 }]);
}

// Warlock 1 → 2: two invocations (prereqs checked at the new level); Pact of the Tome asks for its book; a spell swap is optional.
{
  const c = ctx(char([{ class: "Warlock", level: 1 }], { invocations: ["Pact of the Chain"], spells: ["Hex", "Eldritch Blast"], spellSources: { Hex: "Warlock", "Eldritch Blast": "Warlock" } }), "Warlock");
  const sections = levelUpSections(c, {});
  assert.deepStrictEqual(sections.map(s => s.id), ["invocations", "swapOut", "spells", "replace:cantrip", "replace:invocation"]);
  const inv = sections[0]!;
  assert.strictEqual(inv.count, 2);
  assert.ok(!inv.options.some(o => o.name === "Pact of the Chain"));
  assert.ok(inv.options.find(o => o.name === "Thirsting Blade")?.disabledReason, "level 5 invocation locked at 2");
  assert.ok(!inv.options.find(o => o.name === "Agonizing Blast")?.disabledReason, "level 2 invocation open at 2");
  const tome: Picks = { invocations: ["Pact of the Tome", "Devil's Sight"] };
  assert.deepStrictEqual(ids(c, tome), ["invocations", "tome:cantrips", "tome:spells", "swapOut", "spells", "replace:cantrip", "replace:invocation"]);
  assert.ok(levelUpSections(c, tome)[2]!.options.every(o => ["Detect Magic", "Find Familiar"].includes(o.name)), "rituals only");
  // Swapping Hex out opens one more pick, and Hex leaves the list.
  const swap: Picks = { ...tome, swapOut: ["Hex"] };
  assert.strictEqual(levelUpSections(c, swap).find(s => s.id === "spells")!.count, 1);
  assert.strictEqual(levelUpSections(c, swap).find(s => s.id === "swapIn")!.count, 1, "the replacement is its own pick");
  const out = applyLevelUp(c, { ...swap, "tome:cantrips": ["Fire Bolt"], swapIn: ["Misty Step"], spells: ["Mass Suggestion"] });
  assert.ok(out.spells?.includes("Misty Step") && out.spells.includes("Mass Suggestion"));
  assert.ok(!out.spells?.includes("Hex") && out.spellSources?.["Hex"] === undefined);
  assert.strictEqual(out.spellSources?.["Fire Bolt"], "Pact of the Tome");
  assert.deepStrictEqual(out.invocations, ["Pact of the Chain", "Pact of the Tome", "Devil's Sight"]);
  assert.ok(levelUpComplete(levelUpSections(c, {}), { invocations: ["Devil's Sight", "Mask of Many Faces"], spells: ["Misty Step"] }), "swap is optional");
}

// Warlock 10 → 11: Mystic Arcanum — one 6th-level Warlock spell under its own pool's label.
{
  const c = ctx(char([{ class: "Warlock", level: 10, subclass: "Fiend Patron" }], { invocations: [] }), "Warlock");
  const arcanum = levelUpSections(c, {}).find(s => s.id === "spell:Mystic Arcanum (6th)")!;
  assert.deepStrictEqual(arcanum.options.map(o => o.name), ["Eyebite", "Mass Suggestion"]);
  const out = applyLevelUp(c, { "spell:Mystic Arcanum (6th)": ["Eyebite"] });
  assert.strictEqual(out.spellSources?.["Eyebite"], "Mystic Arcanum (6th)");
}

// Circle of the Land: the land picked at 3 decides the always-prepared list.
{
  const c = ctx(char([{ class: "Druid", level: 2 }]), "Druid");
  assert.deepStrictEqual(ids(c), ["subclass", "spells"]);
  const land: Picks = { subclass: ["Circle of the Land"] };
  assert.deepStrictEqual(ids(c, land), ["subclass", "option:Land", "spells"]);
  const out = applyLevelUp(c, { ...land, "option:Land": ["Polar"], spells: [] });
  assert.deepStrictEqual(out.featureChoices?.["Land"], ["Polar"]);
  assert.ok(["Fog Cloud", "Hold Person", "Ray of Frost"].every(s => out.spellSources?.[s] === "Circle of the Land"));
}

// levelUpPicksError: what the server refuses before applying anything.
{
  const c = ctx(char([{ class: "Fighter", level: 3 }], { fightingStyle: "Defense" }), "Fighter");
  const err = (p: Picks) => levelUpPicksError(levelUpSections(c, p), p);
  assert.strictEqual(err({}), "Some choices are still missing");
  assert.strictEqual(err({ feat: ["Grappler"], [ABILITIES_ID]: ["str"], "option:Weapon Mastery": ["Rapier"] }), null);
  assert.match(err({ feat: ["Grappler"], [ABILITIES_ID]: ["str"], spells: ["Shield"] })!, /Nothing to choose/);
  assert.match(err({ feat: ["Not A Feat"] })!, /isn't an option/);
  assert.match(err({ feat: ["Grappler"], [ABILITIES_ID]: ["int"] })!, /isn't an option/, "Grappler only raises Str or Dex");
  assert.match(err({ feat: ["Ability Score Improvement"], [ABILITIES_ID]: ["str", "str", "dex"] })!, /Too many/);
  assert.match(err({ feat: ["Defense"] })!, /isn't an option/, "a fighting style you already have");
  const w = ctx(char([{ class: "Warlock", level: 1 }], { invocations: [] }), "Warlock");
  const werr = (p: Picks) => levelUpPicksError(levelUpSections(w, p), p);
  assert.match(werr({ invocations: ["Thirsting Blade", "Devil's Sight"] })!, /isn't available yet/, "a level-5 invocation at 2");
  assert.match(werr({ invocations: ["Devil's Sight", "Devil's Sight"] })!, /duplicate/);
}

// HP by house rule, and Proficiency Bonus by level.
{
  const hero = char([{ class: "Fighter", level: 1 }]); // Con 14 → +2
  assert.deepStrictEqual(levelUpHitPoints("average", 10, hero), { die: 6, gain: 8 });
  assert.deepStrictEqual(levelUpHitPoints("max", 10, hero), { die: 10, gain: 12 });
  assert.deepStrictEqual(levelUpHitPoints("min", 10, hero), { die: 1, gain: 3 });
  assert.deepStrictEqual(levelUpHitPoints("roll", 10, hero, () => 4), { die: 4, gain: 6 });
  assert.strictEqual(levelUpHitPoints("min", 6, { ...hero, stats: { ...hero.stats, con: 3 } }).gain, 1, "never below 1");
  assert.deepStrictEqual([1, 4, 5, 8, 9, 13, 17, 20].map(proficiencyBonusForLevel), [2, 2, 3, 3, 4, 5, 6, 6]);
}

// Multiclassing into Fighter: the Fighting Style and Weapon Mastery picks creation would have asked for, and Second Wind.
{
  const c = ctx(char([{ class: "Barbarian", level: 3 }], { featureChoices: { "Weapon Mastery": ["Greataxe", "Handaxe"] } }), "Fighter");
  assert.deepStrictEqual(ids(c), ["fs:Fighting Style", "option:Weapon Mastery"]);
  const out = applyLevelUp(c, { "fs:Fighting Style": ["Defense"], "option:Weapon Mastery": ["Longbow", "Rapier", "Shortsword"] });
  assert.strictEqual(out.fightingStyle, "Defense");
  assert.deepStrictEqual(out.featureChoices?.["Weapon Mastery"], ["Greataxe", "Handaxe", "Longbow", "Rapier", "Shortsword"], "one pool across classes");
  assert.ok(ownsAbility({ ...c.character, ...out }, ABILITY_DEFS["secondWind"]!), "Second Wind from a second class");
  const after = { ...c.character, ...out };
  assert.ok(effectiveArmorTraining(after).includes("medium") && !effectiveArmorTraining(after).includes("heavy"), "Fighter multiclass: medium armor, not heavy");
  assert.deepStrictEqual(hitDicePool(after), [12, 12, 12, 10], "Barbarian d12s then the Fighter d10");
  assert.deepStrictEqual(hitDiceLeft({ ...after, hitDiceUsed: 1 }), [12, 12, 10], "spending takes the biggest die");
}

// Multiclassing into Rogue: a Rogue skill, then Expertise that can include it.
{
  const c = ctx(char([{ class: "Fighter", level: 2 }]), "Rogue");
  assert.deepStrictEqual(ids(c), ["skill:1:0", "expertise:1:1", "option:Weapon Mastery"]);
  assert.ok(!levelUpSections(c, {})[2]!.options.some(o => o.name === "Greatsword"), "a Rogue masters only weapons it's trained in");
  const expertise = (picks: Picks) => levelUpSections(c, picks)[1]!.options.map(o => o.name);
  assert.ok(!expertise({}).includes("Stealth"));
  assert.ok(expertise({ "skill:1:0": ["Stealth"] }).includes("Stealth"), "the skill just picked is Expertise-eligible");
  const out = applyLevelUp(c, { "skill:1:0": ["Stealth"], "expertise:1:1": ["Stealth", "Athletics"] });
  assert.deepStrictEqual(out.expertiseSkills, ["Stealth", "Athletics"]);
  assert.ok(out.skillProficiencies.includes("Stealth"));
}

// Multiclassing into Cleric: Divine Order, a Thaumaturge's extra cantrip cast off Wisdom, Protector's armor.
{
  const wizard = char([{ class: "Wizard", level: 2 }], { spells: ["Fire Bolt"], spellSources: { "Fire Bolt": "Wizard" } });
  const c = ctx(wizard, "Cleric");
  assert.ok(ids(c).includes("option:Divine Order"));
  const picks: Picks = { "option:Divine Order": ["Thaumaturge"] };
  assert.ok(ids(c, picks).includes("spell:Thaumaturge"), "Thaumaturge unlocks its cantrip pick");
  const cantrip = levelUpSections(c, picks).find(s => s.id === "spell:Thaumaturge")!.options[0]!.name;
  const out = { ...wizard, ...applyLevelUp(c, { ...picks, "spell:Thaumaturge": [cantrip] }) };
  assert.deepStrictEqual(out.featureChoices?.["Divine Order"], ["Thaumaturge"]);
  assert.strictEqual(spellcastingAbilityFor(out, cantrip), "wis", "Cleric cantrip off Wisdom");
  assert.strictEqual(spellcastingAbilityFor(out, "Fire Bolt"), "int", "Wizard spell still off Intelligence");
  const protector = { ...wizard, ...applyLevelUp(c, { "option:Divine Order": ["Protector"] }) };
  assert.strictEqual(classOrderOf(protector, "Cleric"), "Protector");
  assert.ok(effectiveArmorTraining(protector).includes("heavy") && effectiveWeaponProfs(protector).includes("martial"));
}

// Homebrew Hunter's Echo: Hunter 3 asks Enable/Decline only while the Homebrew source is on, and it can't be swapped later.
{
  const ranger2 = char([{ class: "Ranger", level: 2 }], { stats: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 8 } });
  const on = ctx(ranger2, "Ranger");
  const off: LevelUpContext = { ...on, enabledSources: new Set([...ALL_SOURCES].filter(s => s !== "homebrew")) };
  const withHunter: Picks = { subclass: ["Hunter"] };
  assert.ok(ids(on, withHunter).includes("option:Hunter's Echo"), "Hunter 3 offers Hunter's Echo with Homebrew on");
  assert.ok(!ids(off, withHunter).includes("option:Hunter's Echo"), "and never with Homebrew off");
  const after = applyLevelUp(on, { ...withHunter, "option:Hunter's Echo": ["Enable"] });
  assert.deepStrictEqual(after.featureChoices?.["Hunter's Echo"], ["Enable"]);

  assert.ok(!ids(ctx(char([{ class: "Ranger", level: 3, subclass: "Hunter" }], { featureChoices: { "Hunter's Echo": ["Enable"], "Hunter's Prey": ["Colossus Slayer"] } }), "Ranger")).includes("replace:Hunter's Echo"), "chosen once, never swapped");
}

// Regression: a picked skill stays offered in its own section (it once counted as already proficient and vanished); Bard's spell swap gets its own grid.
{
  const bard2 = char([{ class: "Bard", level: 2 }], { stats: { str: 10, dex: 14, con: 14, int: 10, wis: 12, cha: 16 }, skillProficiencies: ["Arcana"] });
  const c = ctx(bard2, "Bard");
  const sk = levelUpSections(c, { subclass: ["College of Lore"] }).find(s => s.id.startsWith("skill:"))!;
  const picked = sk.options.slice(0, 3).map(o => o.name);
  const after = levelUpSections(c, { subclass: ["College of Lore"], [sk.id]: picked }).find(s => s.id === sk.id)!;
  assert.ok(picked.every(n => after.options.some(o => o.name === n)), "picked skills remain options of their section");
  assert.ok(applyLevelUp(c, { subclass: ["College of Lore"], [sk.id]: picked }).skillProficiencies.includes(picked[0]!), "and are added");

  const bard4 = char([{ class: "Bard", level: 3, subclass: "College of Lore" }], { spells: ["Sleep"], spellSources: { Sleep: "Bard" } });
  const b = ctx(bard4, "Bard");
  assert.ok(!ids(b).includes("swapIn"), "no replacement grid until a spell is chosen to replace");
  const secs = levelUpSections(b, { swapOut: ["Sleep"] });
  assert.strictEqual(secs.find(s => s.id === "swapIn")?.parent, "swapOut", "the replacement sits on the replaced spell's page");
}

console.log("levelUp.selfcheck: all assertions passed");
