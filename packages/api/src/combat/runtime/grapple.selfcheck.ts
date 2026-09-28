// Unarmed Strike's Grapple/Shove and the Grappler feat (grapple.ts, shared/types/grapple.ts).
//   npx tsx src/combat/runtime/grapple.selfcheck.ts   (from packages/api)
// Saves are forced by extreme stats rather than controlled dice: Strength 30 vs a 1-Str/1-Dex
// target can't be saved against, a 1-Str grappler can't make one stick. Writes a throwaway
// campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { Character, CharacterStats, Dungeon, EnemyStatBlock } from 'shared';
import { dragCostMultiplier, grappleAttackSources, grapplerOf, unarmedSaveDc, withinGrappleSize } from 'shared';
import { deleteCampaign } from '../../storage.ts';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { resolveUnarmedSpecial, tryPunchAndGrab, dragGrappled, endBrokenGrapples, tryEscapeGrapple, releaseGrapple } from './grapple.ts';

const SLUG = '__selfcheck-grapple__';
const stats = (str: number, dex = 10): CharacterStats => ({ str, dex, con: 10, int: 10, wis: 10, cha: 10 });

function hero(overrides: Partial<Character> = {}): Character {
  return {
    id: 'hero', campaignId: SLUG, name: 'Hero', species: 'Human', background: 'Soldier', class: 'Fighter', level: 4,
    stats: stats(30), proficiencyBonus: 2, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: '',
    ...overrides,
  };
}

// ── Pure rules ──
assert.strictEqual(unarmedSaveDc(hero({ stats: stats(16) })), 13); // 8 + 3 + 2
assert.ok(withinGrappleSize('Medium', 'Large'));
assert.ok(!withinGrappleSize('Medium', 'Huge'));
assert.ok(!withinGrappleSize('Small', 'Large'));
assert.strictEqual(dragCostMultiplier(hero(), 'Medium'), 2);
assert.strictEqual(dragCostMultiplier(hero(), 'Tiny'), 1);
assert.strictEqual(dragCostMultiplier(hero({ feats: ['Grappler'] }), 'Medium'), 1); // Fast Wrestler
assert.strictEqual(dragCostMultiplier(hero({ feats: ['Grappler'] }), 'Large'), 2);  // bigger than you
const held = [{ name: 'Grappled' as const, grappledBy: 'hero', escapeDc: 20 }];
assert.deepStrictEqual(grappleAttackSources({ id: 'goblin', conditions: held }, { id: 'ally' }), [{ label: 'Grappled', sign: -1 }]);
assert.deepStrictEqual(grappleAttackSources({ id: 'goblin', conditions: held }, { id: 'hero' }), []);
assert.deepStrictEqual(grappleAttackSources({ id: 'hero', feats: ['Grappler'] }, { id: 'goblin', conditions: held }), [{ label: 'Grappler', sign: 1 }]);
assert.deepStrictEqual(grappleAttackSources({ id: 'hero' }, { id: 'goblin', conditions: held }), []);

// ── Runtime, on a fixture arena ──
function arena(): Dungeon {
  return { id: 'grapple-arena', name: 'Arena', width: 10, height: 10, cells: Array.from({ length: 10 }, () => new Array(10).fill(1)), rooms: [], entities: [] };
}

function setup(creatureStats: CharacterStats, size: EnemyStatBlock['size'] = 'Medium') {
  const dungeon = arena();
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const player = new Participant({ id: 'hero', name: 'Hero', initiative: 20, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 30, maxHp: 30 });
  players.addParticipant(player); enc.addToTurnOrder(player);
  const creature = Creature.from({ id: 'goblin', name: 'Goblin', cr: 1, hp: 20, ac: 12, speed: 30, stats: creatureStats, attacks: [], ...(size ? { size } : {}) });
  const foe = new Participant({ id: 'goblin', name: 'Goblin', initiative: 10, isPlayer: false, teamId: 'foes', creature });
  foes.addParticipant(foe); enc.addToTurnOrder(foe);
  registerFight(SLUG, enc);
  dungeon.positions = { Hero: { gx: 2, gy: 2 }, goblin: { gx: 3, gy: 2 } };
  const teardown = () => { unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id); };
  return { enc, dungeon, player, foe, creature, teardown };
}

async function main(): Promise<void> {
  // Grapple lands: Grappled, held by the hero, escape DC = the hero's DC, the action is spent.
  {
    const { enc, dungeon, player, creature, teardown } = setup(stats(1, 1));
    assert.ok(await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'grapple'));
    assert.strictEqual(grapplerOf(creature.conditions), 'hero');
    assert.strictEqual(creature.conditions.find(c => c.name === 'Grappled')?.escapeDc, 20);
    assert.strictEqual(player.actionsRemaining, 0);

    // Dragging: the goblin keeps its offset as the hero steps right.
    dungeon.positions!.Hero = { gx: 3, gy: 3 };
    dragGrappled(SLUG, enc, player, { gx: 2, gy: 2 }, { gx: 3, gy: 3 });
    assert.deepStrictEqual(dungeon.positions!.goblin, { gx: 4, gy: 3 });

    // Out of reach ends it.
    dungeon.positions!.goblin = { gx: 8, gy: 8 };
    await endBrokenGrapples(SLUG, enc);
    assert.strictEqual(grapplerOf(creature.conditions), undefined);
    teardown();
  }

  // Blocked, action not spent: out of reach, too large, no free hand.
  {
    const { dungeon, player, teardown } = setup(stats(1, 1));
    dungeon.positions!.goblin = { gx: 6, gy: 2 };
    assert.strictEqual(await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'grapple'), false);
    dungeon.positions!.goblin = { gx: 3, gy: 2 };
    const hands = hero({ equipment: { mainHand: 'sword', offHand: 'shield' } });
    assert.strictEqual(await resolveUnarmedSpecial(SLUG, hands, 'goblin', 'grapple'), false);
    assert.ok(await resolveUnarmedSpecial(SLUG, hands, 'goblin', 'shoveProne'), 'Shove needs no free hand');
    assert.strictEqual(player.actionsRemaining, 0);
    teardown();
  }
  {
    const { teardown, player } = setup(stats(1, 1), 'Huge');
    assert.strictEqual(await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'grapple'), false);
    assert.strictEqual(player.actionsRemaining, 1);
    teardown();
  }

  // Shove: Prone, or pushed 5 feet straight away.
  {
    const { enc, creature, dungeon, teardown } = setup(stats(1, 1));
    await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'shoveProne');
    assert.ok(creature.conditions.some(c => c.name === 'Prone'));
    enc.findParticipant('hero')!.refillResources();
    await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'shovePush');
    assert.deepStrictEqual(dungeon.positions!.goblin, { gx: 4, gy: 2 });
    teardown();
  }

  // A strong target saves — nothing happens (but the action is still used).
  {
    const { creature, player, teardown } = setup(stats(30, 30));
    await resolveUnarmedSpecial(SLUG, hero({ stats: stats(1) }), 'goblin', 'grapple');
    assert.strictEqual(grapplerOf(creature.conditions), undefined);
    assert.strictEqual(player.actionsRemaining, 0);
    teardown();
  }

  // Escape: a weak grip (DC 5) is always broken by a strong creature; a strong grip (DC 20) never by a weak one.
  {
    const { foe, creature, teardown } = setup(stats(1, 1));
    await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'grapple');
    assert.strictEqual(await tryEscapeGrapple(SLUG, foe), false);
    assert.strictEqual(grapplerOf(creature.conditions), 'hero');
    creature.stats = stats(30, 1);
    creature.conditions = creature.conditions.map(c => (c.name === 'Grappled' ? { ...c, escapeDc: 5 } : c));
    assert.strictEqual(await tryEscapeGrapple(SLUG, foe), true);
    assert.strictEqual(grapplerOf(creature.conditions), undefined);
    teardown();
  }

  // Grappler down ends the grapple.
  {
    const { enc, player, creature, teardown } = setup(stats(1, 1));
    await resolveUnarmedSpecial(SLUG, hero(), 'goblin', 'grapple');
    player.currentHp = 0;
    await endBrokenGrapples(SLUG, enc);
    assert.strictEqual(grapplerOf(creature.conditions), undefined);
    teardown();
  }

  // Punch and Grab: Grappler feat only, once per turn.
  {
    const { player, creature, teardown } = setup(stats(1, 1));
    await tryPunchAndGrab(SLUG, hero(), player, 'goblin');
    assert.strictEqual(grapplerOf(creature.conditions), undefined, 'no feat, no grab');
    await tryPunchAndGrab(SLUG, hero({ feats: ['Grappler'] }), player, 'goblin');
    assert.strictEqual(grapplerOf(creature.conditions), 'hero');
    await releaseGrapple(SLUG, 'goblin');
    await tryPunchAndGrab(SLUG, hero({ feats: ['Grappler'] }), player, 'goblin');
    assert.strictEqual(grapplerOf(creature.conditions), undefined, 'second grab the same turn');
    player.refillResources();
    await tryPunchAndGrab(SLUG, hero({ feats: ['Grappler'] }), player, 'goblin');
    assert.strictEqual(grapplerOf(creature.conditions), 'hero', 'new turn, new grab');
    assert.strictEqual(player.actionsRemaining, 1, 'Punch and Grab rides on the attack, no extra action');
    teardown();
  }
}

main()
  .then(() => console.log('grapple.selfcheck: all assertions passed'))
  .finally(() => deleteCampaign(SLUG))
  .then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
