import type { AuraDef, AuraEffect, Character, Condition, CoverDegree, DamageContext, RollModifier, SpellAuraEffect, TurnContext } from 'shared';
import { aurasOf } from 'shared';
import { dungeonOf, fightOf, getStateEngine, engineSetups } from '@/state.ts';
import { getCharacter, listCharacters } from '@/storage.ts';
import { findSpell } from '@/routes/spells.ts';
import { restrictionsOf } from '@/combat/conditions/restrictions.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';

/** The auras a hero radiates: their features' (AURA_DEFS), and the one of the spell they concentrate on (`combat.aura`:
 * Pass without Trace) — that one goes when the concentration does. */
function aurasOfHolder(char: Character): AuraDef[] {
  const held = char.conditions?.find(c => c.name === 'Concentrating')?.concentration?.spellName;
  const aura = held ? findSpell(held)?.combat?.aura : undefined;
  if (!held || !aura) return aurasOf(char);
  const asDef = (e: SpellAuraEffect): AuraEffect => e.kind === 'resistance' ? { kind: 'resistance', types: () => e.types } : e;
  return [...aurasOf(char), ...[aura.effect, ...(aura.alsoEffects ?? [])].map(e => ({ name: held, feature: '', radiusFt: () => aura.radiusFt, affects: aura.affects, includesHolder: aura.includesHolder, effect: asDef(e) }))];
}

/**
 * Every aura (shared rules/auras.ts AURA_DEFS, or a concentrated spell's) covering `targetId`: each hero in the fight who
 * radiates one, not Incapacitated, within its radius (their cells, height included), and on the side it reaches. Out of a
 * fight the heroes on the same map count by their map positions (all one side); with no position, only `targetId`'s own
 * auras, if they include their holder.
 */
export async function aurasOn(cid: string, targetId: string): Promise<{ def: AuraDef; holder: Character }[]> {
  const fight = fightOf(cid, targetId);
  const target = fight?.findParticipant(targetId);
  if (!fight || !target) return aurasOffMap(cid, targetId);
  const holders = fight.teams.flatMap(t => t.participants).filter(p => p.isPlayer && !p.isDown());
  const out: { def: AuraDef; holder: Character }[] = [];
  for (const p of holders) {
    const char = await getCharacter(cid, p.id);
    if (!char || restrictionsOf(char.conditions).noActions) continue;
    for (const def of aurasOfHolder(char)) {
      if (def.whileSource && !getStateEngine(cid).hasHookFromSource(p.id, def.whileSource)) continue; // a temporary aura that's down
      const self = p.id === targetId;
      if (self ? !def.includesHolder : !reaches(def, p.teamId === target.teamId) || !withinFt(cid, p.id, targetId, def.radiusFt(char))) continue;
      out.push({ def, holder: char });
    }
  }
  return out;
}

/** aurasOn out of a fight: the party on `targetId`'s map, measured cell to cell (5 ft a cell) between map positions. */
async function aurasOffMap(cid: string, targetId: string): Promise<{ def: AuraDef; holder: Character }[]> {
  const party = await listCharacters(cid);
  const me = party.find(c => c.id === targetId || c.name === targetId);
  if (!me) return [];
  const dungeon = dungeonOf(cid, me.name);
  const at = dungeon?.positions?.[me.name];
  const out: { def: AuraDef; holder: Character }[] = [];
  for (const char of at ? party : [me]) {
    if (restrictionsOf(char.conditions).noActions) continue;
    const self = char.id === me.id;
    const there = dungeonOf(cid, char.name) === dungeon ? dungeon?.positions?.[char.name] : undefined;
    for (const def of aurasOfHolder(char)) {
      if (def.whileSource && !getStateEngine(cid).hasHookFromSource(char.id, def.whileSource)) continue;
      if (self ? !def.includesHolder : !reaches(def, true) || !there || !at || Math.max(Math.abs(there.gx - at.gx), Math.abs(there.gy - at.gy)) * 5 > def.radiusFt(char)) continue;
      out.push({ def, holder: char });
    }
  }
  return out;
}

const reaches = (def: AuraDef, sameSide: boolean): boolean => def.affects === 'all' || (def.affects === 'allies') === sameSide;

/** The save-bonus auras on `rollerId`, one line per aura name (the best holder's), and a Half Cover aura's +2 on a Dexterity
 * save — what every save path adds (rollSave's extraModifiers). */
export async function auraSaveLines(cid: string, rollerId: string, ability?: string): Promise<RollModifier[]> {
  const best = new Map<string, number>();
  for (const { def, holder } of await aurasOn(cid, rollerId)) {
    if (def.effect.kind === 'saveBonus') best.set(def.name, Math.max(best.get(def.name) ?? -Infinity, def.effect.value(holder)));
    if (def.effect.kind === 'halfCover' && ability === 'dex') best.set(def.name, 2);
  }
  return [...best].filter(([, v]) => v !== 0).map(([label, value]) => ({ label, value }));
}

/** The check-bonus auras on `rollerId` for a check with `skill`, one line per aura name (the best holder's) — what every
 * skill check path adds (rollCheck's extraModifiers). */
export async function auraCheckLines(cid: string, rollerId: string, skill: string | undefined): Promise<RollModifier[]> {
  if (!skill) return [];
  const best = new Map<string, number>();
  for (const { def } of await aurasOn(cid, rollerId)) {
    if (def.effect.kind === 'checkBonus' && def.effect.skill.toLowerCase() === skill.toLowerCase()) best.set(def.name, Math.max(best.get(def.name) ?? -Infinity, def.effect.value));
  }
  return [...best].map(([label, value]) => ({ label, value }));
}

/** An aura on `targetId` makes it immune to `condition` (Aura of Devotion's Charmed, Aura of Courage's Frightened). */
export async function auraImmuneTo(cid: string, targetId: string, condition: Condition): Promise<boolean> {
  return (await aurasOn(cid, targetId)).some(({ def }) => def.effect.kind === 'conditionImmunity' && def.effect.conditions.includes(condition));
}

/** At least Half Cover from an aura (Nature's Sanctuary) — what an attack against `targetId` adds to its AC. */
export async function auraCover(cid: string, targetId: string, cover: CoverDegree): Promise<CoverDegree> {
  if (cover !== 'none') return cover;
  return (await aurasOn(cid, targetId)).some(({ def }) => def.effect.kind === 'halfCover') ? 'half' : cover;
}

/**
 * An aura's Resistance (Nature's Sanctuary's ward): halves damage of its type, after the target's own resistances — and not
 * again if one of them already did (resistances don't stack). One hook for every campaign.
 */
class AuraResistanceHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;

  constructor(props: HookProps) {
    super({ priority: -1, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.amount > 0 && !!ctx.damageType;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const type = ctx.damageType!.toLowerCase(); // matches() checked it
    if (ctx.resistances?.some(r => r.label.toLowerCase().includes(`${type} resistance`))) return;
    const ward = (await aurasOn(engine.campaignId, ctx.targetId)).find(({ def, holder }) => def.effect.kind === 'resistance' && def.effect.types(holder).some(t => t.toLowerCase() === type));
    if (!ward) return;
    const before = ctx.amount;
    ctx.amount = Math.floor(ctx.amount / 2);
    (ctx.resistances ??= []).push({ label: `${ward.def.name} (${ctx.damageType} resistance)`, before, after: ctx.amount });
  }
}

engineSetups.push(engine => engine.register(new AuraResistanceHook({ id: 'aura-resistance', ownerId: 'system', source: 'Auras' })));

/** An aura that keeps the dying going (Aura of Life): an ally at 0 HP starting its turn inside regains its HP. One hook for every campaign. */
class AuraDyingHealHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.isPlayer; }
  async apply(ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const me = fightOf(cid, ctx.participantId)?.findParticipant(ctx.participantId);
    if (!me || me.currentHp > 0 || me.isDead()) return;
    const heal = (await aurasOn(cid, me.id)).find(({ def }) => def.effect.kind === 'dyingHeal');
    if (!heal || heal.def.effect.kind !== 'dyingHeal') return;
    const { applyHealingToPlayer } = await import('@/combat/runtime/damage.ts');
    applyHealingToPlayer(cid, me, me.id, heal.def.effect.amount, heal.def.name, heal.holder.id);
  }
}

engineSetups.push(engine => engine.register(new AuraDyingHealHook({ id: 'aura-dying-heal', ownerId: 'system', source: 'Auras' })));

