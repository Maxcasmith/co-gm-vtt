// "Not sure where to start?" → Build This Character: fills every creation step from a concept suggestion,
// leaving only portrait, name, password and the Info step. Each step is one classifier call over lists this
// file builds from the creator's own tables (the server only chooses among them); attributes are deterministic.
// Every reply is applied the moment it lands, so the build fills in step by step.
import { CLASS_FEATURES, DIVINE_ORDERS, DRACONIC_ANCESTRIES, ELDRITCH_INVOCATIONS, PACT_OF_THE_TOME, PRIMAL_ORDERS, WEAPON_MASTERY_CLASSES, fixedTools, invocationPrerequisiteMet, isArmor, isProficientWithItem, isWeapon, offSheetSpells, playable, spellEnabled, weaponMasteryOptions, PEOPLE_LANGUAGES, STANDARD_LANGUAGES } from 'shared';
import type { AttributeGenerationMethods, Item, SourceId, Spell } from 'shared';
import { gamePasswordFor } from '../login.ts';
import type { CharacterDraft, ConceptOption, useCharacter } from './CharacterContext.tsx';
import { BACKGROUND_ASI, BACKGROUND_FEAT, BACKGROUND_SKILLS, CLASS_ABILITY_PRIORITY, CLASS_SPELL_ALLOWANCE, DEX_FIGHTER_PRIORITY, FEAT_SPELL_GRANTS, ORIGIN_FEAT_DETAILS, SKILLS, STANDARD_ARRAY, STAT_NAMES, TOOLS, speciesSpellGrant } from './srd.ts';
import { skillSources } from './SkillPicker.tsx';
import { withInvocationSpells } from './ClassFeaturesTab.tsx';
import { rollAll } from './AttributesTab.tsx';
import { CHARACTER_CREATION_SHOP, buyItem, creationPrice } from './characterCreationShop.ts';

const API = `http://${window.location.hostname}:3001`;

interface PickOption { name: string; description?: string }
interface Decision { key: string; title: string; options: PickOption[]; count: number; upTo?: boolean }

interface Ctx {
  campaignId: string;
  enabledSources: ReadonlySet<SourceId>;
  attributeMethods: AttributeGenerationMethods;
  onStep: (label: string) => void;
}

const SKILL_NAMES = new Set(SKILLS.map(s => s.name));
/** The option's own suggestions first — the server tops a short reply up from the front of the list. */
const hintedFirst = <T extends PickOption>(opts: T[], hints: string[]) => [...opts].sort((a, b) => Number(hints.includes(b.name)) - Number(hints.includes(a.name)));
const firstSentence = (text: string) => (text.split(/(?<=\.)\s/)[0] ?? '').slice(0, 140);

function itemSummary(item: Item, price: number): string {
  const stats = isWeapon(item) ? `${item.damage} ${item.damageType}, ${item.properties.join(', ')}`
    : isArmor(item) ? (item.isShield ? `+${item.acBonus} AC shield` : `AC ${item.acBonus}, ${item.armorType} armor`)
    : firstSentence(item.description ?? '');
  return `${price} gp — ${stats}`;
}

function summary(d: CharacterDraft): string {
  const feats = [BACKGROUND_FEAT[d.background], d.species === 'Human' ? d.speciesOriginFeat : ''].filter(Boolean);
  const scores = d.attributeMethod === 'pointBuy' ? d.pointBuyStats : d.attributeMethod === 'standardArray' ? d.standardArrayStats : d.stats;
  const lines = [
    `Class: ${d.characterClass}`,
    `Species: ${[d.species, d.subspecies, d.draconicAncestry].filter(Boolean).join(' — ')}`,
    d.background && `Background: ${d.background}`,
    feats.length > 0 && `Origin feats: ${feats.join(', ')}`,
    [d.fightingStyle, d.classOrder, ...d.invocations, ...d.weaponMasteries].some(Boolean) &&
      `Class features: ${[d.fightingStyle, d.classOrder, ...d.invocations].filter(Boolean).join(', ')}${d.weaponMasteries.length ? `; weapon mastery: ${d.weaponMasteries.join(', ')}` : ''}`,
    scores.some(v => v > 0) && `Ability scores: ${STAT_NAMES.map((st, i) => `${st} ${(scores[i] ?? 0) + (d.backgroundAsi[st] ?? 0)}`).join(', ')}`,
    `Skills: ${[...(BACKGROUND_SKILLS[d.background] ?? []), ...Object.keys(d.skillProficiencies)].join(', ') || 'none yet'}`,
    Object.keys(d.learnedSpells).length > 0 && `Spells: ${Object.keys(d.learnedSpells).join(', ')}`,
  ];
  return lines.filter(Boolean).join('\n');
}

export async function autoBuild(c: ReturnType<typeof useCharacter>, opt: ConceptOption, ctx: Ctx): Promise<void> {
  const { classes, species, backgrounds, homebrewBackgrounds, originFeats, homebrewOriginFeats, fightingStyles } = playable(ctx.enabledSources);
  if (!classes.includes(opt.class)) throw new Error(`${opt.class} isn't a class you can pick here`);
  if (!species.includes(opt.species)) throw new Error(`${opt.species} isn't a species you can pick here`);

  // Local copy: c only refreshes on the next render, and every step reads what the step before applied.
  const d: CharacterDraft = { ...c };
  const put = (patch: Partial<CharacterDraft>) => {
    Object.assign(d, patch);
    for (const key of Object.keys(patch) as (keyof CharacterDraft)[]) c.set(key, patch[key] as never);
  };
  const concept = `${c.aiConcept}\n\nChosen direction: ${opt.class}, ${opt.subspecies ?? opt.species}. ${opt.reason}\nSuggested skills: ${opt.skills.join(', ') || 'none'}. Suggested spells: ${opt.spells.join(', ') || 'none'}.`;
  async function pick(decisions: Decision[]): Promise<Record<string, string[]>> {
    const live = decisions.filter(dec => dec.options.length > 0 && dec.count > 0);
    if (live.length === 0) return {};
    const r = await fetch(`${API}/api/campaigns/${ctx.campaignId}/party/build-pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gamePassword: gamePasswordFor(ctx.campaignId), concept, build: summary(d), decisions: live }),
    });
    const data = await r.json() as { picks?: Record<string, string[]>; error?: string };
    if (data.error || !data.picks) throw new Error(data.error ?? 'Build pick failed');
    return data.picks;
  }

  // ── reset: everything but portrait, name, password and Info — bought gear sold back first ──
  const refund = d.inventory.reduce((g, it) => {
    const shopItem = CHARACTER_CREATION_SHOP.items.find(i => i.id === it.id);
    return g + (shopItem ? CHARACTER_CREATION_SHOP.sellPriceFor(shopItem) * Math.round(it.quantity / shopItem.quantity) : 0);
  }, 0);
  const lineages = playable(ctx.enabledSources).subspecies[opt.species] ?? [];
  const subspecies = opt.subspecies && lineages.includes(opt.subspecies) ? opt.subspecies : '';
  put({
    characterClass: opt.class, species: opt.species, subspecies, draconicAncestry: '', speciesOriginFeat: '',
    background: '', backgroundAsi: {}, skillProficiencies: {}, toolProficiencies: {}, expertiseSkills: [],
    languages: autoLanguages(opt.species), fightingStyle: '', classOrder: '', invocations: [], weaponMasteries: [], learnedSpells: {},
    gold: d.gold + refund, inventory: [],
  });

  // ── 1. origin: background, lineage, Human's Versatile feat ──
  ctx.onStep('Choosing a background…');
  const origin = await pick([
    {
      key: 'background', title: 'Background — where the character comes from', count: 1,
      options: [...backgrounds, ...homebrewBackgrounds].map(b => ({
        name: b,
        description: `skills ${(BACKGROUND_SKILLS[b] ?? []).join(', ')}; origin feat ${BACKGROUND_FEAT[b] ?? 'none'}; boosts ${(BACKGROUND_ASI[b] ?? []).join('/')}`,
      })),
    },
    ...(!subspecies && lineages.length > 0 ? [{ key: 'lineage', title: `${opt.species} lineage`, count: 1, options: lineages.map(name => ({ name })) }] : []),
    ...(opt.species === 'Human' ? [{
      key: 'originFeat', title: 'Versatile — an extra origin feat', count: 1,
      options: [...originFeats, ...homebrewOriginFeats].map(f => ({ name: f, description: firstSentence(ORIGIN_FEAT_DETAILS[f]?.description ?? '') })),
    }] : []),
  ]);
  const sub = origin.lineage?.[0] ?? subspecies;
  const grant = speciesSpellGrant(opt.species, sub);
  put({
    background: origin.background?.[0] ?? '',
    subspecies: sub,
    speciesOriginFeat: origin.originFeat?.[0] ?? '',
    learnedSpells: Object.fromEntries((grant?.cantrips ?? []).map(n => [n, grant!.label])),
  });

  // ── 2. class features (+ Dragonborn ancestry, which needs the lineage) ──
  const features = CLASS_FEATURES[opt.class] ?? [];
  const has = (name: string) => features.some(f => f.name === name);
  const ancestries = opt.species === 'Dragonborn' ? Object.entries(DRACONIC_ANCESTRIES[sub] ?? {}) : [];
  const featureDecisions: Decision[] = [
    ...(has('Fighting Style') ? [{ key: 'fightingStyle', title: 'Fighting Style', count: 1, options: fightingStyles.map(f => ({ name: f.name, description: f.description })) }] : []),
    ...(WEAPON_MASTERY_CLASSES[opt.class] ? [{ key: 'masteries', title: 'Weapon Mastery — weapons the character will fight with', count: WEAPON_MASTERY_CLASSES[opt.class]!, options: weaponMasteryOptions(opt.class) }] : []),
    ...(has('Divine Order') ? [{ key: 'order', title: 'Divine Order', count: 1, options: DIVINE_ORDERS }] : []),
    ...(has('Primal Order') ? [{ key: 'order', title: 'Primal Order', count: 1, options: PRIMAL_ORDERS }] : []),
    ...(has('Eldritch Invocations') ? [{
      key: 'invocation', title: 'Eldritch Invocation', count: 1,
      options: ELDRITCH_INVOCATIONS.filter(inv => (inv.prerequisite?.level ?? 0) <= 1 && invocationPrerequisiteMet(inv, 1, [])).map(inv => ({ name: inv.name, description: inv.description })),
    }] : []),
    ...(ancestries.length > 0 ? [{ key: 'ancestry', title: 'Draconic Ancestry', count: 1, options: ancestries.map(([name, dmg]) => ({ name, description: `${dmg} breath and resistance` })) }] : []),
  ];
  if (featureDecisions.length > 0) {
    ctx.onStep('Choosing class features…');
    const f = await pick(featureDecisions);
    const invocation = f.invocation?.[0];
    put({
      fightingStyle: f.fightingStyle?.[0] ?? '',
      weaponMasteries: f.masteries ?? [],
      classOrder: f.order?.[0] ?? '',
      invocations: invocation ? [invocation] : [],
      learnedSpells: withInvocationSpells(d.learnedSpells, invocation),
      draconicAncestry: f.ancestry?.[0] ?? '',
    });
  }

  // ── 3. attributes: Standard Array → Point Buy → Roll, highest score on the class's first ability ──
  const priority = opt.class === 'Fighter' && d.fightingStyle === 'Archery' ? DEX_FIGHTER_PRIORITY : CLASS_ABILITY_PRIORITY[opt.class] ?? [...STAT_NAMES];
  const place = (values: number[]) => {
    const sorted = [...values].sort((a, b) => b - a);
    return STAT_NAMES.map(st => sorted[priority.indexOf(st)] ?? 0);
  };
  const m = ctx.attributeMethods;
  // The standard array is exactly 27 points, so Point Buy lands on the same scores.
  if (m.standardArray) put({ attributeMethod: 'standardArray', standardArrayStats: place([...STANDARD_ARRAY]), standardArrayPool: [] });
  else if (m.pointBuy) put({ attributeMethod: 'pointBuy', pointBuyStats: place([...STANDARD_ARRAY]) });
  else {
    // Already rolled: reuse those dice, never a free reroll.
    const values = d.rolled ? [...d.stats.filter(v => v > 0), ...d.pool] : rollAll();
    put({ attributeMethod: 'roll', stats: place(values), pool: [], rolled: true });
  }
  const boosts = [...(BACKGROUND_ASI[d.background] ?? [])].sort((a, b) => priority.indexOf(a) - priority.indexOf(b));
  put({ backgroundAsi: boosts.length >= 2 ? { [boosts[0]!]: 2, [boosts[1]!]: 1 } : {} });

  // ── 4. skills and tools ──
  const granted = new Set([...(BACKGROUND_SKILLS[d.background] ?? []), ...Object.keys(fixedTools(d.characterClass, d.background))]);
  const sources = skillSources(d);
  if (sources.length > 0) {
    ctx.onStep('Choosing skills…');
    const picks = await pick(sources.map(src => ({
      key: src.key, title: `${src.label} proficiencies`, count: src.count,
      options: hintedFirst([
        ...(!src.skills ? [] : SKILLS.filter(s => src.skills!.length === 0 || src.skills!.includes(s.name)).map(s => ({ name: s.name, description: s.stat }))),
        ...(!src.tools ? [] : TOOLS.filter(t => src.tools!.length === 0 || src.tools!.includes(t.name)).map(t => ({ name: t.name, description: 'tool' }))),
      ].filter(o => !granted.has(o.name)), opt.skills),
    })));
    const skillProficiencies: Record<string, string> = {};
    const toolProficiencies: Record<string, string> = {};
    for (const src of sources) for (const name of picks[src.key] ?? []) (SKILL_NAMES.has(name) ? skillProficiencies : toolProficiencies)[name] = src.label;
    put({ skillProficiencies, toolProficiencies });
  }

  // ── 5. spells (every pool the build has) and Expertise ──
  const allowance = CLASS_SPELL_ALLOWANCE[opt.class];
  const featPools = [...new Set([BACKGROUND_FEAT[d.background], d.species === 'Human' ? d.speciesOriginFeat : undefined])]
    .filter((n): n is string => !!n && n in FEAT_SPELL_GRANTS);
  const tome = d.invocations.includes(PACT_OF_THE_TOME.label);
  const spellDecisions: Decision[] = [];
  if (allowance || featPools.length > 0 || tome) {
    const spells = (await fetch(`${API}/api/spells?level=0&level=1`).then(r => r.json() as Promise<Spell[]>)).filter(s => spellEnabled(s, ctx.enabledSources) && !offSheetSpells({ class: opt.class, level: 1 }).includes(s.name));
    const known = new Set(Object.keys(d.learnedSpells));
    const pool = (key: string, title: string, count: number, fits: (s: Spell) => boolean): Decision => ({
      key, title, count,
      options: hintedFirst(spells.filter(s => fits(s) && !known.has(s.name)).map(s => ({ name: s.name, description: `${s.levelLabel} ${s.school}${s.isRitual ? ' ritual' : ''} — ${firstSentence(s.text)}` })), opt.spells),
    });
    const orderBonus = (opt.class === 'Cleric' && d.classOrder === 'Thaumaturge') || (opt.class === 'Druid' && d.classOrder === 'Magician') ? 1 : 0;
    if (allowance) {
      spellDecisions.push(pool(`${opt.class}|0`, `${opt.class} cantrips`, allowance.cantrips + orderBonus, s => s.level === 0 && s.classes.includes(opt.class)));
      spellDecisions.push(pool(`${opt.class}|1`, `${opt.class} level 1 spells`, allowance.spells, s => s.level === 1 && s.classes.includes(opt.class)));
    }
    for (const feat of featPools) {
      const g = FEAT_SPELL_GRANTS[feat]!;
      spellDecisions.push(pool(`${feat}|0`, `${feat} cantrips`, g.cantrips, s => s.level === 0 && s.classes.includes(g.forClass)));
      spellDecisions.push(pool(`${feat}|1`, `${feat} level 1 spells`, g.spells, s => s.level === 1 && s.classes.includes(g.forClass)));
    }
    if (tome) {
      spellDecisions.push(pool(`${PACT_OF_THE_TOME.label}|0`, 'Book of Shadows cantrips (any class)', PACT_OF_THE_TOME.cantrips, s => s.level === 0));
      spellDecisions.push(pool(`${PACT_OF_THE_TOME.label}|1`, 'Book of Shadows rituals', PACT_OF_THE_TOME.spells, s => s.level === 1 && s.isRitual));
    }
  }
  const expertise: Decision[] = has('Expertise') ? [{
    key: 'expertise', title: 'Expertise — double proficiency in skills the character already has', count: 2,
    options: [...(BACKGROUND_SKILLS[d.background] ?? []), ...Object.keys(d.skillProficiencies)].map(name => ({ name })),
  }] : [];
  if (spellDecisions.length + expertise.length > 0) {
    ctx.onStep('Choosing spells…');
    const picks = await pick([...spellDecisions, ...expertise]);
    const learnedSpells = { ...d.learnedSpells };
    for (const dec of spellDecisions) for (const name of picks[dec.key] ?? []) learnedSpells[name] = dec.key.split('|')[0]!;
    put({ learnedSpells, expertiseSkills: picks.expertise ?? [] });
  }

  // ── 6. shop: the model ranks what to buy, bought in that order while the gold lasts ──
  ctx.onStep('Shopping for gear…');
  const trainee = { class: d.characterClass, classOrder: d.classOrder };
  const stock = CHARACTER_CREATION_SHOP.items.filter(i => isProficientWithItem(trainee, i));
  const gear = await pick([{
    key: 'gear', upTo: true, count: 8,
    title: `Starting gear — ${d.gold} gp to spend. List the most important first; whatever no longer fits the budget is skipped`,
    options: stock.map(i => ({ name: i.name, description: itemSummary(i, creationPrice(i.cost ?? 0, d)) })),
  }]);
  let wallet = { gold: d.gold, inventory: d.inventory };
  for (const name of gear.gear ?? []) {
    const item = stock.find(i => i.name === name);
    const bought = item && buyItem({ ...d, ...wallet }, item.id);
    if (bought) wallet = bought;
  }
  put(wallet);
}

/** An auto-built character's two languages: its people's own tongue first (an elf's Elvish), then the next Standard ones in table order. */
function autoLanguages(species: string): string[] {
  const own = (PEOPLE_LANGUAGES[species] ?? []).filter(l => (STANDARD_LANGUAGES as readonly string[]).includes(l));
  return [...new Set([...own, ...STANDARD_LANGUAGES.filter(l => l !== 'Common' && l !== 'Common Sign Language')])].slice(0, 2);
}
