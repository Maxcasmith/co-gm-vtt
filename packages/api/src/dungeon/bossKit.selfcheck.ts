// Standalone check for dungeon/bossKit.ts — `LLM_STUB=1 npx tsx src/dungeon/bossKit.selfcheck.ts` from packages/api.
// A stub adapter answers with a kit full of junk the sanitizers must catch; a failing call leaves the boss untouched.
import assert from 'node:assert';
import type { EnemyStatBlock } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { writeBossKit } from './bossKit.ts';

const count: EnemyStatBlock = {
  id: 'count', name: 'The Pale Count', cr: 3, hp: 80, ac: 15, speed: 30, isBoss: true, role: 'Boss', creatureType: 'Undead', size: 'Medium',
  stats: { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 },
  attacks: [{ name: 'Withering Grasp', bonus: 5, damage: '2d6+3' }],
  actions: [{ id: 'chill', kind: 'aoe', name: 'Grave Chill', range: 60, radius: 10, damage: '4d6', recharge: 5 }],
};
const answer = (json: unknown): StoryProviderAdapter => ({ stream: async (_: string, on: (t: string) => void) => { const s = typeof json === 'string' ? json : JSON.stringify(json); on(s); return s; } }) as unknown as StoryProviderAdapter;

const { boss: kit, clues } = await writeBossKit(count, 'A vampire count takes a blood tithe.', answer({
  bodyPlan: 'biped',
  parts: [
    { name: 'right arm', kind: 'arm', holds: ['withering grasp', 'Made Up Ability'] },
    { name: 'heart', kind: 'core' },                                     // not a kind
    { name: 'head', kind: 'head', holds: ['Blood Tithe'] },              // holds a set piece
  ],
  battlefieldActions: [
    { name: 'Blood Tithe', telegraph: 'Red threads rise.', shape: 'emanation', sizeFt: 17, damage: '4d10', damageType: 'Necrotic', save: 'CON', dc: 40, halfOnSave: true },
    { name: 'Bad Shape', telegraph: 'x', shape: 'square', sizeFt: 20, damage: '2d6', save: 'dex', dc: 13 },
    { name: 'No Dice', telegraph: 'x', shape: 'cone', sizeFt: 30, damage: 'lots', save: 'dex', dc: 13 },
    { name: 'Bats', telegraph: 'Wings.', shape: 'cone', sizeFt: 30, damage: '3d10', save: 'dex', dc: 13, condition: 'Charmed', moveFt: 22 },
  ],
  setbacks: [
    { line: 'Enough!', effect: { kind: 'hazard', save: 'con', dc: 13, damage: '2d4', damageType: 'Necrotic' } },
    { line: 'More!', effect: { kind: 'enrage' } },                      // a CR 3 boss gets one
  ],
  weakness: { kind: 'vulnerability', damageType: 'radiant', lore: 'Dawn-light burns him.' },
  clues: [
    { room: 'chapel', text: 'Scorch marks in the shape of a man at the altar rail.', hideDC: 30 },
    { room: 'Nowhere', text: 'Not a room here.' },
    { room: 'Crypt', text: '' },
  ],
}), () => {}, ['Chapel', 'Crypt']);
assert.strictEqual(kit.bodyPlan, 'biped');
assert.deepStrictEqual(kit.parts, [{ name: 'right arm', kind: 'arm', holds: ['Withering Grasp'] }, { name: 'head', kind: 'head', holds: ['Blood Tithe'] }], 'unknown kinds and abilities dropped, names canonical');
assert.deepStrictEqual(kit.battlefieldActions!.map(a => a.name), ['Blood Tithe', 'Bats'], 'bad shape and bad dice dropped');
const tithe = kit.battlefieldActions![0]!, bats = kit.battlefieldActions![1]!;
assert.deepStrictEqual([tithe.sizeFt, tithe.save, tithe.dc], [15, 'con', 22], 'snapped to 5 ft, save lower-cased, DC capped');
assert.deepStrictEqual([bats.condition, bats.moveFt, bats.halfOnSave], [undefined, 20, true], 'unknown condition dropped, move snapped, halves by default');
assert.strictEqual(kit.setbacks!.length, 1, 'CR 3: one setback');
assert.strictEqual(kit.attacks, count.attacks, 'the stat block itself is untouched');

assert.deepStrictEqual(kit.weakness, { kind: 'vulnerability', damageType: 'Radiant', lore: 'Dawn-light burns him.' });
assert.deepStrictEqual(kit.damageVulnerabilities, ['Radiant'], 'a vulnerability weakness is a real one');
assert.deepStrictEqual(clues, [{ room: 'Chapel', text: 'Scorch marks in the shape of a man at the altar rail.', hideDC: 15 }], 'only real rooms, DC capped');

const partWeak = await writeBossKit(count, '', answer({ parts: [{ name: 'right arm', kind: 'arm', holds: ['Withering Grasp'] }], weakness: { kind: 'part', part: 'Right Arm', lore: 'His sword arm is half rot.' } }));
assert.deepStrictEqual(partWeak.boss.weakness, { kind: 'part', part: 'right arm', lore: 'His sword arm is half rot.' }, 'a part weakness names one of its real parts');
const nowhere = await writeBossKit(count, '', answer({ weakness: { kind: 'part', part: 'tentacle', lore: 'x' } }));
assert.strictEqual(nowhere.boss.weakness, undefined, 'a biped has no tentacle');

const failed = await writeBossKit(count, '', answer('not json at all {{{'));
assert.deepStrictEqual(failed, { boss: count, clues: [] }, 'a failed call leaves the boss exactly as it was');
console.log('bossKit selfcheck OK');
process.exit(0);
