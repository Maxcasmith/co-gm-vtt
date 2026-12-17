// Zones that change whoever stands in them (2024 Silence: a creature entirely inside is Deafened, can't cast a Verbal spell —
// Silenced — and is immune to Thunder). The spell declares `zone`; its cells are hazard cells carrying it (cleared with the
// concentration like any ground). A creature's zone conditions follow where it stands: syncZone is run after the cast, after
// each move (checkMovementTriggers) and teleport, and when a zone ends; the immunity is one beforeDamage hook for every fight.
import type { Condition, DamageContext, Dungeon, Spell } from 'shared';
import { fightOf, fightDungeon, positionsOf, engineSetups } from '@/state.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';
import { placeHazardCells } from '@/socketHandlers/combatHelpers.ts';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import type { Encounter, Participant } from '@/domain/encounter.ts';

type Zone = NonNullable<NonNullable<Dungeon['hazardCells']>[number]['zone']>;
/** The zone conditions each creature holds now, by `cid:id` — what syncZone takes off when it leaves. */
const held = new Map<string, Set<Condition>>();

function zonesAt(dungeon: Dungeon | undefined, cell: { gx: number; gy: number } | undefined): Zone[] {
  if (!dungeon || !cell) return [];
  return (dungeon.hazardCells ?? []).filter(h => h.zone && h.gx === cell.gx && h.gy === cell.gy).map(h => h.zone!);
}

const cellOf = (cid: string, p: Participant) => positionsOf(cid, tokenKey(p))[tokenKey(p)];

/** Puts on or takes off the zone conditions `p` should have where it stands. */
export async function syncZone(cid: string, fight: Encounter, p: Participant): Promise<void> {
  const want = new Set(zonesAt(fightDungeon(cid, fight), cellOf(cid, p)).flatMap(z => z.conditions));
  const key = `${cid}:${p.id}`;
  const had = held.get(key) ?? new Set<Condition>();
  for (const c of want) if (!had.has(c)) await applyCondition(cid, p.id, c, p.id);
  for (const c of had) if (!want.has(c)) await clearCondition(cid, p.id, c);
  if (want.size) held.set(key, want); else held.delete(key);
}

/** Everyone in the fight `anyId` is in (a zone appeared or ended). */
export async function syncAllZones(cid: string, anyId: string): Promise<void> {
  const fight = fightOf(cid, anyId);
  if (fight) for (const p of fight.turnOrder) await syncZone(cid, fight, p);
}

/** A mover's zones (called after any move). */
export async function syncMoverZones(cid: string, moverId: string): Promise<void> {
  const fight = fightOf(cid, moverId);
  const p = fight?.findParticipant(moverId);
  if (fight && p) await syncZone(cid, fight, p);
}

/** Lays the spell's zone over its area at `at` (a fight only), then syncs everyone. */
export async function placeZone(cid: string, casterId: string, spell: Spell, at: { gx: number; gy: number }): Promise<void> {
  const zone = spell.combat?.zone;
  const fight = fightOf(cid, casterId);
  if (!zone || !fight) return;
  const area = spell.combat?.area ?? { shape: 'sphere' as const, size: 20, origin: 'point' as const };
  placeHazardCells(cid, at, area, { durationRounds: zone.durationRounds, zone: { conditions: zone.conditions, immuneTo: zone.immuneTo ?? [] } }, fight, { casterId, name: spell.name }, spell.combat?.hazardVisual);
  await syncAllZones(cid, casterId);
}

/** A zone's damage immunity (Silence: Thunder) for whoever stands in it. One hook for every campaign. */
class ZoneImmunityHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;
  constructor(props: HookProps) { super({ priority: -2, ...props }); }
  matches(ctx: DamageContext): boolean { return ctx.amount > 0 && !!ctx.damageType; }
  apply(ctx: DamageContext, engine: StateEngine): void {
    const fight = fightOf(engine.campaignId, ctx.targetId);
    const p = fight?.findParticipant(ctx.targetId);
    if (!fight || !p) return;
    const type = ctx.damageType!.toLowerCase();
    if (!zonesAt(fightDungeon(engine.campaignId, fight), cellOf(engine.campaignId, p)).some(z => z.immuneTo.some(t => t.toLowerCase() === type))) return;
    (ctx.resistances ??= []).push({ label: `${ctx.damageType} immunity (zone)`, before: ctx.amount, after: 0 });
    ctx.amount = 0;
  }
}
engineSetups.push(engine => engine.register(new ZoneImmunityHook({ id: 'zone-immunity', ownerId: 'system', source: 'Zones' })));
