import type { AbilityKey, Character, CharacterClassLevel, CharacterStats } from "../types/character.ts";
import { FEAT_SPELL_GRANTS, INVOCATION_SPELLS, SKILL_ABILITY, hasOriginFeat } from "../types/character.ts";
import type { Spell } from "../types/spells.ts";
import { offSheetSpells } from "./preparation.ts";
import type { HouseRules } from "../types/world.ts";
import { hpBonusPerLevel, statMod } from "../types/character.ts";
import type { ChoiceOption, FeatCategory, LevelChoice } from "./classProgression.ts";
import { featureHitPoints, fightingStyles } from "./features.ts";
import type { SourceId } from "./contentSources.ts";
import { spellEnabled } from "./contentSources.ts";
import { LANGUAGES, STANDARD_LANGUAGES, characterLanguages } from "./languages.ts";
import { CLASS_PROGRESSION, invocationPicks, isSpellcaster, levelGains, maxSpellLevel, spellPicks, subclassesFor } from "./classProgression.ts";
import { ENEMY_SKILL_CHOICE, ENEMY_SKILL_KEY } from "./classes/ranger.ts";
import { ASI_FEAT, ENERGY_RESISTANCE, ENERGY_RESISTANCE_TYPES, featAbilityCap, meetsFeatPrerequisite } from "./feats.ts";
import type { Feat } from "./feats.ts";
import { BACKGROUND_SKILLS, ELDRITCH_INVOCATIONS, FEAT_PICKS, FIGHTING_STYLES, ORIGIN_FEAT_DETAILS, PACT_OF_THE_TOME, TOOLS, fixedTools, invocationPrerequisiteMet, invocationPrerequisiteText, playable } from "./srd.ts";

// The level-up screen's rules, kept pure so the self-check can drive them: which picks a level
// asks for (sections), and the character patch the finished picks produce (applyLevelUp).

/** Picks per section id. Ability increases are AbilityKeys under ABILITIES_ID — the same key twice is +2 to it. */
export type Picks = Record<string, string[]>;

export interface PickSection {
  id: string;
  title: string;
  /** How many to pick; the section is complete at min(count, options.length). */
  count: number;
  /** Optional sections (a spell swap) never block Confirm. */
  optional?: boolean;
  options: ChoiceOption[];
  /** "abilities" renders as ability-score steppers instead of a list, capped at `cap`. */
  kind?: "abilities";
  cap?: number;
  /** Spells picked here are learned (prepared) and recorded under this spellSources label. */
  spellSource?: string;
  /** Spells picked here go into the spellbook instead (Evocation Savant). */
  toSpellbook?: boolean;
  /** The section whose pick unlocked this one (a feat's ability increase, a replacement) — shown on the same level-up page. */
  parent?: string;
  /** With `parent`: shown on a page of its own right after the parent's (a feat's ability increase and picks). */
  ownPage?: boolean;
}

export interface LevelUpContext {
  character: Character;
  /** The character's classes before this level. */
  classes: CharacterClassLevel[];
  className: string;
  /** Every spell (the /api/spells list) — spell sections filter it. */
  allSpells: Spell[];
  /** Content sources a player may pick from (Admin → Content Sources). */
  enabledSources: ReadonlySet<SourceId>;
}

export const ABILITIES_ID = "abilities";
const FEAT_ID = "feat";
const FEAT_PICKS_ID = "featPicks";
const SWAP_OUT_ID = "swapOut";
const PREPARE_ID = "prepare";
export const ABILITY_NAMES: Record<AbilityKey, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

/** The class level being taken, and its subclass (existing, or picked on this screen). */
function taking(ctx: LevelUpContext, picks: Picks) {
  const existing = ctx.classes.find(c => c.class === ctx.className);
  const level = (existing?.level ?? 0) + 1;
  const subclass = existing?.subclass ?? picks["subclass"]?.[0];
  return { from: existing?.level ?? 0, level, subclass };
}

function characterLevelAfter(ctx: LevelUpContext): number {
  return ctx.classes.reduce((sum, c) => sum + c.level, 0) + 1;
}

function spellOption(s: Spell): ChoiceOption {
  return { name: s.name, description: `${s.level === 0 ? "Cantrip" : `Level ${s.level}`} ${s.school} · ${s.castingTime} · ${s.range}. ${s.text}` };
}

function knownSpells(ctx: LevelUpContext, picks: Picks): Set<string> {
  const swappedOut = picks[SWAP_OUT_ID] ?? [];
  return new Set([...(ctx.character.spells ?? []), ...(ctx.character.spellbook ?? []), ...offSheetSpells(ctx.character)].filter(s => !swappedOut.includes(s)));
}

/** Origin feats that may be taken more than once (2024 PHB "Repeatable"). Magic Initiate repeats by list — each list is its own name. */
const REPEATABLE_ORIGIN = ["Skilled"];

/**
 * Feats offered for a "feat" choice: the categories' feats the character qualifies for; at an Ability Score Improvement
 * also every Origin feat not already held (2024 PHB: "or another feat of your choice for which you qualify" — Origin
 * feats have no prerequisite), and Fighting Style feats for anyone with the Fighting Style feature.
 */
function featOptions(ctx: LevelUpContext, categories: string[]): (Feat | { name: string; description: string; category: "fightingStyle" | "origin" })[] {
  const level = characterLevelAfter(ctx);
  const { feats, fightingStyles: styleFeats, originFeats } = playable(ctx.enabledSources);
  const eligible = feats.filter(f => categories.includes(f.category) && meetsFeatPrerequisite(f, ctx.character, level));
  const asi = categories.includes("general");
  const origin = asi
    ? originFeats.filter(n => REPEATABLE_ORIGIN.includes(n) || !hasOriginFeat(ctx.character, n))
      .map(n => ({ name: n, description: `Origin feat. ${ORIGIN_FEAT_DETAILS[n]?.description ?? ""}`, category: "origin" as const }))
    : [];
  const known = fightingStyles(ctx.character);
  const styles = asi && known.length > 0
    ? styleFeats.filter(s => !known.includes(s.name)).map(s => ({ name: s.name, description: `Fighting Style feat. ${s.description}`, category: "fightingStyle" as const }))
    : [];
  return [...eligible, ...origin, ...styles];
}

/** The picks an Origin feat taken at level-up brings: Skilled/Crafter/Musician's proficiencies, Magic Initiate's spells. */
/** Epic Boon of Skill: proficiency in every skill, and Expertise in one. */
const BOON_OF_SKILL = "Boon of Skill";

const FEAT_GROUP: Record<FeatCategory, string> = { general: "General Feats", origin: "Origin Feats", fightingStyle: "Fighting Style Feats", epicBoon: "Epic Boons" };

function originFeatSections(ctx: LevelUpContext, picks: Picks, feat: string): PickSection[] {
  const sections: PickSection[] = [];
  const grant = FEAT_SPELL_GRANTS[feat];
  if (grant) {
    sections.push(
      { id: "featSpells:cantrips", title: `${feat} — Cantrips`, count: grant.cantrips, spellSource: feat, options: spellPool(ctx, picks, { classes: [grant.forClass], minLevel: 0, maxLevel: 0 }) },
      { id: "featSpells:spells", title: `${feat} — Level 1 Spell`, count: grant.spells, spellSource: feat, options: spellPool(ctx, picks, { classes: [grant.forClass], minLevel: 1, maxLevel: 1 }) },
    );
  }
  const featPicks = FEAT_PICKS[feat];
  if (featPicks) {
    const c = ctx.character;
    const skills = featPicks.skills ? Object.keys(SKILL_ABILITY).filter(n => !c.skillProficiencies.includes(n) && !(BACKGROUND_SKILLS[c.background] ?? []).includes(n) && (!featPicks.skills!.length || featPicks.skills!.includes(n))) : [];
    const ownTools = new Set([...(c.toolProficiencies ?? []), ...Object.keys(fixedTools(c.class, c.background))]);
    const tools = featPicks.tools ? TOOLS.map(t => t.name).filter(n => !ownTools.has(n) && (!featPicks.tools!.length || featPicks.tools!.includes(n))) : [];
    sections.push({
      id: FEAT_PICKS_ID, title: `${feat} — Proficiencies`, count: featPicks.count,
      options: [...skills.map(n => ({ name: n, description: `Skill proficiency (${SKILL_ABILITY[n]!.toUpperCase()}).`, group: "Skills" })), ...tools.map(n => ({ name: n, description: "Tool proficiency.", group: "Tools" }))],
    });
  }
  return sections;
}

function spellPool(ctx: LevelUpContext, picks: Picks, opts: { classes: string[]; minLevel: number; maxLevel: number; school?: string | undefined; ritualOnly?: boolean }): ChoiceOption[] {
  const known = knownSpells(ctx, picks);
  return ctx.allSpells
    .filter(s => s.level >= opts.minLevel && s.level <= opts.maxLevel && !known.has(s.name) && spellEnabled(s, ctx.enabledSources))
    .filter(s => opts.classes.length === 0 || s.classes.some(c => opts.classes.includes(c)))
    .filter(s => !opts.school || s.school === opts.school)
    .filter(s => !opts.ritualOnly || s.isRitual)
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
    .map(spellOption);
}

/** The picks one LevelChoice asks for (and any follow-up its picked option unlocks). */
function choiceSections(ctx: LevelUpContext, picks: Picks, choice: LevelChoice, index: number): PickSection[] {
  const { level } = taking(ctx, picks);
  // A skill picked this level counts — multiclassing into Rogue picks a skill, then Expertise.
  // Background skills too, for a character saved before creation folded them into skillProficiencies.
  const proficient = [...new Set([...ctx.character.skillProficiencies, ...(BACKGROUND_SKILLS[ctx.character.background] ?? []), ...Object.entries(picks).filter(([id]) => id.startsWith("skill:")).flatMap(([, v]) => v)])];
  switch (choice.kind) {
    case "subclass": {
      const options = subclassesFor(ctx.className, ctx.enabledSources).map(s => ({ name: s.name, description: s.description }));
      return [{ id: "subclass", title: `${ctx.className} Subclass`, count: 1, options }];
    }
    case "feat": {
      const options = featOptions(ctx, choice.categories).map(f => ({ ...f, group: FEAT_GROUP[f.category] }));
      const picked = options.find(f => f.name === picks[FEAT_ID]?.[0]);
      const sections: PickSection[] = [{ id: FEAT_ID, title: choice.categories.includes("epicBoon") ? "Epic Boon" : "Ability Score Improvement or Feat", count: 1, options }];
      if (picked?.category === "origin") sections.push(...originFeatSections(ctx, picks, picked.name));
      // Epic Boon of Energy Resistance: two damage types to resist (featureChoices; swapped on a Long Rest — restChoices.ts).
      if (picked?.name === ENERGY_RESISTANCE) {
        sections.push({ id: `option:${ENERGY_RESISTANCE}`, title: `${ENERGY_RESISTANCE} — Damage Types`, count: 2, options: ENERGY_RESISTANCE_TYPES.map(t => ({ name: t, description: `Resistance to ${t} damage.` })) });
      }
      // Epic Boon of Skill: Expertise in one skill (every skill is proficient with it — applyLevelUp).
      if (picked?.name === BOON_OF_SKILL) {
        const options = Object.keys(SKILL_ABILITY).filter(s => !ctx.character.expertiseSkills?.includes(s)).map(s => ({ name: s, description: "Double your Proficiency Bonus for this skill." }));
        sections.push({ id: `expertise:${level}:boon`, title: `${BOON_OF_SKILL} — Expertise`, count: 1, options });
      }
      if (picked && "abilityIncrease" in picked && picked.abilityIncrease.length) {
        sections.push({
          id: ABILITIES_ID, kind: "abilities", cap: featAbilityCap(picked), title: picked.name === ASI_FEAT ? "Increase Ability Scores (+2 total)" : "Increase an Ability Score (+1)",
          count: picked.name === ASI_FEAT ? 2 : 1,
          options: picked.abilityIncrease.map(a => ({ name: a, description: ABILITY_NAMES[a] })),
        });
      }
      return sections.map((s, i) => (i === 0 ? s : { ...s, parent: FEAT_ID, ownPage: true }));
    }
    case "fightingStyle": {
      const known = fightingStyles(ctx.character);
      const options: ChoiceOption[] = [...playable(ctx.enabledSources).fightingStyles.filter(s => !known.includes(s.name)), ...(choice.extra ?? [])];
      return [{ id: `fs:${choice.key}`, title: choice.key, count: 1, options }, ...followUps(ctx, picks, `fs:${choice.key}`, options)];
    }
    case "expertise": {
      const options = proficient
        .filter(s => !ctx.character.expertiseSkills?.includes(s) && (!choice.skills || choice.skills.includes(s)))
        .map(s => ({ name: s, description: "Double your Proficiency Bonus for this skill." }));
      return [{ id: `expertise:${level}:${index}`, title: "Expertise", count: choice.count, options }];
    }
    case "language": {
      const known = characterLanguages(ctx.character);
      const options = LANGUAGES.filter(l => !known.includes(l)).map(l => ({ name: l, description: (STANDARD_LANGUAGES as readonly string[]).includes(l) ? "A standard language." : "A rare language." }));
      return [{ id: `language:${level}:${index}`, title: "Languages", count: choice.count, options }];
    }
    case "skill": {
      const options = Object.entries(SKILL_ABILITY).filter(([name]) => !proficient.includes(name) && (choice.skills.length === 0 || choice.skills.includes(name)))
        .map(([name, ability]) => ({ name, description: `Proficiency in ${name} (${ability.toUpperCase()}).` }));
      return [{ id: `skill:${level}:${index}`, title: "Skill Proficiency", count: choice.count, options }];
    }
    case "option": {
      if (choice.source && !ctx.enabledSources.has(choice.source)) return [];
      // A pick already made under this key (an earlier level's Weapon Mastery or Metamagic) isn't offered again.
      const known = ctx.character.featureChoices?.[choice.key] ?? [];
      const options = choice.options.filter(o => !known.includes(o.name));
      return [{ id: `option:${choice.key}`, title: choice.label, count: choice.count, options }, ...followUps(ctx, picks, `option:${choice.key}`, options)];
    }
    case "spell":
      return [spellChoiceSection(ctx, picks, choice)];
  }
}

function spellChoiceSection(ctx: LevelUpContext, picks: Picks, choice: Extract<LevelChoice, { kind: "spell" }>): PickSection {
  const { level } = taking(ctx, picks);
  const top = maxSpellLevel(ctx.className, level);
  const [minLevel, maxLevel] = choice.spellLevel === "castable" ? [choice.minLevel ?? 0, top] : [choice.spellLevel, choice.spellLevel];
  // Picks that add a spell (Mystic Arcanum, Magical Discoveries) come from the lists; ones that
  // mark a spell you already have (Spell Mastery, Signature Spells) come from your own spells.
  const options = choice.prepare
    ? spellPool(ctx, picks, { classes: choice.fromClasses ?? [ctx.className], minLevel, maxLevel, school: choice.school })
    : ctx.allSpells.filter(s => (ctx.character.spells?.includes(s.name) || ctx.character.spellbook?.includes(s.name)) && s.level >= minLevel && s.level <= maxLevel
      && (!choice.actionOnly || /^action$/i.test(s.castingTime))).map(spellOption);
  if (choice.toSpellbook) return { id: `spell:${choice.key}:${level}`, title: choice.label, count: choice.count, options, toSpellbook: true };
  return { id: `spell:${choice.key}`, title: choice.label, count: choice.count, options, ...(choice.prepare ? { spellSource: choice.key } : {}) };
}

/** Sections unlocked by the option picked in `parentId` (Blessed Warrior's two Cleric cantrips). */
function followUps(ctx: LevelUpContext, picks: Picks, parentId: string, options: ChoiceOption[]): PickSection[] {
  const unlocked = options.flatMap(o => (o.then && picks[parentId]?.includes(o.name) ? [o.then] : []));
  return unlocked.flatMap((then, i) => choiceSections(ctx, picks, then, 100 + i)).map(s => ({ parent: parentId, ...s }));
}

// ── Replacements on gaining a level (2024 PHB "Whenever you gain a [class] level, you can replace one …") ──
// Beyond the spell swap (Bard/Sorcerer/Warlock, swapOut): the Fighter's Fighting Style feat, one cantrip (Bard, Cleric,
// Druid, Sorcerer, Warlock — a Wizard's is on a Long Rest, restChoices.ts), one Metamagic option, one invocation.
// Each is an optional `replace:<what>` (what goes) and, once picked, a required `replaceWith:<what>` (what comes in).
type Replaceable = "Fighting Style" | "cantrip" | "Metamagic" | "invocation" | "Enemy Skill";
const replaceId = (what: Replaceable) => `replace:${what}`;
const replaceWithId = (what: Replaceable) => `replaceWith:${what}`;
const CANTRIP_SWAP_CLASSES = ["Bard", "Cleric", "Druid", "Sorcerer", "Warlock"];

/** The Fighter's own Fighting Style feat: under its feature key when multiclassed in, else the first pick of a Fighter. */
function fighterStyle(c: Character): string | undefined {
  return c.featureChoices?.["Fighting Style"]?.[0] ?? (c.class === "Fighter" ? c.fightingStyle : undefined);
}

function classCantrips(ctx: LevelUpContext): string[] {
  const c = ctx.character;
  return ctx.allSpells.filter(s => s.level === 0 && c.spells?.includes(s.name) && (c.spellSources?.[s.name] ?? c.class) === ctx.className).map(s => s.name);
}

function metamagicOptions(): ChoiceOption[] {
  const choice = levelGains("Sorcerer", 2).choices.find(ch => ch.kind === "option" && ch.key === "Metamagic");
  return choice?.kind === "option" ? choice.options : [];
}

function replacementSections(ctx: LevelUpContext, picks: Picks): PickSection[] {
  const c = ctx.character;
  const out: PickSection[] = [];
  const offer = (what: Replaceable, title: string, current: ChoiceOption[], incoming: ChoiceOption[]) => {
    if (!current.length) return;
    out.push({ id: replaceId(what), title: `Replace ${title} (optional)`, count: 1, optional: true, options: current });
    if (picks[replaceId(what)]?.length) out.push({ id: replaceWithId(what), title: `${title} — Replacement`, count: 1, options: incoming, parent: replaceId(what) });
  };
  const describe = (names: string[], text: (n: string) => string) => names.map(n => ({ name: n, description: text(n) }));
  if (ctx.className === "Fighter") {
    const style = fighterStyle(c);
    const known = fightingStyles(c);
    const styles = playable(ctx.enabledSources).fightingStyles;
    offer("Fighting Style", "Your Fighting Style", style ? describe([style], n => styles.find(f => f.name === n)?.description ?? "") : [],
      styles.filter(f => !known.includes(f.name)).map(f => ({ name: f.name, description: f.description })));
  }
  if (CANTRIP_SWAP_CLASSES.includes(ctx.className)) {
    const byName = new Map(ctx.allSpells.map(s => [s.name, s]));
    offer("cantrip", "a Cantrip", classCantrips(ctx).map(n => spellOption(byName.get(n)!)), spellPool(ctx, picks, { classes: [ctx.className], minLevel: 0, maxLevel: 0 }));
  }
  if (ctx.className === "Sorcerer") {
    const known = c.featureChoices?.["Metamagic"] ?? [];
    const all = metamagicOptions();
    offer("Metamagic", "a Metamagic Option", all.filter(o => known.includes(o.name)), all.filter(o => !known.includes(o.name) && !picks["option:Metamagic"]?.includes(o.name)));
  }
  // Homebrew Enemy Skill (Hunter 3): switched on or off at any later Ranger level, while the Homebrew source is on.
  const skillPick = c.featureChoices?.[ENEMY_SKILL_KEY]?.[0];
  if (ctx.className === "Ranger" && skillPick && ctx.enabledSources.has("homebrew")) {
    const options = ENEMY_SKILL_CHOICE.options;
    offer("Enemy Skill", "Enemy Skill", options.filter(o => o.name === skillPick), options.filter(o => o.name !== skillPick));
  }
  if (ctx.className === "Warlock") {
    // Not one another invocation you have needs (2024 PHB).
    const held = ELDRITCH_INVOCATIONS.filter(i => c.invocations?.includes(i.name));
    const needed = new Set(held.map(i => i.prerequisite?.invocation));
    const options = held.filter(i => !needed.has(i.name)).map(i => ({ name: i.name, description: i.description }));
    if (options.length) out.push({ id: replaceId("invocation"), title: "Replace an Invocation (optional)", count: 1, optional: true, options });
  }
  return out;
}

/** Every pick this level asks for, in display order. Later sections can depend on earlier picks (subclass → its level-3 choices). */
export function levelUpSections(ctx: LevelUpContext, picks: Picks): PickSection[] {
  const { from, level, subclass } = taking(ctx, picks);
  const gains = levelGains(ctx.className, level, subclass, { ...ctx.character.featureChoices, ...optionPicks(picks) });
  const sections = gains.choices.flatMap((c, i) => choiceSections(ctx, picks, c, i));

  const invocationsNew = invocationPicks(ctx.className, from, level) + (picks[replaceId("invocation")]?.length ? 1 : 0);
  if (invocationsNew > 0) {
    const known = (ctx.character.invocations ?? []).filter(n => !picks[replaceId("invocation")]?.includes(n));
    const options = ELDRITCH_INVOCATIONS
      .filter(inv => !known.includes(inv.name) && !picks[replaceId("invocation")]?.includes(inv.name))
      .map(inv => {
        const met = invocationPrerequisiteMet(inv, level, [...known, ...(picks["invocations"] ?? [])]);
        return { name: inv.name, description: inv.description, ...(met ? {} : { disabledReason: `Requires ${invocationPrerequisiteText(inv)}` }) };
      });
    sections.push({ id: "invocations", title: "Eldritch Invocations", count: invocationsNew, options });
    if (picks["invocations"]?.includes(PACT_OF_THE_TOME.label)) {
      sections.push(
        { id: "tome:cantrips", title: "Book of Shadows — Cantrips", count: PACT_OF_THE_TOME.cantrips, parent: "invocations", spellSource: PACT_OF_THE_TOME.label, options: spellPool(ctx, picks, { classes: [], minLevel: 0, maxLevel: 0 }) },
        { id: "tome:spells", title: "Book of Shadows — Level 1 Rituals", count: PACT_OF_THE_TOME.spells, parent: "invocations", spellSource: PACT_OF_THE_TOME.label, options: spellPool(ctx, picks, { classes: [], minLevel: 1, maxLevel: 1, ritualOnly: true }) },
      );
    }
  }

  if (isSpellcaster(ctx.className)) {
    const counts = spellPicks(ctx.className, from, level);
    // Bard Magical Secrets (10): Cleric, Druid, and Wizard lists count as Bard spells.
    const lists = ctx.className === "Bard" && level >= 10 ? ["Bard", "Cleric", "Druid", "Wizard"] : [ctx.className];
    // Bard, Sorcerer, Warlock: one known spell may be swapped for another each level gained.
    const canSwap = from > 0 && ["Bard", "Sorcerer", "Warlock"].includes(ctx.className);
    const swapping = (picks[SWAP_OUT_ID]?.length ?? 0) > 0;
    if (canSwap) {
      const own = ctx.allSpells.filter(s => s.level > 0 && ctx.character.spellSources?.[s.name] === ctx.className && ctx.character.spells?.includes(s.name));
      sections.push({ id: SWAP_OUT_ID, title: "Replace a Spell (optional)", count: 1, optional: true, options: own.map(spellOption) });
    }
    if (counts.cantrips > 0) sections.push({ id: "cantrips", title: "New Cantrips", count: counts.cantrips, spellSource: ctx.className, options: spellPool(ctx, picks, { classes: lists, minLevel: 0, maxLevel: 0 }) });
    const spellCount = counts.spells + (swapping ? 1 : 0);
    if (spellCount > 0) {
      const top = maxSpellLevel(ctx.className, level);
      const title = CLASS_PROGRESSION[ctx.className]?.spellbook ? "Add to Your Spellbook" : "New Prepared Spells";
      // With new cantrips too, both are picked in one spell browser on the same page.
      sections.push({ id: "spells", title, count: spellCount, spellSource: ctx.className, ...(counts.cantrips > 0 ? { parent: "cantrips" } : {}), options: spellPool(ctx, picks, { classes: lists, minLevel: 1, maxLevel: top }) });
    }
    // Wizard: the spellbook grows by its own count; the grid grows by the Prepared column, filled from the book.
    const prep = CLASS_PROGRESSION[ctx.className];
    const newSlots = prep?.spellbook ? (prep.prepared?.[level - 1] ?? 0) - (from > 0 ? prep.prepared?.[from - 1] ?? 0 : 0) : 0;
    if (newSlots > 0) {
      const book = new Set([...(ctx.character.spellbook ?? []), ...(picks["spells"] ?? [])]);
      const options = ctx.allSpells.filter(s => book.has(s.name) && !ctx.character.spells?.includes(s.name)).map(spellOption);
      sections.push({ id: PREPARE_ID, title: "Prepare Spells", count: newSlots, spellSource: ctx.className, options });
    }
  }
  sections.push(...replacementSections(ctx, picks)); // optional swaps last
  return sections;
}

/** featureChoices-shaped view of the option picks made on this screen (Circle of the Land's land). */
function optionPicks(picks: Picks): Record<string, string[]> {
  return Object.fromEntries(Object.entries(picks).filter(([id]) => id.startsWith("option:")).map(([id, v]) => [id.slice("option:".length), v]));
}

/** Whether every required section has all its picks. */
export function levelUpComplete(sections: PickSection[], picks: Picks): boolean {
  return sections.every(s => s.optional || (picks[s.id]?.length ?? 0) >= Math.min(s.count, s.kind === ABILITIES_ID ? s.count : s.options.filter(o => !o.disabledReason).length));
}

/** Ability scores after the picked increases, each capped by the feat's limit (ASI 20, Epic Boon 30). */
/** Level-20 capstones that raise two scores by 4, to a maximum of 25 (Barbarian Primal Champion, Monk Body and Mind) — keyed
 * by feature, so a homebrew capstone listing one gets it. Applied by applyLevelUp when the level that grants it is taken. */
const CAPSTONE_STATS: Record<string, AbilityKey[]> = { "Primal Champion": ["str", "con"], "Body and Mind": ["dex", "wis"] };

function statsAfter(stats: CharacterStats, increases: string[], cap: number): CharacterStats {
  const next = { ...stats };
  for (const a of increases as AbilityKey[]) next[a] = Math.min(cap, next[a] + 1);
  return next;
}

/**
 * The character after this level: classes (with any subclass), ability scores, feats, feature
 * picks, skills, invocations, and spells with their sources. HP is added by the caller.
 */
export function applyLevelUp(ctx: LevelUpContext, picks: Picks): Pick<Character, "classes" | "stats" | "feats" | "featureChoices" | "fightingStyle" | "expertiseSkills" | "skillProficiencies" | "toolProficiencies" | "invocations" | "spells" | "spellSources" | "languages" | "spellbook"> {
  const c = ctx.character;
  const { level, subclass } = taking(ctx, picks);
  const existing = ctx.classes.some(x => x.class === ctx.className);
  const classes = existing
    ? ctx.classes.map(x => (x.class === ctx.className ? { ...x, level, ...(subclass ? { subclass } : {}) } : x))
    : [...ctx.classes, { class: ctx.className, level: 1 }];

  const sections = levelUpSections(ctx, picks);
  const pickedIn = (prefix: string) => sections.filter(s => s.id.startsWith(prefix)).flatMap(s => picks[s.id] ?? []);

  // Feat + ability increases.
  const feat = playable(ctx.enabledSources).feats.find(f => f.name === picks[FEAT_ID]?.[0]);
  const featName = picks[FEAT_ID]?.[0];
  const capstones = levelGains(ctx.className, level, subclass, c.featureChoices).features.flatMap(f => CAPSTONE_STATS[f.name] ?? []);
  const raised = statsAfter(c.stats, picks[ABILITIES_ID] ?? [], feat ? featAbilityCap(feat) : 20);
  const stats = capstones.reduce((s, a) => ({ ...s, [a]: Math.min(25, s[a] + 4) }), raised);
  const feats = featName ? [...(c.feats ?? []), featName] : c.feats;

  // Fighting styles: the first one fills the mechanical `fightingStyle`; later ones are recorded by feature key.
  const featureChoices: Record<string, string[]> = { ...c.featureChoices };
  let fightingStyle = c.fightingStyle;
  for (const s of sections.filter(s => s.id.startsWith("fs:"))) {
    const style = picks[s.id]?.[0];
    if (!style) continue;
    if (!fightingStyle && FIGHTING_STYLES.some(f => f.name === style)) fightingStyle = style;
    featureChoices[s.id.slice(3)] = [style];
  }
  for (const s of sections.filter(s => s.id.startsWith("option:") || s.id.startsWith("spell:"))) {
    const key = s.id.slice(s.id.indexOf(":") + 1);
    const picked = picks[s.id] ?? [];
    if (picked.length) featureChoices[key] = [...(featureChoices[key] ?? []), ...picked];
  }
  // Replacements: what goes → what comes in (only when both sections were offered and answered).
  const replaced = (what: Replaceable): [string, string] | undefined => {
    const [out, into] = [picks[replaceId(what)]?.[0], picks[replaceWithId(what)]?.[0]];
    return out && into && sections.some(s => s.id === replaceWithId(what)) ? [out, into] : undefined;
  };
  const styleSwap = replaced("Fighting Style");
  if (styleSwap) {
    const [out, into] = styleSwap;
    if (featureChoices["Fighting Style"]?.[0] === out) featureChoices["Fighting Style"] = [into];
    if (fightingStyle === out) fightingStyle = into;
  }
  const skillSwap = replaced("Enemy Skill");
  if (skillSwap) featureChoices[ENEMY_SKILL_KEY] = [skillSwap[1]];
  const metaSwap = replaced("Metamagic");
  if (metaSwap) featureChoices["Metamagic"] = (featureChoices["Metamagic"] ?? []).map(n => (n === metaSwap[0] ? metaSwap[1] : n));

  // Spells, each recorded under the source that governs it — picked ones, granted lists
  // (subclass spells, Paladin's Smite), and invocation grants (Armor of Shadows' Mage Armor).
  const cantripSwap = replaced("cantrip");
  const droppedInvocation = sections.some(s => s.id === replaceId("invocation")) ? picks[replaceId("invocation")]?.[0] : undefined;
  // A dropped invocation takes the spells it granted with it (Armor of Shadows' Mage Armor, Pact of the Tome's book).
  const invocationSpells = droppedInvocation ? Object.entries(c.spellSources ?? {}).filter(([, src]) => src === droppedInvocation).map(([n]) => n) : [];
  const swapOut = [...(picks[SWAP_OUT_ID] ?? []), ...(cantripSwap ? [cantripSwap[0]] : []), ...invocationSpells];
  const spellSources: Record<string, string> = Object.fromEntries(Object.entries(c.spellSources ?? {}).filter(([n]) => !swapOut.includes(n)));
  const learned: string[] = [];
  const add = (names: string[], source: string) => {
    for (const n of names) { spellSources[n] ??= source; learned.push(n); }
  };
  // A Wizard's new spells go in the spellbook; only the ones picked under "Prepare Spells" become castable.
  const toBook = [...(CLASS_PROGRESSION[ctx.className]?.spellbook ? picks["spells"] ?? [] : []), ...sections.filter(s => s.toSpellbook).flatMap(s => picks[s.id] ?? [])];
  for (const s of sections) if (s.spellSource && !(CLASS_PROGRESSION[ctx.className]?.spellbook && s.id === "spells")) add(picks[s.id] ?? [], s.spellSource);
  // Picks that mark a spell you have (Spell Mastery, Signature Spells) make it castable if it was only in the book — always prepared (preparation.ts).
  for (const s of sections) if (s.id.startsWith("spell:") && !s.spellSource && !s.toSpellbook) add((picks[s.id] ?? []).filter(n => !c.spells?.includes(n)), ctx.className);
  const newInvocations = picks["invocations"] ?? [];
  const keptInvocations = (c.invocations ?? []).filter(n => n !== droppedInvocation);
  for (const inv of newInvocations) { const grant = INVOCATION_SPELLS[inv]; if (grant) add([grant.spell], inv); }
  for (const g of levelGains(ctx.className, level, subclass, featureChoices).spells) add([g.name], g.source);
  if (cantripSwap) add([cantripSwap[1]], ctx.className);
  const spells = [...new Set([...(c.spells ?? []).filter(n => !swapOut.includes(n)), ...learned])];

  return {
    classes,
    stats,
    feats,
    featureChoices,
    fightingStyle,
    expertiseSkills: [...(c.expertiseSkills ?? []), ...pickedIn("expertise:")],
    ...(pickedIn("language:").length ? { languages: [...new Set([...(c.languages ?? ["Common"]), ...pickedIn("language:")])] } : {}),
    skillProficiencies: featName === BOON_OF_SKILL ? Object.keys(SKILL_ABILITY) : [...c.skillProficiencies, ...pickedIn("skill:"), ...pickedIn(FEAT_PICKS_ID).filter(n => n in SKILL_ABILITY)],
    ...(pickedIn(FEAT_PICKS_ID).some(n => !(n in SKILL_ABILITY)) ? { toolProficiencies: [...(c.toolProficiencies ?? []), ...pickedIn(FEAT_PICKS_ID).filter(n => !(n in SKILL_ABILITY))] } : {}),
    invocations: [...keptInvocations, ...newInvocations],
    spells,
    spellSources,
    ...(toBook.length ? { spellbook: [...new Set([...(c.spellbook ?? []), ...toBook])] } : {}),
  };
}

/** 2024 PHB Proficiency Bonus by total character level. */
export function proficiencyBonusForLevel(level: number): number {
  return Math.ceil(level / 4) + 1;
}

/**
 * Hit Points gained taking a level with a `hitDie` class, per the campaign's house rule:
 * the die (rolled, average, max or min) + Constitution modifier + per-level bonuses (Tough,
 * Dwarven Toughness), minimum 1. `roll` is only called in "roll" mode — the server passes a real
 * die; the level-up preview shows the range instead.
 */
/** `after`: the character once this level is taken (applyLevelUp's changes) — what a feature's Hit Points
 * (featureHitPoints: Draconic Resilience) gain over the level, and the levels already had catching up with a raised
 * Constitution modifier (+1 HP per level per +1) or a per-level bonus taken now (Tough: +2 per level) — 2024 PHB. */
export function levelUpHitPoints(
  mode: HouseRules["levelUpHp"], hitDie: number, character: Pick<Character, "stats" | "background" | "species" | "speciesOriginFeat"> & Partial<Pick<Character, "class" | "level" | "classes" | "feats">>,
  roll: (sides: number) => number = sides => Math.floor(Math.random() * sides) + 1,
  after?: Pick<Character, "class" | "level" | "classes"> & Partial<Pick<Character, "stats" | "feats">>,
): { die: number; gain: number } {
  const die = mode === "average" ? Math.floor(hitDie / 2) + 1 : mode === "max" ? hitDie : mode === "min" ? 1 : roll(hitDie);
  const feature = after && character.class ? featureHitPoints(after) - featureHitPoints(character as Pick<Character, "class" | "level" | "classes">) : 0;
  const next = { ...character, ...(after?.stats ? { stats: after.stats } : {}), ...(after?.feats ? { feats: after.feats } : {}) };
  const perLevel = (c: typeof character) => statMod(c.stats.con) + hpBonusPerLevel(c);
  const levelsHad = after ? Math.max(0, (after.level ?? 1) - 1) : 0;
  return { die, gain: Math.max(1, die + perLevel(next)) + (perLevel(next) - perLevel(character)) * levelsHad + feature };
}

/**
 * Why these picks can't be applied, or null if they can: every pick answers a section this level
 * actually asks, names an offered (not locked) option, stays within its count, and every required
 * section is complete. The server runs this before applying a level-up — the client's picks are
 * never trusted as-is.
 */
export function levelUpPicksError(sections: PickSection[], picks: Picks): string | null {
  const byId = new Map(sections.map(s => [s.id, s]));
  for (const [id, values] of Object.entries(picks)) {
    const section = byId.get(id);
    if (!section) return `Nothing to choose for "${id}" at this level`;
    if (values.length > section.count) return `Too many picks for ${section.title}`;
    if (section.kind !== ABILITIES_ID && new Set(values).size !== values.length) return `${section.title} has a duplicate pick`;
    for (const value of values) {
      const option = section.options.find(o => o.name === value);
      if (!option) return `${value} isn't an option for ${section.title}`;
      if (option.disabledReason) return `${value} isn't available yet: ${option.disabledReason}`;
    }
  }
  return levelUpComplete(sections, picks) ? null : "Some choices are still missing";
}
