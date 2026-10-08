import { statMod, type EnemyStatBlock, type CharacterStats, type CreatureType, type CreatureSize, type ActiveCondition, type EnemyRole, type EnemyAction, type Manoeuvre } from 'shared';
import { tacticsForRole } from '../combat/ai/roleTemplates.ts';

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
  conditions: ActiveCondition[];
  damageResistances: string[];
  damageVulnerabilities: string[];
  damageImmunities: string[];
  // Tactical-AI role + non-melee actions — see combat/ai/. Old saved encounters/nemeses predate
  // these and fall back to plain melee-only behavior (role undefined), same convention creatureType
  // already used before it was ubiquitous.
  role: EnemyRole | undefined;
  actions: EnemyAction[];
  /** Behaviour trees run by combat/tactics/executionLoop.ts — the role template's, unless the stat block carries its own. */
  tactics: Manoeuvre[];
  /** True only when the stat block carried its own tactics — the role template's are re-derived on load, so they're never persisted (keeps saved entities small). */
  private hasOwnTactics: boolean;
  /** Combat round this creature last took damage — Conjurer's summon action reads (currentRound - lastDamagedRound) to decide it's "unchallenged." Set at combat start and on every hit, see applyDamageToCreature. */
  lastDamagedRound: number;
  appearance: string | undefined;
  portraitSrc: string | undefined;
  // Catalogue identity (see dungeon/creatureCatalogue.ts) — carried through so a block that round-trips
  // through a Creature (encounter save, nemesis creation) keeps its size and template link.
  size: CreatureSize | undefined;
  templateKey: string | undefined;
  /** Carried through for parley (combat/parley.ts) and so a saved encounter keeps them — see EnemyStatBlock. */
  side: string | undefined;
  temperament: EnemyStatBlock['temperament'];
  isBoss: boolean;

  constructor(data: EnemyStatBlock) {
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
    this.conditions = data.conditions ?? [];
    this.damageResistances = data.damageResistances ?? [];
    this.damageVulnerabilities = data.damageVulnerabilities ?? [];
    this.damageImmunities = data.damageImmunities ?? [];
    this.role = data.role;
    this.actions = data.actions ?? [];
    this.tactics = data.tactics ?? tacticsForRole(data.role);
    this.hasOwnTactics = data.tactics !== undefined;
    this.lastDamagedRound = 0;
    this.appearance = data.appearance;
    this.portraitSrc = data.portraitSrc;
    this.size = data.size;
    this.templateKey = data.templateKey;
    this.side = data.side;
    this.temperament = data.temperament;
    this.isBoss = !!data.isBoss;
  }

  static from(data: EnemyStatBlock): Creature {
    return new Creature(data);
  }

  takeDamage(amount: number): void {
    this.currentHp = Math.max(0, this.currentHp - amount);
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
      ...(this.hasOwnTactics ? { tactics: this.tactics } : {}),
      ...(this.appearance !== undefined ? { appearance: this.appearance } : {}),
      ...(this.portraitSrc !== undefined ? { portraitSrc: this.portraitSrc } : {}),
      ...(this.size !== undefined ? { size: this.size } : {}),
      ...(this.templateKey !== undefined ? { templateKey: this.templateKey } : {}),
      ...(this.side !== undefined ? { side: this.side } : {}),
      ...(this.temperament !== undefined ? { temperament: this.temperament } : {}),
      ...(this.isBoss ? { isBoss: true } : {}),
    };
  }
}
