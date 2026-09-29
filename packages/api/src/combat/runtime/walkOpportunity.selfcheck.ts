// An AI walk (walkParticipant) runs the same movement triggers as a player's own move, step by
// step: walking past a reactor provokes an Opportunity Attack. Players get the reaction prompt
// through the same path; a creature reactor auto-resolves, which is what's asserted here.
//   npx tsx src/combat/runtime/walkOpportunity.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { CharacterStats, Dungeon } from 'shared';
import { deleteCampaign } from '../../storage.ts';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon } from '../../state.ts';
import { Encounter, Participant } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { walkParticipant } from './movement.ts';

const SLUG = '__selfcheck-walk-opportunity__';
const stats: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

async function main(): Promise<void> {
  const dungeon: Dungeon = { id: 'walk-arena', name: 'Arena', width: 12, height: 6, cells: Array.from({ length: 6 }, () => new Array(12).fill(1)), rooms: [], entities: [] };
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const add = (id: string, team: string, hp: number) => {
    const creature = Creature.from({ id, name: id, cr: 1, hp, ac: 5, speed: 30, stats, attacks: [{ name: 'Club', bonus: 2, damage: '1' }] } as never);
    const p = new Participant({ id, name: id, initiative: 10, isPlayer: false, teamId: team, creature });
    enc.team(team, team).addParticipant(p); enc.addToTurnOrder(p);
    return p;
  };
  const walker = add('walker', 'a', 50);
  const guard = add('guard', 'b', 50);
  registerFight(SLUG, enc);
  dungeon.positions = { walker: { gx: 4, gy: 2 }, guard: { gx: 5, gy: 3 } };

  const end = await walkParticipant(SLUG, walker, { gx: 4, gy: 2 }, 'approach', { gx: 10, gy: 2 }, 30, 5, []);
  assert.ok(end.gx >= 7, `walker should get past the guard, ended at ${end.gx}`);
  assert.ok(!guard.hasResource('reaction'), 'leaving the guard\'s reach mid-walk provokes its Opportunity Attack');

  unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id);
}

main()
  .then(() => console.log('walkOpportunity selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await deleteCampaign(SLUG); process.exit(); });
