import type { AbilityKey, DungeonRoom, EnemyRole, Setback, SetbackCommand, SetbackCondition, SetbackEffectSpec, SetbackLight, SetbackWhen } from 'shared';
import { ENV_VFX_DEFAULTS, PICKABLE_ROLES, ROOM_AIR_KINDS, SETBACK_CONDITIONS, SETBACK_LIGHTS, SETBACK_WHENS } from 'shared';
import type { Creature } from '@/domain/creature.ts';
import type { Participant } from '@/domain/encounter.ts';
import { dungeonOf, fightOf, getStateEngine } from '@/state.ts';
import { crSpace, DAMAGE_TYPES } from '@/dungeon/bossKit.ts';
import { broadcastDungeon, roomAt } from '@/dungeon/index.ts';
import { saveDungeon } from '@/storage.ts';
import { rollDice } from './dice.ts';
import { dealDamage, executeSpecialAction } from './ai/executor.ts';
import { applyHealingToCreature } from './runtime/damage.ts';
import { rollSavingThrow, emitCombatRoll } from './runtime/rolls.ts';
import { applyCondition } from './runtime/statusEffects.ts';
import { AcModifierHook } from './stateEngine/hooks/AcModifierHook.ts';
import { DamageResistanceHook } from './stateEngine/hooks/DamageResistanceHook.ts';
import { SpeedModifierHook } from './stateEngine/hooks/SpeedModifierHook.ts';
import { GrantAdvantageHook } from './stateEngine/hooks/GrantAdvantageHook.ts';
import { RoundExpiryHook } from './stateEngine/hooks/ExpiryHook.ts';
import { SetbackOnDamageHook, SetbackOnDeathHook, SetbackOnTurnHook } from './stateEngine/hooks/SetbackTriggerHooks.ts';
import { registerLegendary } from './legendary.ts';
import type { Hook } from './stateEngine/Hook.ts';

/**
 * A boss setback's commands (Max, 2026-10-22): the Planning VDM composes what happens — when (now, on its hits, on
 * hits it takes, its turns, the heroes' turns) and what (more attacks, armour, resistances, speed, Advantage, healing,
 * temp HP, extra damage, damage back, a save with damage or a condition, creatures arriving, a legendary action point,
 * its room's light, tint and air) — and this runs it on the engine's own hooks. Every number is the CR's (crSpace), never the model's, so the difficulty pass has one place to tune.
 *
 * Keep it growing with combat: when a new hook, condition or effect lands (level 2+ spells will bring more), add it here
 * (readCommands + applySetback), to the commands prompt (dungeon/bossKit.ts setbackCommandsPrompt, SETBACK_CAN), and
 * re-run experiments/boss-gen/setback-pool.ts.
 */

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
/** The ability a bare condition is resisted with, when a model gives the condition but no save. */
const SAVE_FOR: Record<SetbackCondition, AbilityKey> = { prone: 'str', restrained: 'str', blinded: 'con', poisoned: 'con', frightened: 'wis', slowed: 'dex' };
const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' ? list.find(x => x.toLowerCase() === v.trim().toLowerCase()) : undefined;
const damageType = (v: unknown) => pick(DAMAGE_TYPES, typeof v === 'object' && v ? (v as { type?: unknown }).type : v);
/** "restrained|blinded" or "Restrained" — the first real condition in it. */
const condition = (v: unknown): SetbackCondition | undefined =>
  typeof v === 'string' ? v.split(/[|,/\s]+/).map(c => pick(SETBACK_CONDITIONS, c)).find(Boolean) : undefined;
const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined);
/** "darkness", "dim", "brighter" — the nearest of the three. */
const lightWord = (v: unknown): SetbackLight | undefined =>
  typeof v !== 'string' ? undefined : /dark|out|black/i.test(v) ? 'dark' : /dim|low|gloom/i.test(v) ? 'dim' : /bright|blaz|flare/i.test(v) ? 'bright' : pick(SETBACK_LIGHTS, v);

/**
 * What a model wrote, as commands the engine can run — its slips mended rather than thrown away: snake_case keys,
 * numbers it was told not to bother with, "slowed", a condition with no save, a duration of 999 or null, a spawn of a
 * kind that isn't one, or the target/hook shape the first draft used. A command with nothing runnable left is dropped.
 */
export function readCommands(raw: unknown): SetbackCommand[] {
  // The same command twice ("two allies appear" written as two spawns) is one.
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).flatMap((c: Record<string, unknown> | null) => {
    if (!c || typeof c !== 'object') return [];
    const target = (c.target ?? {}) as Record<string, unknown>;
    const when: SetbackWhen | undefined = pick(SETBACK_WHENS, c.when) ?? pick(SETBACK_WHENS, target.hook)
      ?? ('party' in target ? 'party_turn' : 'actor' in target ? 'now' : undefined);
    const e = (c.effect ?? {}) as Record<string, unknown>;
    const effect: SetbackEffectSpec = {};
    if (e.multiattack_count !== undefined || e.multiattack) effect.multiattack = true;
    if (e.ac_add !== undefined || e.armor) effect.armor = true;
    const resist = (Array.isArray(e.resistance_add) ? e.resistance_add : Array.isArray(e.resist) ? e.resist : []).map(t => pick(DAMAGE_TYPES, t)).filter((t): t is string => !!t);
    // Two at most: "all damage it takes is reduced" came back as all thirteen types, a boss nothing could hurt.
    if (resist.length) effect.resist = [...new Set(resist)].slice(0, 2);
    if ((typeof e.speed_add === 'number' && e.speed_add > 0) || e.faster) effect.faster = true;
    if (e.advantage) effect.advantage = true;
    if (e.legendary || e.legendary_action || e.legendary_actions) effect.legendary = true;
    if (e.heal !== undefined && e.heal !== false) effect.heal = true;
    if ((e.tmp_hp ?? e.tmpHp) !== undefined) effect.tmpHp = true;
    const bonus = damageType(e.bonus_damage ?? e.bonusDamage);
    if (bonus) effect.bonusDamage = bonus;
    const back = damageType(e.retaliate);
    if (back) effect.retaliate = back;
    const s = (e.save ?? {}) as Record<string, unknown>;
    const cond = condition(s.condition) ?? condition(e.condition);
    const hurt = damageType(s.damage_type ?? s.damageType);
    if (hurt || cond) effect.save = { ability: pick(ABILITIES, s.ability) ?? (cond ? SAVE_FOR[cond] : 'dex'), ...(hurt ? { damageType: hurt } : {}), ...(cond ? { condition: cond } : {}) };
    const spawn = (typeof e.spawn === 'object' && e.spawn ? (e.spawn as { kind?: unknown }).kind : e.spawn) ?? target.spawn;
    if (spawn !== undefined) effect.spawn = pick(PICKABLE_ROLES, spawn) ?? 'Infantry';
    const light = lightWord(e.light);
    if (light) effect.light = light;
    const tint = hex(e.tint);
    if (tint) effect.tint = tint;
    const a = (typeof e.air === 'object' && e.air ? e.air : { kind: e.air }) as Record<string, unknown>;
    // Smoke, mist and steam are fog to the canvas; sparks are embers.
    const airKind = pick(ROOM_AIR_KINDS, typeof a.kind === 'string' ? a.kind.replace(/^(smoke|mist|steam|haze)$/i, 'fog').replace(/^sparks?$/i, 'embers') : a.kind);
    if (airKind) effect.air = { kind: airKind, ...(hex(a.color) ? { color: hex(a.color)! } : {}) };
    if (!when || !Object.keys(effect).length) return [];
    const r = Number((c.duration as { rounds?: unknown } | null)?.rounds ?? c.rounds);
    // A trigger "for 1 round" is a small model saying each firing lasts a round, not that the trigger stops after one
    // (its temp HP every turn, cut to a single turn): read as the rest of the fight.
    const rounds = Number.isInteger(r) && r >= 1 && r <= 10 && !(when !== 'now' && r === 1) ? r : undefined;
    const cmd = { when, effect, ...(rounds ? { rounds } : {}) };
    const key = JSON.stringify(cmd);
    if (seen.has(key)) return [];
    seen.add(key);
    return [cmd];
  });
}

/** Dice that average about `avg`, in d6s. */
const diceFor = (avg: number) => `${Math.max(1, Math.round(avg / 3.5))}d6`;
/** The CR's sizes — once ("now") vs every time a trigger fires. ponytail: first-guess shares of the CR's round; the
 * difficulty pass prices them. */
function sizes(boss: Creature, triggered: boolean) {
  const s = crSpace(boss.cr);
  return {
    dc: s.dc,
    heal: Math.max(1, Math.round(boss.hp * (triggered ? 0.04 : 0.15))),
    tmpHp: Math.max(1, Math.round(s.dpr * (triggered ? 0.15 : 0.5))),
    bonus: diceFor(s.dpr * 0.15),
    back: diceFor(s.dpr * 0.1),
    save: diceFor(s.dpr * (triggered ? 0.15 : 0.5)),
    spawns: boss.cr <= 4 ? 1 : boss.cr <= 10 ? 2 : 3,
  };
}

/** How bright each setback light leaves its room: dark is at or below the darkvision threshold (combat/runtime/environment.ts
 * DARKVISION_THRESHOLD — Disadvantage on attacks without darkvision or a light), dim is above it. */
const LIGHT_LEVEL: Record<SetbackLight, number> = { dark: 0.1, dim: 0.6, bright: 1 };

/**
 * Changes the boss's room — its light, tint and air — and returns how to put it back. "dark" also puts out whatever in
 * the room glows (a lit brazier, a lamp), so its own light isn't left lighting the dark; a hero's torch or a spell
 * still lights it, which is how the party answers it. Nothing to change without a map or a room.
 */
function changeRoom(cid: string, boss: Creature, e: SetbackEffectSpec): (() => void) | undefined {
  const dungeon = dungeonOf(cid, boss.id);
  const at = dungeon?.positions?.[boss.id] ?? dungeon?.entities.find(x => x.id === boss.id);
  const room = dungeon && at && roomAt(dungeon, 'gx' in at ? at.gx : at.x, 'gy' in at ? at.gy : at.y);
  if (!dungeon || !room) return undefined;
  const was = { light: room.light, tint: room.tint, air: room.environmentVfx };
  const doused = e.light === 'dark'
    ? dungeon.entities.filter(x => !x.statBlock && (x.emission ?? 0) > 0 && roomAt(dungeon, x.x, x.y)?.id === room.id).map(x => [x, x.emission] as const)
    : [];
  const send = () => { broadcastDungeon(cid, dungeon); void saveDungeon(cid, dungeon); };
  if (e.light) room.light = LIGHT_LEVEL[e.light];
  for (const [x] of doused) x.emission = 0;
  if (e.tint) room.tint = e.tint;
  if (e.air) room.environmentVfx = [...(room.environmentVfx ?? []).filter(v => v.kind !== e.air!.kind), { kind: e.air.kind, ...ENV_VFX_DEFAULTS[e.air.kind], ...(e.air.color ? { color: e.air.color } : {}) }];
  send();
  const put = <K extends 'light' | 'tint' | 'environmentVfx'>(k: K, v: DungeonRoom[K]) => { if (v === undefined) delete room[k]; else room[k] = v; };
  return () => {
    if (e.light) put('light', was.light);
    for (const [x, emission] of doused) x.emission = emission!;
    if (e.tint) put('tint', was.tint);
    if (e.air) put('environmentVfx', was.air);
    send();
  };
}

/** How often a trigger may bring in more creatures before it stops — a spawn on every hit would flood the fight. */
const SPAWN_FIRES = 2;

const heroes = (cid: string, bossId: string): Participant[] => (fightOf(cid, bossId)?.turnOrder ?? []).filter(p => p.isPlayer && !p.isDown());

/** A command's lasting change to the boss — registered once, ended after its rounds if it has them. */
function statHooks(boss: Creature, e: SetbackEffectSpec, source: string): Hook[] {
  const base = { ownerId: boss.id, source };
  return [
    ...(e.armor ? [new AcModifierHook({ ...base, kind: 'acModifier', value: 2 })] : []),
    ...(e.resist ?? []).map(t => new DamageResistanceHook({ ...base, kind: 'damageResistance', damageType: t, mode: 'resistance' })),
    ...(e.faster ? [new SpeedModifierHook({ ...base, kind: 'speedModifier', bonusFt: 10 })] : []),
    ...(e.advantage ? [new GrantAdvantageHook({ ...base, kind: 'grantAdvantageSelf', self: true })] : []),
  ];
}

async function saveAgainst(cid: string, boss: Creature, source: string, hero: Participant, save: NonNullable<SetbackEffectSpec['save']>, dice: string, dc: number): Promise<void> {
  if (hero.isDown()) return;
  const { saved, breakdown } = await rollSavingThrow(cid, hero.id, save.ability, dc);
  emitCombatRoll(cid, hero.id, { actorName: hero.name, label: `${save.ability.toUpperCase()} save vs ${source}`, dc, success: saved, breakdown });
  if (saved) return;
  if (save.damageType) await dealDamage(cid, boss.id, source, hero, rollDice(dice), save.damageType);
  if (!save.condition || hero.isDown()) return;
  const engine = getStateEngine(cid);
  const round = fightOf(cid, boss.id)?.currentRound?.number ?? 1;
  if (save.condition === 'slowed') {
    const slow = new SpeedModifierHook({ ownerId: hero.id, source, kind: 'speedModifier', multiplier: 0.5 });
    engine.register(slow);
    engine.register(new RoundExpiryHook({ ownerId: hero.id, source, targetHookIds: [slow.id], expiresOnRound: round + 1 }));
    return;
  }
  const name = `${save.condition[0]!.toUpperCase()}${save.condition.slice(1)}` as 'Prone';
  await applyCondition(cid, hero.id, name);
  // Prone lasts until they stand; the rest wear off at the next round, as a set piece's do.
  if (name !== 'Prone') engine.register(new RoundExpiryHook({ ownerId: hero.id, source, targetHookIds: [], expiresOnRound: round + 1, clearCondition: { ownerId: hero.id, name } }));
}

/**
 * Runs a setback's commands as it fires. "now" happens once; a trigger runs its effect each time it fires, its lasting
 * changes (more attacks, armour, resistance, speed, Advantage, the room's light, tint and air) switching on the first
 * time and staying. Extra damage
 * always rides its hits and damage back always its being hit, whatever trigger the model put them on — that is the only
 * place either can happen.
 */
export async function applySetback(cid: string, boss: Creature, actor: Participant, setback: Setback): Promise<void> {
  const engine = getStateEngine(cid);
  const source = setback.name;
  const own = new Set(boss.setbacks.map(s => s.name));
  const round = () => fightOf(cid, boss.id)?.currentRound?.number ?? 1;
  const expire = (ids: string[], rounds: number | undefined, onExpire?: () => void) => {
    if (rounds && (ids.length || onExpire)) engine.register(new RoundExpiryHook({ ownerId: boss.id, source, targetHookIds: ids, expiresOnRound: round() + rounds, ...(onExpire ? { onExpire } : {}) }));
  };
  for (const cmd of setback.commands) {
    const { bonusDamage, retaliate, ...rest } = cmd.effect;
    // The two that only make sense on a hit go on their own trigger.
    const parts: [SetbackWhen, SetbackEffectSpec][] = [
      ...(Object.keys(rest).length ? [[cmd.when, rest] as [SetbackWhen, SetbackEffectSpec]] : []),
      ...(bonusDamage ? [['on_hit', { bonusDamage }] as [SetbackWhen, SetbackEffectSpec]] : []),
      ...(retaliate ? [['on_hit_taken', { retaliate }] as [SetbackWhen, SetbackEffectSpec]] : []),
    ];
    for (const [when, e] of parts) {
      let switchedOn = false, spawnFires = 0;
      const run = async (otherId: string | undefined) => {
        const triggered = when !== 'now';
        const n = sizes(boss, triggered);
        if (!switchedOn) {
          switchedOn = true;
          if (e.multiattack) boss.multiattack++;
          // One more legendary point from now on — usable at once, and the hook that spends them if it had none.
          if (e.legendary) { boss.legendaryActions++; boss.legendary.left++; registerLegendary(cid, actor); }
          const hooks = statHooks(boss, e, source);
          for (const h of hooks) engine.register(h);
          // A room change ends after its rounds or when the boss dies, whichever comes first. ponytail: always on death —
          // an "on_death" flag per change (stays vs dies) was built and 20b never wrote it (0/55, 2026-10-22).
          const change = e.light || e.tint || e.air ? changeRoom(cid, boss, e) : undefined;
          let undone = false;
          const restore = change && (() => { if (!undone) { undone = true; change(); } });
          if (restore) engine.register(new SetbackOnDeathHook({ ownerId: boss.id, source, kind: 'setbackTrigger', onDeath: restore }));
          expire(hooks.map(h => h.id), cmd.rounds, restore);
        }
        if (e.heal) applyHealingToCreature(cid, boss.id, n.heal);
        if (e.tmpHp) boss.tempHp = Math.max(boss.tempHp, n.tmpHp);
        const other = otherId ? fightOf(cid, boss.id)?.findParticipant(otherId) : undefined;
        if (e.bonusDamage && other && !other.isDown()) await dealDamage(cid, boss.id, source, other, rollDice(n.bonus), e.bonusDamage);
        if (e.retaliate && other && !other.isDown()) await dealDamage(cid, boss.id, source, other, rollDice(n.back), e.retaliate);
        if (e.save) {
          // The hero it hit, who hit it, or whose turn it is — or, now and on its own turn, every hero.
          const who = other?.isPlayer ? [other] : when === 'now' || when === 'start_of_turn' ? heroes(cid, boss.id) : [];
          for (const hero of who) await saveAgainst(cid, boss, source, hero, e.save, n.save, n.dc);
        }
        if (e.spawn && (!triggered || spawnFires++ < SPAWN_FIRES)) {
          await executeSpecialAction(cid, actor, { id: `${boss.id}-${source}`, kind: 'summon', name: `${boss.shortName ?? boss.name}'s ${e.spawn.toLowerCase()}`, templateRole: e.spawn as Exclude<EnemyRole, 'Boss'>, count: n.spawns, triggerRoundsUnchallenged: 0 }, actor, 0);
        }
      };
      if (when === 'now') { await run(undefined); continue; }
      const trigger = when === 'on_hit' || when === 'on_hit_taken'
        ? new SetbackOnDamageHook({ ownerId: boss.id, source, kind: 'setbackTrigger', mode: when, onFire: run, ownDamage: name => own.has(name) })
        : new SetbackOnTurnHook({ ownerId: boss.id, source, kind: 'setbackTrigger', mode: when, onFire: run });
      engine.register(trigger);
      expire([trigger.id], cmd.rounds);
    }
  }
}

/** What the table is told: only what asks something of them each turn — a save at the start of their own turns. */
export function explainSetback(boss: Creature, setback: Setback): string[] {
  const n = sizes(boss, true);
  return setback.commands.filter(c => c.when === 'party_turn' && c.effect.save).map(c => {
    const s = c.effect.save!;
    const harm = [s.damageType && `take ${n.save} ${s.damageType.toLowerCase()} damage`, s.condition && `be ${s.condition}`].filter(Boolean).join(' and ');
    return `From now on${c.rounds ? `, for ${c.rounds} round${c.rounds === 1 ? '' : 's'}` : ''}, at the start of each of your turns: ${s.ability.toUpperCase()} save DC ${n.dc} or ${harm}.`;
  });
}
