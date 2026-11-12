// Standalone check for dungeon/bossKit.ts — `LLM_STUB=1 npx tsx src/dungeon/bossKit.selfcheck.ts` from packages/api.
// A stub adapter answers each focused call (told apart by its job line) with junk the sanitizers must catch; a call that
// fails twice leaves its piece out; the engine's settle fixes what is only numbers; each call's file lands in the folder.
import assert from 'node:assert';
import type { Character, EnemyStatBlock } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { getTextStore } from '../storage/index.ts';
import { battlefieldAction, effectiveCr, fallbackSetback, fillBoss, fitDice, moveName, moveset, readSetbackConcepts, refitBoss, settle, theIfNoun, writeBossKit } from './bossKit.ts';
import { budgetFor } from './bossBudget.ts';
import { readCommands } from '../combat/setbackCommands.ts';
import { bossParts, partName } from './parts.ts';

const count: EnemyStatBlock = {
  id: 'count', name: 'The Pale Count', cr: 3, hp: 80, ac: 15, speed: 30, isBoss: true, role: 'Boss', creatureType: 'Undead', size: 'Medium',
  stats: { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 },
  attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }],
  actions: [{ id: 'chill', kind: 'aoe', name: 'Grave Chill', range: 60, radius: 10, damage: '4d6', recharge: 5 }],
};

/** Four level 3 sword-swingers: the party every build below is priced for. */
const hero = (i: number) => ({
  id: `h${i}`, name: `Hero ${i}`, level: 3, class: 'Fighter', stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2, maxHp: 28,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const party = [0, 1, 2, 3].map(hero);
const shadowWeak = { kind: 'part' as const, part: 'shadow', lore: 'His shadow is where he keeps his life.' };
const { numbers: n, build } = budgetFor(party, shadowWeak, false); // no room given: no lair to buy
/** Dice that average about `avg` — what a model following the numbers writes. */
const about = (avg: number) => { const k = Math.max(1, Math.floor((avg - 1) / 3.5)); return `${k}d6+${Math.max(0, Math.round(avg - k * 3.5))}`; };
const per = n.round / n.attacks;
const aoe = (name: string) => ({ name, kind: 'aoe', range: 60, radius: 5, damage: about(n.actionDamage), saveAbility: 'dex' });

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
    { speed: 30, stats: { str: 16, dex: 14, con: 14, int: 'clever', wis: 12, cha: 16 },          // junk: retried
      attacks: [{ name: 'Withering Grasp', damage: about(per), damageType: 'Necrotic' }, { name: 'Claw', damage: about(per) }],
      actions: [aoe('Blood Bolt'), aoe('Blood Rain'), aoe('Blood Tide')] },
    { speed: 30, stats: { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 16 }, damageResistances: ['necrotic', 'slashing', 'feelings'],
      attacks: [{ name: 'Withering Grasp', bonus: 99, damage: about(per), damageType: 'Necrotic' }, { name: 'Claw', damage: about(per) }],
      actions: [aoe('Blood Bolt'), aoe('Blood Rain'), aoe('Blood Tide')] },
  ],
  'Your job: what it looks like': { appearance: 'Tall, bone-white, in old black velvet.' },
  'designers who will write its moves': 'It opens from the dark and drinks from the weakest first.',
  'Your job: its body': { bodyPlan: 'biped', extraParts: [{ name: 'shadow', kind: 'appendage' }, { name: 'heart', kind: 'core' }] },
  'telegraphed set piece': [
    { battlefieldActions: [
    { name: 'Blood Tithe', telegraph: 'Red threads rise.', shape: 'emanation', sizeFt: 17, damage: '1d4', damageType: 'Necrotic', save: 'CON', dc: 40, halfOnSave: true },
    { name: 'Bad Shape', telegraph: 'x', shape: 'square', sizeFt: 20, damage: '2d6', save: 'dex', dc: 13 },
    { name: 'Bats', telegraph: 'Wings.', shape: 'cone', sizeFt: 30, damage: about(n.setPieceDamage), save: 'dex', dc: 13, condition: 'Charmed', moveFt: 22 },
    { name: 'Gloom', telegraph: 'Dark.', shape: 'sphere', sizeFt: 20, damage: about(n.setPieceDamage), save: 'wis', dc: 13 },
    ] },                                                                    // Blood Tithe too light: retried
    { battlefieldActions: [
    { name: 'Blood Tithe', telegraph: 'Red threads rise.', shape: 'emanation', sizeFt: 17, damage: about(n.setPieceDamage), damageType: 'Necrotic', save: 'CON', dc: 40, halfOnSave: true },
    { name: 'Bad Shape', telegraph: 'x', shape: 'square', sizeFt: 20, damage: '2d6', save: 'dex', dc: 13 },
    { name: 'Bats', telegraph: 'Wings.', shape: 'cone', sizeFt: 30, damage: about(n.setPieceDamage), save: 'dex', dc: 13, condition: 'Charmed', moveFt: 22 },
    { name: 'Gloom', telegraph: 'Dark.', shape: 'sphere', sizeFt: 20, damage: about(n.setPieceDamage), save: 'wis', dc: 13 },
    ] },
  ],
  'You design its': ['**Kinds:** Brute, Healer, Wizard\nSetback 1\nName: Blood Tithe Unbound\nLine: "Enough!" He drinks deep.\nIdea: He heals, and feeds on every blow he lands.'],
  'Turn this D&D boss setback': [[{ when: 'now', effect: { heal: 20 } }, { target: { hook: 'on_hit' }, effect: { tmp_hp: 5 }, duration: { rounds: 999 } }]],
  'in the fight as its HP falls': { movesets: [1, 2, 3].map(() => ({ roles: ['Artillery', 'Boss'], actions: [{ name: 'Veil', kind: 'buff', range: 5, durationRounds: 2 }] })) },
  'the weapon its killer takes': [{ loot: { name: 'Tithe-Drinker', base: 'Rapier', damage: '1d8', damageType: 'piercing', properties: ['finesse'], description: 'Black.', found: 'You find it.', extras: [] } }, 'still no extras {{'],
  'the one thing that turns this fight': { weakness: { kind: 'part', part: 'Shadow', lore: 'His shadow is where he keeps his life.' } },
  'BEFORE the fight': { clues: [{ room: 'chapel', text: 'Scorch marks at the altar rail.', hideDC: 30 }, { room: 'Nowhere', text: 'Not a room.' }] },
  'Which part carries which ability': { holds: { 'right arm': ['withering grasp', 'Made Up'], head: ['Blood Tithe'], shadow: ['Bats'], 'left leg': ['Blood Bolt'] } },     // a spell in a leg: dropped
});
const { boss: kit, clues } = await writeBossKit(count, 'A vampire count takes a blood tithe.', party, a, () => {}, ['Chapel', 'Crypt'], FOLDER);

assert.deepStrictEqual(kit.attacks.map(x => x.name), ['Withering Grasp', 'Claw'], 'its own attacks, from the retried stats call, replace the template\'s');
assert.deepStrictEqual(kit.actions!.map(x => [x.name, 'recharge' in x ? x.recharge : undefined]), ['Blood Bolt', 'Blood Rain', 'Blood Tide'].slice(0, n.actions).map(x => [x, 5]), 'exactly the actions it bought, each its big one');
assert.deepStrictEqual([kit.hp, kit.ac, kit.multiattack, kit.attacks.map(x => x.bonus), kit.cr], [n.hp, n.ac, n.attacks, [n.hit, n.hit], effectiveCr(n, build.party)], 'its numbers are what it bought — a model\'s to-hit ignored — and its CR the one they match');
assert.deepStrictEqual([kit.stats.int, kit.damageResistances], [13, ['Necrotic'].slice(0, n.resistances)], 'the full INT on the retry; only what it bought, never the party\'s own Slashing, only real types');
assert.deepStrictEqual(kit.build, { ...build, filled: build.bought }, 'its build is kept: the pool, the part weakness\'s refund and what it bought — every piece written for it (no lair to wait on)');
assert.ok(build.refund > 0 && kit.kitStage === 'built');
assert.strictEqual(kit.appearance, 'Tall, bone-white, in old black velvet.', 'the appearance call writes its look');
assert.strictEqual(kit.bodyPlan, 'biped');
assert.deepStrictEqual(kit.parts, [
  { name: 'head', kind: 'head', holds: ['Blood Tithe'] },
  { name: 'right arm', kind: 'arm', holds: ['Withering Grasp'] },
  n.setPieces >= 2 ? { name: 'shadow', kind: 'appendage', holds: ['Bats'] } : { name: 'shadow', kind: 'appendage' },
], 'its plan\'s parts only where they hold something, its own extra part always (empty when the set piece it held wasn\'t bought); unknown kinds and abilities dropped');
assert.deepStrictEqual(kit.battlefieldActions!.map(x => x.name), ['Blood Tithe', 'Bats', 'Gloom'].slice(0, n.setPieces), 'a bad shape is dropped; only as many as it bought');
const [tithe, bats] = kit.battlefieldActions!;
assert.deepStrictEqual([tithe!.sizeFt, tithe!.save, tithe!.dc], [15, 'con', n.dc], 'snapped to 5 ft, save lower-cased, DC its own');
if (bats) assert.deepStrictEqual([bats.condition, bats.moveFt], [undefined, 20], 'unknown condition dropped, move snapped');
assert.strictEqual(tithe!.damage, fitDice('1d4', n.setPieceDamage), 'a set piece far off what it bought is fitted to it — its own d4 kept');
assert.strictEqual(a.asked.filter(x => x === 'telegraphed set piece').length, 1, 'fitted, not sent back');
assert.deepStrictEqual([kit.templates, kit.setbacks!.map(x => [x.name, x.commands])], [['Brute', 'Healer'], [['Blood Tithe Unbound', [{ when: 'now', effect: { heal: true } }, { when: 'on_hit', effect: { tmpHp: true } }]]]], 'its kinds (an unknown one dropped) and its setback composed: concept, then commands mended');
assert.deepStrictEqual([kit.setbacks!.length, kit.movesets!.length, kit.movesets![0]!.roles, kit.movesets![0]!.actions[0]!.kind === 'buff' && kit.movesets![0]!.actions[0]!.rollBonusDie], [n.setbacks, n.setbacks, ['Artillery'], 4], 'as many setbacks as it bought, each with its moveset; Boss is no phase role; a buff without its effect gets a d4');
assert.strictEqual(kit.loot, undefined, 'loot without extras, twice, is left out');
assert.deepStrictEqual(kit.weakness, { kind: 'part', part: 'shadow', lore: 'His shadow is where he keeps his life.' }, 'a part weakness names one of its real parts, extras included');
assert.deepStrictEqual(clues, [{ room: 'Chapel', text: 'Scorch marks at the altar rail.', hideDC: 15 }], 'only real rooms, DC capped');
assert.strictEqual(a.asked.filter(x => x === 'its OWN signature attacks').length, 2, 'the stats call was retried once');
assert.strictEqual(a.asked.indexOf('Your job: what it looks like'), 1, 'its look is written right after its lore');
assert.strictEqual(kit.behaviour, 'It opens from the dark and drinks from the weakest first.', 'how it fights, in prose, written with its concept');
assert.ok(a.asked.indexOf('designers who will write its moves') < a.asked.indexOf('its OWN signature attacks'), 'its behaviour before any move: every move is made from it');
assert.strictEqual(a.asked.at(-1), 'BEFORE the fight', 'its clues last, written from its real moves');
assert.strictEqual(await getTextStore().get(`${FOLDER}/lore.md`), 'The Count has fed on the valley for three hundred years.', 'each call leaves its file');
assert.ok(JSON.parse((await getTextStore().get(`${FOLDER}/stats.json`))!).attacks.length === 2);
await getTextStore().deletePrefix(FOLDER);

// Its attacks are held to what it bought: swings of 5d8+4 (about 26, against ~10 each) are fitted down, their own dice kept.
const brutal = { speed: 30, stats: { str: 18, dex: 10, con: 16, int: 3, wis: 10, cha: 5 },
  attacks: [{ name: 'Pulverize', damage: '5d8+4' }, { name: 'Shard', damage: '2d10+4' }], actions: [aoe('Tremor'), aoe('Quake')] };
const capped = adapter({ 'its OWN signature attacks': brutal });
const tooStrong = await writeBossKit(count, '', party, capped);
assert.deepStrictEqual(tooStrong.boss.attacks.map(x => [x.name, x.damage]), [['Pulverize', fitDice('5d8', per)], ['Shard', fitDice('2d10', per)]], 'far past what it bought: fitted down, its d8 and d10 kept');
assert.strictEqual(capped.asked.filter(x => x === 'its OWN signature attacks').length, 1);
// Its dice to a number, its own die kept: about 10 from a d8 is 2d8+1; a tiny number is one die and a minus.
assert.deepStrictEqual([fitDice('5d8+4', 10), fitDice('1d12', 4), fitDice('3d6+2', 21)], ['2d8+1', '1d12-2', '6d6']);
// A phase that only repeats what it already has adds nothing: refused.
const repeat = adapter({ 'in the fight as its HP falls': { movesets: [{ roles: ['Brute'], actions: [{ name: 'Grave Chill', kind: 'aoe', range: 30, radius: 10, damage: '2d6' }] }] } });
assert.deepStrictEqual((await writeBossKit(count, '', party, repeat)).boss.movesets?.[0]?.actions, [], 'a phase\'s copy of its own old move is dropped, the phase kept');

// Every call failing leaves the boss as it came (settled), with no clues.
const failed = await writeBossKit(count, '', party, adapter({}));
const plain = budgetFor(party, undefined, false);
const bought = { hp: plain.numbers.hp, ac: plain.numbers.ac, multiattack: plain.numbers.attacks,
  ...(plain.numbers.legendary ? { legendaryActions: plain.numbers.legendary } : {}), ...(plain.numbers.legendaryResistance ? { legendaryResistance: plain.numbers.legendaryResistance } : {}), attacks: count.attacks.map(x => ({ ...x, bonus: plain.numbers.hit, damage: fitDice(x.damage, plain.numbers.round / plain.numbers.attacks) })) };
assert.deepStrictEqual(failed, { boss: { ...settle(count), ...bought, cr: effectiveCr(plain.numbers, plain.build.party), lore: 'no idea', behaviour: 'no idea', kitStage: 'built', build: { ...plain.build, filled: plain.build.bought }, templates: ['Brute'], setbacks: [fallbackSetback('Brute', count)] }, clues: [] }, 'nothing usable: the boss as it was, at what it bought — HP, AC, its own attacks fitted — and never without its turn, the fallback setback');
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
assert.strictEqual(battlefieldAction({ name: 'X', telegraph: 'Y', shape: 'cone', damage: 'd6', save: 'dex' })!.damage, '1d6', 'a bare die is one of it');
assert.strictEqual(battlefieldAction({ name: 'X', telegraph: ['Y', 'Z'], shape: 'cone', damage: '1d6', save: 'dex' })!.telegraph, 'Y', 'its tellings written under "telegraph"');
const lenient = await writeBossKit(count, '', party, adapter({ 'the one thing that turns this fight': { weakness: { kind: 'vulnerability', damageType: 'radiant' }, lore: 'Dawn burns him.' } }));
assert.deepStrictEqual(lenient.boss.weakness, { kind: 'vulnerability', damageType: 'Radiant', lore: 'Dawn burns him.' }, 'its lore beside the weakness is still its lore');

// Fought in its room: its lair actions are bought and written from the room as listed, dice fitted; its legendary points
// and resistances are the engine's, set as bought.
const ROOM = 'Crypt: stone, enclosed; in it: brazier, coffin ×2';
const withLair = budgetFor(party, undefined, true).numbers;
const lairs = adapter({ 'lair action': { lairActions: [1, 2, 3].map(i => ({ name: `Coffin Lid ${i}`, telegraph: 'A lid slides.', shape: 'line', sizeFt: 20, damage: '6d10', save: 'dex', dc: 30, halfOnSave: true })) } });
const lairBoss = (await writeBossKit(count, '', party, lairs, () => {}, [], undefined, ROOM)).boss;
assert.strictEqual(lairBoss.lairActions?.length ?? 0, withLair.lairActions, 'as many lair actions as it bought');
if (withLair.lairActions) {
  assert.deepStrictEqual([lairBoss.lairActions![0]!.damage, lairBoss.lairActions![0]!.dc], [fitDice('6d10', withLair.lairDamage), withLair.dc], 'its room\'s nudge, not a second set piece');
  assert.ok(lairs.asked.includes('lair action'));
}
assert.deepStrictEqual([lairBoss.legendaryActions ?? 0, lairBoss.legendaryResistance ?? 0], [withLair.legendary, withLair.legendaryResistance]);

// Its CR is its whole threat's: a boss bought for four level 10s reads as one, not as the CR its basic swing alone matches.
const tenth = [0, 1, 2, 3].map(i => ({ ...hero(i), level: 10, proficiencyBonus: 4, maxHp: 85 }) as Character);
const ten = budgetFor(tenth, undefined, true);
assert.ok(effectiveCr(ten.numbers, ten.build.party) >= 9, `a level 10 party's boss reads CR ${effectiveCr(ten.numbers, ten.build.party)}`);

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

// Milestones: a refit buys again for the party as it stands — no model. Fewer heroes: fewer pieces used, the rest kept
// spare; back to four, the same ones again. A stronger party: what it bought that was never written is filled, once.
const pair = refitBoss(kit, party.slice(0, 2), false);
const pairN = budgetFor(party.slice(0, 2), kit.weakness, false).numbers;
assert.deepStrictEqual([pair.boss.hp, pair.boss.battlefieldActions?.length ?? 0, pair.boss.setbacks?.length ?? 0], [pairN.hp, Math.min(pairN.setPieces, kit.battlefieldActions!.length), Math.min(pairN.setbacks, kit.setbacks!.length)], 'two heroes: its numbers theirs, only the pieces they pay for');
const back = refitBoss(pair.boss, party, false).boss;
assert.deepStrictEqual([back.hp, back.battlefieldActions?.map(x => x.name), back.setbacks?.map(x => x.name), back.build?.spare], [kit.hp, kit.battlefieldActions?.map(x => x.name), kit.setbacks?.map(x => x.name), undefined], 'four again: the same boss, nothing spare');
// Wards are paid for like AC: a party each wearing two Fire Wards (5 off a fire blow) gets fire dice 5 higher, other
// types untouched.
const fireKit = { ...kit, attacks: [{ ...kit.attacks[0]!, damageType: 'Fire' }, { ...kit.attacks[0]!, name: 'Rake', damageType: 'Slashing' }] };
const wardedParty = party.map(c => ({ ...c, inventory: [...c.inventory!, { id: 'cm', type: 'armor', name: 'Chain Mail', armorType: 'heavy', acBonus: 16, isShield: false, legend: 1800, runes: ['fireWard', 'fireWard'] }], equipment: { ...c.equipment, body: 'cm' } }) as Character);
const meanOf = (dice: string) => { const m = /(\d+)d(\d+)([+-]\d+)?/.exec(dice)!; return Number(m[1]) * (Number(m[2]) + 1) / 2 + Number(m[3] ?? 0); };
const hitsFor = (p: Character[]) => refitBoss(fireKit, p, false).boss.attacks.map(a => meanOf(a.damage));
const [plainHits, wardedHits] = [hitsFor(party), hitsFor(wardedParty)];
assert.ok(Math.abs(wardedHits[0]! - plainHits[0]! - 5) <= 1, `fire blows fitted 5 higher against two Fire Wards: ${plainHits} vs ${wardedHits}`);
assert.ok(Math.abs(wardedHits[1]! - plainHits[1]!) <= 1, `slashing blows untouched: ${plainHits} vs ${wardedHits}`);

const strong = refitBoss(kit, tenth, false);
assert.ok(strong.missing.setPieces + strong.missing.setbacks + strong.missing.actions > 0, 'four level 10s buy pieces it never had written');
const more = adapter({
  'telegraphed set piece': { battlefieldActions: [1, 2, 3].map(i => ({ name: `Red Rite ${i}`, telegraphs: ['Red.'], shape: 'sphere', sizeFt: 20, damage: '1d6', save: 'con' })) },
  'more action': { actions: [1, 2, 3].map(i => aoe(`Night Rite ${i}`)) },
});
const filled = await fillBoss(kit, tenth, more);
const tenN = budgetFor(tenth, kit.weakness, false).numbers;
assert.deepStrictEqual([filled.battlefieldActions?.length, filled.actions?.length, filled.setbacks?.length, filled.hp], [tenN.setPieces, tenN.actions, tenN.setbacks, tenN.hp], 'filled to what they bought, at their numbers');
assert.ok(filled.battlefieldActions!.slice(kit.battlefieldActions!.length).every(x => x.name.startsWith('Red Rite') && x.dc === tenN.dc), 'new set pieces beside its own, fitted');
// Away from its lair (lairsHere false, or met outside its room): no lair actions, their points buy its own threat — the
// lair actions it had kept spare for its home.
const home = (await writeBossKit(count, '', tenth, lairs, () => {}, [], undefined, ROOM)).boss;
const homeN = budgetFor(tenth, home.weakness, true).numbers;
const away = refitBoss(home, tenth, false);
const awayN = budgetFor(tenth, home.weakness, false).numbers;
assert.ok(homeN.lairActions > 0 && home.lairActions?.length === homeN.lairActions, 'four level 10s in its lair: lair actions bought and written');
assert.deepStrictEqual([away.boss.lairActions, away.boss.build?.spare?.lairActions?.length], [undefined, homeN.lairActions], 'away: none used, kept for home');
assert.ok(awayN.round > homeN.round || awayN.setPieces + awayN.actions + awayN.legendary > homeN.setPieces + homeN.actions + homeN.legendary, 'away: the lair\'s points buy more of its own threat');
assert.strictEqual(away.missing.lairActions, 0, 'away: no lair to write');
assert.deepStrictEqual(refitBoss(away.boss, tenth, true).boss.lairActions?.map(x => x.name), home.lairActions!.map(x => x.name), 'home again: the same lair actions');

const calls = more.asked.length;
await fillBoss(filled, tenth, more);
assert.strictEqual(more.asked.length, calls, 'the same purchase is never written twice');

// A move is named for what it does, never a line of speech or a threat about someone else.
assert.equal(moveName('Hamstring Slash'), 'Hamstring Slash');
assert.equal(moveName('Step Closer and Your Friend Burns'), undefined, 'a threat is not a move');
assert.equal(moveName('A Long Sweeping Arc Of Burning Oil'), undefined, 'a sentence is not a name');

console.log('bossKit selfcheck OK');
process.exit(0);
