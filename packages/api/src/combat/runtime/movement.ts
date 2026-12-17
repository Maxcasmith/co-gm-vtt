import { sacredDamageType, sacredWeaponLine } from '@/combat/stateEngine/hooks/SacredWeaponHook.ts';
import { syncMoverZones } from '@/combat/runtime/zones.ts';
import type { AbilityKey, AttackResult, Character, ActiveCondition, CreatureSize, DamageContext, ExtraDamage, RollModifier } from 'shared';
import { attackRollStages } from './rollPipeline.ts';
import { COVER_BONUS, SIZE_CELLS, isMagicWeapon, weaponPlus, critThreshold, attackDamageType, covers, footprint, gap3dFt, gapFt, statMod, calcAC, effectiveWeaponProfs, findPath, hasLineOfSight, isWeapon, isMonkWeapon, closedDoorCells, unarmedStrikeFor, monkMartialArtsActive, monkLevel, martialArtsDie, isPactWeapon, weaponDamageType, empoweredStrikeType, featurePick } from 'shared';
import { SILVERED_WEAPONS } from '../stateEngine/hooks/WerewolfHooks.ts';
import { getCharacter, listCharacters, getHouseRules, saveDungeon } from '../../storage.ts';
import { broadcastDungeon } from '../../dungeon/index.ts';
import { Participant, type Encounter } from '../../domain/encounter.ts';
import { io, campaignRoom, fightOf, toFightOf, positionsOf, dungeonOf, toDungeonOf, getStateEngine, playerCharIds } from '../../state.ts';
import { rollD20, dis, keptDie, withModifiers, reconcile, sumModifiers, rollDice, fmtMod, resolveHit, rollCritDamage, exhaustionLine } from '../dice.ts';
import { conditionModeSources, elusive, recklessModeSources, targetModeSources } from '../conditions/rollModeFor.ts';
import { hitDamage, rollExtra } from '../stateEngine/damageLines.ts';
import { offerReaction } from '../stateEngine/reactionPrompt.ts';
import { sizeOf, tokenKey } from '../ai/planEvaluator.ts';
import { offerLuckDisadvantage, runEnemyAI } from './ai.ts';
import { applyDamageToCreature, applyDamageToPlayer, bladeWardPenalty } from './damage.ts';
import { attackRollMods } from '../stateEngine/hooks/RollModifierHook.ts';
import { advanceTurn } from './lifecycle.ts';
import { delay, emitResources } from './shared.ts';
import { triggerHazards, isLineObscured } from './hazards.ts';
import { spikesAlong } from '@/combat/runtime/spikes.ts';
import { followCaster } from '@/combat/runtime/rollingHazard.ts';
import { carryShell, circleBarsStep, leaveHut } from '@/combat/runtime/magicCircle.ts';
import { coverFrom } from './cover.ts';
import { hookAttackModeSources } from '../stateEngine/attackModeSources.ts';
import { conditionsHolder, effectiveSpeedFor } from './statusEffects.ts';
import { critsFromClose, restrictionsOf } from '../conditions/restrictions.ts';
import { checkTrapAt } from './traps.ts';
import { tetherBlocks } from './tether.ts';
import { fearBlocks } from './fear.ts';
import { canSeeSubject } from './invisibility.ts';
import { postChat } from '../../partyGroups.ts';
import { offerFallReactions } from './fallReaction.ts';
import { auraCover } from '@/combat/runtime/auras.ts';
import { creditHit } from '@/weaponLegend.ts';

// Dead tokens stay on the map (faded) but don't hold their cell — anyone can walk through or stop
// on a corpse, so a body in a doorway can't wall off a corridor.
/** The live participant a token key belongs to (a hero's is their name, everyone else's their id). */
function byKey(fight: Encounter | undefined, key: string): Participant | undefined {
  return fight?.turnOrder.find(p => tokenKey(p) === key) ?? fight?.findParticipant(key);
}

/** Every cell someone else's body fills, whole squares for the big ones — the dead and `excludeKey` left out. */
export function takenCells(fight: Encounter | undefined, positions: Record<string, { gx: number; gy: number }>, excludeKey: string): Set<string> {
  const taken = new Set<string>();
  for (const [k, p] of Object.entries(positions)) {
    const who = byKey(fight, k);
    if (k === excludeKey || who?.isDead()) continue;
    for (const c of footprint(p, who ? sizeOf(who) : 'Medium')) taken.add(`${c.gx},${c.gy}`);
  }
  return taken;
}

/** Whether a body of `size` standing at (gx, gy) would overlap anyone else's. */
function isOccupied(fight: Encounter | undefined, positions: Record<string, { gx: number; gy: number }>, gx: number, gy: number, excludeKey: string, size: CreatureSize = 'Medium'): boolean {
  const taken = takenCells(fight, positions, excludeKey);
  return footprint({ gx, gy }, size).some(c => taken.has(`${c.gx},${c.gy}`));
}

/**
 * Walks `actor` up to `maxFt` toward (or, mirrored away from, for 'retreat') `targetPos`, one
 * cell at a time — wall-aware pathing when a dungeon grid is loaded, greedy step-toward otherwise.
 * 'approach' stops early once within `stopAtRangeFt`. Shared by runEnemyAI and the player tactics
 * engine (combat/tactics/), so keyed by `tokenKey(actor)` rather than `actor.id` — creatures and
 * players use different position keys (see tokenKey's own doc). Returns wherever the walk
 * actually ended, which may be short of `maxFt`/`targetPos` (blocked path, a trap sprung
 * Restrained mid-walk, or combat ending mid-stride).
 */
export async function walkParticipant(
  cid: string, actor: Participant, fromPos: { gx: number; gy: number }, intent: 'approach' | 'retreat',
  targetPos: { gx: number; gy: number }, maxFt: number, stopAtRangeFt: number, conditions: ActiveCondition[] | undefined,
  /** `forced`: the walk is compelled (Command's Flee), not willing — a tether (Compelled Duel) doesn't hold it.
   * `onStep`: called once per cell walked (a GM's hand-run creature counts its feet off it, coGm/creatureTurn.ts). */
  opts: { forced?: boolean; onStep?: () => void } = {},
): Promise<{ gx: number; gy: number }> {
  let { gx, gy } = fromPos;
  const maxSteps = Math.floor(maxFt / 5);
  if (maxSteps <= 0) return { gx, gy };
  const key = tokenKey(actor);

  const destination = intent === 'retreat'
    ? { gx: gx + Math.sign(gx - targetPos.gx) * maxSteps, gy: gy + Math.sign(gy - targetPos.gy) * maxSteps }
    : targetPos;

  const dungeon = dungeonOf(cid, key);
  const cells = dungeon?.cells;
  // Closed-but-unlocked doors don't block the route — the walker opens them as it reaches them
  // (below), so shutting a door on your turn can't strand a pursuer. Locked doors still wall off.
  const openableDoors = dungeon?.entities.filter(e => e.type === 'door' && e.doorState === 'closed') ?? [];
  const inDoor = (d: typeof openableDoors[number], x: number, y: number) =>
    x >= d.x && x < d.x + (d.width ?? 1) && y >= d.y && y < d.y + (d.height ?? 1);
  const doorBlocked = dungeon ? closedDoorCells({ ...dungeon, entities: dungeon.entities.filter(e => e.doorState !== 'closed') }, { forMovement: true }) : undefined;
  const fight = fightOf(cid, actor.id);
  const startPositions = positionsOf(cid, key);
  const occupied = takenCells(fight, startPositions, key);
  // A big walker's whole square moves (it can't pass a gap narrower than itself), and an approach ends at the first spot in
  // range of its quarry's whole body — its square seldom fits onto the quarry's own cell.
  const size = sizeOf(actor);
  const quarry = intent === 'approach' ? Object.entries(startPositions).find(([k, p]) => k !== key && covers(p, byKey(fight, k) ? sizeOf(byKey(fight, k)!) : 'Medium', targetPos)) : undefined;
  const quarrySize: CreatureSize = quarry && byKey(fight, quarry[0]) ? sizeOf(byKey(fight, quarry[0])!) : 'Medium';
  const quarryAt = quarry?.[1] ?? targetPos;
  const inRange = (x: number, y: number) => gapFt({ gx: x, gy: y }, size, quarryAt, quarrySize) <= stopAtRangeFt;
  const route = { size: SIZE_CELLS[size], ...(intent === 'approach' && stopAtRangeFt > 0 ? { goal: inRange } : {}) };
  // If every detour is also blocked by other combatants, fall back to the wall-only route so
  // the actor still makes partial progress and stops at the first occupied cell (below), rather
  // than not moving at all — same graceful degradation as the pre-occupancy-aware behavior. A
  // locked door blocks either route the same as a wall.
  const path = cells
    ? (findPath(cells, gx, gy, destination.gx, destination.gy, occupied, doorBlocked, route) ??
      findPath(cells, gx, gy, destination.gx, destination.gy, undefined, doorBlocked, route))
    : null;

  for (let step = 0; step < maxSteps; step++) {
    if (intent === 'approach') {
      if (inRange(gx, gy)) break;
    }

    const pos = positionsOf(cid, key);
    let next: { gx: number; gy: number } | undefined;
    if (cells) {
      next = path?.[step];
      if (!next || isOccupied(fight, pos, next.gx, next.gy, key, size)) break;
      if (!opts.forced && (tetherBlocks(cid, actor.id, next) || fearBlocks(cid, actor.id, next) || circleBarsStep(cid, actor.id, { gx, gy }, next))) break;
      const door = openableDoors.find(d => d.doorState === 'closed' && inDoor(d, next!.gx, next!.gy));
      if (door && dungeon) {
        door.doorState = 'open';
        console.log(`[ai] ${actor.name} opens a door`);
        await saveDungeon(cid, dungeon);
        broadcastDungeon(cid, dungeon);
      }
    } else {
      const dx = Math.sign(destination.gx - gx);
      const dy = Math.sign(destination.gy - gy);
      const candidates = [
        { gx: gx + dx, gy: gy + dy },
        { gx: gx + dx, gy },
        { gx,          gy: gy + dy },
      ].filter(c => c.gx >= 0 && c.gy >= 0 && !isOccupied(fight, pos, c.gx, c.gy, key, size));
      next = candidates[0];
      if (!next) break;
    }

    const prev = { gx, gy };
    gx = next.gx;
    gy = next.gy;

    await delay(220);
    if (!fightOf(cid, actor.id)) break;

    const updatedPos = positionsOf(cid, key);
    updatedPos[key] = { gx, gy };
    opts.onStep?.();
    toDungeonOf(cid, key).emit('token:moved', { tokenId: key, gx, gy });
    await checkTrapAt(cid, gx, gy, key, actor.name, actor.isPlayer);
    if (!fightOf(cid, actor.id) || actor.isDown()) break;
    // Step by step, so walking past a reactor provokes (a player gets the reaction prompt) and
    // onMove hooks (Booming Blade) fire — same checks a player's own token:move runs.
    await checkMovementTriggers(cid, actor.id, prev.gx, prev.gy, gx, gy);
    if (!fightOf(cid, actor.id) || actor.isDown()) break;
    // maxSteps was fixed before this loop started off the pre-move speed — a trap sprung
    // mid-walk (Snare) needs its own check here, or a restrained actor just keeps stepping
    // for the rest of its already-decided move.
    if (restrictionsOf(conditions).speedZero) break;
  }

  return { gx, gy };
}

/**
 * Server-side movement authority — previously absent entirely (see the ponytail note on
 * Participant's action-economy fields: the client owns movementRemaining, nothing server-side
 * enforced it). Restrained's "speed 0" is the first thing that actually needs blocking. Resolves
 * tokenId either as a live participant id (enemies/allies) or, for players, the character name
 * token-position convention uses (see checkTrapAt for the same dual-path lookup).
 */
export async function canMove(cid: string, tokenId: string): Promise<boolean> {
  // A dead player's token stays where they fell (allies need to reach it for Revivify), and a player at 0 HP
  // lies there until someone heals them — in a fight or out of one.
  const playerId = playerCharIds.get(cid)?.get(tokenId);
  const player = playerId ? await getCharacter(cid, playerId) : undefined;
  if (player && (player.deathState || (player.currentHp ?? 1) <= 0)) return false;
  // Players' tokens are keyed by name, everyone else by id — resolve to whoever holds the conditions and hooks.
  // A player's token is their name; their hooks are on their id (Steady Aim's or Command's Speed 0 on a player).
  let ownerId = fightOf(cid, tokenId)?.findParticipant(tokenId)?.id ?? tokenId;
  if (!(await conditionsHolder(cid, tokenId))) {
    const char = (await listCharacters(cid)).find(c => c.name === tokenId);
    if (!char) return true;
    ownerId = char.id;
  }
  // Restrained, Grappled, Paralyzed, Unconscious... or a Speed-0 hook (Sleep, Command's Halt). The base is arbitrary: only zero matters.
  return (await effectiveSpeedFor(cid, ownerId, 30)) > 0;
}

// ── Movement triggers & Opportunity Attacks ─────────────────────────────────

const DEFAULT_REACH_FT = 5;

/** Chebyshev distance in feet between two grid cells — same convention as every other range check in this codebase. */
function cellDistFt(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by)) * 5;
}

/**
 * The movement counterpart to advanceTurn's beforeTurn/afterTurn firing — called once from
 * token:move (and per step of an AI walk) whenever a tracked participant's token actually lands somewhere new. Drives two
 * independent things: spell-registered `onMove` hooks (Booming Blade) via the normal
 * StateEngine.trigger(), and the innate Opportunity Attack check, which isn't hook-registered at
 * all since every creature with a reaction has it, not just ones a spell touched.
 */
export async function checkMovementTriggers(
  cid: string, moverId: string, fromGx: number, fromGy: number, toGx: number, toGy: number,
  /** The cells walked, start excluded (a player's drag); one step to the destination when omitted (an AI walk). */
  route?: { gx: number; gy: number }[],
): Promise<void> {
  const mover = fightOf(cid, moverId)?.findParticipant(moverId);
  if (!mover) return;
  const distanceFt = cellDistFt(fromGx, fromGy, toGx, toGy);
  if (distanceFt === 0) return;
  if (fightOf(cid, moverId)?.currentActor?.id === mover.id) mover.movedThisTurn = true;

  await getStateEngine(cid).trigger('onMove', {
    participantId: moverId, participantName: mover.name, fromGx, fromGy, toGx, toGy, distanceFt,
  });
  // Damaging ground (Create Bonfire): the first time you move into it on a turn you save or burn.
  await triggerHazards(cid, mover, { gx: toGx, gy: toGy }, 'enter');
  await spikesAlong(cid, mover, route ?? [{ gx: toGx, gy: toGy }]); // Spike Growth: every 5 ft on the spikes
  await followCaster(cid, moverId); // Spirit Guardians moves with its caster
  await leaveHut(cid, moverId); // a Tiny Hut ends when its caster steps out
  await carryShell(cid, moverId); // Antilife Shell moves with its caster
  await syncMoverZones(cid, moverId); // Silence: in or out of a zone

  if (fightOf(cid, moverId)) await checkOpportunityAttacks(cid, mover, fromGx, fromGy, toGx, toGy);
}


/**
 * 2024 PHB: "You can make an Opportunity Attack when a creature that you can see leaves your
 * reach. To make the Opportunity Attack, you use your Reaction to make one melee attack against
 * the provoking creature." Checked against every hostile participant for the mover's team,
 * reach being that participant's equipped/first melee weapon's range (5ft default, 10ft for a
 * reach weapon). A player reactor is offered the choice (same reaction-prompt flow as Shield);
 * an NPC reactor auto-resolves, matching how enemy actions already auto-resolve with no
 * human decision layer behind them.
 *
 * Skipped when the reactor is down (0 HP) or can't see the mover's starting cell (hasLineOfSight, which
 * Total-cover props and shut doors block). Also skipped for a mover who Disengaged this turn (Participant.disengaging) and for a reactor with
 * no reaction available, a reactionLock (Shocking Grasp), or a condition that strips
 * reactions (conditions/restrictions.ts).
 *
 * AI walks (walkParticipant) call this once per step, so they provoke along their whole path.
 * ponytail: a player's own drag only checks the two endpoints, not the path between them — a mover who steps into
 * and back out of the same reach zone within one drag won't provoke, and one who passes through
 * a second reach zone mid-move without ending outside it won't either. Real path-stepping would
 * need the client to send intermediate cells (it only ever sends the final destination); upgrade
 * if "walk past two attackers in one drag" turns out to matter more than "walk straight away
 * from one." Doesn't check obscurement (Fog Cloud); a Blinded reactor or an Invisible mover it can't see provokes nothing.
 */
async function checkOpportunityAttacks(
  cid: string, mover: Participant, fromGx: number, fromGy: number, toGx: number, toGy: number,
  fromElevFt = mover.elevationFt, toElevFt = mover.elevationFt,
): Promise<void> {
  if (mover.disengaging || mover.isDead()) return;
  // Remarkable Athlete's move after a Critical Hit: a step that fits in what's left of it doesn't provoke.
  const steppedFt = Math.max(Math.abs(toGx - fromGx), Math.abs(toGy - fromGy)) * 5;
  if (mover.freeMoveFt > 0 && steppedFt <= mover.freeMoveFt && fromElevFt === toElevFt) { mover.freeMoveFt -= steppedFt; return; }
  if (getStateEngine(cid).hasHookOwnedBy(mover.id, 'provokeImmunity')) return; // Zephyr Strike: "your movement doesn't provoke"
  if ((await getHouseRules(cid)).noAttacksOfOpportunity) return;
  const encounter = fightOf(cid, mover.id);
  if (!encounter) return;
  // Anyone on another team — with several creature factions in one fight, they swing at each other too.
  const reactors = encounter.hostilesOf(mover);
  const positions = positionsOf(cid, mover.id);
  // "A creature that you can see": a shut door or a Total-cover prop between a long-reach reactor and the mover hides it.
  const dungeon = dungeonOf(cid, tokenKey(mover));
  const sightBlocked = dungeon ? closedDoorCells(dungeon) : undefined;

  for (const reactor of reactors) {
    // isDown, not isDead: a player at 0 HP is unconscious (can't react) well before three failed death saves.
    if (reactor.isDown() || !reactor.hasResource('reaction')) continue;
    const engine = getStateEngine(cid);
    if (engine.hasHookOwnedBy(reactor.id, 'reactionLock') || engine.hasHookOwnedBy(reactor.id, 'opportunityAttackLock')) continue;
    const holder = await conditionsHolder(cid, reactor.id);
    if (restrictionsOf(holder?.conditions).noReactions) continue;

    const reactorPos = positions[reactor.id] ?? positions[reactor.name];
    if (!reactorPos) continue;

    const reach = await reactorReachFt(cid, reactor);
    // Reach runs nearest cell to nearest cell: a Large mover is still in reach while any of its space is. Height counts
    // (shared gap3dFt): a flyer rising out of reach provokes like one walking out of it.
    const wasInReach = gap3dFt(reactorPos, sizeOf(reactor), reactor.elevationFt, { gx: fromGx, gy: fromGy }, sizeOf(mover), fromElevFt) <= reach;
    const stillInReach = gap3dFt(reactorPos, sizeOf(reactor), reactor.elevationFt, { gx: toGx, gy: toGy }, sizeOf(mover), toElevFt) <= reach;
    if (!wasInReach || stillInReach) continue;
    if (dungeon && !hasLineOfSight(dungeon.cells, reactorPos.gx, reactorPos.gy, fromGx, fromGy, sightBlocked)) continue;
    if (!canSeeSubject(cid, reactor.id, mover.id)) continue; // "a creature that you can see": an Invisible mover, or a Blinded reactor

    if (reactor.isPlayer) {
      const picked = await offerReaction(cid, reactor.id, [{
        spellName: 'Attack of Opportunity', attackerName: reactor.name, sourceName: mover.name, kind: 'opportunity',
      }]);
      if (!picked || !fightOf(cid, reactor.id) || !reactor.hasResource('reaction')) continue;
    }

    reactor.trySpend('reaction');
    emitResources(cid, reactor);
    await resolveOpportunityAttack(cid, reactor, mover);
  }
}

/** Players: their equipped weapon's reach if it's a reach weapon (10ft), else the unarmed-strike default. Creatures: EnemyStatBlock.attacks carries no range/type data at all, so every creature is treated as 5ft reach regardless of what its attacks actually are — a real simplification, upgrade if a ranged-only creature ever needs to NOT get one. */
async function reactorReachFt(cid: string, reactor: Participant): Promise<number> {
  if (!reactor.isPlayer) return DEFAULT_REACH_FT;
  const char = await getCharacter(cid, reactor.id);
  const mainHandId = char?.equipment?.mainHand;
  const item = mainHandId ? char?.inventory?.find(i => i.id === mainHandId) : undefined;
  return item && isWeapon(item) && item.range === 10 ? 10 : DEFAULT_REACH_FT;
}

/**
 * The actual weapon swing an Opportunity Attack resolves into — one melee attack, no ammo spend,
 * no Savage Attacker reroll, no bundled smite (none of those apply to a reflexive reaction swing).
 * Broadcasts the same `combat:attack:result` shape a normal weapon attack does, so it renders
 * identically (hit flash, floating damage) with no client changes needed.
 */
/** One melee attack by `reactor` at `target` with the weapon in hand (or its first attack) — an Opportunity Attack, or Retaliation's swing. The caller spends the Reaction. */
export async function resolveOpportunityAttack(cid: string, reactor: Participant, target: Participant, /** What the chat calls the swing (a feral werewolf's claw). */ what = 'an Opportunity Attack'): Promise<void> {
  const engine = getStateEngine(cid);
  const encounter = fightOf(cid, reactor.id);
  if (!encounter) return;

  let weaponName = 'Unarmed Strike';
  let damageFormula = '1';
  let damageType: string | undefined = 'Bludgeoning';
  let moreDamage: ExtraDamage[] | undefined; // a creature attack's other damage types
  let toHitLines: RollModifier[] = [];
  let statBonus = 0;
  // A magic weapon's +N (2024 PHB): to the attack roll and to its damage.
  let magicBonus = 0;
  let weaponFlags: { nonmagical: boolean; silvered: boolean } = { nonmagical: true, silvered: false };
  let weaponId: string | undefined; // the player reactor's weapon — a kill with it feeds its legend
  let statName = 'Strength';
  let attackAbility: AbilityKey | undefined; // a player reactor's Str/Dex/Cha — untrained armor penalises only Str/Dex
  let reactorChar: Character | undefined;

  if (reactor.isPlayer) {
    const char = await getCharacter(cid, reactor.id);
    if (!char) return;
    reactorChar = char;
    const mainHandId = char.equipment?.mainHand;
    const item = mainHandId ? char.inventory?.find(i => i.id === mainHandId) : undefined;
    const weapon = item && isWeapon(item) ? item : undefined;
    const effectiveWeapon = weapon ?? unarmedStrikeFor(char);
    const strMod = statMod(char.stats.str);
    const dexMod = statMod(char.stats.dex);
    const isMeleeReach = !weapon || weapon.range <= 10;
    const monkActive = monkMartialArtsActive(char);
    const useDex = isMeleeReach && (effectiveWeapon.isFinesse || (monkActive && isMonkWeapon(effectiveWeapon))) && dexMod > strMod;
    // Pact of the Blade — same proficiency and Charisma swap as resolvePlayerAttack.
    const pact = isPactWeapon(char, effectiveWeapon);
    const usePactCha = pact && statMod(char.stats.cha) > (useDex ? dexMod : strMod);
    statBonus = usePactCha ? statMod(char.stats.cha) : useDex ? dexMod : strMod;
    attackAbility = usePactCha ? 'cha' : useDex ? 'dex' : 'str';
    statName = usePactCha ? 'Charisma (Pact of the Blade)' : useDex ? 'Dexterity' : 'Strength';
    const charProf = char.proficiencyBonus ?? 2;
    const classWeaponProfs = effectiveWeaponProfs(char);
    const isProficient = !weapon || pact || weapon.properties?.some(p => classWeaponProfs.includes(p as 'simple' | 'martial'));
    toHitLines = [
      { label: statName, value: statBonus },
      ...(isProficient ? [{ label: 'Proficiency', value: charProf }] : []),
      ...(weapon?.attackBonus ? [{ label: `${weapon.name} (Legend)`, value: weapon.attackBonus }] : []),
      ...(weapon?.spellBonus ? [{ label: weapon.spellBonus.source, value: weapon.spellBonus.bonus }] : []),
      ...sacredWeaponLine(getStateEngine(cid), char, weapon?.id),
      ...exhaustionLine(char),
    ];
    magicBonus = weapon ? weaponPlus(weapon) : 0;
    weaponFlags = { nonmagical: !weapon || !isMagicWeapon(weapon), silvered: !!weapon?.silvered };
    weaponId = weapon?.id;
    weaponName = effectiveWeapon.name;
    damageFormula = monkActive && isMonkWeapon(effectiveWeapon) ? martialArtsDie(monkLevel(char)) : effectiveWeapon.damage;
    damageType = weaponDamageType(char, effectiveWeapon);
    const foe = target.creature;
    const shrugs = (t: string) => !!foe && [...foe.damageResistances, ...foe.damageImmunities].some(r => r.toLowerCase() === t.toLowerCase());
    damageType = sacredDamageType(getStateEngine(cid), char, weapon?.id, damageType, shrugs) ?? empoweredStrikeType(char, effectiveWeapon.id, damageType, shrugs) ?? damageType;
  } else if (reactor.creature) {
    // Its first attack it still has — a broken part may have taken the others (combat/bodyParts.ts).
    const atk = reactor.creature.attacks.find(a => !reactor.creature!.hasLost(a.name));
    if (!atk) return;
    weaponName = atk.name;
    damageFormula = atk.damage;
    damageType = attackDamageType(atk);
    moreDamage = atk.extra;
    toHitLines = [{ label: 'Attack bonus', value: atk.bonus }];
    const silverSetback = getStateEngine(cid).hasHookOwnedBy(reactor.id, SILVERED_WEAPONS); // a boss setback's "silvered"
    weaponFlags = { nonmagical: !atk.magic && !silverSetback, silvered: !!atk.silvered || silverSetback };
    statName = 'Attack';
  } else {
    return;
  }

  let targetAc: number;
  let targetChar: Character | undefined;
  if (target.isPlayer) {
    targetChar = (await listCharacters(cid, { includeDead: true })).find(c => c.id === target.id || c.name === target.name);
    targetAc = targetChar ? calcAC(targetChar) : 10;
  } else {
    targetAc = target.creature?.ac ?? 10;
  }
  const cover = await auraCover(cid, target.id, coverFrom(cid, tokenKey(reactor), tokenKey(target))); // Nature's Sanctuary's Half Cover
  if (cover === 'total') return; // can't be struck through total cover
  targetAc += COVER_BONUS[cover];
  const targetKeyId = target.isPlayer ? (targetChar?.id ?? target.id) : target.id;

  const reactPos = positionsOf(cid, target.id)[tokenKey(reactor)];
  const tgtPos = positionsOf(cid, target.id)[tokenKey(target)];
  const reactorTargetDistanceFt = reactPos && tgtPos ? gap3dFt(reactPos, sizeOf(reactor), reactor.elevationFt, tgtPos, sizeOf(target), target.elevationFt) : undefined;

  // Lucky — offered pre-roll same as runEnemyAI's attack path; opportunity attacks are a
  // separate resolution function so they need their own offer, not shared plumbing.
  const luckDisadvantage = target.isPlayer && await offerLuckDisadvantage(cid, targetKeyId, target.name, reactor.name);
  if (encounter.ended) return;
  toHitLines.push(...attackRollMods(getStateEngine(cid), reactor.id), ...bladeWardPenalty(cid, targetKeyId, reactor.id));
  const attackBonus = sumModifiers(toHitLines);
  let breakdown = withModifiers(rollD20(elusive(targetChar, [
    ...conditionModeSources(reactorChar ?? reactor.creature ?? {}, 'attack', attackAbility),
    ...targetModeSources(targetChar ?? target.creature ?? {}, target, reactorTargetDistanceFt),
    luckDisadvantage && dis('Luck Point'),
    ...hookAttackModeSources(engine, reactor.id, targetKeyId, 'weapon'),
    ...recklessModeSources(reactor, attackAbility),
    !!(reactPos && tgtPos && isLineObscured(cid, tokenKey(reactor), reactPos.gx, reactPos.gy, tgtPos.gx, tgtPos.gy)) && dis('Obscured'),
    !!targetChar && featurePick(targetChar, 'Defensive Tactics', 'Escape the Horde') && dis('Escape the Horde'), // Hunter 7
  ]), reactorChar), toHitLines); // Rogue 18 Elusive drops every Advantage on it
  const roll = keptDie(breakdown);
  const atkCtx = await engine.trigger('afterAttackRoll', await engine.trigger('beforeAttackRoll', {
    attackerId: reactor.id, attackerName: reactor.name,
    targetId: targetKeyId, targetName: target.name, targetIsPlayer: target.isPlayer,
    attackKind: 'weapon',
    sourceName: weaponName, d20: roll, attackBonus, ac: targetAc,
    total: roll + attackBonus, hit: resolveHit(roll, attackBonus, targetAc),
  }));
  if (encounter.ended) return;
  await attackRollStages(cid, atkCtx); // the generic roll stages, after the attack's own
  atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
  const critOn = critThreshold(reactorChar); // Improved Critical rides an Opportunity Attack too
  atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac, critOn) && !atkCtx.negatedBy; // Mirror Image
  breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);
  // Paralyzed, Unconscious: a hit from within 5 ft is a Critical Hit.
  const isCrit = atkCtx.d20 >= critOn || (atkCtx.hit && critsFromClose((targetChar ?? target.creature)?.conditions, reactorTargetDistanceFt));
  const houseRules = await getHouseRules(cid);

  let damage: number | undefined;
  let damageRoll: number | undefined;
  let critRolls: number[] | undefined;
  let resistances: DamageContext['resistances'];
  let extraDamage: AttackResult['extraDamage'];
  let dealt: AttackResult['dealt'];
  let remainingHp: number | undefined;
  let targetDead = false;
  const damageStatBonus = reactor.isPlayer ? statBonus + magicBonus : undefined;
  if (atkCtx.hit && target.isPlayer && targetChar) void creditHit(cid, targetChar.id); // Armor Legend, as in resolveCreatureAttack
  if (atkCtx.hit) {
    if (isCrit) ({ total: damageRoll, critRolls } = rollCritDamage(damageFormula, !!houseRules.perkinsCrit));
    else damageRoll = rollDice(damageFormula);
    const extra = rollExtra(moreDamage, isCrit, !!houseRules.perkinsCrit);
    const dmgCtx = await engine.trigger('beforeDamage', {
      sourceId: reactor.id, targetId: targetKeyId, targetName: target.name,
      ...hitDamage(damageRoll + (damageStatBonus ?? 0), damageType, extra),
      damageType, sourceName: weaponName, weaponId, attackAbility, crit: isCrit ? (houseRules.perkinsCrit ? 'perkins' : 'rolled') : undefined,
      isMelee: true, // an Opportunity Attack is a melee weapon attack: Divine Favor's rider rides it
      ...weaponFlags,
    });
    damage = Math.max(0, dmgCtx.amount);
    resistances = dmgCtx.resistances;
    if (extra.length) { extraDamage = extra; dealt = dmgCtx.lines?.map(l => ({ ...l })); }
    if (target.isPlayer && targetChar) {
      await applyDamageToPlayer(cid, target, damage, { charId: targetChar.id, sourceId: reactor.id, isCrit, damageType });
      remainingHp = target.currentHp;
      targetDead = target.currentHp <= 0;
    } else {
      await applyDamageToCreature(cid, target.id, damage, { sourceId: reactor.id, isCrit, damageType, ...(weaponId ? { via: { weaponId } } : {}) });
      remainingHp = encounter.findCreature(target.id)?.currentHp;
      targetDead = encounter.findCreature(target.id)?.isDead() ?? false;
    }
    await engine.trigger('afterDamage', dmgCtx);
  }

  console.log(`[aoo] ${reactor.name} makes an Opportunity Attack on ${target.name}: ${roll}${fmtMod(attackBonus)}=${atkCtx.total} vs AC ${targetAc} — ${atkCtx.hit ? `HIT ${damage}` : 'MISS'}`);
  toFightOf(cid, reactor.id).emit('combat:attack:result', {
    // A creature's token is keyed by its id, so without attackerId the client can't find it to play the swing.
    attackerName: reactor.name, ...(reactor.isPlayer ? {} : { attackerId: reactor.id }), targetName: target.name, targetId: targetKeyId,
    weaponName, isMelee: true, d20: atkCtx.d20, breakdown, attackBonus: atkCtx.attackBonus, statName,
    ...(cover !== 'none' ? { cover } : {}), total: atkCtx.total, ac: targetAc, hit: atkCtx.hit, isCrit, damage, damageRoll, damageType: atkCtx.hit ? damageType : undefined, damageFormula: atkCtx.hit ? damageFormula : undefined,
    damageStatBonus, critRolls, extraDamage, dealt, resistances, remainingHp, targetDead,
  });
  const msg = { text: `${reactor.name} makes ${what} on ${target.name}${atkCtx.hit ? ` — hit for ${damage}!` : ' — misses.'}`, senderName: 'System', timestamp: Date.now(), breakdown };
  void postChat(cid, msg, [reactor.id]);
}

/**
 * Sets targetId's height off the ground. Dropping it 10ft or more (climbing/being lifted down
 * doesn't call this at all — only an actual fall does) rolls 1d6 Bludgeoning per 10ft fallen,
 * capped at 20d6 (RAW), no save, routed through the normal beforeDamage/afterDamage chain so any
 * hook gets a say — specifically DamageResistanceHook keyed to `spellName: 'Falling'`, which is
 * exactly the shape Feather Fall registers (same mechanism Shield already uses against Magic
 * Missile, reused rather than building a fall-specific negation path).
 */
/** `gently`: a controlled rise or descent that isn't flying (Levitate) — never a fall, no Opportunity Attack. */
export async function applyElevationChange(cid: string, targetId: string, elevationFt: number, opts: { gently?: boolean } = {}): Promise<void> {
  const participant = fightOf(cid, targetId)?.findParticipant(targetId);
  if (!participant) return;

  const clamped = Math.max(0, elevationFt);
  const was = participant.elevationFt;
  const fellFt = was - clamped;
  const holder = await conditionsHolder(cid, targetId);
  const flying = !!holder?.conditions?.some(c => c.name === 'Flying');
  // Flying up or down is moving: leaving an enemy's reach that way provokes (a fall doesn't — it isn't a move).
  const at = positionsOf(cid, tokenKey(participant))[tokenKey(participant)];
  if (flying && !opts.gently && at && clamped !== was) await checkOpportunityAttacks(cid, participant, at.gx, at.gy, at.gx, at.gy, was, clamped);
  participant.elevationFt = clamped;
  toFightOf(cid, targetId).emit('combat:elevation:update', { targetId, elevationFt: clamped });
  // Coming down onto the ground is entering what's there: a hazard's save, a trap (they passed over both while aloft).
  if (was > 0 && clamped === 0 && at) {
    await triggerHazards(cid, participant, at, 'enter');
    await checkTrapAt(cid, at.gx, at.gy, tokenKey(participant), participant.name, participant.isPlayer);
  }
  if (fellFt < 10) return;

  // Flying is a controlled descent, not a fall — no damage regardless of how far it drops; nor is floating down (Levitate).
  if (flying || opts.gently) return;

  // Feather Fall: a Reaction cast as the fall begins. Slow Fall takes its reduction off the roll (before Resistance, which
  // applies after every other modifier — 2024 PHB).
  const slowFall = await offerFallReactions(cid, participant, fellFt);
  const dice = Math.min(20, Math.floor(fellFt / 10));
  const engine = getStateEngine(cid);
  const dmgCtx = await engine.trigger('beforeDamage', {
    sourceId: targetId, targetId, targetName: participant.name,
    amount: Math.max(0, rollDice(`${dice}d6`) - slowFall), damageType: 'Bludgeoning', sourceName: 'Falling',
  });
  const damage = Math.max(0, dmgCtx.amount);
  if (damage > 0) {
    if (participant.isPlayer) await applyDamageToPlayer(cid, participant, damage, { sourceId: targetId, sourceName: 'Falling', damageType: 'Bludgeoning' });
    else await applyDamageToCreature(cid, targetId, damage, { damageType: 'Bludgeoning' });
  }
  await engine.trigger('afterDamage', dmgCtx);
  console.log(`[elevation] ${participant.name} falls ${fellFt}ft — ${damage} damage`);
}

