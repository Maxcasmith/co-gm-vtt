// A creature's turn through the shared loop (executionLoop.runTurn + creatureKit), end to end on a fixture arena:
// the Pale Count bug — a 60 ft AoE in actions[] made "Close and strike" stop 60 ft out, so it never moved or swung.
//   LLM_STUB=1 npx tsx src/combat/tactics/creatureKit.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { Character, CharacterStats, Dungeon, EnemyStatBlock } from 'shared';
import { Longsword } from 'shared';
import { deleteCampaign, getCharacter, writeCharacter } from '../../storage.ts';
import { getStateEngine, registerDungeon, registerFight, unregisterFight, unregisterDungeon } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { distanceFt } from '../ai/planEvaluator.ts';
import { runEnemyAI } from '../runtime/ai.ts';
import { pickByWits, runManoeuvres } from './executionLoop.ts';

const SLUG = '__selfcheck-creature-kit__';
const stats: CharacterStats = { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 };

const GRAVE_CHILL = { id: 'chill', kind: 'aoe' as const, name: 'Grave Chill', range: 60, radius: 10, damage: '2d6', damageType: 'Necrotic', saveAbility: 'con' as const, saveDC: 13 };

function arena(): Dungeon {
  return { id: 'ck-arena', name: 'Arena', width: 20, height: 20, cells: Array.from({ length: 20 }, () => new Array(20).fill(1)), rooms: [], entities: [] };
}

/** Every attack roll and every damage instance this campaign's engine sees, in order. */
function spy() {
  const rolls: string[] = [];
  const damage: { target: string; type: string | undefined }[] = [];
  const engine = getStateEngine(SLUG);
  const trigger = engine.trigger.bind(engine);
  const onRoll: ((ctx: { targetName?: string }) => void)[] = [];
  engine.trigger = (async (name: string, ctx: Record<string, unknown>) => {
    if (name === 'afterAttackRoll') { rolls.push(String(ctx.targetName)); onRoll.forEach(f => f(ctx)); }
    if (name === 'beforeDamage') damage.push({ target: String(ctx.targetName), type: ctx.damageType as string | undefined });
    return trigger(name as never, ctx as never);
  }) as typeof engine.trigger;
  return { rolls, damage, onRoll, restore: () => { engine.trigger = trigger; } };
}

function setup(block: Partial<EnemyStatBlock>, at: { gx: number; gy: number }) {
  const dungeon = arena();
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const hero = new Participant({ id: 'hero', name: 'Hero', initiative: 5, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 1000, maxHp: 1000 });
  players.addParticipant(hero); enc.addToTurnOrder(hero);
  const squire = new Participant({ id: 'squire', name: 'Squire', initiative: 4, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 1000, maxHp: 1000 });
  players.addParticipant(squire); enc.addToTurnOrder(squire);
  const creature = Creature.from({
    id: 'count', name: 'Count', cr: 3, hp: 58, ac: 15, speed: 30, stats,
    attacks: [{ name: 'Claw', bonus: 40, damage: '1d8+3', damageType: 'Slashing' }],
    ...block,
  });
  const count = new Participant({ id: 'count', name: 'Count', initiative: 20, isPlayer: false, teamId: 'foes', creature });
  foes.addParticipant(count); enc.addToTurnOrder(count);
  registerFight(SLUG, enc);
  dungeon.positions = { Hero: { gx: 2, gy: 2 }, Squire: { gx: 2, gy: 3 }, count: at };
  const teardown = () => { unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id); };
  return { enc, dungeon, hero, squire, count, creature, teardown };
}

async function main(): Promise<void> {
  // Infantry tactics + a 60 ft AoE it has no directive for: closes into melee and swings.
  {
    const { count, dungeon, teardown } = setup({ actions: [GRAVE_CHILL] }, { gx: 7, gy: 2 });
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.ok(distanceFt(dungeon.positions!.count!, dungeon.positions!.Hero!) <= 5, `should end in melee, at ${JSON.stringify(dungeon.positions!.count)}`);
    assert.strictEqual(count.actionsRemaining, 0, 'should have swung');
    teardown();
  }

  // Artillery keeps its ranged stand-off: its lone "Close to range" move still stops at spell range.
  {
    const { count, dungeon, teardown } = setup({ role: 'Artillery', actions: [{ ...GRAVE_CHILL, range: 30 }] }, { gx: 15, gy: 2 });
    count.refillResources();
    await runEnemyAI(SLUG, count);
    const d = distanceFt(dungeon.positions!.count!, dungeon.positions!.Hero!);
    assert.ok(d > 5, `artillery should not walk into melee, at ${d} ft`);
    teardown();
  }

  // Multiattack 2: one Attack action, two swings.
  {
    const { count, teardown } = setup({ multiattack: 2 }, { gx: 3, gy: 2 });
    const s = spy();
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.strictEqual(s.rolls.length, 2, `two swings, got ${s.rolls.join(',')}`);
    assert.strictEqual(count.actionsRemaining, 0);
    s.restore(); teardown();
  }

  // Multiattack 3: the first swing fells its target, the rest go to the next foe in reach.
  {
    const { count, hero, teardown } = setup({ multiattack: 3 }, { gx: 3, gy: 2 });
    const s = spy();
    s.onRoll.push(ctx => { if (ctx.targetName === 'Hero') hero.currentHp = 0; });
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.strictEqual(s.rolls.length, 3, `three swings, got ${s.rolls.join(',')}`);
    assert.strictEqual(s.rolls.filter(t => t === 'Hero').length, 1, `a felled hero is not swung at again: ${s.rolls.join(',')}`);
    s.restore(); teardown();
  }

  // A Boss with a Recharge 5-6 AoE: casts it, then can't again until the d6 gives it back.
  {
    const { count, creature, dungeon, teardown } = setup({ role: 'Boss', multiattack: 2, actions: [{ ...GRAVE_CHILL, recharge: 5 }] }, { gx: 8, gy: 2 });
    const s = spy();
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.ok(s.damage.some(d => d.type === 'Necrotic'), `turn 1 should open with Grave Chill: ${JSON.stringify(s.damage)}`);
    assert.ok(creature.spentActions.has('chill'), 'used recharge action is spent');
    assert.strictEqual(creature.usedMoves.size, 0, "a move made with no Hunter's Mark on it is never seen — Hunter's Echo can't Study it (the marked case: enemySkill.test.ts)");
    assert.ok(distanceFt(dungeon.positions!.count!, dungeon.positions!.Hero!) <= 5, 'after casting it still closes to melee for next turn');

    // Turn 2, the d6 rolls a 1: no Chill, it closes and multiattacks instead.
    s.damage.length = 0; s.rolls.length = 0;
    const random = Math.random;
    Math.random = () => 0;
    count.refillResources();
    await runEnemyAI(SLUG, count);
    Math.random = random;
    assert.ok(!s.damage.some(d => d.type === 'Necrotic'), `spent Chill must not fire: ${JSON.stringify(s.damage)}`);
    assert.strictEqual(s.rolls.length, 2, `it should multiattack instead, got ${s.rolls.length}`);

    // The recharge roll itself: under 5 stays spent, 5 or 6 comes back.
    creature.rechargeActions(() => 4);
    assert.ok(creature.spentActions.has('chill'));
    creature.rechargeActions(() => 5);
    assert.ok(!creature.spentActions.has('chill'));
    // Multiattack survives a save/load round trip; spent state is combat-only.
    assert.strictEqual(creature.toStatBlock().multiattack, 2);
    s.restore(); teardown();
  }

  // Phase 2 adds Artillery + Brute: it keeps its own way of moving and its old actions, gains the new one, and in melee
  // it fights — no disengaging away from a hero in its face.
  {
    const bolt = { id: 'bolt', kind: 'aoe' as const, name: 'Blood Bolt', range: 60, radius: 5, damage: '3d8', damageType: 'Necrotic', saveAbility: 'dex' as const, saveDC: 30 };
    const { count, creature, dungeon, teardown } = setup({ role: 'Boss', multiattack: 2, actions: [GRAVE_CHILL] }, { gx: 3, gy: 2 });
    const before = creature.tactics.length;
    creature.switchMoveset({ roles: ['Artillery', 'Brute'], actions: [bolt] }, 1);
    assert.deepStrictEqual(creature.actions.map(a => a.name), [GRAVE_CHILL.name, 'Blood Bolt'], 'old actions stay, new ones join');
    assert.ok(creature.tactics.length > before, 'its own tactics stay, the roles add theirs');
    const s = spy();
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.ok(!count.disengaging, 'in melee it does not disengage');
    assert.ok(distanceFt(dungeon.positions!.count!, dungeon.positions!.Hero!) <= 5, 'it stays in the hero\'s face');
    assert.ok(s.damage.length || s.rolls.length, `it does something with its turn: ${JSON.stringify(s)}`);
    s.restore(); teardown();
  }

  // A Large creature at (3,0) fills 3-4 x 0-1: its corner touches the hero at (2,2), so it swings from where it stands —
  // its anchor alone is 10 ft off, which read as out of reach before size counted.
  {
    const { count, dungeon, teardown } = setup({ size: 'Large', speed: 0 }, { gx: 3, gy: 0 });
    const s = spy();
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.deepStrictEqual(dungeon.positions!.count, { gx: 3, gy: 0 }, 'it never moved');
    assert.ok(s.rolls.includes('Hero'), `a Large creature reaches from its whole space: ${s.rolls.join(',')}`);
    s.restore(); teardown();
  }

  // A plain Artillery caster with a hero in its face casts its save spell point-blank — Disengage is the last resort.
  {
    const bolt = { id: 'bolt', kind: 'aoe' as const, name: 'Blood Bolt', range: 60, radius: 5, damage: '3d8', damageType: 'Necrotic', saveAbility: 'dex' as const, saveDC: 30 };
    const { count, teardown } = setup({ role: 'Artillery', actions: [bolt] }, { gx: 3, gy: 2 });
    const s = spy();
    count.refillResources();
    await runEnemyAI(SLUG, count);
    assert.ok(s.damage.some(d => d.type === 'Necrotic'), `in melee it casts: ${JSON.stringify(s.damage)}`);
    assert.ok(!count.disengaging, 'and does not spend its action disengaging');
    s.restore(); teardown();
  }

  // An AI-controlled Fighter 2 swings, Action Surges once its action is spent, and swings again.
  {
    const { enc, dungeon, hero, count, teardown } = setup({ ac: 1, hp: 500 }, { gx: 3, gy: 2 });
    const char = {
      id: 'hero', campaignId: SLUG, name: 'Hero', species: 'Human', background: 'Soldier', class: 'Fighter', level: 2,
      classes: [{ class: 'Fighter', level: 2 }], stats, proficiencyBonus: 2, currentHp: 20, maxHp: 20,
      inventory: [new Longsword({ id: 'sword' })], equipment: { mainHand: 'sword' },
      tactics: [{ id: 'm', name: 'Strike', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
        { id: 's', type: 'directive', kind: 'useFeature', featureKey: 'actionSurge' },
      ] } }],
    } as unknown as Character;
    await writeCharacter(SLUG, 'hero', char);
    enc.startNextRound().addTurn(hero);
    hero.refillResources();
    const s = spy();
    await runManoeuvres(SLUG, hero, char, { cid: SLUG, actor: hero, positions: dungeon.positions!, allParticipants: enc.turnOrder, round: 1 });
    assert.strictEqual(s.rolls.filter(t => t === count.name).length, 2, `two swings: ${JSON.stringify(s.rolls)}`);
    assert.strictEqual((await getCharacter(SLUG, 'hero'))?.resourceUses?.['actionSurge'], 0, 'Action Surge spent');
    assert.strictEqual(hero.actionsRemaining, 0);
    s.restore(); teardown();
  }

  // Intelligence narrows the pool: 18+ only the best, lower takes anything within INT/18 of it; under the baseline the best stands.
  {
    const scored = [{ score: 10 }, { score: 8 }, { score: 5 }, { score: 0.5 }];
    const random = Math.random;
    Math.random = () => 0.999;
    assert.strictEqual(pickByWits(scored, 18).score, 10, 'INT 18 takes the best');
    assert.strictEqual(pickByWits(scored, 13).score, 8, 'INT 13 may take one within ~72%');
    assert.strictEqual(pickByWits(scored, 3).score, 5, 'INT 3 may take any real option');
    assert.strictEqual(pickByWits([{ score: 0.75 }, { score: 0.5 }], 3).score, 0.75, 'no real option: the best stands');
    Math.random = random;
  }
}

main()
  .then(() => console.log('creatureKit.selfcheck: all assertions passed'))
  // Debounced saves land after the last turn — let them settle, or the delete races them.
  .finally(async () => { await new Promise(r => setTimeout(r, 1500)); await deleteCampaign(SLUG); })
  .then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
