// A rolling hazard (2024 Flaming Sphere): an object on an unoccupied cell, with save ground around it (`reachFt`) that a
// creature ending its turn there saves against (hazards.ts: `endOnly`, `halfOnSave`). Its caster rolls it up to `moveFt`
// with a Bonus Action; a creature in its way saves and stops it. It sheds light (the object's `emission`) and goes with the
// caster's concentration (breakConcentration → clearRollingHazardsOf; the ground through clearHazardsOf).
import { randomUUID } from 'node:crypto';
import type { Dungeon, DungeonEntity, Spell } from 'shared';
import { resolveSpellDamageDice, spellcastingAbilityFor, statMod, straightLine } from 'shared';
import { dungeonsIn, fightOf, fightDungeon, positionsOf, engineSetups } from '@/state.ts';
import type { TurnContext } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { getCharacter, saveDungeon } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';
import { findSpell } from '@/routes/spells.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { hazardSave, type SaveEffect } from '@/combat/runtime/hazards.ts';
import { trySpendAction } from '@/socketHandlers/combatHelpers.ts';
import { handActs } from '@/combat/runtime/hand.ts';
import type { Encounter, Participant } from '@/domain/encounter.ts';

type Cell = { gx: number; gy: number };
type HazardCell = NonNullable<Dungeon['hazardCells']>[number];

/** Who stands on `cell` in this fight, if anyone. */
function occupant(cid: string, fight: Encounter, cell: Cell): Participant | undefined {
  return fight.turnOrder.find(p => {
    if (p.isDead()) return false;
    const at = positionsOf(cid, tokenKey(p))[tokenKey(p)];
    return !!at && at.gx === cell.gx && at.gy === cell.gy;
  });
}

/** Why it can't be placed there (refused before anything is spent): it needs an unoccupied cell of floor. */
export function rollingHazardBlocker(cid: string, casterId: string, spell: Spell, at: Cell | undefined): string | undefined {
  if (!spell.combat?.rollingHazard || spell.combat.rollingHazard.emanation) return undefined; // an emanation sits on its caster
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  if (!at || !fight || !dungeon) return `${spell.name} needs a spot on the ground to appear.`;
  const cell = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  if (dungeon.cells[cell.gy]?.[cell.gx] !== 1) return `${spell.name} needs open ground there.`;
  return (!spell.combat.rollingHazard.beam || spell.combat.rollingHazard.pack) && occupant(cid, fight, cell) ? `${spell.name} needs an unoccupied space.` : undefined;
}

/** The burning ground around `center`, for `reachFt` — kept on the same expiry and save as before. */
function groundAround(center: Cell, reachFt: number, template: Omit<HazardCell, 'gx' | 'gy'>): HazardCell[] {
  const r = Math.max(1, Math.round(reachFt / 5));
  const out: HazardCell[] = [];
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) out.push({ ...template, gx: center.gx + dx, gy: center.gy + dy });
  return out;
}

/** Everyone standing in `cells`. */
const occupantsOf = (cid: string, fight: Encounter, cells: Cell[]) => cells.map(c => occupant(cid, fight, c)).filter((p): p is Participant => !!p);

/** A beam's save for everyone it covers now (it appeared or landed on them) — once a turn each, like walking in. */
async function saveAllUnder(cid: string, fight: Encounter, cells: HazardCell[]): Promise<void> {
  const t = cells[0];
  if (!t?.saveEffect || !t.spell) return;
  const hazard: SaveEffect = { ...t.saveEffect, casterId: t.spell.casterId, spellName: t.spell.name };
  for (const p of new Set(occupantsOf(cid, fight, cells))) {
    if (p.hazardsHitThisTurn.has(hazard.id)) continue;
    p.hazardsHitThisTurn.add(hazard.id);
    await hazardSave(cid, p, hazard);
  }
}

/** Places the hazard at `at` (checked by rollingHazardBlocker first). */
export async function placeRollingHazard(cid: string, casterId: string, spell: Spell, casterLevel: number, slotLevel: number, dc: number, at: Cell, chosenMode?: string): Promise<void> {
  const rh = spell.combat?.rollingHazard;
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  if (!rh || !fight || !dungeon) return;
  const center = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const dmg = spell.combat?.onHit?.find(e => e.type === 'damage');
  const effectId = randomUUID();
  const save = spell.combat?.save;
  const saveEffect = {
    id: effectId, ability: save?.ability ?? 'dex', dc, oncePerTurn: !!rh.beam, endOnly: !rh.beam, halfOnSave: save?.halfOnSave ?? false,
    ...(rh.beam ? { oncePerTurnAll: true } : {}), ...(rh.pack || rh.emanation ? { sparesCasterSide: true } : {}),
    ...(rh.turnTrigger ? { turnTrigger: rh.turnTrigger } : {}), ...(rh.damageCap ? { capped: true } : {}),
    ...(rh.healsAllies ? { healsAllies: { dice: rh.healsAllies, mod: await castingMod(cid, casterId, spell) } } : {}),
    ...(rh.appliesHooks ? { hookSpell: { name: spell.name, slotLevel, casterLevel, ...(chosenMode ? { mode: chosenMode } : {}) } } : {}), ...(rh.holdsOne ? { holdsOne: true } : {}),
    dice: dmg ? (resolveSpellDamageDice(dmg.scaling, casterLevel, slotLevel) ?? dmg.scaling?.base) : undefined, damageType: dmg?.damageType,
  };
  const visual = spell.combat?.hazardVisual;
  const template = {
    saveEffect, expiresOnRound: (fight.currentRound?.number ?? 1) + (rh.rounds ?? 10), fightId: fight.id, spell: { casterId, name: spell.name }, ...(rh.obscures ? { obscures: true } : {}), ...(rh.difficult ? { multiplier: 2 } : {}),
    style: visual?.style, color: visual?.color,
  };
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'object', name: spell.name, x: center.gx, y: center.gy, discovered: true, cover: 'none',
    ...(rh.lightFt ? { emission: rh.lightFt * 2 } : {}), rolling: { casterId, moveFt: rh.moveFt, reachFt: rh.reachFt, effectId, ...(rh.beam ? { beam: true } : {}), ...(rh.pack ? { pack: true } : {}), ...(rh.emanation ? { follows: casterId } : {}), ...(rh.damageCap ? { damageCap: rh.damageCap, dealt: 0 } : {}), ...(rh.bite ? { bite: { ...rh.bite, dc } } : {}), ...(rh.strikes ? { strike: { slotLevel, ...(rh.hand ? { hand: rh.hand, dc } : {}), ...(rh.hitLaysHooks ? { laysHooks: true } : {}) } } : {}), ...(rh.driftFt ? { driftFt: rh.driftFt } : {}) },
  } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  const ground = rh.strikes || rh.bite || rh.eye ? [] : groundAround(center, rh.reachFt, template);
  dungeon.hazardCells = [...(dungeon.hazardCells ?? []), ...ground];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  if (rh.beam && !rh.noAppearSave) await saveAllUnder(cid, fight, ground);
  if (rh.strikes) await strikeFrom(cid, casterId, spell, entity);
}

/** A spectral weapon's strike (Spiritual Weapon): a melee spell attack from where it is, at the nearest living foe within 5 ft
 * (the most hurt first on a tie) — the caster's ability + Proficiency to hit, the spell's damage + the ability modifier. */
async function strikeFrom(cid: string, casterId: string, spell: Spell, entity: DungeonEntity): Promise<void> {
  if (await handActs(cid, casterId, spell, entity)) { // Bigby's Hand: a push or a grapple (the hand may have followed a push)
    const map = fightDungeon(cid, fightOf(cid, casterId)!);
    if (map) { void saveDungeon(cid, map); broadcastDungeon(cid, map); }
    return;
  }
  const fight = fightOf(cid, casterId);
  const me = fight?.findParticipant(casterId);
  const char = await getCharacter(cid, casterId);
  if (!fight || !me || !char) return;
  const foes = fight.hostilesOf(me).filter(p => !p.isDown() && !p.isDead()).flatMap(p => {
    const at = positionsOf(cid, tokenKey(p))[tokenKey(p)];
    return at && Math.max(Math.abs(at.gx - entity.x), Math.abs(at.gy - entity.y)) <= 1 ? [p] : [];
  }).sort((a, b) => a.currentHp - b.currentHp);
  const target = foes[0];
  const say = (text: string) => postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
  if (!target) { await say(`${spell.name}: no foe within 5 ft of it.`); return; }
  const mod = statMod(char.stats[spellcastingAbilityFor(char, spell.name)]);
  const dmgMod = entity.rolling?.strike?.hand ? 0 : mod; // a Clenched Fist adds no modifier to its damage
  const d20 = Math.floor(Math.random() * 20) + 1;
  const total = d20 + mod + (char.proficiencyBonus ?? 2);
  const ac = target.creature?.ac ?? 10;
  const hit = d20 === 20 || (d20 !== 1 && total >= ac);
  if (!hit) { await say(`${spell.name} swings at ${target.name}: ${total} vs AC ${ac} — a miss.`); return; }
  const dmg = spell.combat?.onHit?.find(e => e.type === 'damage');
  const dice = (dmg && (resolveSpellDamageDice(dmg.scaling, char.level ?? 1, entity.rolling?.strike?.slotLevel ?? spell.level) ?? dmg.scaling?.base)) ?? '1d8';
  const amount = rollDice(dice) + (d20 === 20 ? rollDice(dice) : 0) + dmgMod;
  const { dealDamage } = await import('@/combat/ai/executor.ts');
  await dealDamage(cid, casterId, spell.name, target, Math.max(0, amount), dmg?.damageType ?? 'Force');
  await say(`${spell.name} strikes ${target.name}: ${total} vs AC ${ac}${d20 === 20 ? ' (critical)' : ''} — ${amount} ${dmg?.damageType ?? 'Force'}.`);
  if (entity.rolling?.strike?.laysHooks && spell.combat?.hooks?.length) { // Conjure Fey: the struck creature is Frightened
    const { registerSpellHooks } = await import('@/combat/stateEngine/registerSpellHooks.ts');
    const { getStateEngine } = await import('@/state.ts');
    await registerSpellHooks(getStateEngine(cid), spell.combat.hooks, spell.name, { ownerId: target.id, casterId, casterLevel: char.level ?? 1, slotLevel: entity.rolling.strike.slotLevel, currentRound: fight.currentRound?.number ?? 1 });
  }
}

/**
 * Rolls the caster's hazard toward (gx, gy): a Bonus Action, at most its move. It rolls in a straight line, stops short of
 * a wall, and stops against the first creature in its way, which saves against it. Returns why it didn't, or null.
 */
export async function moveRollingHazard(cid: string, casterId: string, hazardId: string, gx: number, gy: number): Promise<string | null> {
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  const entity = dungeon?.entities.find(e => e.id === hazardId && e.rolling?.casterId === casterId);
  if (!fight || !dungeon || !entity?.rolling) return 'That isn\'t yours to move.';
  const cells = Math.max(Math.abs(gx - entity.x), Math.abs(gy - entity.y));
  if (cells * 5 > entity.rolling.moveFt) return `${entity.name} rolls up to ${entity.rolling.moveFt} ft — that's ${cells * 5} ft.`;
  const beam = !!entity.rolling.beam;
  const strikes = !!entity.rolling.strike;
  const round = fight.currentRound?.number ?? 1;
  if (entity.rolling.pack) {
    // It moves with the caster, for free: on their own turn, once a round.
    if (fight.currentActor && fight.currentActor.id !== casterId) return `${entity.name} moves on your turn.`;
    if (entity.rolling.movedRound === round) return `${entity.name} has already moved this round.`;
    entity.rolling.movedRound = round;
  } else if (!trySpendAction(cid, casterId, beam || entity.rolling.bite ? 'action' : 'bonusAction')) return `No ${beam || entity.rolling.bite ? 'Action' : 'Bonus Action'} left this turn.`;
  const cellsOfGround = (dungeon.hazardCells ?? []).filter(h => h.saveEffect?.id === entity.rolling!.effectId);
  const template = cellsOfGround[0];
  let end = { gx: entity.x, gy: entity.y };
  let rammed: Participant | undefined;
  for (const step of beam || strikes || entity.rolling.bite ? [] : straightLine(entity.x, entity.y, gx, gy, cells)) {
    if (dungeon.cells[step.gy]?.[step.gx] !== 1) break;
    rammed = occupant(cid, fight, step);
    if (rammed) break;
    end = step;
  }
  if (beam || strikes || entity.rolling.bite) end = { gx, gy }; // a beam shines down where it is sent; a spectral weapon flies there — over whatever is between
  entity.x = end.gx; entity.y = end.gy;
  let landed: HazardCell[] = [];
  if (template) {
    const { gx: _x, gy: _y, ...rest } = template;
    landed = groundAround(end, entity.rolling.reachFt, rest);
    dungeon.hazardCells = [...(dungeon.hazardCells ?? []).filter(h => h.saveEffect?.id !== entity.rolling!.effectId), ...landed];
  }
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  if (beam) await saveAllUnder(cid, fight, landed);
  if (strikes) { const spell = findSpell(entity.name); if (spell) await strikeFrom(cid, casterId, spell, entity); }
  if (rammed && template?.saveEffect && template.spell) {
    const hazard: SaveEffect = { ...template.saveEffect, casterId: template.spell.casterId, spellName: template.spell.name };
    await hazardSave(cid, rammed, hazard);
  }
  return null;
}

/** `moverId` moved: an emanation centred on them (Spirit Guardians) moves too, and whoever it now covers saves (once a turn). */
export async function followCaster(cid: string, moverId: string): Promise<void> {
  const fight = fightOf(cid, moverId);
  const dungeon = fight && fightDungeon(cid, fight);
  const mover = fight?.findParticipant(moverId);
  const at = mover && positionsOf(cid, tokenKey(mover))[tokenKey(mover)];
  if (!fight || !dungeon || !mover || !at) return;
  for (const entity of dungeon.entities.filter(e => e.rolling?.follows === mover.id)) {
    const template = (dungeon.hazardCells ?? []).find(h => h.saveEffect?.id === entity.rolling!.effectId);
    entity.x = at.gx; entity.y = at.gy;
    if (!template) continue;
    const { gx: _x, gy: _y, ...rest } = template;
    const landed = groundAround(at, entity.rolling!.reachFt, rest);
    dungeon.hazardCells = [...(dungeon.hazardCells ?? []).filter(h => h.saveEffect?.id !== entity.rolling!.effectId), ...landed];
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
    await saveAllUnder(cid, fight, landed);
  }
}

/** The spell ended: its rolling hazard goes (its ground goes through clearHazardsOf). */
export function clearRollingHazardsOf(cid: string, casterId: string, spellName: string): void {
  for (const dungeon of dungeonsIn(cid)) {
    const kept = dungeon.entities.filter(e => !(e.rolling?.casterId === casterId && e.name === spellName));
    if (kept.length === dungeon.entities.length) continue;
    dungeon.entities = kept;
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}

/** A capped hazard (Guardian of Faith) dealt `amount`: once its total reaches the cap, it and its ground go. */
export function tallyHazardDamage(cid: string, effectId: string, amount: number): void {
  for (const dungeon of dungeonsIn(cid)) {
    const entity = dungeon.entities.find(e => e.rolling?.effectId === effectId);
    if (!entity?.rolling?.damageCap) continue;
    entity.rolling.dealt = (entity.rolling.dealt ?? 0) + amount;
    if (entity.rolling.dealt < entity.rolling.damageCap) continue;
    dungeon.entities = dungeon.entities.filter(e => e !== entity);
    dungeon.hazardCells = (dungeon.hazardCells ?? []).filter(h => h.saveEffect?.id !== effectId);
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
    void postChat(cid, { text: `${entity.name} fades — its work is done.`, senderName: 'Combat', timestamp: Date.now() }, [entity.rolling.casterId]);
  }
}

/** Cloudkill's drift: `driftFt` straight away from its caster (a step on each axis it's off by), kept on the map; whoever its
 * ground lands on saves (once a turn, as walking in). */
async function drift(cid: string, fight: Encounter, dungeon: Dungeon, entity: DungeonEntity, caster: Participant): Promise<void> {
  const from = positionsOf(cid, tokenKey(caster))[tokenKey(caster)];
  const r = entity.rolling!;
  if (!from) return;
  const sx = Math.sign(entity.x - from.gx), sy = Math.sign(entity.y - from.gy);
  const steps = Math.round(r.driftFt! / 5);
  const width = dungeon.cells[0]?.length ?? 0, height = dungeon.cells.length;
  const to = { gx: Math.min(width - 1, Math.max(0, entity.x + sx * steps)), gy: Math.min(height - 1, Math.max(0, entity.y + sy * steps)) };
  if ((sx === 0 && sy === 0) || (to.gx === entity.x && to.gy === entity.y)) return; // on top of her, or against the map's edge
  const template = (dungeon.hazardCells ?? []).find(h => h.saveEffect?.id === r.effectId);
  entity.x = to.gx; entity.y = to.gy;
  if (!template) return;
  const { gx: _x, gy: _y, ...rest } = template;
  const landed = groundAround(to, r.reachFt, rest);
  dungeon.hazardCells = [...(dungeon.hazardCells ?? []).filter(h => h.saveEffect?.id !== r.effectId), ...landed];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await saveAllUnder(cid, fight, landed);
}

/** A hound's bite (Mordenkainen's Faithful Hound), at the start of its caster's turn: one foe within 5 ft saves or takes it. */
class HoundBiteHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.isPlayer; }
  async apply(ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, ctx.participantId);
    const me = fight?.findParticipant(ctx.participantId);
    const dungeon = fight && fightDungeon(cid, fight);
    if (!fight || !me || !dungeon) return;
    for (const drifter of dungeon.entities.filter(e => e.rolling?.driftFt && e.rolling.casterId === me.id)) await drift(cid, fight, dungeon, drifter, me);
    for (const hound of dungeon.entities.filter(e => e.rolling?.bite && e.rolling.casterId === me.id)) {
      const foe = fight.hostilesOf(me).find(p => {
        const at = positionsOf(cid, tokenKey(p))[tokenKey(p)];
        return !p.isDead() && !!at && Math.max(Math.abs(at.gx - hound.x), Math.abs(at.gy - hound.y)) <= 1;
      });
      if (!foe) continue;
      const bite = hound.rolling!.bite!;
      await hazardSave(cid, foe, { id: `bite:${hound.id}`, ability: bite.ability, dc: bite.dc, dice: bite.dice, damageType: 'Force', oncePerTurn: false, casterId: me.id, spellName: hound.name });
    }
  }
}

engineSetups.push(engine => engine.register(new HoundBiteHook({ id: 'hound-bite', ownerId: 'system', source: 'Faithful Hound' })));

/** The caster's spellcasting modifier for `spell` (Conjure Celestial's Healing Light). */
async function castingMod(cid: string, casterId: string, spell: Spell): Promise<number> {
  const char = await getCharacter(cid, casterId);
  return char ? statMod(char.stats[spellcastingAbilityFor(char, spell.name)]) : 0;
}

