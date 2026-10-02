// Light spells (Light, Starry Wisp, Dancing Lights) put a real radius on the map next to equipped
// torches — environment.ts computeLightSources / recomputeLightSources — instead of lighting the
// whole dungeon. Uses the real spell overrides and the real hook registration path.
//   npx tsx src/combat/runtime/lightSources.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { Character, Dungeon, HookSpec } from 'shared';
import { deleteCampaign, writeCharacter } from '../../storage.ts';
import { registerDungeon, registerFight, unregisterFight, unregisterDungeon, getStateEngine } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { findSpell } from '../../routes/spells.ts';
import { registerSpellHooks } from '../stateEngine/registerSpellHooks.ts';
import { computeLightSources, recomputeLightSources, sweepGameTimeExpiries } from './environment.ts';

const SLUG = '__selfcheck-light-sources__';
const stats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
const hero = (extra: Partial<Character> = {}): Character => ({
  id: 'hero', campaignId: SLUG, name: 'Hero', species: 'Human', background: 'Guide', class: 'Wizard', level: 1,
  stats, proficiencyBonus: 2, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: '', ...extra,
});
const torch = { id: 'torch', name: 'Torch', lightEmissionRangeFt: 30 } as unknown as NonNullable<Character['inventory']>[number];

const hooksOf = (name: string): HookSpec[] => {
  const hooks = findSpell(name)?.combat?.hooks;
  assert.ok(hooks?.length, `${name} has hooks`);
  return hooks!;
};
const ctx = (ownerId: string) => ({ ownerId, casterId: 'hero', casterLevel: 1, slotLevel: 0, currentRound: 1, currentWorldTimeSecs: 1000 });

async function main(): Promise<void> {
  const dungeon: Dungeon = { id: 'ls-arena', name: 'Arena', width: 8, height: 8, cells: Array.from({ length: 8 }, () => new Array(8).fill(1)), rooms: [], entities: [] };
  registerDungeon(SLUG, dungeon);
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const p = new Participant({ id: 'hero', name: 'Hero', initiative: 5, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 10, maxHp: 10 });
  players.addParticipant(p); enc.addToTurnOrder(p);
  const creature = Creature.from({ id: 'zombie', name: 'Zombie', cr: 1, hp: 20, ac: 8, speed: 30, stats, attacks: [] });
  const z = new Participant({ id: 'zombie', name: 'Zombie', initiative: 1, isPlayer: false, teamId: 'foes', creature });
  foes.addParticipant(z); enc.addToTurnOrder(z);
  registerFight(SLUG, enc);
  dungeon.positions = { Hero: { gx: 1, gy: 1 }, zombie: { gx: 5, gy: 1 } };
  const engine = getStateEngine(SLUG);

  // Nothing lit.
  await writeCharacter(SLUG, 'hero', hero());
  assert.deepStrictEqual(await computeLightSources(SLUG), {});

  // Light: 20ft around the caster, immediately on the map (not the whole dungeon).
  await registerSpellHooks(engine, hooksOf('Light'), 'Light', ctx('hero'));
  assert.deepStrictEqual(dungeon.lightSources, { Hero: 20 });
  assert.strictEqual(dungeon.illumination, undefined, 'ambient light is left alone');

  // Starry Wisp lands on the zombie: 10ft around ITS token (creatures key by id).
  await registerSpellHooks(engine, hooksOf('Starry Wisp'), 'Starry Wisp', ctx('zombie'));
  assert.deepStrictEqual(dungeon.lightSources, { Hero: 20, zombie: 10 });

  // A torch and a spell on the same bearer keeps the widest, and survives a reconnect rebuild.
  await writeCharacter(SLUG, 'hero', hero({ inventory: [torch], equipment: { mainHand: 'torch' } }));
  await recomputeLightSources(SLUG, dungeon);
  assert.strictEqual(dungeon.lightSources!.Hero, 30);
  assert.deepStrictEqual(await computeLightSources(SLUG), { Hero: 30, zombie: 10 }, 'connection.ts rebuild keeps spell light');

  // Spell ends: Starry Wisp's glow goes, the torch stays. (Round expiry is sweep-driven in the fight loop.)
  engine.unregisterBySource('zombie', 'Starry Wisp');
  await recomputeLightSources(SLUG, dungeon);
  assert.deepStrictEqual(dungeon.lightSources, { Hero: 30 });

  // Light is a one-hour spell: the world clock running past it removes it (exploration or combat).
  await writeCharacter(SLUG, 'hero', hero());
  await recomputeLightSources(SLUG, dungeon);
  assert.deepStrictEqual(dungeon.lightSources, { Hero: 20 });
  sweepGameTimeExpiries(SLUG, 1000 + 3601);
  await new Promise(r => setTimeout(r, 100));
  assert.deepStrictEqual(dungeon.lightSources, {}, 'Light runs out after an hour');

  unregisterFight(SLUG, enc); unregisterDungeon(SLUG, dungeon.id);
}

main()
  .then(() => console.log('lightSources.selfcheck: all assertions passed'))
  .finally(() => deleteCampaign(SLUG))
  .then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
