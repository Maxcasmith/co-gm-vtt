import type { TurnContext, Scaling, Condition, AbilityKey, RollBreakdown } from 'shared';
import { canSee } from '@/combat/runtime/proximity.ts';
import { resolveSpellDamageDice } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { rollDice, fmtMod } from '../../dice.ts';
import { applyDamageToCreature, applyDamageToPlayer, grantTempHpToPlayer } from '../../runtime/damage.ts';
import { applyCondition, clearCondition } from '../../runtime/statusEffects.ts';
import { rollSavingThrow, rollSkillCheck, emitCombatRoll, isMagicalEffect } from '../../runtime/rolls.ts';
import { adv } from '../../dice.ts';
import { endSpellEarly } from '../../runtime/spellEnd.ts';

/**
 * Damages its owner at the start of each of their turns — Tasha's Caustic Brew's 2d4 acid while
 * covered, Searing Smite's Burning, and any other damage-over-time effect. `scaling` is optional
 * so this doubles as a plain "repeat a save at [stage] or keep a condition" hook with no damage
 * of its own — Cause Fear/Wrathful Smite's Frightened, which RAW re-saves at the END of the
 * owner's turn rather than the start, hence `stage` being a constructor choice instead of the
 * usual fixed literal (HookContextMap gives 'beforeTurn' and 'afterTurn' the identical
 * TurnContext, so nothing else about the class needs to change to support both).
 *
 * `tempHpScaling` (Heroism) grants temp HP each tick instead of/alongside a damage tick — same
 * scaling shape, just routed to grantTempHp instead of takeDamage.
 *
 * `conditionName`/`conditionNames` — most consumers apply exactly one (normalized into the same
 * internal list); Tasha's Hideous Laughter applies Prone AND Incapacitated together, cleared and
 * saved-against as one unit rather than two independently-rolled hooks.
 *
 * Routes through the beforeDamage/afterDamage stages rather than dealing damage directly, so
 * resistances and absorption compose with recurring damage the same way they do with a weapon hit.
 *
 * `saveToEnd` (Searing Smite) rolls a save right after the tick; success unregisters this hook —
 * and its expiry hook, so it doesn't fire again on a target already cleared — plus clears every
 * tracked condition. Without `saveToEnd` the hook only ever ends via its fixed-duration expiry
 * hook (Tasha's Caustic Brew's 10 rounds) or, with `endsIfCasterDamages` set, the moment its own
 * caster deals the owner any damage (Animal Friendship/Charm Person's "ends if you damage it") —
 * checked externally, at the one choke point all damage already funnels through
 * (applyDamageToPlayer/applyDamageToCreature in runtime.ts), not from inside this class.
 */
export class RecurringDamageHook extends Hook<'beforeTurn' | 'afterTurn'> {
  readonly stage: 'beforeTurn' | 'afterTurn';
  readonly casterId: string;
  private readonly casterLevel: number;
  private readonly slotLevel: number;
  private readonly scaling: Scaling | undefined;
  private readonly damageType: string | undefined;
  private readonly tempHpScaling: Scaling | undefined;
  /** scaling/tempHpScaling mode 'ability-mod' only (Heroism) — see Scaling's own doc. */
  private readonly casterAbilityMod: number | undefined;
  private conditionNames: Condition[];
  /** Calm Emotions: the owner doesn't count the caster's side as foes (pacifiedBy, statusEffects.ts). */
  readonly pacifies: boolean;
  /** Calm Emotions: ends when an ally of the owner it can see takes damage (checkDamageEndings). */
  readonly endsIfAllySeenDamaged: boolean;
  /** Invisibility: ends when its owner attacks or casts (actedOffensively, statusEffects.ts). */
  readonly endsIfOwnerActs: boolean;
  /** Mislead: acting ends only this hook, not the spell. */
  readonly endsOnlyThis: boolean;
  /** Contagion: saves tallied to this many of either. */
  private readonly tallyTo: number | undefined;
  private tally = { saved: 0, failed: 0 };
  /** Regenerate: HP regained each tick. */
  private readonly regainsHp: number;
  /** Ray of Enfeeblement: a made saveToEnd ends the whole spell on the owner (endSpellEarly), not just this hook. */
  readonly saveEndsSpell: boolean;
  private saveToEnd: { ability: AbilityKey } | undefined;
  /** Fear: the save to end it only when the owner can't see the caster. */
  private readonly saveOnlyUnseen: boolean;
  /** Dominate Beast: its only save is the one when it's hurt. */
  private readonly resaveOnlyOnDamage: boolean;
  /** Phantasmal Killer: save first; a success ends it before any damage. */
  private readonly saveBeforeDamage: boolean;
  /** Sleep: what the conditions become on its first failed save (see HookSpec.escalatesTo). */
  private readonly escalatesTo: Condition[] | undefined;
  /** The spell's own save DC, computed once by the caster's stats at cast time — Searing Smite rerolls against this same number every turn, it doesn't change. Also the DC an escapeSkillCheck attempt is rolled against. */
  readonly dc: number | undefined;
  /** Ensnaring Strike/Entangle's "make a Strength (Athletics) check to escape" — player-initiated, unlike saveToEnd's automatic per-turn reroll. Checked by combat:condition:escape, not by apply(). */
  readonly escapeSkillCheck: string | undefined;
  /** A successful escape ends the whole spell (Ensnaring Strike), not just this creature's hold on it (Entangle). */
  readonly escapeEndsSpell: boolean;
  /** A creature within reach of the owner may spend its own action on the check (Ensnaring Strike). */
  readonly escapeHelpers: boolean;
  /** Animal Friendship/Charm Person's "ends if you or an ally damages it" — allies aren't tracked here, just the caster (see the doc above). */
  readonly endsIfCasterDamages: boolean;
  /** Friends: ends when the target takes damage from anyone. */
  readonly endsIfDamaged: boolean;
  readonly endsIfCasterIncapacitated: boolean;
  /** Friends: ends when the caster attacks, deals damage or forces a save. */
  readonly endsOnCasterHostility: boolean;
  /** Friends: the target learns it was charmed when it ends early. */
  readonly revealsOnEnd: boolean;
  /** Compelled Duel, Charm Person: ends when one of the caster's allies (not the caster) damages the owner. */
  readonly endsIfAllyDamages: boolean;
  /** Tasha's Hideous Laughter: damage to the owner prompts the same save again. */
  readonly resavesOnDamage: { advantage: boolean } | undefined;
  /** Sleep: ends when someone spends an action to shake the owner awake. */
  readonly endsIfShaken: boolean;

  constructor(props: HookProps & {
    casterId: string;
    casterLevel: number;
    slotLevel: number;
    scaling?: Scaling | undefined;
    damageType?: string | undefined;
    tempHpScaling?: Scaling | undefined;
    casterAbilityMod?: number | undefined;
    conditionName?: Condition | undefined;
    conditionNames?: Condition[] | undefined;
    pacifies?: boolean | undefined;
    endsIfAllySeenDamaged?: boolean | undefined;
    endsIfOwnerActs?: boolean | undefined;
    endsOnlyThis?: boolean | undefined;
    tallyTo?: number | undefined;
    regainsHp?: number | undefined;
    saveEndsSpell?: boolean | undefined;
    saveToEnd?: { ability: AbilityKey } | undefined;
    saveOnlyUnseen?: boolean | undefined;
    resaveOnlyOnDamage?: boolean | undefined;
    saveBeforeDamage?: boolean | undefined;
    dc?: number | undefined;
    stage?: 'beforeTurn' | 'afterTurn' | undefined;
    escapeSkillCheck?: string | undefined;
    escapeEndsSpell?: boolean | undefined;
    escapeHelpers?: boolean | undefined;
    endsIfCasterDamages?: boolean | undefined;
    endsIfDamaged?: boolean | undefined;
    endsIfCasterIncapacitated?: boolean | undefined;
    endsOnCasterHostility?: boolean | undefined;
    revealsOnEnd?: boolean | undefined;
    endsIfAllyDamages?: boolean | undefined;
    escalatesTo?: Condition[] | undefined;
    resavesOnDamage?: { advantage: boolean } | undefined;
    endsIfShaken?: boolean | undefined;
  }) {
    super(props);
    this.stage = props.stage ?? 'beforeTurn';
    this.casterId = props.casterId;
    this.casterLevel = props.casterLevel;
    this.slotLevel = props.slotLevel;
    this.scaling = props.scaling;
    this.damageType = props.damageType;
    this.tempHpScaling = props.tempHpScaling;
    this.casterAbilityMod = props.casterAbilityMod;
    this.conditionNames = props.conditionNames ?? (props.conditionName ? [props.conditionName] : []);
    this.saveToEnd = props.saveToEnd;
    this.saveOnlyUnseen = props.saveOnlyUnseen ?? false;
    this.resaveOnlyOnDamage = props.resaveOnlyOnDamage ?? false;
    this.saveBeforeDamage = props.saveBeforeDamage ?? false;
    this.dc = props.dc;
    this.escapeSkillCheck = props.escapeSkillCheck;
    this.escapeEndsSpell = props.escapeEndsSpell ?? false;
    this.escapeHelpers = props.escapeHelpers ?? false;
    this.endsIfCasterDamages = props.endsIfCasterDamages ?? false;
    this.endsIfDamaged = props.endsIfDamaged ?? false;
    this.endsIfCasterIncapacitated = props.endsIfCasterIncapacitated ?? false;
    this.endsOnCasterHostility = props.endsOnCasterHostility ?? false;
    this.revealsOnEnd = props.revealsOnEnd ?? false;
    this.endsIfAllyDamages = props.endsIfAllyDamages ?? false;
    this.escalatesTo = props.escalatesTo;
    this.resavesOnDamage = props.resavesOnDamage;
    this.endsIfShaken = props.endsIfShaken ?? false;
    this.pacifies = props.pacifies ?? false;
    this.endsIfAllySeenDamaged = props.endsIfAllySeenDamaged ?? false;
    this.endsIfOwnerActs = props.endsIfOwnerActs ?? false;
    this.endsOnlyThis = props.endsOnlyThis ?? false;
    this.tallyTo = props.tallyTo;
    this.regainsHp = props.regainsHp ?? 0;
    this.saveEndsSpell = props.saveEndsSpell ?? false;
  }

  /** Whether this hook is what's keeping `name` on its owner. */
  tracks(name: Condition): boolean {
    return this.conditionNames.includes(name);
  }

  /** First tracked condition, for callers (combat:condition:escape) that only ever deal with one. */
  get conditionName(): Condition | undefined {
    return this.conditionNames[0];
  }

  private async clearConditions(cid: string): Promise<void> {
    for (const name of this.conditionNames) await clearCondition(cid, this.ownerId, name);
  }

  /**
   * Escape attempt (combat:condition:escape, a creature's own turn) by the owner — or by `rollerId`, a creature within reach — rolls `escapeSkillCheck` against
   * this hook's own `dc` and, on success, tears the hook down the same way a successful
   * saveToEnd does (unregister + clear the condition(s)). Returns null if this hook isn't
   * escape-capable at all, so the caller can tell "no such check" apart from "failed the check".
   */
  async attemptEscape(engine: StateEngine, rollerId: string = this.ownerId): Promise<{ succeeded: boolean; roll: number; bonus: number; total: number; dc: number; breakdown: RollBreakdown | undefined } | null> {
    if (!this.escapeSkillCheck || this.dc === undefined) return null;
    const cid = engine.campaignId;
    const result = await rollSkillCheck(cid, rollerId, this.escapeSkillCheck, this.dc);
    if (result.succeeded) {
      engine.unregister(this.id);
      await this.clearConditions(cid);
    }
    return { ...result, dc: this.dc };
  }

  /** Tears this hook down outside its own apply()/attemptEscape() paths — Animal Friendship/Charm Person's "ends if the caster damages it" (checkEndsIfCasterDamages, runtime.ts). */
  async forceEnd(engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    await this.clearConditions(engine.campaignId);
  }

  /**
   * Tasha's Hideous Laughter: the owner took damage, so it saves again (with Advantage if the spell
   * says so) against the spell's own DC. Success ends the effect; returns whether it did.
   */
  async resaveOnDamage(engine: StateEngine): Promise<boolean> {
    if (!this.resavesOnDamage || !this.saveToEnd || this.dc === undefined) return false;
    const cid = engine.campaignId;
    const participant = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!participant || participant.isDead()) return false;
    const { saved, roll, bonus, total, breakdown } = await rollSavingThrow(cid, this.ownerId, this.saveToEnd.ability, this.dc, this.conditionNames, this.resavesOnDamage.advantage ? [adv(this.source)] : [], isMagicalEffect(this.source, this.damageType));
    console.log(`[hook] ${participant.name} save (damaged) vs ${this.source} DC${this.dc}: d20=${roll}${fmtMod(bonus)}=${total} — ${saved ? 'ENDS' : 'CONTINUES'}`);
    emitCombatRoll(cid, this.ownerId, { actorName: participant.name, label: `${this.saveToEnd.ability.toUpperCase()} save after damage vs ${this.source}`, dc: this.dc, success: saved, breakdown });
    return saved;
  }

  /** Sleep: the first failed save swaps Incapacitated for Unconscious and there is no second save — it ends by damage, a shake, or the duration. */
  private async escalate(cid: string): Promise<void> {
    if (!this.escalatesTo) return;
    const next = this.escalatesTo;
    await this.clearConditions(cid);
    this.conditionNames = next;
    this.saveToEnd = undefined;
    for (const name of next) await applyCondition(cid, this.ownerId, name, this.casterId);
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const participant = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!participant || participant.isDead()) return;
    if (this.saveBeforeDamage && this.saveToEnd && this.dc !== undefined) {
      const { saved, breakdown } = await rollSavingThrow(cid, this.ownerId, this.saveToEnd.ability, this.dc, this.conditionNames, [], isMagicalEffect(this.source, this.damageType));
      emitCombatRoll(cid, this.ownerId, { actorName: participant.name, label: `${this.saveToEnd.ability.toUpperCase()} save vs ${this.source}`, dc: this.dc, success: saved, breakdown });
      if (saved) { // Phantasmal Killer's success ends the spell; Conjure Elemental's only frees this creature
        if (this.saveEndsSpell) await endSpellEarly(cid, this);
        else { engine.unregister(this.id); await this.clearConditions(cid); }
        return;
      }
    }

    const dice = resolveSpellDamageDice(this.scaling, this.casterLevel, this.slotLevel, this.casterAbilityMod) ?? this.scaling?.base;
    if (dice) {
      const dmgCtx = await engine.trigger('beforeDamage', {
        sourceId: this.casterId,
        targetId: this.ownerId,
        targetName: participant.name,
        amount: rollDice(dice),
        damageType: this.damageType,
        sourceName: this.source,
      });
      if (dmgCtx.amount > 0) {
        console.log(`[hook] ${participant.name} takes ${dmgCtx.amount} ${this.damageType ?? ''} damage from ${this.source}`.replace('  ', ' '));
        if (participant.isPlayer) {
          await applyDamageToPlayer(cid, participant, dmgCtx.amount, { sourceId: this.casterId, damageType: this.damageType });
        } else {
          await applyDamageToCreature(cid, this.ownerId, dmgCtx.amount, { sourceId: this.casterId, damageType: this.damageType, via: 'spell' });
        }
        await engine.trigger('afterDamage', dmgCtx);
      }
    }

    const tempHpDice = resolveSpellDamageDice(this.tempHpScaling, this.casterLevel, this.slotLevel, this.casterAbilityMod) ?? this.tempHpScaling?.base;
    if (tempHpDice) {
      // "Temporary Hit Points equal to your spellcasting ability modifier": none at all for a modifier of 0 or less.
      const amount = this.tempHpScaling?.mode === 'ability-mod' ? Math.max(0, this.casterAbilityMod ?? 0) : rollDice(tempHpDice);
      if (amount > 0) {
        if (participant.isPlayer) grantTempHpToPlayer(cid, participant, amount);
        else participant.grantTempHp(amount);
        console.log(`[hook] ${participant.name} gains ${amount} temp HP from ${this.source}`);
      }
    }

    if (this.regainsHp > 0) { // Regenerate
      const { applyHealingToPlayer, applyHealingToCreature } = await import('@/combat/runtime/damage.ts');
      if (participant.isPlayer) applyHealingToPlayer(cid, participant, participant.id, this.regainsHp, this.source, this.casterId);
      else applyHealingToCreature(cid, participant.id, this.regainsHp);
    }

    if (!this.saveToEnd || this.dc === undefined || this.saveBeforeDamage) return;
    if (this.saveOnlyUnseen && canSee(cid, this.ownerId, this.casterId)) return; // Fear: still in sight of the caster
    if (this.resaveOnlyOnDamage) return; // Dominate Beast: only when hurt
    if (this.tallyTo && this.tally.failed >= this.tallyTo) return; // Contagion: it has set in
    const { saved, roll, bonus, total, breakdown } = await rollSavingThrow(cid, this.ownerId, this.saveToEnd.ability, this.dc, this.conditionNames, [], isMagicalEffect(this.source, this.damageType));
    console.log(`[hook] ${participant.name} save vs ${this.source} DC${this.dc}: d20=${roll}${fmtMod(bonus)}=${total} — ${saved ? 'ENDS' : 'CONTINUES'}`);
    emitCombatRoll(cid, this.ownerId, { actorName: participant.name, label: `${this.saveToEnd.ability.toUpperCase()} save to end ${this.source}`, dc: this.dc, success: saved, breakdown });
    if (this.tallyTo) { // Contagion: only the third success ends it
      if (saved) this.tally.saved++; else this.tally.failed++;
      if (!saved && this.tally.failed >= this.tallyTo && this.escalatesTo) await this.escalate(cid); // Flesh to Stone: the third failure petrifies
      if (!saved || this.tally.saved < this.tallyTo) return;
    }
    if (saved) {
      // "On a successful save, the spell ends" (Tasha's Hideous Laughter, Sleep): the caster stops concentrating once nobody is left under it.
      if (this.escalatesTo || this.resavesOnDamage || this.saveEndsSpell) await endSpellEarly(cid, this);
      else {
        engine.unregister(this.id);
        await this.clearConditions(cid);
      }
    } else if (this.escalatesTo) {
      await this.escalate(cid);
    }
  }
}
