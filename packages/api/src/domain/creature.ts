import { bodyPlanFor, normalizeCreatureSize, statMod, type EnemyStatBlock, type CharacterStats, type CreatureType, type CreatureSize, type ActiveCondition, type EnemyRole, type EnemyAction, type Group, type LegendaryOption, type Manoeuvre } from 'shared';
import { tacticsForRole } from '../combat/ai/roleTemplates.ts';
import { partsFor, type BodyPart } from '../combat/bodyParts.ts';
import type { BattlefieldState } from '../combat/battlefield.ts';

/**
 * LLM-authored stat blocks (dungeon manifest, world entities) sometimes come back with attacks[]
 * missing entirely — the creature then reached the tactical AI with undefined attacks and crashed
 * the turn. Missing means "the model forgot", so give it a plain Strike scaled off STR rather than
 * a mute creature; an explicit [] means "deliberately attackless" (see the selfchecks) and stays.
 */
function defaultAttack(stats: CharacterStats): { name: string; bonus: number; damage: string } {
  const m = statMod(stats.str);
  return { name: 'Strike', bonus: m + 2, damage: `1d6${m >= 0 ? '+' : ''}${m}` };
}

/** A role's manoeuvres with every move, dash and disengage taken out — what a phase's roles add to a boss (Creature.switchMoveset). */
function withoutMoves(tactics: Manoeuvre[]): Manoeuvre[] {
  const strip = (g: Group): Group => ({ ...g, children: g.children.flatMap((c): Group['children'] => c.type === 'group' ? [strip(c)] : c.kind === 'move' || c.kind === 'dash' || c.kind === 'disengage' ? [] : [c]) });
  return tactics.map(m => ({ ...m, root: strip(m.root) }));
}

/** "2d6+3" + 2 → "2d6+5": the dice roller reads one flat modifier, so a bonus folds into it. */
function plusFlat(formula: string, n: number): string {
  const m = formula.match(/^(\d+d\d+)([+-]\d+)?$/i);
  if (!m) return formula;
  const flat = parseInt(m[2] ?? '0') + n;
  return `${m[1]}${flat ? (flat > 0 ? `+${flat}` : `${flat}`) : ''}`;
}

/** A stat block as it may come off disk — one saved before every creature carried a size loads as Medium. */
export type SavedStatBlock = Omit<EnemyStatBlock, 'size'> & { size?: EnemyStatBlock['size'] | undefined };

export class Creature {
  id: string;
  name: string;
  cr: number;
  hp: number;
  currentHp: number;
  ac: number;
  speed: number;
  stats: CharacterStats;
  attacks: EnemyStatBlock['attacks'];
  reactionAttack: EnemyStatBlock['reactionAttack'];
  effects: string[];
  creatureType: CreatureType;
  species?: string;
  /** Blindsight / Truesight and how far: what sees past Invisible. */
  senses: NonNullable<EnemyStatBlock['senses']>;
  /** The languages it knows (and Telepathy), when its stat block says — undefined when it doesn't. */
  languages?: string[] | undefined;
  conditions: ActiveCondition[];
  damageResistances: string[];
  damageVulnerabilities: string[];
  damageImmunities: string[];
  // Tactical-AI role + non-melee actions — see combat/ai/. Old saved encounters/nemeses predate
  // these and fall back to plain melee-only behavior (role undefined), same convention creatureType
  // already used before it was ubiquitous.
  role: EnemyRole | undefined;
  actions: EnemyAction[];
  /** Swings per Attack action (Multiattack), at least 1. */
  multiattack: number;
  /** Ids of recharge actions used and not yet rolled back — combat-scoped like conditions, never saved. */
  spentActions: Set<string>;
  /** `hunterId:enemyMoveId` for each of its own moves made on its turns this fight while that Hunter's Mark was on it — what a Hunter's Echo can Study. Combat-scoped, never saved. */
  usedMoves: Set<string>;
  /** Its stat block's own body-plan/parts definition, kept to round-trip; `parts` is the live state built from it. */
  private bodyPlan: EnemyStatBlock['bodyPlan'];
  private partSpecs: EnemyStatBlock['parts'];
  /** Live part HP for targeted attacks (combat/bodyParts.ts) — combat-scoped, rebuilt fresh from the block. */
  parts: BodyPart[];
  /** attacks[] / actions[] names a broken part took away (lower-cased). */
  lostAbilities: Set<string>;
  /** A boss's telegraphed set pieces (combat/battlefield.ts) and where it is in cycling them — the state is combat-scoped. */
  battlefieldActions: NonNullable<EnemyStatBlock['battlefieldActions']>;
  battlefield: BattlefieldState;
  /** A boss's phase changes (combat/setback.ts), and how many have fired this fight. */
  setbacks: NonNullable<EnemyStatBlock['setbacks']>;
  setbacksFired: number;
  /** Boss only: the role templates its setbacks grow from (EnemyStatBlock.templates). */
  templates: NonNullable<EnemyStatBlock['templates']>;
  /** Boss only: its point-buy (EnemyStatBlock.build) — a bought boss has exactly the setbacks it paid for. */
  build: EnemyStatBlock['build'];
  /** Boss only: legendary action points a round, resistances a fight, its room's lair actions (combat/legendary.ts). */
  legendaryActions: number;
  legendaryResistance: number;
  lairActions: NonNullable<EnemyStatBlock['lairActions']>;
  /** Live, combat-scoped: points left this round and the options spent since its turn; resistances left; the next lair action. */
  /** `queued`: what a co-GM game's GM picked for its next legendary action (combat/legendary.ts queueLegendary). */
  legendary: { left: number; used: Set<string>; resists: number; lair: number; queued?: { option: LegendaryOption; targetId: string } } = { left: 0, used: new Set<string>(), resists: 0, lair: 0 };
  /** Temporary hit points — a setback's (combat/setbackCommands.ts), used up before HP. Combat-scoped, never saved. */
  tempHp = 0;
  /** A boss's phases (combat/setback.ts): each setback switches it to the next. */
  movesets: NonNullable<EnemyStatBlock['movesets']>;
  /** Which phase a boss is in — 0 until its first setback. */
  phase = 0;
  /** A boss that came back from its finale for a last stand: when it next falls, it goes straight to its killing blow. */
  lastStand = false;
  /** A boss's weapon, owed to its killer (combat/finishHim.ts). */
  loot: EnemyStatBlock['loot'];
  /** A boss's weakness (dungeon/bossKit.ts) — a vulnerability is already in damageVulnerabilities; the others are read where they bite. */
  weakness: EnemyStatBlock['weakness'];
  /** Behaviour trees run by combat/tactics/executionLoop.ts — the role template's, unless the stat block carries its own. */
  tactics: Manoeuvre[];
  /** True only when the stat block carried its own tactics — the role template's are re-derived on load, so they're never persisted (keeps saved entities small). */
  private hasOwnTactics: boolean;
  /** Combat round this creature last took damage — Conjurer's summon action reads (currentRound - lastDamagedRound) to decide it's "unchallenged." Set at combat start and on every hit, see applyDamageToCreature. */
  lastDamagedRound: number;
  appearance: string | undefined;
  shortName: string | undefined;
  portraitSrc: string | undefined;
  // Catalogue identity (see dungeon/creatureCatalogue.ts) — carried through so a block that round-trips
  // through a Creature (encounter save, nemesis creation) keeps its size and template link.
  size: CreatureSize;
  templateKey: string | undefined;
  /** Carried through for parley (combat/parley.ts) and so a saved encounter keeps them — see EnemyStatBlock. */
  side: string | undefined;
  temperament: EnemyStatBlock['temperament'];
  isBoss: boolean;

  constructor(data: SavedStatBlock) {
    this.id = data.id;
    this.name = data.name;
    this.cr = data.cr;
    this.hp = data.hp;
    this.currentHp = data.hp;
    this.ac = data.ac;
    this.speed = data.speed;
    this.stats = data.stats;
    if (!data.attacks) {
      // Loud on purpose: a stat block reaching here without attacks[] means whatever generated it
      // (manifest, world entity, nemesis) dropped a required key. Repaired below, but the source
      // is a real generation bug — id/name are what you grep the stored dungeon JSON with.
      console.warn(`[creature] ${data.name} (${data.id}) has no attacks[] — stat block generated without one, substituting a default Strike`);
    }
    this.attacks = data.attacks ?? [defaultAttack(data.stats)];
    this.reactionAttack = data.reactionAttack;
    this.effects = [];
    // Old saved encounters predate creatureType — fall back to Humanoid rather than backfilling.
    this.creatureType = data.creatureType ?? 'Humanoid';
    if (data.species !== undefined) this.species = data.species;
    this.senses = data.senses ?? [];
    if (data.languages) this.languages = data.languages;
    this.conditions = data.conditions ?? [];
    this.damageResistances = data.damageResistances ?? [];
    this.damageVulnerabilities = data.damageVulnerabilities ?? [];
    this.damageImmunities = data.damageImmunities ?? [];
    this.role = data.role;
    this.actions = data.actions ?? [];
    this.multiattack = Math.max(1, Math.floor(data.multiattack ?? 1));
    this.spentActions = new Set();
    this.usedMoves = new Set();
    this.bodyPlan = data.bodyPlan;
    this.partSpecs = data.parts;
    this.parts = partsFor(data);
    this.lostAbilities = new Set();
    this.battlefieldActions = data.battlefieldActions ?? [];
    this.battlefield = { cooldown: 0, cycled: new Set() };
    this.setbacks = data.setbacks ?? [];
    this.setbacksFired = 0;
    this.templates = data.templates ?? [];
    this.build = data.build;
    this.legendaryActions = data.legendaryActions ?? 0;
    this.legendaryResistance = data.legendaryResistance ?? 0;
    this.lairActions = data.lairActions ?? [];
    this.legendary.left = this.legendaryActions;
    this.legendary.resists = this.legendaryResistance;
    this.movesets = data.movesets ?? [];
    this.loot = data.loot;
    this.weakness = data.weakness;
    this.tactics = data.tactics ?? tacticsForRole(data.role);
    this.hasOwnTactics = data.tactics !== undefined;
    this.lastDamagedRound = 0;
    this.appearance = data.appearance;
    this.shortName = data.shortName;
    this.portraitSrc = data.portraitSrc;
    this.size = normalizeCreatureSize(data.size);
    this.templateKey = data.templateKey;
    this.side = data.side;
    this.temperament = data.temperament;
    this.isBoss = !!data.isBoss;
  }

  static from(data: SavedStatBlock): Creature {
    return new Creature(data);
  }

  takeDamage(amount: number): void {
    const soaked = Math.min(this.tempHp, amount);
    this.tempHp -= soaked;
    this.currentHp = Math.max(0, this.currentHp - (amount - soaked));
    if (this.currentHp <= 0) this.addEffect('Dead');
  }

  heal(amount: number): void {
    this.currentHp = Math.min(this.hp, this.currentHp + amount);
  }

  addEffect(effect: string): void {
    if (!this.effects.includes(effect)) this.effects.push(effect);
  }

  isDead(): boolean {
    return this.effects.includes('Dead');
  }

  /** Whether a broken part took this attack or action away. */
  hasLost(abilityName: string): boolean {
    return this.lostAbilities.has(abilityName.toLowerCase());
  }

  /** Two arms, two legs, a head — a headshot's extra die and its reeling break are a biped's (combat/runtime/damage.ts). */
  isBiped(): boolean {
    return (this.bodyPlan ?? bodyPlanFor({ creatureType: this.creatureType })) === 'biped';
  }

  /** A hit on one part: its HP runs down (the body's is the caller's takeDamage). Returns the part if this hit broke it. */
  damagePart(part: BodyPart, amount: number): BodyPart | undefined {
    if (part.broken || amount <= 0) return undefined;
    part.hp = Math.max(0, part.hp - amount);
    if (part.hp > 0) return undefined;
    part.broken = true;
    for (const name of part.holds) this.lostAbilities.add(name.toLowerCase());
    return part;
  }

  /**
   * Into its next phase: everything it had stays, and the phase adds to it — its roles' manoeuvres after its own, with
   * every move taken out so its base role still decides where it stands (an Artillery phase that disengaged from a hero
   * in its face spent every turn running), its new actions beside the old, and every swing harder: +1 to hit and +2
   * damage a phase. Combat-scoped.
   */
  switchMoveset(set: { roles: EnemyRole[]; actions: EnemyAction[] }, phase: number): void {
    const known = new Set(this.tactics.map(m => m.id));
    this.tactics = [...this.tactics, ...set.roles.flatMap(r => withoutMoves(tacticsForRole(r))).filter(m => !known.has(m.id))];
    this.actions = [...this.actions, ...set.actions];
    this.attacks = this.attacks.map(a => ({ ...a, bonus: a.bonus + 1, damage: plusFlat(a.damage, 2) }));
    this.phase = phase;
  }

  /** Start of its turn: each spent recharge action comes back on a d6 of its recharge number or higher. */
  rechargeActions(rollD6: () => number = () => Math.floor(Math.random() * 6) + 1): void {
    for (const action of this.actions) {
      if (this.spentActions.has(action.id) && 'recharge' in action && rollD6() >= (action.recharge ?? 1)) this.spentActions.delete(action.id);
    }
  }

  toStatBlock(): EnemyStatBlock {
    return {
      id: this.id,
      name: this.name,
      cr: this.cr,
      hp: this.hp,
      ac: this.ac,
      speed: this.speed,
      stats: this.stats,
      attacks: this.attacks,
      ...(this.reactionAttack !== undefined ? { reactionAttack: this.reactionAttack } : {}),
      creatureType: this.creatureType,
      ...(this.species !== undefined ? { species: this.species } : {}),
      ...(this.senses.length ? { senses: this.senses } : {}),
      conditions: this.conditions,
      damageResistances: this.damageResistances,
      damageVulnerabilities: this.damageVulnerabilities,
      damageImmunities: this.damageImmunities,
      ...(this.role !== undefined ? { role: this.role } : {}),
      actions: this.actions,
      ...(this.multiattack > 1 ? { multiattack: this.multiattack } : {}),
      ...(this.bodyPlan !== undefined ? { bodyPlan: this.bodyPlan } : {}),
      ...(this.partSpecs !== undefined ? { parts: this.partSpecs } : {}),
      ...(this.battlefieldActions.length ? { battlefieldActions: this.battlefieldActions } : {}),
      ...(this.setbacks.length ? { setbacks: this.setbacks } : {}),
      ...(this.templates.length ? { templates: this.templates } : {}),
      ...(this.build ? { build: this.build } : {}),
      ...(this.legendaryActions ? { legendaryActions: this.legendaryActions } : {}),
      ...(this.legendaryResistance ? { legendaryResistance: this.legendaryResistance } : {}),
      ...(this.lairActions.length ? { lairActions: this.lairActions } : {}),
      ...(this.movesets.length ? { movesets: this.movesets } : {}),
      ...(this.loot ? { loot: this.loot } : {}),
      ...(this.weakness ? { weakness: this.weakness } : {}),
      ...(this.hasOwnTactics ? { tactics: this.tactics } : {}),
      ...(this.appearance !== undefined ? { appearance: this.appearance } : {}),
      ...(this.shortName !== undefined ? { shortName: this.shortName } : {}),
      ...(this.portraitSrc !== undefined ? { portraitSrc: this.portraitSrc } : {}),
      size: this.size,
      ...(this.templateKey !== undefined ? { templateKey: this.templateKey } : {}),
      ...(this.side !== undefined ? { side: this.side } : {}),
      ...(this.temperament !== undefined ? { temperament: this.temperament } : {}),
      ...(this.isBoss ? { isBoss: true } : {}),
    };
  }
}
