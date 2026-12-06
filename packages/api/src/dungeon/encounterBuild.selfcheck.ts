// Buying a room's fight for the party: bodies placed in the room from the roster's kinds only, a fighter's bought action
// cast before it swings, a re-buy before anyone saw it replaces the bodies, one after only refits their numbers, a fight
// marks it fought for good, and the story's own fighter is bought as it was written (a talker still talks).
//   LLM_STUB=1 npx tsx src/dungeon/encounterBuild.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { Character, Dungeon, EnemyStatBlock, RosterVariant } from 'shared';
import { buildEncounters, fightEncounters } from './encounterBuild.ts';
import { toClientDungeon } from './index.ts';

const block = (over: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: 'b', name: 'Template', cr: 1, hp: 30, ac: 13, speed: 30, size: 'Medium', creatureType: 'Humanoid',
  stats: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, attacks: [{ name: 'Blade', bonus: 4, damage: '1d8+2' }], ...over,
}) as EnemyStatBlock;
const bolt = { id: 'x', kind: 'aoe' as const, name: 'Sparks', range: 30, radius: 10, damage: '2d6', saveAbility: 'dex' as const };
const roster: RosterVariant[] = [
  { id: 'grunt', name: 'Grunt', appearance: 'a grunt', creatureType: 'Humanoid', size: 'Medium', roles: ['Infantry', 'Ranged'], rank: 'minion', side: 'Them', block: block(),
    weights: { hp: 1, ac: 1, hit: 1, dmg: 1 }, kits: { Infantry: { attacks: [{ name: 'Club', bonus: 0, damage: '1d6' }], actions: [], ladder: [bolt] }, Ranged: { attacks: [{ name: 'Sling', bonus: 0, damage: '1d4', range: 30 }], actions: [], ladder: [] } } },
  { id: 'mender', name: 'Mender', appearance: 'a mender', creatureType: 'Humanoid', size: 'Medium', roles: ['Healer'], rank: 'regular', side: 'Them', block: block({ hp: 20 }),
    weights: { hp: 0.8, ac: 1, hit: 1, dmg: 0.8 }, kits: { Healer: { attacks: [{ name: 'Knife', bonus: 0, damage: '1d4' }], actions: [{ id: 'h', kind: 'heal', name: 'Mend', range: 30, healFormula: '1d8' }], ladder: [] } } },
];
const hero = (level: number, cls: string, i: number) => ({
  id: `h${i}`, name: `Hero ${i}`, level, class: cls, stats: { str: 14, dex: 14, con: 14, int: 14, wis: 12, cha: 10 }, proficiencyBonus: 2 + Math.floor((level - 1) / 4), maxHp: 10 * level,
  inventory: [{ id: 'w', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['martial'], isFinesse: false, attackBonus: level >= 5 ? 3 : 0 }], equipment: { mainHand: 'w' }, spells: [],
}) as unknown as Character;
const party = (level: number) => [hero(level, 'Fighter', 1), hero(level, 'Wizard', 2)];
const W = 14;
const dungeon = (): Dungeon => ({
  id: 'd1', name: 'Test', width: W, height: W, cells: Array.from({ length: W }, () => Array(W).fill(1)), positions: {},
  rooms: [{ id: 'r1', name: 'Hall', x: 1, y: 1, width: 10, height: 10, encounter: { tier: 'high', variants: ['grunt', 'mender'], state: 'planned' } }],
  entities: [{ id: 'cast-1', type: 'creature', x: 2, y: 2, name: 'Warden', discovered: false, statBlock: block({ id: 'cast-1', name: 'Warden', role: 'Brute', side: 'Them', meets: 'talks', regard: 30 }) }],
  roster,
}) as unknown as Dungeon;

const d = dungeon();
const placed = buildEncounters(d, party(3));
const room = d.rooms[0]!, enc = room.encounter!;
assert.strictEqual(enc.state, 'bought');
assert.ok(placed.length >= 1, 'bodies placed');
assert.ok(placed.every(e => e.x >= room.x && e.x < room.x + room.width && e.y >= room.y && e.y < room.y + room.height), 'all inside the room');
assert.ok(enc.groups!.every(g => g.variant === 'cast-1' || (roster.find(v => v.id === g.variant)!.roles as string[]).includes(g.role)), 'only roles a kind may fill');
const warden = d.entities.find(e => e.id === 'cast-1')!.statBlock!;
assert.strictEqual(warden.meets, 'talks', 'a story talker still talks first');
assert.ok(enc.groups!.some(g => g.variant === 'cast-1' && g.base?.hp === 30), 'its block as written is kept');
const fighterWithAction = d.entities.find(e => e.statBlock?.role === 'Infantry' && e.statBlock.actions?.length);
if (fighterWithAction) assert.ok(fighterWithAction.statBlock!.tactics?.some(m => m.id === 'boss-unleash'), 'a fighter casts what it bought');
const mender = d.entities.find(e => e.statBlock?.name === 'Mender');
if (mender) assert.ok(mender.statBlock!.actions?.some(a => a.kind === 'heal'), 'a healer has its heal free');
assert.ok(placed.every(e => e.statBlock!.attacks.every(a => a.bonus !== 0)), 'to-hit is the engine\'s');
assert.ok(enc.points && enc.points.spent > 0 && enc.points.spent <= enc.points.budget, `its purchase is kept, inside its purse: ${JSON.stringify(enc.points)}`);

// A lone level 1 hero (10 HP): no bought attack crits them dead in one swing.
const solo = dungeon();
const crit = (f: string) => { const m = f.match(/^(\d+)d(\d+)([+-]\d+)?$/)!; return 2 * Number(m[1]) * Number(m[2]) + Number(m[3] ?? 0); };
const lone = buildEncounters(solo, [hero(1, 'Wizard', 9)]);
assert.ok(lone.every(e => e.statBlock!.attacks.every(a => crit(a.damage) < 10)), `no one-shot crit: ${lone.flatMap(e => e.statBlock!.attacks.map(a => a.damage)).join(', ')}`);

// Before anyone saw it: bought anew for the party as it now stands.
const firstIds = new Set(placed.map(e => e.id));
const again = buildEncounters(d, party(8));
assert.ok(again.every(e => !firstIds.has(e.id)) && d.entities.every(e => !firstIds.has(e.id)), 'unseen bodies replaced');
assert.strictEqual(enc.groups!.find(g => g.variant === 'cast-1')!.base!.hp, 30, 'the story fighter starts from its own block again');

// Once seen: the count stays, the numbers follow the party.
d.entities.find(e => again.some(x => x.id === e.id))!.discovered = true;
const count = d.entities.filter(e => e.type === 'creature').length, hpBefore = again[0]!.statBlock!.hp;
assert.strictEqual(buildEncounters(d, party(1)).length, 0, 'nothing new placed once seen');
assert.strictEqual(d.entities.filter(e => e.type === 'creature').length, count, 'the bodies seen stay');
assert.ok(d.entities.find(e => e.id === again[0]!.id)!.statBlock!.hp < hpBefore, 'refitted down for a weaker party');

// A fight: refitted for the group in it, then never touched again.
assert.ok(fightEncounters(d, [d.entities.find(e => e.id === again[0]!.id)!], party(2)));
assert.strictEqual(enc.state, 'fought');
const frozen = JSON.stringify(d.entities);
buildEncounters(d, party(10));
assert.strictEqual(JSON.stringify(d.entities), frozen, 'a fought room is left alone');

// Spoilers stay on the server.
const client = toClientDungeon(d);
assert.ok(!client.roster && client.rooms.every(r => !r.encounter), 'the roster and each room\'s fight never go to players');

console.log('encounterBuild selfcheck OK');
