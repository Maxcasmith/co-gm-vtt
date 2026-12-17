import type { DamageContext, Spell, SpellSaveResult, CreatureType, AbilityKey, HookSpec } from 'shared';
import { feetApart } from '@/combat/runtime/proximity.ts';
import { spellcastingAbilityFor, effectApplies, spellRangeFeet, castableSlotLevels, hasFeature } from 'shared';
import { resolveOpportunityAttack } from '@/combat/runtime/movement.ts';

const RETALIATION = 'Retaliation';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { positionsOf, pendingWeaponBonuses, fightOf, toFightOf } from '../../../state.ts';
import { getCharacter } from '../../../storage.ts';
import { offerReaction } from '../reactionPrompt.ts';
import { spellCastBlocker, trySpendSpellCast } from '../../runtime/resources.ts';
import { emitResources, emitSpellVfx } from '../../runtime/shared.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '../../runtime/damage.ts';
import { rollSavingThrow } from '../../runtime/rolls.ts';
import { spellSaveDc } from './DcModifierHook.ts';
import { rollApplicableDamage } from '../../dice.ts';
import { findSpell } from '../../../routes/spells.ts';
import { registerSpellHooks } from '../registerSpellHooks.ts';

/** The type of this damage one of `options` names — of a hit of several types, the one that hurt most. No options: its own. */
function typeTaken(ctx: DamageContext, options: string[] | undefined): string | undefined {
  if (!options) return ctx.damageType;
  return (ctx.lines ?? [ctx]).filter(l => l.amount > 0 && !!l.damageType && options.includes(l.damageType)).sort((a, b) => b.amount - a.amount)[0]?.damageType;
}

/**
 * Interrupts damage resolution to offer its owner every "retaliate" reaction spell (Hellish
 * Rebuke, ...) currently eligible against whoever just damaged them, and applies whichever one
 * they pick.
 *
 * One broker per player, registered once at combat start — not one hook per spell — so a
 * player who knows more than one retaliate-shaped reaction sees them together in a single
 * sidebar offer instead of being asked about each spell in sequence.
 *
 * Sibling to ReactionOfferHook (Shield's shape: defend, before the hit lands, self-target) but
 * fundamentally different — this fires after damage has already landed, targets the attacker
 * rather than the owner, and resolves a save instead of nudging an AC check.
 */
export class RetaliationOfferHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 0, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && ctx.amount > 0 && ctx.sourceId !== this.ownerId;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const encounter = fightOf(cid, this.ownerId);
    const participant = encounter?.findParticipant(this.ownerId);
    if (!participant?.hasResource('reaction')) return;
    if (engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;

    const attacker = encounter?.findParticipant(ctx.sourceId);
    if (!attacker || attacker.isDead()) return;

    const char = await getCharacter(cid, this.ownerId);
    if (!char) return;

    // RAW gates retaliation to "a creature within [range] of you" — Hellish Rebuke's Range: 60
    // feet is the trigger's own range check, not just where the resulting spell can land.
    // Positions are best-effort (grid tokens might not be placed yet in a test encounter), so a
    // missing position doesn't block the offer — only a confirmed out-of-range one does.
    const positions = positionsOf(cid, this.ownerId);
    const ownerPos = positions[this.ownerId];
    const attackerPos = positions[attacker.id] ?? positions[attacker.name];
    const inRange = (spell: Spell): boolean => {
      const range = spellRangeFeet(spell, char.level);
      if (range <= 0 || range === Infinity || !ownerPos || !attackerPos) return true;
      const dist = feetApart(cid, attacker.id, this.ownerId) ?? Math.max(Math.abs(attackerPos.gx - ownerPos.gx), Math.abs(attackerPos.gy - ownerPos.gy)) * 5; // height counts
      return dist <= range;
    };

    // 'resist'-shaped spells (Absorb Elements) only trigger for a specific set of damage types —
    // "when you take acid, cold, fire, lightning, or thunder damage" — reusing onHit's
    // damageTypeOptions (the same field Chromatic Orb uses for its caster-pick list) as that set.
    // No list on the effect = no restriction (every 'retaliate' spell today has none).
    const triggerTypeAllowed = (spell: Spell): boolean => {
      const options = spell.combat?.onHit?.[0]?.damageTypeOptions;
      return !options || !!typeTaken(ctx, options);
    };

    const candidates: Spell[] = [];
    for (const name of char.spells ?? []) {
      const spell = findSpell(name);
      if (spell?.combat?.reactionTrigger?.on !== 'takingDamage') continue;
      // Offered only when it can be cast now — a slot, its components (Max, 2026-10-19: no reaction the player can't take).
      if (inRange(spell) && triggerTypeAllowed(spell) && !spellCastBlocker(char, spell.level, spell.name)) candidates.push(spell);
    }
    // Berserker 10 Retaliation: a creature within 5 feet damaged you — one melee attack back (the Opportunity Attack swing).
    const retaliation = hasFeature(char, 'Retaliation') && (feetApart(cid, attacker.id, this.ownerId) ?? 0) <= 5;
    if (!candidates.length && !retaliation) return;

    // One option per slot level the player can pay with, so the reaction can be upcast (Hellish Rebuke's
    // extra 1d10 per level); a free cast (Magic Initiate) with no slot is the spell's own level.
    const choices = candidates.flatMap(spell => {
      const levels = castableSlotLevels(char, spell.level);
      return (levels.length ? levels : [spell.level]).map(slotLevel => ({ spell, slotLevel, key: `${spell.name}@${slotLevel}` }));
    });
    const picked = await offerReaction(
      cid,
      this.ownerId,
      [
        ...choices.map(({ spell, slotLevel, key }) => ({
          spellName: spell.name, key, slotLevel, kind: 'retaliate' as const,
          attackerName: attacker.name, sourceName: ctx.sourceName ?? attacker.name,
        })),
        ...(retaliation ? [{ spellName: RETALIATION, key: RETALIATION, kind: 'retaliate' as const, attackerName: attacker.name, sourceName: ctx.sourceName ?? attacker.name }] : []),
      ],
    );
    if (!picked) return;
    if (picked === RETALIATION) {
      if (!fightOf(cid, this.ownerId) || attacker.isDead() || !participant.trySpend('reaction')) return;
      emitResources(cid, participant);
      await resolveOpportunityAttack(cid, participant, attacker);
      return;
    }
    const choice = choices.find(c => c.key === picked);
    if (!choice) return;
    const { spell, slotLevel } = choice;

    // Re-check after the await — the player spent the whole window deciding.
    if (!fightOf(cid, this.ownerId) || !participant.hasResource('reaction') || attacker.isDead()) return;
    if (await trySpendSpellCast(cid, this.ownerId, char, slotLevel, spell.name)) return;
    participant.trySpend('reaction');
    emitResources(cid, participant);

    if (spell.combat?.reactionTrigger?.resolve === 'resist') {
      await this.resolveResist(spell, ctx, engine, char.level ?? 1, slotLevel);
      return;
    }

    const combat = spell.combat;
    emitSpellVfx(cid, { casterId: this.ownerId, casterName: participant.name, spell, targetIds: [attacker.id] });
    const spellAbility = spellcastingAbilityFor(char, spell.name);
    const dc = spellSaveDc(engine, char, spell.name);
    const saveAbility: AbilityKey = combat?.save?.ability ?? spellAbility;
    const halfOnSave = combat?.save?.halfOnSave ?? false;

    const { saved, roll, bonus, total, breakdown } = await rollSavingThrow(cid, attacker.id, saveAbility, dc);
    console.log(`[reaction] ${participant.name} retaliates with ${spell.name} — ${attacker.name} save vs DC${dc}: d20=${roll}+${bonus}=${total} — ${saved ? 'SAVE' : 'FAIL'}`);

    const targetType: CreatureType = attacker.isPlayer ? 'Humanoid' : (attacker.creature?.creatureType ?? 'Humanoid');
    const rolledDamage = rollApplicableDamage(combat?.onHit, targetType, char.level ?? 1, slotLevel);

    let damage: number | undefined;
    if (rolledDamage && (!saved || halfOnSave)) {
      const dmgCtx = await engine.trigger('beforeDamage', {
        sourceId: this.ownerId, targetId: attacker.id, targetName: attacker.name,
        amount: saved ? Math.floor(rolledDamage.total / 2) : rolledDamage.total,
        damageType: rolledDamage.damageType, sourceName: spell.name,
      });
      damage = Math.max(0, dmgCtx.amount);
      if (attacker.isPlayer) {
        const attackerChar = await getCharacter(cid, attacker.id);
        if (attackerChar) await applyDamageToPlayer(cid, attacker, damage, { charId: attackerChar.id, sourceId: this.ownerId, damageType: rolledDamage.damageType });
      } else {
        await applyDamageToCreature(cid, attacker.id, damage, { sourceId: this.ownerId, damageType: rolledDamage.damageType, via: 'spell' });
      }
      await engine.trigger('afterDamage', dmgCtx);
    }

    const result: SpellSaveResult = {
      casterName: participant.name,
      spellName: spell.name,
      dc,
      saveAbility,
      slotLevel,
      outcomes: [{
        targetId: attacker.id,
        targetName: attacker.name,
        isPC: attacker.isPlayer,
        roll,
        breakdown,
        total,
        dc,
        saved,
        damage,
        remainingHp: attacker.isPlayer ? attacker.currentHp : attacker.creature?.currentHp,
        targetDead: attacker.isDead(),
      }],
    };
    toFightOf(cid, this.ownerId).emit('combat:spell:save:result', result);
  }

  /**
   * Absorb Elements' shape: resistance to the type that just hit you, until the start of your
   * next turn, plus your next weapon hit deals bonus damage of that same type.
   *
   * ponytail: Absorb Elements is the only spell that reacts to *whatever type just hit it* — the
   * damage type is read off ctx and injected into a HookSpec/EffectSpec built at runtime rather
   * than adding a "derive from trigger" field to the schema for one spell. Generalize the day a
   * second reactive-resistance spell shows up.
   */
  private async resolveResist(spell: Spell, ctx: DamageContext, engine: StateEngine, casterLevel: number, slotLevel: number): Promise<void> {
    const damageType = typeTaken(ctx, spell.combat?.onHit?.[0]?.damageTypeOptions);
    if (!damageType) return;
    const cid = engine.campaignId;

    const spec: HookSpec = {
      type: 'damageResistance',
      damageType,
      resistanceMode: 'resistance',
      duration: { until: 'startOfOwnerTurn' },
    };
    await registerSpellHooks(engine, [spec], spell.name, {
      ownerId: this.ownerId, casterId: this.ownerId, casterLevel, slotLevel,
      currentRound: fightOf(cid, this.ownerId)?.currentRound?.number ?? 1,
    });

    // "On your next turn": this round if the owner has yet to act in it, otherwise the next one.
    const encounter = fightOf(cid, this.ownerId);
    const round = encounter?.currentRound?.number ?? 1;
    const ownerIdx = encounter?.turnOrder.findIndex(p => p.id === this.ownerId) ?? -1;
    const actorIdx = encounter?.currentActor ? encounter.turnOrder.indexOf(encounter.currentActor) : -1;
    const bonuses = pendingWeaponBonuses.get(cid) ?? {};
    bonuses[this.ownerId] = {
      spellName: spell.name,
      effects: (spell.combat?.onHit ?? []).map(e => ({ ...e, damageType })),
      casterLevel,
      slotLevel,
      requiresMeleeHit: spell.combat?.requiresMeleeHit,
      validOnRound: ownerIdx > actorIdx ? round : round + 1,
    };
    pendingWeaponBonuses.set(cid, bonuses);
    console.log(`[reaction] ${this.ownerId} resists ${damageType} and arms bonus damage via ${spell.name}`);
  }
}
