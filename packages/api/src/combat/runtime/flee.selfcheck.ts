// Fleeing a fight (Weapon Legend): at a round's turn the party has got away once every standing player is out of every
// standing enemy's room and line of sight. A downed player left behind doesn't hold the rest; a fight with no enemy
// standing is a victory, never a flight.
//   LLM_STUB=1 npx tsx src/combat/runtime/flee.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { CharacterStats, Dungeon } from 'shared';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon } from '@/state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { Creature } from '@/domain/creature.ts';
import { partyFled } from './lifecycle.ts';

const SLUG = '__selfcheck-flee__';
const flat: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

// Two rooms, a solid wall between: west x0-4, east x7-11.
const cells = Array.from({ length: 6 }, () => Array.from({ length: 12 }, (_, x) => (x === 5 || x === 6 ? 0 : 1)));
const room = (id: string, x: number) => ({ id, name: id, x, y: 0, width: 5, height: 6 }) as never;
const dungeon: Dungeon = { id: 'flee-arena', name: 'Arena', width: 12, height: 6, cells, rooms: [room('west', 0), room('east', 7)], entities: [] };
registerDungeon(SLUG, dungeon);
const enc = new Encounter(SLUG);
enc.arenaId = dungeon.id;
const hero = (name: string) => {
  const p = new Participant({ id: name, name, initiative: 10, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 10, maxHp: 10 });
  enc.team(PLAYERS_TEAM_ID, 'Party').addParticipant(p); enc.addToTurnOrder(p);
  return p;
};
hero('Ana');
const bo = hero('Bo');
const creature = Creature.from({ id: 'ogre', name: 'ogre', cr: 1, hp: 50, ac: 5, speed: 30, stats: flat, attacks: [{ name: 'Club', bonus: 2, damage: '1' }] } as never);
const ogre = new Participant({ id: 'ogre', name: 'ogre', initiative: 10, isPlayer: false, teamId: 'foes', creature });
enc.team('foes', 'Foes').addParticipant(ogre); enc.addToTurnOrder(ogre);
registerFight(SLUG, enc);

const at = (ax: number, bx: number) => { dungeon.positions = { Ana: { gx: ax, gy: 2 }, Bo: { gx: bx, gy: 2 }, ogre: { gx: 1, gy: 2 } }; };

at(2, 3);
assert.ok(!partyFled(SLUG, enc), 'the party still in the enemy\'s room has not fled');
at(9, 3);
assert.ok(!partyFled(SLUG, enc), 'one standing player left behind holds the party in the fight');
at(9, 10);
assert.ok(partyFled(SLUG, enc), 'every standing player behind a wall in another room has fled');
at(9, 3);
bo.currentHp = 0;
assert.ok(partyFled(SLUG, enc), 'a downed player left behind does not hold the rest');
bo.currentHp = 10;
at(9, 10);
dungeon.positions!.ogre = { gx: 8, gy: 2 };
assert.ok(!partyFled(SLUG, enc), 'an enemy that followed them into the room keeps the fight on');
dungeon.positions!.ogre = { gx: 1, gy: 2 };
creature.takeDamage(999);
assert.ok(!partyFled(SLUG, enc), 'with no enemy standing it is a victory, not a flight');

unregisterFight(SLUG, enc);
unregisterDungeon(SLUG, dungeon.id);
console.log('flee selfcheck ok');
process.exit(0);
