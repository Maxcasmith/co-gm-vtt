// Standalone check for toConcept's outmatched floor — `tsx src/dungeon/toConcept.selfcheck.ts` from packages/api.
// Asserts: a stage-spawned outmatched creature's CR is floored at party level + 4, a higher CR is
// kept, and the flag is ignored on a creature that's on the map from the start.
import { toConcept } from './manifest.ts';

const chase = toConcept({ name: 'Root-Bound Warden', targetCr: 0.25, outmatched: true, appears: 'run' }, 'c1', 1);
if (chase.targetCr !== 5 || !chase.outmatched) throw new Error(`chase = ${JSON.stringify(chase)}`);
const big = toConcept({ name: 'Wyrm', targetCr: 9, outmatched: true, appears: 'run' }, 'c2', 1);
if (big.targetCr !== 9) throw new Error(`a higher CR must survive: ${big.targetCr}`);
const resident = toConcept({ name: 'Zombie', targetCr: 0.25, outmatched: true }, 'c3', 1);
if (resident.targetCr !== 0.25 || resident.outmatched) throw new Error(`resident = ${JSON.stringify(resident)}`);
const boss = toConcept({ name: 'The Pale Count', targetCr: 3, isBoss: true, role: 'Commander' }, 'c4', 3);
if (boss.role !== 'Boss' || !boss.isBoss) throw new Error(`a boss plays the Boss role: ${JSON.stringify(boss)}`);
// Dungeon creatures come no bigger than Large for now; Huge and Gargantuan are built in but held back.
if (toConcept({ name: 'Titan', size: 'Gargantuan' }, 'c9', 1).size !== 'Large') throw new Error('a Gargantuan concept is held to Large');
// Its CR is the engine's, from the party: four level 3s reach it at 4, High budget 2,000 XP = CR 5. The model's 3 is ignored.
if (boss.targetCr !== 5) throw new Error(`a boss's CR comes from the party: ${boss.targetCr}`);
const archer = toConcept({ name: 'Bone Archer', targetCr: 0.5, role: 'Ranged' }, 'c5', 3);
if (archer.role !== 'Ranged') throw new Error(`a picked role passes through: ${JSON.stringify(archer)}`);
for (const role of ['Boss', 'Wizard'] as never[]) {
  const c = toConcept({ name: 'Grunt', targetCr: 0.25, role }, 'c6', 3);
  if (c.role !== undefined) throw new Error(`role ${role} on a non-boss must be dropped: ${JSON.stringify(c)}`);
}
console.log('toConcept selfcheck OK');
process.exit(0);
