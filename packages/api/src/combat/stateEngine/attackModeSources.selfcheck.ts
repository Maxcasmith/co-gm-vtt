// Spell-hook advantage/disadvantage on attack rolls (attackModeSources.ts) reaching every attacker —
// Frostbite's "disadvantage on the next weapon attack" used to bind only a player's swings.
//   npx tsx src/combat/stateEngine/attackModeSources.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { CharacterStats, Dungeon, AttackResult } from 'shared';
import { deleteCampaign } from '../../storage.ts';
import { io, registerDungeon, registerFight, unregisterFight, unregisterDungeon, getStateEngine } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { GrantAdvantageHook } from './hooks/GrantAdvantageHook.ts';
import { hookAttackModeSources } from './attackModeSources.ts';
import { resolveCreatureAttack } from '../runtime/ai.ts';

const SLUG = '__selfcheck-attack-modes__';
const stats: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

// Capture the result broadcast instead of needing a socket client.
const results: AttackResult[] = [];
(io as unknown as { to: unknown }).to = () => ({ emit: (ev: string, payload: AttackResult) => { if (ev === 'combat:attack:result') results.push(payload); } });

const dungeon: Dungeon = { id: 'am-arena', name: 'Arena', width: 8, height: 8, cells: Array.from({ length: 8 }, () => new Array(8).fill(1)), rooms: [], entities: [] };
registerDungeon(SLUG, dungeon);
const enc = new Encounter(SLUG);
enc.arenaId = dungeon.id;
const players = enc.team(PLAYERS_TEAM_ID, 'Players');
const foes = enc.team('foes', 'Foes');
const hero = new Participant({ id: 'hero', name: 'Hero', initiative: 5, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 1000, maxHp: 1000 });
players.addParticipant(hero); enc.addToTurnOrder(hero);
const creature = Creature.from({ id: 'zombie', name: 'Zombie', cr: 1, hp: 50, ac: 8, speed: 30, stats, attacks: [{ name: 'Slam', bonus: 5, damage: '1d4' }] });
const zombie = new Participant({ id: 'zombie', name: 'Zombie', initiative: 20, isPlayer: false, teamId: 'foes', creature });
foes.addParticipant(zombie); enc.addToTurnOrder(zombie);
registerFight(SLUG, enc);
dungeon.positions = { Hero: { gx: 2, gy: 2 }, zombie: { gx: 3, gy: 2 } };
const engine = getStateEngine(SLUG);
const swing = async (): Promise<AttackResult> => {
  await resolveCreatureAttack(SLUG, zombie, creature, creature.attacks[0]!, hero, dungeon.positions!, dungeon.positions!.Hero);
  return results[results.length - 1]!;
};
const frostbite = () => new GrantAdvantageHook({ ownerId: 'zombie', source: 'Frostbite', kind: 'grantDisadvantageSelfWeapon', self: true, consumeOnUse: true, weaponOnly: true });

async function main(): Promise<void> {
  // Pure: which hooks feed which kind of attack.
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'weapon'), []);
  engine.register(frostbite());
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'weapon'), [{ label: 'Frostbite', sign: -1 }]);
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'spell'), [], 'Frostbite is weapon attacks only');
  engine.unregisterBySource('zombie', 'Frostbite');
  // Vicious Mockery: Disadvantage on the next attack roll of ANY kind.
  engine.register(new GrantAdvantageHook({ ownerId: 'zombie', source: 'Vicious Mockery', kind: 'grantDisadvantageSelf', self: true, consumeOnUse: true }));
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'weapon'), [{ label: 'Vicious Mockery', sign: -1 }]);
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'spell'), [{ label: 'Vicious Mockery', sign: -1 }]);
  engine.unregisterBySource('zombie', 'Vicious Mockery');
  engine.register(new GrantAdvantageHook({ ownerId: 'hero', source: 'Faerie Fire', kind: 'grantAdvantage' }));
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'weapon'), [{ label: 'Faerie Fire', sign: 1 }]);
  engine.unregisterBySource('hero', 'Faerie Fire');
  engine.register(new GrantAdvantageHook({ ownerId: 'zombie', source: 'Innate Sorcery', kind: 'grantAdvantageSelfSpellOnly', self: true }));
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'weapon'), []);
  assert.deepStrictEqual(hookAttackModeSources(engine, 'zombie', 'hero', 'spell'), [{ label: 'Innate Sorcery', sign: 1 }]);
  engine.unregisterBySource('zombie', 'Innate Sorcery');

  // Runtime: the creature's own attack roll. Control first.
  assert.strictEqual((await swing()).breakdown.mode, 'normal');

  // Frostbitten zombie: Disadvantage on the next swing only (consumeOnUse).
  engine.register(frostbite());
  const frosted = await swing();
  assert.strictEqual(frosted.breakdown.mode, 'disadvantage');
  assert.ok(frosted.breakdown.modeSources.some(s => s.label === 'Frostbite' && s.sign === -1));
  assert.strictEqual((await swing()).breakdown.mode, 'normal', 'the next swing is clean again');

  // Faerie Fire style outline on the target: Advantage for a creature attacker.
  engine.register(new GrantAdvantageHook({ ownerId: 'hero', source: 'Faerie Fire', kind: 'grantAdvantage' }));
  assert.strictEqual((await swing()).breakdown.mode, 'advantage');
}

main()
  .then(() => console.log('attackModeSources.selfcheck: all assertions passed'))
  .finally(() => { unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id); return deleteCampaign(SLUG); })
  .then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
