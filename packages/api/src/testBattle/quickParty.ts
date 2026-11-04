import { randomUUID } from 'crypto';
import {
  Armor, Arrow, ChainMail, CLASSES, CLASS_SKILLS, DIVINE_ORDERS, Dagger, DruidicFocus, ELDRITCH_INVOCATIONS, FIGHTING_STYLES, Greataxe, Handaxe,
  HolySymbol, LeatherArmour, Lockpick, Longsword, Orb, PotionOfHealing, PRIMAL_ORDERS, Shield, Shortbow, CORED_WANDS, Warhammer, Weapon, TEST_BATTLE_GOLD, spellPicks,
} from 'shared';
import type { AbilityKey, Character, InventoryItem } from 'shared';
import { ALL_SPELLS } from '../routes/spells.ts';
import { issueToken } from '../characterAuth.ts';
import { listCharacters, writeCharacter } from '../storage.ts';
import { ROSTER_ID, ensureRoster } from './session.ts';

// Per class: its two best scores and the gear it fights with. Scores are generous (test data) —
// the journey's point buy is uncapped anyway.
const KITS: Record<string, { stats: [AbilityKey, AbilityKey]; gear: InventoryItem[] }> = {
  Artificer: { stats: ['int', 'con'], gear: [new Dagger(), new LeatherArmour(), new Shield()] },
  Barbarian: { stats: ['str', 'con'], gear: [new Greataxe(), new Handaxe()] },
  Bard:      { stats: ['cha', 'dex'], gear: [new Dagger(), new LeatherArmour()] },
  Cleric:    { stats: ['wis', 'con'], gear: [new Warhammer(), new ChainMail(), new Shield(), new HolySymbol()] },
  Druid:     { stats: ['wis', 'con'], gear: [new Handaxe(), new LeatherArmour(), new Shield(), new DruidicFocus()] },
  Fighter:   { stats: ['str', 'con'], gear: [new Longsword(), new ChainMail(), new Shield()] },
  Monk:      { stats: ['dex', 'wis'], gear: [new Dagger()] },
  Paladin:   { stats: ['str', 'cha'], gear: [new Longsword(), new ChainMail(), new Shield()] },
  Ranger:    { stats: ['dex', 'wis'], gear: [new Shortbow(), new Arrow(), new Dagger(), new LeatherArmour()] },
  Rogue:     { stats: ['dex', 'con'], gear: [new Dagger(), new Shortbow(), new Arrow(), new LeatherArmour(), new Lockpick()] },
  Sorcerer:  { stats: ['cha', 'con'], gear: [new Dagger(), new Orb()] },
  Warlock:   { stats: ['cha', 'con'], gear: [new Dagger(), new LeatherArmour(), new Orb()] },
  Wizard:    { stats: ['int', 'con'], gear: [new Dagger(), CORED_WANDS.find(w => w.wandCore === 'dragon')!] },
};

export const QUICK_PARTY = ['Fighter', 'Cleric', 'Rogue', 'Wizard'];

/** Spell names this class can learn at the given level, ones with real combat handling first. */
function spellsFor(cls: string, level: 0 | 1, count: number): string[] {
  return ALL_SPELLS
    .filter(s => s.level === level && s.classes.some(c => c.toLowerCase().startsWith(cls.toLowerCase())))
    .sort((a, b) => Number(!!b.combat) - Number(!!a.combat) || a.name.localeCompare(b.name))
    .slice(0, count)
    .map(s => s.name);
}

function buildCharacter(cls: string, createdAt: string): Character {
  const kit = KITS[cls]!;
  const stats = { str: 10, dex: 12, con: 14, int: 10, wis: 10, cha: 10 };
  stats[kit.stats[0]] = 20;
  stats[kit.stats[1]] = 16;

  const inventory = [...kit.gear, new PotionOfHealing({ quantity: 2 })].map(item => ({ ...item }));
  const weapon = kit.gear.find((i): i is Weapon => i instanceof Weapon);
  const body = kit.gear.find((i): i is Armor => i instanceof Armor && !i.isShield);
  const offHand = kit.gear.find((i): i is Armor => i instanceof Armor && i.isShield);

  const { cantrips, spells: spellCount } = spellPicks(cls, 0, 1);
  const learned = [...spellsFor(cls, 0, cantrips), ...spellsFor(cls, 1, spellCount)];

  return {
    id: randomUUID(),
    name: `Test ${cls}`,
    species: 'Human',
    background: 'Soldier',
    class: cls,
    speciesOriginFeat: 'Alert',
    backstory: '',
    stats,
    skillProficiencies: (CLASS_SKILLS[cls]?.skills.length ? CLASS_SKILLS[cls]!.skills : ['Athletics', 'Perception', 'Stealth', 'Arcana']).slice(0, CLASS_SKILLS[cls]?.count ?? 2),
    expertiseSkills: cls === 'Rogue' ? ['Stealth', 'Perception'] : [],
    fightingStyle: cls === 'Fighter' ? FIGHTING_STYLES.find(f => f.source === 'srd')?.name ?? '' : '',
    classOrder: cls === 'Cleric' ? DIVINE_ORDERS[0]!.name : cls === 'Druid' ? PRIMAL_ORDERS[0]!.name : '',
    invocations: cls === 'Warlock' ? [ELDRITCH_INVOCATIONS.find(i => !i.prerequisite)!.name] : [],
    portraitPath: '',
    tokenPath: '',
    inventory,
    equipment: { ...(weapon ? { mainHand: weapon.id } : {}), ...(offHand ? { offHand: offHand.id } : {}), ...(body ? { body: body.id } : {}) },
    // What the journey's shop would leave: the budget less the gear bought.
    gold: TEST_BATTLE_GOLD - inventory.reduce((sum, i) => sum + (i.cost ?? 0) * i.quantity, 0),
    spells: learned,
    spellSources: Object.fromEntries(learned.map(n => [n, cls])),
    level: 1,
    proficiencyBonus: 2,
    campaignId: ROSTER_ID,
    createdAt,
    ...issueToken({}, 'test-battle').fields,
  } as Character;
}

/** Adds one ready-made level 1 character per class to the roster (skipping any already there). */
export async function addQuickCharacters(classes: string[]): Promise<void> {
  await ensureRoster();
  const have = new Set((await listCharacters(ROSTER_ID)).map(c => c.name));
  const now = Date.now();
  for (const [i, cls] of classes.filter(c => CLASSES.includes(c) && KITS[c] && !have.has(`Test ${c}`)).entries()) {
    const char = buildCharacter(cls, new Date(now + i).toISOString());
    await writeCharacter(ROSTER_ID, char.id, char);
  }
}
