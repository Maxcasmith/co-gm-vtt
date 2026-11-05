// Breaking concentration ends the whole spell (concentration.ts), and condition writes never
// resurrect a removed condition (statusEffects.ts conditionsHolder.update).
//   LLM_STUB=1 npx tsx src/combat/runtime/concentration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { Character } from 'shared';
import { deleteCampaign, writeCharacter, getCharacter } from '../../storage.ts';
import { registerFight, unregisterFight, getStateEngine } from '../../state.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../../domain/encounter.ts';
import { Creature } from '../../domain/creature.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { startConcentrating, breakConcentration, linkConcentrationCondition } from './concentration.ts';
import { applyCondition } from './statusEffects.ts';

const SLUG = '__selfcheck-concentration__';
const hero: Character = {
  id: 'hero', campaignId: SLUG, name: 'Hero', species: 'Human', background: 'Guide', class: 'Ranger', level: 1,
  stats: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 10 }, proficiencyBonus: 2, skillProficiencies: [],
  password: 'x', portraitPath: '', tokenPath: '', createdAt: '',
};

async function main(): Promise<void> {
  await writeCharacter(SLUG, hero.id, hero);
  const enc = new Encounter(SLUG);
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const player = new Participant({ id: 'hero', name: 'Hero', initiative: 20, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 12, maxHp: 12 });
  players.addParticipant(player); enc.addToTurnOrder(player);
  const creature = Creature.from({ id: 'goblin', name: 'Goblin', cr: 0.25, hp: 7, ac: 12, speed: 30, stats: hero.stats, attacks: [] });
  const foe = new Participant({ id: 'goblin', name: 'Goblin', initiative: 10, isPlayer: false, teamId: 'foes', creature });
  foes.addParticipant(foe); enc.addToTurnOrder(foe);
  registerFight(SLUG, enc);
  const engine = getStateEngine(SLUG);
  try {
    // Entangle landed: Restrained on the goblin, held by a target-owned hook, caster concentrating.
    await applyCondition(SLUG, 'goblin', 'Restrained', undefined);
    engine.register(new RecurringDamageHook({ ownerId: 'goblin', source: 'Entangle', casterId: 'hero', casterLevel: 1, slotLevel: 1, conditionName: 'Restrained' }));
    await startConcentrating(SLUG, 'hero', 'Entangle', ['goblin']);
    assert.ok((await getCharacter(SLUG, 'hero'))?.conditions?.some(c => c.name === 'Concentrating'));

    // Losing concentration ends the spell: the hook AND the condition it put on the target.
    await breakConcentration(SLUG, 'hero');
    assert.ok(!creature.conditions.some(c => c.name === 'Restrained'), 'Restrained outlived the spell');
    assert.strictEqual(engine.hooksFrom('goblin', 'Entangle').length, 0);
    assert.ok(!(await getCharacter(SLUG, 'hero'))?.conditions?.some(c => c.name === 'Concentrating'));

    // Conditions applied without a hook go too: Hold Person's Paralyzed (linked at cast), and a
    // concentration smite's condition linked after it lands (Banishing Smite).
    await applyCondition(SLUG, 'goblin', 'Paralyzed', undefined);
    await startConcentrating(SLUG, 'hero', 'Hold Person', [], [{ targetId: 'goblin', name: 'Paralyzed' }]);
    await breakConcentration(SLUG, 'hero');
    assert.ok(!creature.conditions.some(c => c.name === 'Paralyzed'), 'Paralyzed outlived Hold Person');
    await startConcentrating(SLUG, 'hero', 'Banishing Smite', []);
    await applyCondition(SLUG, 'goblin', 'Incapacitated', undefined);
    await linkConcentrationCondition(SLUG, 'hero', 'Banishing Smite', 'goblin', 'Incapacitated');
    await linkConcentrationCondition(SLUG, 'hero', 'Some Other Spell', 'goblin', 'Blinded'); // not held — no-op
    await breakConcentration(SLUG, 'hero');
    assert.ok(!creature.conditions.some(c => c.name === 'Incapacitated'), 'the smite\'s condition outlived it');

    // Overlapping writes: breaking concentration while another condition lands must keep both
    // changes — the old snapshot write brought Concentrating back (a free Hunter's Mark recast).
    await startConcentrating(SLUG, 'hero', "Hunter's Mark", ['hero']);
    await Promise.all([breakConcentration(SLUG, 'hero'), applyCondition(SLUG, 'hero', 'Poisoned', undefined)]);
    const names = (await getCharacter(SLUG, 'hero'))?.conditions?.map(c => c.name) ?? [];
    assert.deepStrictEqual(names, ['Poisoned'], `conditions after overlap = ${names.join()}`);
  } finally {
    unregisterFight(SLUG, enc);
    await new Promise(r => setTimeout(r, 300)); // let the fire-and-forget chat posts land first
    await deleteCampaign(SLUG);
  }
}

main()
  .then(() => { console.log('concentration selfcheck OK'); process.exit(0); })
  .catch(err => { console.error(err); process.exit(1); });
