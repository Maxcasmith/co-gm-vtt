// What charges the Resolve meter (ResolveHook.ts), driven through the real StateEngine stages on a fixture fight: each
// mode lands its RESOLVE_GAINS share on the right hero, and nothing charges outside a fight.
//   LLM_STUB=1 npx tsx src/combat/stateEngine/hooks/ResolveHook.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { AttackContext, Character, CharacterStats } from 'shared';
import { registerFight, unregisterFight, getStateEngine } from '@/state.ts';
import { writeCharacter, getCharacter, deleteCampaign } from '@/storage.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { Creature } from '@/domain/creature.ts';
import { RESOLVE_GAINS, chargeConditionResolve, chargeHealResolve, chargeFightEndResolve } from './ResolveHook.ts';

const SLUG = '__selfcheck-resolve-hook__';
const flat: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
const engine = getStateEngine(SLUG);

const enc = new Encounter(SLUG);
const hero = async (id: string) => {
  const p = new Participant({ id, name: id, initiative: 10, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 20, maxHp: 20 });
  enc.team(PLAYERS_TEAM_ID, 'Party').addParticipant(p); enc.addToTurnOrder(p);
  const char: Character = { id, campaignId: SLUG, name: id, species: 'Elf', background: 'Sage', class: 'Fighter', stats: flat, skillProficiencies: [], password: '', portraitPath: '', tokenPath: '', createdAt: '' };
  await writeCharacter(SLUG, id, char);
  return p;
};
const foe = (id: string, isBoss = false) => {
  const creature = Creature.from({ id, name: id, cr: 1, hp: 40, ac: 12, speed: 30, stats: flat, attacks: [], ...(isBoss ? { isBoss: true } : {}) } as never);
  const p = new Participant({ id, name: id, initiative: 10, isPlayer: false, teamId: 'foes', creature, currentHp: 40, maxHp: 40 });
  enc.team('foes', 'Foes').addParticipant(p); enc.addToTurnOrder(p);
  return p;
};
const resolve = async (id: string) => (await getCharacter(SLUG, id))?.resolve ?? 0;
const reset = async () => { for (const id of ['ana', 'bo']) await writeCharacter(SLUG, id, { ...(await getCharacter(SLUG, id))!, resolve: 0 }); };
const near = (a: number, b: number, why: string) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);

try {
  // Outside a fight nothing charges.
  await hero('ana');
  await engine.trigger('afterDamage', { sourceId: 'ogre', targetId: 'ana', targetName: 'ana', amount: 10, sourceName: 'Club' });
  assert.strictEqual(await resolve('ana'), 0, 'no fight, no Resolve');

  const bo = await hero('bo');
  foe('ogre');
  const boss = foe('lich', true);
  registerFight(SLUG, enc);

  await engine.trigger('afterDamage', { sourceId: 'ogre', targetId: 'ana', targetName: 'ana', amount: 10, sourceName: 'Club' });
  near(await resolve('ana'), RESOLVE_GAINS.Grit * 10 / 20, 'Grit: taking half your HP');
  near(await resolve('bo'), RESOLVE_GAINS.Kinship * 10 / 20, 'Kinship: watching an ally take it');
  await reset();

  await engine.trigger('afterDamage', { sourceId: 'ana', targetId: 'ogre', targetName: 'ogre', amount: 40, sourceName: 'Sword' });
  near(await resolve('ana'), RESOLVE_GAINS.ValorCap, 'Valor is capped per hit');
  await reset();

  const swing = async (d20: number, ac: number, raise: number): Promise<void> => {
    const ctx: AttackContext = await engine.trigger('beforeAttackRoll', { attackerId: 'ogre', attackerName: 'ogre', targetId: 'bo', targetName: 'bo', targetIsPlayer: true, sourceName: 'Club', d20, attackBonus: 2, ac, total: 0, hit: false });
    ctx.ac += raise; // what Shield does mid-chain
    await engine.trigger('afterAttackRoll', ctx);
  };
  await reset();
  await swing(5, 12, 0);
  assert.strictEqual(await resolve('bo'), RESOLVE_GAINS.Footwork, 'Footwork: a plain miss');
  await reset();
  await swing(11, 12, 5);
  assert.strictEqual(await resolve('bo'), RESOLVE_GAINS.Bulwark, 'Bulwark: a hit the AC raise turned away');
  await reset();

  await chargeConditionResolve(SLUG, 'ogre', 'ana', 'Prone');
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Cunning, 'Cunning: knocking a foe Prone');
  await chargeConditionResolve(SLUG, 'bo', 'ogre', 'Frightened');
  assert.strictEqual(await resolve('bo'), RESOLVE_GAINS.Defiance, 'Defiance: being Frightened');
  await chargeConditionResolve(SLUG, 'bo', 'bo', 'Prone');
  await chargeConditionResolve(SLUG, 'bo', 'ogre', 'Invisible');
  assert.strictEqual(await resolve('bo'), RESOLVE_GAINS.Defiance, 'dropping Prone yourself, or turning Invisible, is no setback');
  await reset();

  await chargeHealResolve(SLUG, 'ana', 'bo', 10);
  near(await resolve('ana'), RESOLVE_GAINS.Mercy * 10 / 20, 'Mercy: healing half an ally\'s HP');
  await chargeHealResolve(SLUG, 'bo', 'bo', 10);
  assert.strictEqual(await resolve('bo'), 0, 'healing yourself is no Mercy');
  await reset();

  await engine.trigger('onDown', { participantId: 'bo', participantName: 'bo', isPlayer: true, sourceId: 'ogre' });
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Vengeance, 'Vengeance: an ally drops');
  await reset();

  await engine.trigger('onKill', { participantId: 'ogre', participantName: 'ogre', isPlayer: false, sourceId: 'ana' });
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Bane, 'Bane: a kill');
  await engine.trigger('onKill', { participantId: boss.id, participantName: 'lich', isPlayer: false, sourceId: 'bo' });
  assert.strictEqual(await resolve('bo'), RESOLVE_GAINS.Bane + RESOLVE_GAINS.Glory, 'Glory on a boss, for the whole party');
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Bane + RESOLVE_GAINS.Glory);
  await reset();

  await engine.trigger('afterTurn', { participantId: 'ana', participantName: 'ana', isPlayer: true, round: 1 });
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Steadfast, 'Steadfast: a turn taken');
  await reset();

  bo.currentHp = 0; // down: Ana is the last one standing, and hurt
  const ana = enc.findParticipant('ana')!;
  ana.currentHp = 4;
  await writeCharacter(SLUG, 'ana', { ...(await getCharacter(SLUG, 'ana'))!, conditions: [{ name: 'Poisoned' }] as never });
  await engine.trigger('beforeTurn', { participantId: 'ana', participantName: 'ana', isPlayer: true, round: 2 });
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Endurance + RESOLVE_GAINS.Desperation + RESOLVE_GAINS.LastStand, 'Endurance, Desperation and Last Stand');
  await reset();

  await chargeFightEndResolve(SLUG, enc, 'won');
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Triumph, 'Triumph');
  await chargeFightEndResolve(SLUG, enc, 'fled');
  assert.strictEqual(await resolve('ana'), RESOLVE_GAINS.Triumph + RESOLVE_GAINS.Survival, 'Survival');
  console.log('ResolveHook selfcheck: ok');
} finally {
  unregisterFight(SLUG, enc);
  await deleteCampaign(SLUG);
}
process.exit(0);
