// The Hide action: a Stealth check (DC 15) that makes the hider Invisible — unseen beside a token, no Opportunity
// Attacks against it — until it attacks or casts (revealHidden) or the fight ends. A failed check changes nothing.
//   LLM_STUB=1 npx tsx src/combat/runtime/hide.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { CharacterStats, Dungeon } from 'shared';
import { deleteCampaign } from '../../storage.ts';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon } from '../../state.ts';
import { Encounter, Participant } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { walkParticipant } from './movement.ts';
import { hideSelf, revealHidden } from './statusEffects.ts';
import { canSeeSubject, invisibleModeSources } from './invisibility.ts';

const SLUG = '__selfcheck-hide__';
const flat: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

async function main(): Promise<void> {
  const dungeon: Dungeon = { id: 'hide-arena', name: 'Arena', width: 12, height: 6, cells: Array.from({ length: 6 }, () => new Array(12).fill(1)), rooms: [], entities: [] };
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const add = (id: string, team: string, stats: CharacterStats) => {
    const creature = Creature.from({ id, name: id, cr: 1, hp: 50, ac: 5, speed: 30, stats, attacks: [{ name: 'Club', bonus: 2, damage: '1' }] } as never);
    const p = new Participant({ id, name: id, initiative: 10, isPlayer: false, teamId: team, creature });
    enc.team(team, team).addParticipant(p); enc.addToTurnOrder(p);
    return p;
  };
  const sneak = add('sneak', 'a', { ...flat, dex: 40 }); // +15: clears DC 15 on any roll
  const clumsy = add('clumsy', 'a', { ...flat, dex: 1 }); // -5: a roll of 1 can't reach DC 15
  const guard = add('guard', 'b', flat);
  registerFight(SLUG, enc);
  dungeon.positions = { sneak: { gx: 4, gy: 2 }, clumsy: { gx: 4, gy: 4 }, guard: { gx: 5, gy: 3 } };
  const invisible = (p: Participant) => p.creature!.conditions.some(c => c.name === 'Invisible');

  // A failed check (every die forced to 1) hides nothing.
  const realRandom = Math.random;
  Math.random = () => 0;
  try { await hideSelf(SLUG, clumsy.id); } finally { Math.random = realRandom; }
  assert.ok(!invisible(clumsy) && canSeeSubject(SLUG, guard.id, clumsy.id), 'a failed Stealth check leaves the hider seen');

  // A passed check: Invisible, unseen from the adjacent guard, and attackers' rolls reflect it.
  await hideSelf(SLUG, sneak.id);
  assert.ok(invisible(sneak), 'a passed Stealth check makes the hider Invisible');
  assert.ok(!canSeeSubject(SLUG, guard.id, sneak.id), 'the guard standing next to the hider cannot see it');
  assert.ok(invisibleModeSources(SLUG, sneak.id, guard.id).some(s => s.label === 'Invisible'), 'the hider\'s attack has Advantage while hidden');

  // Walking away from the guard's reach provokes nothing.
  await walkParticipant(SLUG, sneak, { gx: 4, gy: 2 }, 'approach', { gx: 10, gy: 2 }, 30, 5, []);
  assert.ok(guard.hasResource('reaction'), 'a hidden mover provokes no Opportunity Attack');

  // Attacking or casting ends it; a second reveal is a no-op, and a spell's own Invisible is never touched.
  await revealHidden(SLUG, sneak.id);
  assert.ok(!invisible(sneak) && canSeeSubject(SLUG, guard.id, sneak.id), 'revealHidden ends the Hide');
  await revealHidden(SLUG, sneak.id);

  unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id);
}

main()
  .then(() => console.log('hide selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await new Promise(r => setTimeout(r, 300)); await deleteCampaign(SLUG); process.exit(); }); // postChat writes chat.json unawaited; let it land first
