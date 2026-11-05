// Condition-driven turn restrictions (conditions/restrictions.ts) and effective speed, end to end:
// the Sleep bug — a creature given Incapacitated still moved and took its turn.
//   npx tsx src/combat/runtime/turnRestrictions.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { CharacterStats, Dungeon } from 'shared';
import { deleteCampaign } from '../../storage.ts';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon, getStateEngine } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { SpeedModifierHook } from '../stateEngine/hooks/SpeedModifierHook.ts';
import { restrictionsOf, effectiveSpeedFt } from '../conditions/restrictions.ts';
import { applyCondition, clearCondition, effectiveSpeedFor, enforceActionLocks } from './statusEffects.ts';
import { canMove } from './movement.ts';
import { runEnemyAI } from './ai.ts';

const SLUG = '__selfcheck-turn-restrictions__';
const stats: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

// ── Pure rules (2024 PHB conditions) ──
assert.deepStrictEqual(restrictionsOf(undefined), { noActions: false, noReactions: false, speedZero: false });
assert.deepStrictEqual(restrictionsOf([{ name: 'Incapacitated' }]), { noActions: true, noReactions: true, speedZero: false });
assert.deepStrictEqual(restrictionsOf([{ name: 'Stunned' }]), { noActions: true, noReactions: true, speedZero: false });
assert.deepStrictEqual(restrictionsOf([{ name: 'Paralyzed' }]), { noActions: true, noReactions: true, speedZero: true });
assert.deepStrictEqual(restrictionsOf([{ name: 'Restrained' }]), { noActions: false, noReactions: false, speedZero: true });
assert.deepStrictEqual(restrictionsOf([{ name: 'Poisoned' }]), { noActions: false, noReactions: false, speedZero: false });
assert.strictEqual(effectiveSpeedFt(30, [], []), 30);
assert.strictEqual(effectiveSpeedFt(30, [], [{ multiplier: 1, bonusFt: -10 }]), 20);          // Ray of Frost
assert.strictEqual(effectiveSpeedFt(30, [], [{ multiplier: 0.5, bonusFt: 10 }]), 20);          // (30+10)/2
assert.strictEqual(effectiveSpeedFt(30, [], [{ multiplier: 0, bonusFt: 0 }]), 0);              // Sleep's Speed 0
assert.strictEqual(effectiveSpeedFt(30, [{ name: 'Paralyzed' }], []), 0);
assert.strictEqual(effectiveSpeedFt(5, [], [{ multiplier: 1, bonusFt: -10 }]), 0);             // never negative

// ── Runtime, on a fixture arena: hero vs a zombie that wants to reach and hit it ──
function arena(): Dungeon {
  return { id: 'tr-arena', name: 'Arena', width: 12, height: 12, cells: Array.from({ length: 12 }, () => new Array(12).fill(1)), rooms: [], entities: [] };
}

function setup(zombieAt: { gx: number; gy: number }) {
  const dungeon = arena();
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const player = new Participant({ id: 'hero', name: 'Hero', initiative: 5, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 1000, maxHp: 1000 });
  players.addParticipant(player); enc.addToTurnOrder(player);
  const creature = Creature.from({
    id: 'zombie', name: 'Zombie', cr: 1, hp: 50, ac: 8, speed: 30, stats,
    attacks: [{ name: 'Slam', bonus: 40, damage: '1d4+3' }],
  });
  const zombie = new Participant({ id: 'zombie', name: 'Zombie', initiative: 20, isPlayer: false, teamId: 'foes', creature });
  foes.addParticipant(zombie); enc.addToTurnOrder(zombie);
  registerFight(SLUG, enc);
  dungeon.positions = { Hero: { gx: 2, gy: 2 }, zombie: zombieAt };
  const teardown = () => { unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id); };
  return { enc, dungeon, player, zombie, creature, teardown };
}

/** A fresh turn for the zombie, the way runTurnStart gives it: refill, then conditions take back what they forbid. */
async function startTurn(zombie: Participant): Promise<void> {
  zombie.refillResources();
  await enforceActionLocks(SLUG, zombie.id);
}

const sleepSpeed = () => new SpeedModifierHook({ ownerId: 'zombie', source: 'Sleep', kind: 'speedModifier', multiplier: 0 });

async function main(): Promise<void> {
  // Control: an unrestrained zombie walks up and attacks.
  {
    const { zombie, dungeon, player, teardown } = setup({ gx: 6, gy: 2 });
    await startTurn(zombie);
    assert.strictEqual(zombie.actionsRemaining, 1);
    await runEnemyAI(SLUG, zombie);
    assert.notDeepStrictEqual(dungeon.positions!.zombie, { gx: 6, gy: 2 }, 'control zombie should have moved');
    assert.strictEqual(zombie.actionsRemaining, 0, 'control zombie should have attacked (a roll of 1 can still miss)');
    void player;
    teardown();
  }

  // The Sleep case: Incapacitated + Speed 0 — no move, no attack, turn passes.
  {
    const { zombie, dungeon, player, teardown } = setup({ gx: 3, gy: 2 });
    getStateEngine(SLUG).register(sleepSpeed());
    await applyCondition(SLUG, 'zombie', 'Incapacitated', undefined);
    assert.strictEqual(zombie.actionsRemaining, 0, 'applying the condition mid-round takes the budget');
    assert.strictEqual(zombie.reactionsRemaining, 0);
    await startTurn(zombie);
    assert.strictEqual(zombie.actionsRemaining, 0, 'a refill must not hand it back');
    assert.strictEqual(zombie.bonusActionsRemaining, 0);
    assert.strictEqual(await canMove(SLUG, 'zombie'), false, 'Speed 0 blocks drags');
    await runEnemyAI(SLUG, zombie);
    assert.strictEqual(player.currentHp, 1000, 'Incapacitated zombie must not attack');
    assert.deepStrictEqual(dungeon.positions!.zombie, { gx: 3, gy: 2 });
    teardown();
    getStateEngine(SLUG).unregisterBySource('zombie', 'Sleep');
  }

  // Incapacitated alone (RAW: speed untouched): it may close distance but never attacks.
  {
    const { zombie, dungeon, player, teardown } = setup({ gx: 6, gy: 2 });
    await applyCondition(SLUG, 'zombie', 'Incapacitated', undefined);
    await startTurn(zombie);
    assert.strictEqual(await canMove(SLUG, 'zombie'), true);
    await runEnemyAI(SLUG, zombie);
    assert.strictEqual(player.currentHp, 1000);
    teardown();
    void dungeon;
  }

  // Clearing the condition gives the next turn back.
  {
    const { zombie, teardown } = setup({ gx: 3, gy: 2 });
    await applyCondition(SLUG, 'zombie', 'Incapacitated', undefined);
    await clearCondition(SLUG, 'zombie', 'Incapacitated');
    await startTurn(zombie);
    assert.strictEqual(zombie.actionsRemaining, 1);
    assert.strictEqual(zombie.reactionsRemaining, 1);
    teardown();
  }

  // Effective speed through the engine: a Ray of Frost style -10 hook; conditions override it.
  {
    const { teardown } = setup({ gx: 3, gy: 2 });
    const engine = getStateEngine(SLUG);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'zombie', 30), 30);
    engine.register(new SpeedModifierHook({ ownerId: 'zombie', source: 'Ray of Frost', kind: 'speedModifier', bonusFt: -10 }));
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'zombie', 30), 20);
    await applyCondition(SLUG, 'zombie', 'Restrained', undefined);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'zombie', 30), 0);
    engine.unregisterBySource('zombie', 'Ray of Frost');
    teardown();
  }
}

main()
  .then(() => console.log('turnRestrictions.selfcheck: all assertions passed'))
  .finally(() => deleteCampaign(SLUG))
  .then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
