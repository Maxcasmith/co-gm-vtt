// Check for creatures that talk first — `tsx src/dungeon/meets.selfcheck.ts` from packages/api. The builder says how a
// creature meets the party (EnemyStatBlock.meets) and how it feels about them (regard): one that "talks" never starts
// a fight on sight; the conversation turns it (the Director's STANCE hostile), after which it fights like anything
// else. Its regard is each character's starting score in relationships.md, which the Director and narrator read.
// On Castle Black's saved dungeon (the Count talks, regard 0) under a throwaway campaign, deleted either way.
import assert from 'node:assert';
import { readFileSync } from 'fs';
import type { Dungeon, DungeonEntity } from 'shared';
import { deleteCampaign } from '../storage.ts';
import { hailing, startsFights } from './runtime.ts';
import { hostilityDelta, household, hostilityOf, personality, startingHostility } from './hostility.ts';
import { roomAt } from './index.ts';
import { meeting } from './manifest.ts';
import { runDirectorCommands } from './toolkit.ts';
import { pendingSpawnEntity } from './placer.ts';
import { feelingsOf, seedRegard, applyNpcRel } from '../session-processor/npcMemory.ts';
import { buildDirectorScene, directDungeon } from '../session-processor/director.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';

const SLUG = '__selfcheck-meets__';
const d = JSON.parse(readFileSync(new URL('../../storage/saved-adventures/castle-black/dungeons/3afd2268-6fc7-46c1-bd9d-776b04bcd6d6.json', import.meta.url), 'utf-8')) as Dungeon;

try {
  await deleteCampaign(SLUG);
  // The builder's answer, cleaned: only "talks" is kept, regard clamped.
  assert.deepStrictEqual(meeting({ meets: 'talks', regard: -40 }), { meets: 'talks', regard: 0 });
  assert.deepStrictEqual(meeting({ meets: 'attacks', regard: 72.4 }), { regard: 72 });
  assert.deepStrictEqual(meeting({ meets: 'whatever' }), {});

  // The Count, risen: he holds to talk (his hostility starts below 20); creatures elsewhere attack on sight.
  const held = d.pendingSpawns!.find(p => p.statBlock.name === 'The Pale Count')!;
  assert.strictEqual(held.statBlock.meets, 'talks', 'Castle Black: the Count talks first');
  const hall = d.rooms.find(r => r.name === 'Great Hall')!;
  const count = pendingSpawnEntity(held, hall.x + Math.floor(hall.width / 2), hall.y + 1);
  d.entities.push(count);
  assert.strictEqual(hostilityOf(d, count), 19, 'unmet, he would start at 19: hates them (regard 0), proud, brave');
  assert(!startsFights(count, d), 'below 20: he does not start a fight on sight');
  const hound = d.entities.find(e => e.name === 'Grave Hound')!;
  assert.strictEqual(hostilityOf(d, hound), 20, 'a creature with none set is 20, as before');
  assert(startsFights(hound, d), 'and attacks on sight');
  assert(!startsFights(d.entities.find(e => e.name === "Miller's Daughter")!, d), 'one on the party\'s side never does');

  // He speaks to a PC who comes into his hall and can see him — once; not to one elsewhere.
  const none = new Set<string>();
  const inHall = { gx: hall.x + 1, gy: hall.y + hall.height - 2 };
  const crypt = d.rooms.find(r => r.name === 'Crypt')!;
  assert.strictEqual(hailing(d, inHall, none)?.id, count.id, 'a PC walks into his hall: he speaks');
  assert.strictEqual(hailing(d, { gx: crypt.x + 1, gy: crypt.y + 1 }, none), undefined, 'not to one in another room');
  assert.strictEqual(hailing(d, inHall, none, id => id === count.id), undefined, 'not mid-fight');
  count.hailedBy = 'Gunthor';
  assert.strictEqual(hailing(d, inHall, none), undefined, 'only once');
  delete count.hailedBy;
  const daughter = d.entities.find(e => e.name === "Miller's Daughter")!;
  const cell = d.rooms.find(r => r.name === 'Oubliette')!;
  assert.strictEqual(hailing({ ...d, entities: [{ ...daughter, statBlock: { ...daughter.statBlock!, meets: 'talks' } }] }, { gx: cell.x + 1, gy: cell.y + 1 }, none), undefined, 'one on the party\'s side never hails');

  // His first impression becomes each character's score; one he already has feelings about keeps them.
  await applyNpcRel(SLUG, 'the-pale-count', 'li', 20, 'spared his attendant');
  await seedRegard(SLUG, 'the-pale-count', count.statBlock!.regard!, ['Gunthor', 'li', 'Cress']);
  assert.deepStrictEqual(await feelingsOf(SLUG, 'the-pale-count'), { li: 70, Gunthor: 0, Cress: 0 });

  // The Director sees who he is to them.
  const scene = buildDirectorScene(d, ['Gunthor'], [], [], [], [], 'The Pale Count', { Gunthor: 0, li: 70, Cress: 0 }).text;
  assert(scene.includes('holding to talk') && scene.includes('Gunthor 0, li 70, Cress 0'), scene.slice(0, 400));

  // The hostility meter's pure parts: where it starts, who is household, who holds.
  assert.strictEqual(startingHostility({ bargaining: 0.5, bravery: 0.5, faith: 0.5, greed: 0.5, pride: 0.5, suspicion: 0.5 }, [50, 50]), 10, 'neutral feelings, middling nature: 10');
  assert.strictEqual(startingHostility(count.statBlock!.temperament, [0, 0, 0]), 19, 'the Count: hates them (+5), proud (+2), brave (+1.6) → 18.6, rounded 19');
  assert.strictEqual(startingHostility({ bargaining: 0.5, bravery: 0.1, faith: 0.5, greed: 0.5, pride: 0.2, suspicion: 0.5 }, [80]), 4, 'a timid, humble one who likes them starts low');
  assert.strictEqual(startingHostility(undefined, []), 10);
  assert.strictEqual(personality({ bargaining: 0.5, bravery: 0.9, faith: 0.5, greed: 0.1, pride: 0.95, suspicion: 0.5 }), 'arrogant, takes insults and threats badly, fearless, indifferent to coin');
  const footmen = d.entities.filter(e => e.name === 'Husk Footman' && roomAt(d, e.x, e.y)?.id === hall.id);
  assert.deepStrictEqual(household(d, count).map(e => e.id).sort(), footmen.map(e => e.id).sort(), 'his household: the footmen in his hall');
  assert(footmen.every(f => hostilityOf(d, f) === 19 && !startsFights(f, d)), 'they read his hostility: they hold while he talks');
  count.hostility = 7;
  assert(footmen.every(f => hostilityOf(d, f) === 7), 'and follow it as it moves');
  delete count.hostility;

  // The model labels a line, the engine sets the figure by temperament — the same label, the same figure, always.
  const corvane = { bargaining: 0.6, bravery: 0.85, faith: 0.8, greed: 0.2, pride: 0.95, suspicion: 0.7 };
  assert.deepStrictEqual(['attack', 'threat', 'insult', 'rudeness', 'neutral', 'courtesy', 'appeal', 'payment', 'apology'].map(c => hostilityDelta(c as never, corvane)),
    [20, 7, 6, 1, 0, -2, -3, -1, -4], 'Ser Corvane: arrogant (insult and threat bite), suspicious (courtesy dulled), not greedy');
  const coward = { bargaining: 0.5, bravery: 0.1, faith: 0.3, greed: 0.9, pride: 0.2, suspicion: 0.2 };
  assert(hostilityDelta('threat', coward) < 0, 'a coward threatened is cowed');
  assert(hostilityDelta('payment', coward) < hostilityDelta('payment', corvane), 'the greedy warm to coin');
  assert.strictEqual(hostilityDelta('payment', { ...coward, greed: 0 }), 0, 'coin means nothing to one with no greed');
  assert.strictEqual(hostilityDelta('rudeness', { ...coward, pride: 0 }), 1, 'anything that moves them moves them by at least 1');
  assert.strictEqual(hostilityDelta('insult'), 4, 'no temperament: the plain figure');

  // A Director that wants him to attack: never — in a talk, only the hostility meter turns him.
  const eager: StoryProviderAdapter = { complete: async () => '', stream: async () => '', validateKey: async () => true,
    chat: async () => JSON.stringify({ commands: [{ cmd: 'STANCE', entityId: count.id, stance: 'hostile' }] }) };
  await directDungeon(SLUG, d, ['Gunthor'], [], eager, true, 'The Pale Count');
  await directDungeon(SLUG, d, ['Gunthor'], [], eager, true, 'The Pale Count');
  assert.strictEqual(count.hostility, undefined, 'the Director never turns a talker mid-talk');
  // Outside a talk, STANCE hostile is hostility 20: he — and his footmen with him — attack on sight.
  await runDirectorCommands(SLUG, d, [{ cmd: 'STANCE', entityId: count.id, stance: 'hostile' }]);
  assert.strictEqual(count.hostility, 20);
  assert(startsFights(count as DungeonEntity, d) && footmen.every(f => startsFights(f, d)), 'hostile at 20: he and his footmen attack on sight');
  assert.strictEqual(hailing(d, inHall, none), undefined, 'turned, he has nothing more to say');
  console.log('meets selfcheck: OK — talkers hold until turned and hail a PC who walks into their room once, regard seeds the scores (kept where they exist), the Director sees both, hostility starts from feelings and nature (absent = 20), his household reads his, the Director never turns him mid-talk, STANCE hostile is 20.');
} finally {
  await deleteCampaign(SLUG);
}
process.exit(0);
