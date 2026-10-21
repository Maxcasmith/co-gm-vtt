// Standalone check for talking a fight down — `tsx src/combat/parley.selfcheck.ts` from packages/api.
// The DC is a sum the game owns; the speaker's own reach decides yield / roll / refuse; a truce side
// turns back once no other enemy is left; yielded creatures count toward victory.
import assert from 'node:assert';
import type { Character, EnemyStatBlock } from 'shared';
import { cleanTemperament } from 'shared';
import { Creature } from '../domain/creature.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../domain/encounter.ts';
import { moraleDc, moraleTriggers, otherEnemySide, parleySide, parleyVerdict, situationOf, skillBounds, surrenderDc, temperamentOf, willing, type Situation } from './parley.ts';

const block = (over: Partial<EnemyStatBlock>): EnemyStatBlock => ({
  id: 'x', name: 'X', cr: 0.25, hp: 10, ac: 12, speed: 30, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, attacks: [], creatureType: 'Humanoid', size: 'Medium', ...over,
});
const calm: Situation = { sideLost: 0, hpShare: 1, outnumbered: false, partyBloodied: false, leaderDown: false, attempts: 0 };
const guard = block({ id: 'guard', name: 'Crypt Guard', temperament: { bargaining: 0.5, bravery: 0.5, faith: 0.4, greed: 0.4, pride: 0.4, suspicion: 0.5 } });

// Temperament: generators' values clamp; old blocks get one from type and INT.
assert.deepStrictEqual(cleanTemperament({ bargaining: 2, bravery: -1, faith: 0.5, greed: 0, pride: 0, suspicion: 0 }), { bargaining: 1, bravery: 0, faith: 0.5, greed: 0, pride: 0, suspicion: 0 });
assert.strictEqual(cleanTemperament({ bargaining: 0.5 }), undefined, 'a partial temperament is no temperament');
assert.strictEqual(temperamentOf(block({ creatureType: 'Ooze' })).bargaining, 0, 'an ooze cannot be talked to');
assert.strictEqual(temperamentOf(block({ stats: { str: 10, dex: 10, con: 10, int: 2, wis: 10, cha: 10 } })).bargaining, 0, 'INT 2 cannot be talked to');

// The DC: a fresh guard is hard; a beaten, outnumbered one with a good reason is a sure thing.
const fresh = surrenderDc({ leader: guard, approach: 'Persuasion', ask: 'surrender', levers: [], quality: 0, situation: calm });
assert.strictEqual(fresh.dc, 16);
const beaten = surrenderDc({ leader: guard, approach: 'Persuasion', ask: 'surrender', levers: ['safety'], quality: 2, situation: { ...calm, sideLost: 0.5, hpShare: 0.4, outnumbered: true } });
assert(beaten.dc <= 3, `beaten guard DC ${beaten.dc}`);
assert.strictEqual(surrenderDc({ leader: guard, approach: 'Persuasion', ask: 'surrender', levers: [], quality: 0, situation: { ...calm, attempts: 2 } }).dc, 20, 'each retry is +2');
assert(surrenderDc({ leader: guard, approach: 'Persuasion', ask: 'surrender', levers: ['wealth'], quality: 0, situation: calm }).dc < fresh.dc, 'greed takes a bribe');
const proud = block({ temperament: { bargaining: 0.5, bravery: 1, faith: 0.4, greed: 0, pride: 1, suspicion: 0 } });
assert(surrenderDc({ leader: proud, approach: 'Intimidation', ask: 'surrender', levers: ['threat'], quality: 0, situation: calm }).dc > fresh.dc + 5, 'threats harden the brave and proud');
const thrall = block({ temperament: { bargaining: 0, bravery: 1, faith: 1, greed: 0, pride: 0, suspicion: 0 } });
assert.strictEqual(surrenderDc({ leader: thrall, approach: 'Persuasion', ask: 'surrender', levers: [], quality: 3, situation: calm }).reasonable, false);

// The speaker's reach: Reliable Talent + Expertise lifts the floor, so their sure thing is far higher.
const char = (over: Partial<Character>): Character => ({ class: 'Fighter', level: 1, background: 'Soldier', stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 18 }, skillProficiencies: [], proficiencyBonus: 2, ...over } as unknown as Character);
assert.deepStrictEqual(skillBounds(char({}), 'Persuasion'), { mod: 4, min: 5, max: 24 });
const rogue = char({ class: 'Rogue', level: 9, proficiencyBonus: 4, skillProficiencies: ['Persuasion'], expertiseSkills: ['Persuasion'] });
assert.deepStrictEqual(skillBounds(rogue, 'Persuasion'), { mod: 12, min: 22, max: 32 });
assert.strictEqual(parleyVerdict(20, true, skillBounds(rogue, 'Persuasion')), 'yield', 'the rogue cannot miss a 20');
assert.strictEqual(parleyVerdict(20, true, skillBounds(char({}), 'Persuasion')), 'roll');
assert.strictEqual(parleyVerdict(30, true, skillBounds(char({}), 'Persuasion')), 'refuse', 'out of reach: refused, no roll');
assert.strictEqual(parleyVerdict(2, false, skillBounds(rogue, 'Persuasion')), 'refuse', 'a thrall refuses whatever the DC');

// A live fight: guards and a hound vs the party, with a monster side too.
const fight = new Encounter('c');
const add = (sb: EnemyStatBlock, team: string, name = team) => {
  const p = new Participant({ id: sb.id, name: sb.name, initiative: 10, isPlayer: false, teamId: team, creature: Creature.from(sb) });
  fight.team(team, name).addParticipant(p);
  fight.addToTurnOrder(p);
  return p;
};
const hero = new Participant({ id: 'hero', name: 'Hero', initiative: 15, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 20, maxHp: 20 });
fight.team(PLAYERS_TEAM_ID, 'Players').addParticipant(hero);
fight.addToTurnOrder(hero);
const g1 = add({ ...guard, id: 'g1', name: 'Guard Captain', cr: 1 }, 'guards', 'The Watch');
add({ ...guard, id: 'g2' }, 'guards', 'The Watch');
add(block({ id: 'dog', name: 'Watch Hound', creatureType: 'Beast', stats: { str: 10, dex: 10, con: 10, int: 2, wis: 10, cha: 10 } }), 'guards', 'The Watch');
const ghoul = add(block({ id: 'ghoul', name: 'Ghoul', creatureType: 'Undead', temperament: { bargaining: 0, bravery: 1, faith: 1, greed: 0, pride: 0, suspicion: 0 } }), 'ghouls', 'The Hungry Dead');

assert.deepStrictEqual(parleySide(fight, 'the watch'), { id: 'guards', name: 'The Watch' });
assert.deepStrictEqual(parleySide(fight, 'Guard Captain'), { id: 'guards', name: 'The Watch' }, 'naming one of them finds its side');
assert.strictEqual(parleySide(fight, undefined), undefined, 'two sides and none named: nobody');
assert.deepStrictEqual(willing(fight, 'guards').map(p => p.id), ['g1', 'g2'], 'the hound fights on');
assert.strictEqual(situationOf(fight, 'guards', 0).leader, g1, 'the captain speaks for the watch');
assert(otherEnemySide(fight, 'guards'));

// Truce: the watch fights the ghouls beside the party, then turns back once they're gone.
fight.truce(willing(fight, 'guards'), { id: 'guards', name: 'The Watch' });
assert.strictEqual(g1.teamId, PLAYERS_TEAM_ID);
ghoul.creature!.takeDamage(99);
assert.strictEqual(fight.allEnemiesOut(), false, 'the hound is still fighting');
fight.findParticipant('dog')!.creature!.takeDamage(99);
assert.strictEqual(fight.allEnemiesOut(), true);
assert.deepStrictEqual(fight.endTruces().map(p => p.id), ['g1', 'g2']);
assert.strictEqual(g1.teamId, 'guards');
assert.strictEqual(fight.allEnemiesOut(), false, 'the truce is over: the watch is an enemy again');

// Surrender: off the team and the turn order, counted for victory.
for (const p of willing(fight, 'guards')) fight.yieldParticipant(p, 'surrendered');
assert(!fight.turnOrder.some(p => p.id === 'g1'));
assert.strictEqual(fight.yielded.length, 2);
assert.strictEqual(fight.allEnemiesOut(), true, 'everyone dead or surrendered');

// Morale: a bloodied, brave-ish creature tests once per trigger; the fearless never do.
const scared = new Participant({ id: 's', name: 'S', initiative: 1, isPlayer: false, teamId: 'x', creature: Creature.from({ ...guard, id: 's', hp: 10 }) });
scared.creature!.takeDamage(6);
assert.deepStrictEqual(moraleTriggers(scared, { ...calm, sideLost: 0.5 }), ['bloodied', 'half side down']);
scared.moraleTested.push('bloodied');
assert.deepStrictEqual(moraleTriggers(scared, calm), [], 'bloodied is tested once');
assert.deepStrictEqual(moraleTriggers(ghoul, { ...calm, sideLost: 1 }), [], 'a thrall never breaks');
const boss = new Participant({ id: 'b', name: 'B', initiative: 1, isPlayer: false, teamId: 'x', creature: Creature.from({ ...guard, id: 'b', hp: 10, isBoss: true }) });
boss.creature!.takeDamage(9);
assert.deepStrictEqual(moraleTriggers(boss, { ...calm, sideLost: 1, leaderDown: true }), [], 'a boss never breaks — only its finale can see it flee');
assert(moraleDc(temperamentOf(guard), { ...calm, sideLost: 0.5, leaderDown: true }, 0.2) > moraleDc(temperamentOf(guard), calm, 1), 'worse odds, harder to hold');
assert(moraleDc(temperamentOf(guard), { ...calm, leaderDown: true, bossDown: true }, 1) >= moraleDc(temperamentOf(guard), { ...calm, leaderDown: true }, 1) + 5, 'a fallen boss shakes them far more than a fallen captain');

console.log('parley selfcheck OK');
