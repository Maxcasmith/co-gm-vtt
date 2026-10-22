// Standalone check for dungeon/bossKit.ts — `LLM_STUB=1 npx tsx src/dungeon/bossKit.selfcheck.ts` from packages/api.
// A stub adapter answers each focused call (told apart by its job line) with junk the sanitizers must catch; a call that
// fails twice leaves its piece out; the engine's settle fixes what is only numbers; each call's file lands in the folder.
import assert from 'node:assert';
import type { EnemyStatBlock } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { getTextStore } from '../storage/index.ts';
import { battlefieldAction, fallbackSetback, moveset, readSetbackConcepts, settle, theIfNoun, writeBossKit } from './bossKit.ts';
import { readCommands } from '../combat/setbackCommands.ts';
import { bossParts, partName } from './parts.ts';

const count: EnemyStatBlock = {
  id: 'count', name: 'The Pale Count', cr: 3, hp: 80, ac: 15, speed: 30, isBoss: true, role: 'Boss', creatureType: 'Undead', size: 'Medium',
  stats: { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 },
  attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }],
  actions: [{ id: 'chill', kind: 'aoe', name: 'Grave Chill', range: 60, radius: 10, damage: '4d6', recharge: 5 }],
};

/** Answers by the job each prompt names; a list answers its calls in turn (the retry gets the next). */
function adapter(jobs: Record<string, unknown | unknown[]>): StoryProviderAdapter & { asked: string[] } {
  const asked: string[] = [];
  const turn = new Map<string, number>();
  const stream = async (prompt: string, on: (t: string) => void) => {
    const job = Object.keys(jobs).find(k => prompt.includes(k));
    asked.push(job ?? '?');
    const v = job ? jobs[job] : 'no idea';
    const i = turn.get(job ?? '') ?? 0;
    turn.set(job ?? '', i + 1);
    const pick = Array.isArray(v) && job !== 'writing the lore' ? v[Math.min(i, v.length - 1)] : v;
    const s = typeof pick === 'string' ? pick : JSON.stringify(pick);
    on(s);
    return s;
  };
  return { stream, asked } as unknown as StoryProviderAdapter & { asked: string[] };
}

const FOLDER = '__selfcheck-bosskit__';
const a = adapter({
  'writing the lore': 'The Count has fed on the valley for three hundred years.',
  'its OWN signature attacks': [
    { hp: 999, ac: 15, speed: 30, stats: { str: 16, dex: 14, con: 14, int: 'clever', wis: 12, cha: 16 },          // junk: retried
      attacks: [{ name: 'Withering Grasp', bonus: 5, damage: '2d6+3', damageType: 'Necrotic' }, { name: 'Claw', bonus: '+5', damage: '1d8+3' }], multiattack: 2,
      actions: [{ name: 'Blood Bolt', kind: 'aoe', range: 60, radius: 5, damage: '3d8', saveAbility: 'dex', saveDC: 13 }] },
    { hp: 999, ac: 15, speed: 30, stats: { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 }, damageResistances: ['necrotic', 'feelings'],
      attacks: [{ name: 'Withering Grasp', bonus: 5, damage: '2d6+3', damageType: 'Necrotic' }, { name: 'Claw', bonus: '+5', damage: '1d8+3' }], multiattack: 2,
      actions: [{ name: 'Blood Bolt', kind: 'aoe', range: 60, radius: 5, damage: '3d8', saveAbility: 'dex', saveDC: 13 }, { name: 'Gaze', kind: 'debuff', range: 30, durationRounds: 2 }] },
  ],
  'Your job: what it looks like': { appearance: 'Tall, bone-white, in old black velvet.' },
  'Your job: its body': { bodyPlan: 'biped', extraParts: [{ name: 'shadow', kind: 'appendage' }, { name: 'heart', kind: 'core' }] },
  'telegraphed set pieces': [
    { battlefieldActions: [
    { name: 'Blood Tithe', telegraph: 'Red threads rise.', shape: 'emanation', sizeFt: 17, damage: '4d10', damageType: 'Necrotic', save: 'CON', dc: 40, halfOnSave: true },
    { name: 'Bad Shape', telegraph: 'x', shape: 'square', sizeFt: 20, damage: '2d6', save: 'dex', dc: 13 },
    { name: 'Bats', telegraph: 'Wings.', shape: 'cone', sizeFt: 30, damage: '1d4', save: 'dex', dc: 13, condition: 'Charmed', moveFt: 22 },
    ] },                                                                    // Bats too light: retried
    { battlefieldActions: [
    { name: 'Blood Tithe', telegraph: 'Red threads rise.', shape: 'emanation', sizeFt: 17, damage: '4d10', damageType: 'Necrotic', save: 'CON', dc: 40, halfOnSave: true },
    { name: 'Bad Shape', telegraph: 'x', shape: 'square', sizeFt: 20, damage: '2d6', save: 'dex', dc: 13 },
    { name: 'Bats', telegraph: 'Wings.', shape: 'cone', sizeFt: 30, damage: '5d10', save: 'dex', dc: 13, condition: 'Charmed', moveFt: 22 },
    ] },
  ],
  'You design its': ['**Kinds:** Brute, Healer, Wizard\nSetback 1\nName: Blood Tithe Unbound\nLine: "Enough!" He drinks deep.\nIdea: He heals, and feeds on every blow he lands.'],
  'Turn this D&D boss setback': [[{ when: 'now', effect: { heal: 20 } }, { target: { hook: 'on_hit' }, effect: { tmp_hp: 5 }, duration: { rounds: 999 } }]],
  'turn in the fight': { movesets: [{ roles: ['Artillery', 'Boss'], actions: [{ name: 'Veil', kind: 'buff', range: 5, durationRounds: 2 }] }] },
  'the weapon its killer takes': [{ loot: { name: 'Tithe-Drinker', base: 'Rapier', damage: '1d8', damageType: 'piercing', properties: ['finesse'], description: 'Black.', found: 'You find it.', extras: [] } }, 'still no extras {{'],
  'the one thing that turns this fight': { weakness: { kind: 'part', part: 'Shadow', lore: 'His shadow is where he keeps his life.' } },
  'BEFORE the fight': { clues: [{ room: 'chapel', text: 'Scorch marks at the altar rail.', hideDC: 30 }, { room: 'Nowhere', text: 'Not a room.' }] },
  'Which part carries which ability': { holds: { 'right arm': ['withering grasp', 'Made Up'], head: ['Blood Tithe'], shadow: ['Bats'], 'left leg': ['Blood Bolt'] } },     // a spell in a leg: dropped
});
const { boss: kit, clues } = await writeBossKit(count, 'A vampire count takes a blood tithe.', a, () => {}, ['Chapel', 'Crypt'], FOLDER);

assert.deepStrictEqual(kit.attacks.map(x => x.name), ['Withering Grasp', 'Claw'], 'its own attacks, from the retried stats call, replace the template\'s');
assert.deepStrictEqual(kit.actions!.map(x => [x.name, x.kind === 'debuff' ? x.rollPenaltyDie : 'recharge' in x ? x.recharge : undefined]), [['Blood Bolt', 5], ['Gaze', 4]], 'own actions; a debuff without its effect gets a d4');
assert.deepStrictEqual([kit.hp, kit.ac, kit.stats.int, kit.damageResistances], [90, 15, 13, ['Necrotic']], 'its own numbers: HP held to half again its CR\'s (CR 3: 60), the full INT on the retry, only real damage types');
assert.strictEqual(kit.appearance, 'Tall, bone-white, in old black velvet.', 'the appearance call writes its look');
assert.strictEqual(kit.bodyPlan, 'biped');
assert.deepStrictEqual(kit.parts, [
  { name: 'head', kind: 'head', holds: ['Blood Tithe'] },
  { name: 'right arm', kind: 'arm', holds: ['Withering Grasp'] },
  { name: 'shadow', kind: 'appendage', holds: ['Bats'] },
], 'its plan\'s parts only where they hold something, its own extra part always; unknown kinds and abilities dropped');
assert.deepStrictEqual(kit.battlefieldActions!.map(x => x.name), ['Blood Tithe', 'Bats'], 'a bad shape is dropped');
const [tithe, bats] = kit.battlefieldActions!;
assert.deepStrictEqual([tithe!.sizeFt, tithe!.save, tithe!.dc], [15, 'con', 22], 'snapped to 5 ft, save lower-cased, DC capped');
assert.deepStrictEqual([bats!.condition, bats!.moveFt], [undefined, 20], 'unknown condition dropped, move snapped');
assert.strictEqual(bats!.damage, '5d10', 'a set piece too light to dodge goes back to the model, which fixes it — the engine never raises it');
assert.strictEqual(a.asked.filter(x => x === 'telegraphed set pieces').length, 2);
assert.deepStrictEqual([kit.templates, kit.setbacks!.map(x => [x.name, x.commands])], [['Brute', 'Healer'], [['Blood Tithe Unbound', [{ when: 'now', effect: { heal: true } }, { when: 'on_hit', effect: { tmpHp: true } }]]]], 'its kinds (an unknown one dropped) and its setback composed: concept, then commands mended');
assert.deepStrictEqual([kit.setbacks!.length, kit.movesets![0]!.roles, kit.movesets![0]!.actions[0]!.kind === 'buff' && kit.movesets![0]!.actions[0]!.rollBonusDie], [1, ['Artillery'], 4], 'CR 3: one setback; Boss is no phase role; a buff without its effect gets a d4');
assert.strictEqual(kit.loot, undefined, 'loot without extras, twice, is left out');
assert.deepStrictEqual(kit.weakness, { kind: 'part', part: 'shadow', lore: 'His shadow is where he keeps his life.' }, 'a part weakness names one of its real parts, extras included');
assert.deepStrictEqual(clues, [{ room: 'Chapel', text: 'Scorch marks at the altar rail.', hideDC: 15 }], 'only real rooms, DC capped');
assert.strictEqual(a.asked.filter(x => x === 'its OWN signature attacks').length, 2, 'the stats call was retried once');
assert.strictEqual(a.asked.indexOf('Your job: what it looks like'), 1, 'its look is written right after its lore');
assert.strictEqual(await getTextStore().get(`${FOLDER}/lore.md`), 'The Count has fed on the valley for three hundred years.', 'each call leaves its file');
assert.ok(JSON.parse((await getTextStore().get(`${FOLDER}/stats.json`))!).attacks.length === 2);
await getTextStore().deletePrefix(FOLDER);

// Its round is checked against its CR's: two swings of 5d8+4 at CR 3 (about 53, against ~25) go back, twice, and it keeps its template attacks.
const brutal = { hp: 60, ac: 15, speed: 30, stats: { str: 18, dex: 10, con: 16, int: 3, wis: 10, cha: 5 }, multiattack: 2,
  attacks: [{ name: 'Pulverize', bonus: 5, damage: '5d8+4' }, { name: 'Shard', bonus: 5, damage: '2d10+4' }], actions: [{ name: 'Tremor', kind: 'aoe', range: 30, radius: 10, damage: '2d6' }] };
const capped = adapter({ 'its OWN signature attacks': brutal });
const tooStrong = await writeBossKit(count, '', capped);
assert.deepStrictEqual(tooStrong.boss.attacks, count.attacks, 'too strong for its CR: its own attacks are refused');
assert.strictEqual(capped.asked.filter(x => x === 'its OWN signature attacks').length, 2);
// A phase that only repeats what it already has adds nothing: refused.
const repeat = adapter({ 'in the fight as its HP falls': { movesets: [{ roles: ['Brute'], actions: [{ name: 'Grave Chill', kind: 'aoe', range: 30, radius: 10, damage: '2d6' }] }] } });
assert.strictEqual((await writeBossKit(count, '', repeat)).boss.movesets, undefined, 'a phase of its own old moves is refused');

// Every call failing leaves the boss as it came (settled), with no clues.
const failed = await writeBossKit(count, '', adapter({}));
assert.deepStrictEqual(failed, { boss: { ...settle(count), templates: ['Brute'], setbacks: [fallbackSetback('Brute', count)] }, clues: [] }, 'nothing usable: the boss as it was, but never without its turn — the fallback setback');
assert.deepStrictEqual(settle(count), count, 'settle leaves a sound boss alone');

// Format a small model gets wrong is the engine's to fix, not a reason to throw the piece away.
assert.deepStrictEqual(readCommands([
  { when: 'on_hit_taken', effect: { save: { ability: 'dex', damage_type: 'fire', condition: 'slowed' }, tmp_hp: 10 }, duration: { rounds: 1 } },
  { when: 'start_of_turn', effect: { condition: 'restrained|blinded' } },
  { when: 'now', effect: { spawn: { kind: 'Sandstorm Veil', count: 1 }, speed_add: -10 }, duration: null },
  { when: 'whenever', effect: { heal: 5 } },
  { when: 'on_hit', effect: { bonus_damage: { type: 'Psychic', value: 3 }, retaliate: { type: 'gloom' } } },
  { when: 'on_hit', effect: { bonus_damage: { type: 'psychic' } } },
]), [
  { when: 'on_hit_taken', effect: { tmpHp: true, save: { ability: 'dex', damageType: 'Fire', condition: 'slowed' } } },
  { when: 'start_of_turn', effect: { save: { ability: 'str', condition: 'restrained' } } },
  { when: 'now', effect: { spawn: 'Infantry' } },
  { when: 'on_hit', effect: { bonusDamage: 'Psychic' } },
], 'commands mended: a trigger "for 1 round" is the rest of the fight, a repeat is one, slowed kept, a bare condition saved against, an unknown spawn Infantry, a slowing of itself, an unknown when and a made-up damage type dropped');
const brute = fallbackSetback('Artillery', { ...count, attacks: [{ name: 'Bite', bonus: 5, damage: '1d8', damageType: 'Necrotic' }] });
assert.deepStrictEqual([brute.line.includes(count.name), brute.commands[0]!.effect.save!.damageType], [true, 'Necrotic'], 'a fallback names the boss and uses its own damage type');
assert.strictEqual(readSetbackConcepts('Kinds: Brute\nSetback 1\nName: X\nLine: Y', 1), undefined, 'a concept missing its idea is unread');
assert.strictEqual(battlefieldAction({ name: 'X', telegraph: 'Y', shape: 'cone', damage: '2d6', save: 'Dexterity' })!.save, 'dex', 'a save written out in full');
assert.strictEqual(battlefieldAction({ name: 'X', telegraph: 'Y', shape: 'cone', damage: '4d8 + 2 necrotic', save: 'dex' })!.damage, '4d8+2', 'dice with their type written after');
const lenient = await writeBossKit(count, '', adapter({ 'the one thing that turns this fight': { weakness: { kind: 'vulnerability', damageType: 'radiant' }, lore: 'Dawn burns him.' } }));
assert.deepStrictEqual(lenient.boss.weakness, { kind: 'vulnerability', damageType: 'Radiant', lore: 'Dawn burns him.' }, 'its lore beside the weakness is still its lore');

// A phase's moveset: real roles only (never Boss, at most two), runnable actions only, ids its own.
const phase = moveset({ roles: ['Artillery', 'Boss', 'Brute', 'Healer'], actions: [
  { name: 'Blood Bolt', kind: 'aoe', range: 60, radius: 5, damage: '3d8', damageType: 'Necrotic', saveAbility: 'DEX', saveDC: 13 },
  { name: 'No Dice', kind: 'aoe', range: 60, radius: 5, damage: 'lots' },
  { name: 'Summon', kind: 'summon' },
  { name: 'Gaze', kind: 'debuff', range: 30, durationRounds: 2, rollPenaltyDie: 4, recharge: 5 },
] }, 1)!;
assert.deepStrictEqual(phase.roles, ['Artillery', 'Brute']);
assert.deepStrictEqual(phase.actions.map(x => [x.id, x.name]), [['phase1-0', 'Blood Bolt'], ['phase1-3', 'Gaze']]);
assert.strictEqual(moveset({ roles: ['Boss'], actions: [] }, 1), undefined, 'no real role, no moveset');
// A short name its own prose writes in lower case is a plain noun and gets its "the"; a given name is left alone.
assert.deepStrictEqual([theIfNoun('Wyrm', 'The wyrm coils in the reeds.'), theIfNoun('Ossa', 'Ossa hunts the marsh.'), theIfNoun('the Wyrm', 'the wyrm'), theIfNoun('Bog Wyrm', 'two wyrms')],
  ['the Wyrm', 'Ossa', 'the Wyrm', 'the Bog Wyrm'], 'the only for a plain noun');
assert.deepStrictEqual(['head5', 'Head 2', 'tail', 'eye_3', 'head 12'].map(partName), ['fifth head', 'second Head', 'tail', 'third eye', 'head 12'], 'numbered part names read as words');
assert.deepStrictEqual(bossParts([{ name: 'tendril', kind: 'arm' }, { name: 'Tendril', kind: 'arm' }, { name: 'crown', kind: 'head' }, { name: 'tendril', kind: 'arm' }], []).map(p => p.name), ['tendril', 'second Tendril', 'crown', 'third tendril'], 'parts of one name are told apart');
assert.deepStrictEqual(bossParts([{ name: 'head', kind: 'head' }], [], ['head', 'tail']).map(p => p.name), ['second head'], "an extra beside its plan's own");
console.log('bossKit selfcheck OK');
process.exit(0);
