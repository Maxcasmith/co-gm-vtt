import type { AttackContext, SaveContext, Spell } from 'shared';
import { castableSlotLevels, spellRangeFeet, hasLineOfSight, closedDoorCells } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf, dungeonOf, positionsOf } from '../../../state.ts';
import { getCharacter } from '../../../storage.ts';
import { offerReaction } from '../reactionPrompt.ts';
import { trySpendSpellCast } from '../../runtime/resources.ts';
import { emitResources } from '../../runtime/shared.ts';
import { registerSpellHooks } from '../registerSpellHooks.ts';
import { tokenKey } from '../../ai/planEvaluator.ts';
import { resolveHit, rollDice } from '../../dice.ts';
import { findSpell } from '../../../routes/spells.ts';
import { postChat } from '../../../partyGroups.ts';

/** The d20 test a reroll reaction can answer: its roller, what to call it, the die, and the way to put a new die back in the context. */
interface Subject { rollerId: string; rollerName: string; label: string; total: number; apply: (d20: number) => void; d20: number }

/**
 * Silvery Barbs: "when a creature you can see within 60 feet succeeds on an attack roll, ability check or saving
 * throw" its owner may spend the Reaction to make it reroll the d20 and keep the lower roll, then give Advantage
 * on the next d20 test to a creature of their choice. One broker per player (not one hook per spell), registered
 * at combat start twice — once on `afterAttackRoll` (an enemy's hit) and once on `afterSave` (an enemy's made save
 * against a spell) — so the offer names a candidate for the Advantage per option and a single pick settles both.
 * Ability checks are not offered: nothing in a fight rolls one for an enemy.
 *
 * Only an enemy's success is offered: a creature on the owner's own side succeeding is what they want.
 */
export class RerollOfferHook<S extends 'afterAttackRoll' | 'afterSave'> extends Hook<S> {
  readonly stage: S;

  constructor(props: HookProps & { stage: S }) {
    super({ priority: -60, ...props });
    this.stage = props.stage;
  }

  /** The d20 test in this context that an enemy of the owner just passed, or undefined. */
  private subjectOf(ctx: AttackContext | SaveContext, cid: string): Subject | undefined {
    const fight = fightOf(cid, this.ownerId);
    const owner = fight?.findParticipant(this.ownerId);
    if (!fight || !owner) return undefined;
    const enemy = (id: string) => { const p = fight.findParticipant(id); return p && p.teamId !== owner.teamId && !p.isDead() ? p : undefined; };
    if (this.stage === 'afterAttackRoll') {
      const a = ctx as AttackContext;
      const roller = enemy(a.attackerId);
      if (!roller || !resolveHit(a.d20, a.total - a.d20, a.ac)) return undefined;
      return { rollerId: roller.id, rollerName: roller.name, label: a.sourceName ?? 'attack', total: a.total, d20: a.d20, apply: d20 => { a.d20 = d20; a.total = d20 + (a.total - a.d20); } };
    }
    const sv = ctx as SaveContext;
    const roller = enemy(sv.targetId);
    if (!roller || sv.autoSucceeds || sv.total < sv.dc) return undefined;
    return { rollerId: roller.id, rollerName: roller.name, label: `${sv.ability.toUpperCase()} save against ${sv.spellName}`, total: sv.total, d20: sv.d20, apply: d20 => { sv.d20 = d20; sv.total = d20 + sv.saveBonus; sv.saved = sv.total >= sv.dc; } };
  }

  matches(ctx: AttackContext | SaveContext): boolean {
    return this.ownerId !== (this.stage === 'afterAttackRoll' ? (ctx as AttackContext).attackerId : (ctx as SaveContext).targetId);
  }

  async apply(ctx: AttackContext | SaveContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const owner = fight?.findParticipant(this.ownerId);
    if (!fight || !owner?.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;
    const subject = this.subjectOf(ctx, cid);
    if (!subject) return;
    const char = await getCharacter(cid, this.ownerId);
    const spell = (char?.spells ?? []).map(n => findSpell(n)).find((s): s is Spell => s?.combat?.reactionTrigger?.on === 'd20Success');
    if (!char || !spell || !castableSlotLevels(char, spell.level).length) return;

    // "A creature you can see within range": the roller must be near and in sight; so must whoever gets the Advantage.
    const positions = positionsOf(cid, this.ownerId);
    const dungeon = dungeonOf(cid, this.ownerId);
    const range = spellRangeFeet(spell, char.level);
    const here = positions[tokenKey(owner)];
    const sees = (id: string): boolean => {
      const p = fight.findParticipant(id);
      const at = p && positions[tokenKey(p)];
      if (!p || !at || !here) return true; // best-effort like the other reaction brokers: only a confirmed miss blocks
      if (Math.max(Math.abs(at.gx - here.gx), Math.abs(at.gy - here.gy)) * 5 > range) return false;
      return !dungeon || hasLineOfSight(dungeon.cells, here.gx, here.gy, at.gx, at.gy, closedDoorCells(dungeon));
    };
    if (!sees(subject.rollerId)) return;
    const beneficiaries = fight.teams.flatMap(t => t.participants).filter(p => p.teamId === owner.teamId && !p.isDead() && !p.isDown() && sees(p.id));
    if (!beneficiaries.length) return;

    const picked = await offerReaction(cid, this.ownerId, beneficiaries.map(b => ({
      spellName: spell.name, key: `${spell.name}>${b.id}`, kind: 'reroll' as const,
      attackerName: subject.rollerName, sourceName: subject.label, attackTotal: subject.total, targetName: b.id === this.ownerId ? 'yourself' : b.name,
    })));
    const beneficiary = beneficiaries.find(b => `${spell.name}>${b.id}` === picked);
    if (!beneficiary) return;
    // The player spent the whole window deciding.
    if (!fightOf(cid, this.ownerId) || !owner.hasResource('reaction')) return;
    if (await trySpendSpellCast(cid, this.ownerId, char, spell.level, spell.name)) return;
    owner.trySpend('reaction');
    emitResources(cid, owner);

    const second = rollDice('1d20');
    const kept = Math.min(subject.d20, second);
    subject.apply(kept);
    console.log(`[reaction] ${owner.name} casts ${spell.name}: ${subject.rollerName} rerolls ${subject.d20} → ${second}, keeps ${kept}`);
    void postChat(cid, { text: `${owner.name} casts ${spell.name}: ${subject.rollerName} rerolls the d20 (${subject.d20}, ${second}) and keeps ${kept}; ${beneficiary.id === this.ownerId ? 'they' : beneficiary.name} will have Advantage on their next d20 test.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
    await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
      ownerId: beneficiary.id, casterId: this.ownerId, casterLevel: char.level ?? 1, slotLevel: spell.level,
      currentRound: fight.currentRound?.number ?? 1,
    });
  }
}
