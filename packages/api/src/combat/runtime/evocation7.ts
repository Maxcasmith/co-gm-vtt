// Level-7 evocations that need their own resolution:
// - Delayed Blast Fireball (meta `bead`): a bead entity on the point that gains a die each time its caster's turn ends, and
//   bursts in its sphere when the concentration ends (breakConcentration → detonateBeads) — each creature there saves
//   (hazards.ts hazardSave: half on a success).
// - Divine Word (hook `divineWord`, laid on each creature that failed its save): by its current HP it dies, or is Blinded,
//   Deafened and/or Stunned for an hour / 10 minutes / a minute; a Celestial, Elemental, Fey or Fiend is sent home (out of
//   the fight alive, as Dismissal).
// - Prismatic Spray (meta `prismatic`): per creature in the cone a d8 picks the ray (an 8 is two rays), then its Dex save —
//   five damage colours, Indigo's petrifying hold, Violet's blinding.
import { randomUUID } from 'node:crypto';
import type { DungeonEntity, Spell, TurnContext } from 'shared';
import { engineSetups, fightOf, fightDungeon, getStateEngine } from '@/state.ts';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { hazardSave } from '@/combat/runtime/hazards.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import type { Participant } from '@/domain/encounter.ts';

type Cell = { gx: number; gy: number };

/** Delayed Blast Fireball's bead on the cast's point. */
export async function placeBead(cid: string, casterId: string, spell: Spell, slotLevel: number, dc: number, at: Cell): Promise<void> {
  const meta = spell.combat?.bead;
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  if (!meta || !dungeon) return;
  const dice = meta.baseDice + Math.max(0, slotLevel - spell.level);
  dungeon.entities = [...dungeon.entities, { id: randomUUID(), type: 'object', name: spell.name, x: Math.floor(at.gx), y: Math.floor(at.gy), discovered: true, emission: 2, bead: { casterId, dice, die: meta.die, dc, radiusFt: meta.radiusFt } } as DungeonEntity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** The caster's turn ended: each of their beads grows by a die. */
class BeadHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.isPlayer; }
  apply(ctx: TurnContext, engine: StateEngine): void {
    for (const e of fightDungeon(engine.campaignId, fightOf(engine.campaignId, ctx.participantId)!)?.entities ?? []) if (e.bead?.casterId === ctx.participantId) e.bead.dice++;
  }
}
engineSetups.push(engine => engine.register(new BeadHook({ id: 'delayed-blast-bead', ownerId: 'system', source: 'Delayed Blast Fireball' })));

/** The spell ended: its bead bursts — each creature in its sphere saves (Dex), the gathered dice of Fire, half on a success. */
export async function detonateBeads(cid: string, casterId: string, spellName: string): Promise<void> {
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  const beads = (dungeon?.entities ?? []).filter(e => e.bead?.casterId === casterId && e.name === spellName);
  if (!fight || !dungeon || !beads.length) return;
  dungeon.entities = dungeon.entities.filter(e => !beads.includes(e));
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  for (const b of beads) {
    const r = Math.round(b.bead!.radiusFt / 5);
    void postChat(cid, { text: `The ${b.name}'s bead bursts — ${b.bead!.dice}d${b.bead!.die} Fire!`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
    for (const p of fight.turnOrder.filter(x => !x.isDead())) {
      const at = dungeon.positions?.[tokenKey(p)];
      if (!at || Math.hypot(at.gx - b.x, at.gy - b.y) > r) continue;
      await hazardSave(cid, p, { id: `bead:${b.id}`, ability: 'dex', dc: b.bead!.dc, dice: `${b.bead!.dice}d${b.bead!.die}`, damageType: 'Fire', halfOnSave: true, oncePerTurn: false, casterId, spellName });
    }
  }
}

const HOME_TYPES = ['Celestial', 'Elemental', 'Fey', 'Fiend'];

/** Divine Word on a creature that failed its save. */
export async function divineWord(cid: string, ownerId: string, casterId: string, source: string): Promise<void> {
  const fight = fightOf(cid, ownerId);
  const p = fight?.findParticipant(ownerId);
  if (!fight || !p || p.isDead()) return;
  if (HOME_TYPES.includes(spellTypeOf(cid, p))) {
    const { applyParley } = await import('@/combat/parley.ts');
    applyParley(cid, fight, { id: p.teamId, name: p.name }, 'flee', [p]);
    void postChat(cid, { text: `${p.name} is hurled back to its home plane.`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
    return;
  }
  const hp = p.creature?.currentHp ?? p.currentHp; // a creature's own HP (the participant's copy can lag)
  if (hp <= 20) {
    if (p.creature) await applyDamageToCreature(cid, p.id, hp, { sourceId: casterId, damageType: 'Radiant' });
    else { const { applyDamageToPlayer } = await import('@/combat/runtime/damage.ts'); await applyDamageToPlayer(cid, p, p.currentHp + p.maxHp, { sourceId: casterId, damageType: 'Radiant' }); }
    return;
  }
  const effect = hp <= 30 ? { names: ['Blinded', 'Deafened', 'Stunned'], rounds: 600 } : hp <= 40 ? { names: ['Blinded', 'Deafened'], rounds: 100 } : hp <= 50 ? { names: ['Deafened'], rounds: 10 } : undefined;
  if (!effect) return;
  const { registerSpellHooks } = await import('@/combat/stateEngine/registerSpellHooks.ts');
  await registerSpellHooks(getStateEngine(cid), [{ type: 'recurringDamage', conditionNames: effect.names as never, duration: { until: 'rounds', rounds: effect.rounds } }], `${source} (word)`, { ownerId, casterId, casterLevel: 1, slotLevel: 7, currentRound: fight.currentRound?.number ?? 1 });
}

const COLOURS: { name: string; damageType?: string }[] = [
  { name: 'Red', damageType: 'Fire' }, { name: 'Orange', damageType: 'Acid' }, { name: 'Yellow', damageType: 'Lightning' },
  { name: 'Green', damageType: 'Poison' }, { name: 'Blue', damageType: 'Cold' }, { name: 'Indigo' }, { name: 'Violet' },
];

/** Prismatic Spray on each target in its cone. */
export async function prismaticSpray(cid: string, casterId: string, spell: Spell, targetIds: string[], dc: number): Promise<void> {
  const fight = fightOf(cid, casterId);
  if (!fight) return;
  const { registerSpellHooks } = await import('@/combat/stateEngine/registerSpellHooks.ts');
  for (const id of targetIds) {
    const p = fight.findParticipant(id);
    if (!p || p.isDead() || id === casterId) continue;
    const roll = rollDice('1d8');
    const rays = roll === 8 ? [reroll(), reroll()] : [roll];
    for (const r of rays) await ray(cid, casterId, spell, p, r, dc, registerSpellHooks);
  }
  function reroll(): number { let r = 8; while (r === 8) r = rollDice('1d8'); return r; }
}

async function ray(cid: string, casterId: string, spell: Spell, p: Participant, r: number, dc: number, register: typeof import('@/combat/stateEngine/registerSpellHooks.ts')['registerSpellHooks']): Promise<void> {
  const colour = COLOURS[r - 1]!;
  void postChat(cid, { text: `A ${colour.name.toLowerCase()} ray strikes ${p.name}.`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
  if (colour.damageType) {
    await hazardSave(cid, p, { id: `prism:${p.id}:${r}`, ability: 'dex', dc, dice: '12d6', damageType: colour.damageType, halfOnSave: true, oncePerTurn: false, casterId, spellName: spell.name });
    return;
  }
  const { saved, breakdown } = await rollSavingThrow(cid, p.id, 'dex', dc, [], [], true);
  emitCombatRoll(cid, p.id, { actorName: p.name, label: `DEX save vs ${spell.name} (${colour.name})`, dc, success: saved, breakdown });
  if (saved) return;
  const round = fightOf(cid, p.id)?.currentRound?.number ?? 1;
  const hooks = colour.name === 'Indigo'
    ? [{ type: 'recurringDamage', conditionName: 'Restrained', escalatesTo: ['Petrified'], saveToEnd: { ability: 'con' }, recurringStage: 'afterTurn', tallyTo: 3, saveEndsSpell: true, duration: { until: 'rounds', rounds: 6000 } }]
    : [{ type: 'recurringDamage', conditionName: 'Blinded', duration: { until: 'startOfCasterNextTurn' } }];
  await register(getStateEngine(cid), hooks as never, `${spell.name} (${colour.name})`, { ownerId: p.id, casterId, casterLevel: 1, slotLevel: 7, currentRound: round, dc });
}
