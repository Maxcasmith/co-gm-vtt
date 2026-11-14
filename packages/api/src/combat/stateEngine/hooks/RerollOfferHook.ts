import type { AttackContext, SaveContext, Spell, ReactionOfferOption } from 'shared';
import { feetApart } from '@/combat/runtime/proximity.ts';
import { spellRangeFeet, hasLineOfSight, closedDoorCells } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf, dungeonOf, positionsOf } from '../../../state.ts';
import { getCharacter } from '../../../storage.ts';
import { offerReaction } from '../reactionPrompt.ts';
import { spellCastBlocker, trySpendSpellCast } from '../../runtime/resources.ts';
import { emitResources } from '../../runtime/shared.ts';
import { registerSpellHooks } from '../registerSpellHooks.ts';
import { tokenKey } from '../../ai/planEvaluator.ts';
import { resolveHit, rollDice } from '../../dice.ts';
import { findSpell } from '../../../routes/spells.ts';
import { postChat } from '../../../partyGroups.ts';
import { cuttingWordsOffer } from '@/combat/stateEngine/cuttingWords.ts';
import { countercharmOffer } from '@/combat/stateEngine/countercharm.ts';

/** The d20 test a reroll reaction can answer: its roller, what to call it, the die, and the way to put a new die back in the context. */
interface Subject { rollerId: string; rollerName: string; label: string; total: number; apply: (d20: number) => void; d20: number }

/**
 * Silvery Barbs: "when a creature you can see within 60 feet succeeds on an attack roll, ability check or saving
 * throw" its owner may spend the Reaction to make it reroll the d20 and keep the lower roll, then give Advantage
 * on the next d20 test to a creature of their choice. Ability checks are not offered: nothing in a fight rolls one
 * for an enemy. Only an enemy's success is offered: a creature on the owner's own side succeeding is what they want.
 *
 * Returns one option per creature that could get the Advantage, and `settle` to apply the pick — or undefined when
 * there is nothing to offer. Exported so an attack against the owner themselves can put these options in the same
 * sidebar as Shield (ReactionOfferHook); the caller has already checked the Reaction is free.
 */
export async function rerollOffer(
  ctx: AttackContext | SaveContext, stage: 'afterAttackRoll' | 'afterSave', ownerId: string, engine: StateEngine,
): Promise<{ options: ReactionOfferOption[]; settle: (picked: string) => Promise<void> } | undefined> {
  const cid = engine.campaignId;
  const fight = fightOf(cid, ownerId);
  const owner = fight?.findParticipant(ownerId);
  if (!fight || !owner) return undefined;
  const subject = subjectOf(ctx, stage, fight, owner.teamId);
  if (!subject) return undefined;
  const char = await getCharacter(cid, ownerId);
  const spell = (char?.spells ?? []).map(n => findSpell(n)).find((s): s is Spell => s?.combat?.reactionTrigger?.on === 'd20Success');
  if (!char || !spell || spellCastBlocker(char, spell.level, spell.name)) return undefined;

  // "A creature you can see within range": the roller must be near and in sight; so must whoever gets the Advantage.
  const range = spellRangeFeet(spell, char.level);
  const sees = (id: string) => seesWithin(cid, ownerId, id, range);
  if (!sees(subject.rollerId)) return undefined;
  const beneficiaries = fight.teams.flatMap(t => t.participants).filter(p => p.teamId === owner.teamId && !p.isDead() && !p.isDown() && sees(p.id));
  if (!beneficiaries.length) return undefined;

  const options = beneficiaries.map(b => ({
    spellName: spell.name, key: `${spell.name}>${b.id}`, kind: 'reroll' as const,
    attackerName: subject.rollerName, sourceName: subject.label, attackTotal: subject.total, targetName: b.id === ownerId ? 'yourself' : b.name, roll: { d20: subject.d20, total: subject.total },
  }));
  const settle = async (picked: string) => {
    const beneficiary = beneficiaries.find(b => `${spell.name}>${b.id}` === picked);
    if (!beneficiary) return;
    // The player spent the whole window deciding.
    if (!fightOf(cid, ownerId) || !owner.hasResource('reaction')) return;
    if (await trySpendSpellCast(cid, ownerId, char, spell.level, spell.name)) return;
    owner.trySpend('reaction');
    emitResources(cid, owner);

    const second = rollDice('1d20');
    const kept = Math.min(subject.d20, second);
    subject.apply(kept);
    console.log(`[reaction] ${owner.name} casts ${spell.name}: ${subject.rollerName} rerolls ${subject.d20} → ${second}, keeps ${kept}`);
    void postChat(cid, { text: `${owner.name} casts ${spell.name}: ${subject.rollerName} rerolls the d20 (${subject.d20}, ${second}) and keeps ${kept}; ${beneficiary.id === ownerId ? 'they' : beneficiary.name} will have Advantage on their next d20 test.`, senderName: 'System', timestamp: Date.now() }, [ownerId]);
    await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
      ownerId: beneficiary.id, casterId: ownerId, casterLevel: char.level ?? 1, slotLevel: spell.level,
      currentRound: fight.currentRound?.number ?? 1,
    });
  };
  return { options, settle };
}

/** `ownerId` can see `id` within `rangeFt` — height counts, walls and closed doors block. Best-effort like the other
 * reaction brokers: a missing position doesn't block, only a confirmed miss does (Silvery Barbs, Cutting Words). */
export function seesWithin(cid: string, ownerId: string, id: string, rangeFt: number): boolean {
  const fight = fightOf(cid, ownerId);
  const owner = fight?.findParticipant(ownerId);
  const p = fight?.findParticipant(id);
  const positions = positionsOf(cid, ownerId);
  const here = owner && positions[tokenKey(owner)];
  const at = p && positions[tokenKey(p)];
  if (!p || !at || !here) return true;
  if ((feetApart(cid, ownerId, id) ?? Math.max(Math.abs(at.gx - here.gx), Math.abs(at.gy - here.gy)) * 5) > rangeFt) return false;
  const dungeon = dungeonOf(cid, ownerId);
  return !dungeon || hasLineOfSight(dungeon.cells, here.gx, here.gy, at.gx, at.gy, closedDoorCells(dungeon));
}

/** The d20 test in this context that an enemy of the owner's team just passed, or undefined. */
function subjectOf(ctx: AttackContext | SaveContext, stage: 'afterAttackRoll' | 'afterSave', fight: NonNullable<ReturnType<typeof fightOf>>, teamId: string): Subject | undefined {
  const enemy = (id: string) => { const p = fight.findParticipant(id); return p && p.teamId !== teamId && !p.isDead() ? p : undefined; };
  if (stage === 'afterAttackRoll') {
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

/**
 * The Silvery Barbs broker: one per player (not one hook per spell), registered at combat start twice — once on
 * `afterAttackRoll` (an enemy's hit) and once on `afterSave` (an enemy's made save against a spell). An attack on
 * the owner themselves is left to ReactionOfferHook, which puts these options in one sidebar with Shield.
 */
export class RerollOfferHook<S extends 'afterAttackRoll' | 'afterSave'> extends Hook<S> {
  readonly stage: S;

  constructor(props: HookProps & { stage: S }) {
    super({ priority: -60, ...props });
    this.stage = props.stage;
  }

  matches(ctx: AttackContext | SaveContext): boolean {
    if (this.stage === 'afterSave') return true; // an enemy's made save (Silvery Barbs) or the own side's failed one (Countercharm), the owner's too
    const a = ctx as AttackContext;
    return this.ownerId !== a.attackerId && !(a.targetId === this.ownerId && a.targetIsPlayer);
  }

  async apply(ctx: AttackContext | SaveContext, engine: StateEngine): Promise<void> {
    const owner = fightOf(engine.campaignId, this.ownerId)?.findParticipant(this.ownerId);
    if (!owner?.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;
    // An enemy's hit on someone else: Silvery Barbs and Cutting Words in one sidebar — one Reaction, one pick.
    const offers = [
      this.stage === 'afterSave' && (ctx as SaveContext).targetId === this.ownerId ? undefined : await rerollOffer(ctx, this.stage, this.ownerId, engine),
      this.stage === 'afterAttackRoll' ? await cuttingWordsOffer(ctx as AttackContext, this.ownerId, engine) : await countercharmOffer(ctx as SaveContext, this.ownerId, engine),
    ]
      .filter((o): o is NonNullable<typeof o> => !!o);
    if (!offers.length) return;
    const picked = await offerReaction(engine.campaignId, this.ownerId, offers.flatMap(o => o.options));
    if (picked) await offers.find(o => o.options.some(x => (x.key ?? x.spellName) === picked))?.settle(picked);
  }
}
