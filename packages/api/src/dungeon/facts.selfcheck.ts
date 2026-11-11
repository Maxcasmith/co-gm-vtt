// Check for the strands' fact feed — `tsx src/dungeon/facts.selfcheck.ts` from packages/api. Pure matching first, then
// recordFact on real storage under a throwaway campaign: the Castle Black case — the coffin found before anything
// asked for it still meets the goal and the quest that name it later, and a held creature arrives on the fact it
// waits on; every goal met completes a strand, one that can never be loses it (docs/QUESTLINES.md). The throwaway
// campaign is deleted whether the checks pass or throw.
import assert from 'node:assert';
import type { Dungeon, DungeonRoom, FactCondition } from 'shared';
import { dungeonQuestlineId } from 'shared';
import { deleteCampaign, readQuests, upsertQuests } from '../storage.ts';
import { conditionMet, factMatches, recordFact, sameItem, takeFromLoot } from './facts.ts';
import { spawnPending } from './placer.ts';
import { dungeonEvents } from './events.ts';

const SLUG = '__selfcheck-facts__';

function pure() {
  assert(sameItem('onyx pendant', 'a black onyx pendant resting in the soil where a heart would lie'));
  assert(sameItem('Black Onyx Pendant', 'onyx pendant'));
  assert(!sameItem('pendant', 'a silver locket'));
  assert(factMatches({ fact: 'item_gone', item: 'onyx pendant' }, { kind: 'item_gone', item: 'Black Onyx Pendant', from: 'Guy' }));
  assert(!factMatches({ fact: 'item_gone', item: 'onyx pendant' }, { kind: 'item_held', item: 'Black Onyx Pendant', by: 'Guy' }));
  assert(!factMatches({ fact: 'door_state', doorId: 'd1', state: 'open' }, { kind: 'door_state', doorId: 'd1', state: 'closed' }));
  const facts = [{ kind: 'entity_discovered' as const, entityId: 'coffin' }];
  assert(conditionMet({ any: [{ fact: 'creature_dead', entityId: 'count' }, { fact: 'entity_discovered', entityId: 'coffin' }] }, facts));
  assert(!conditionMet({ all: [{ fact: 'creature_dead', entityId: 'count' }, { fact: 'entity_discovered', entityId: 'coffin' }] }, facts));

  // A DM-tagged pickup takes its line out of the loot in the room — not a whole neighbouring container.
  const room = { id: 'crypt', x: 0, y: 0, width: 5, height: 5 } as DungeonRoom;
  const dungeon = { entities: [
    { id: 'coffin', type: 'loot', x: 1, y: 1, name: "The Count's Coffin", discovered: true, contents: ['a silk-lined coffin full of soil', 'a black onyx pendant resting in the soil'] },
    { id: 'key', type: 'loot', x: 2, y: 2, name: 'Oubliette Key', discovered: true, contents: ['a rusted skeleton key on a nail'] },
  ] } as unknown as Dungeon;
  assert.strictEqual(takeFromLoot(dungeon, room, 'Black Onyx Pendant'), 'coffin');
  assert.deepStrictEqual(dungeon.entities[0]!.contents, ['a silk-lined coffin full of soil']);
  assert.strictEqual(takeFromLoot(dungeon, room, 'Oubliette Key'), 'key', 'a one-line loot matches by its own name');
  assert.strictEqual(takeFromLoot(dungeon, room, 'Silver Locket'), undefined);
}

/** A strand as a test writes it: active, its goals open. */
const strand = (id: string, goals: Array<{ id: string; condition?: FactCondition }>, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, premise: '', stakes: '', revealed: false, status: 'active', source: 'dungeon', questIds: [], goals: goals.map(g => ({ text: g.id, status: 'open', ...g })), ...extra });

async function engine() {
  const closed: string[] = [];
  dungeonEvents.on('questline_closed', ({ questline }) => closed.push(`${questline.id}:${questline.status}`));
  let over = false;
  dungeonEvents.on('questlines_closed', ({ dungeon }) => { if (dungeon.id === 'cb') over = true; });
  const dungeon = {
    id: 'cb', name: 'Castle Black', rooms: [{ id: 'hall', x: 0, y: 0, width: 5, height: 5 }], entities: [], cells: [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]],
    questlines: [strand('count', [
      { id: 'coffin', condition: { fact: 'entity_discovered', entityId: 'coffin' } },
      { id: 'anchor-broken', condition: { fact: 'item_gone', item: 'onyx pendant' } },
      { id: 'anchor-learned' },
    ]), strand('priest', [
      { id: 'mace', condition: { fact: 'item_held', item: 'silvered mace' } },
      { id: 'dawn' },
    ], { leads: [
      { id: 'diary', note: 'A diary speaks of silver beneath the altar.', condition: { fact: 'entity_discovered', entityId: 'scrollcase' } },
      { id: 'portrait', note: 'A portrait shows a priest with a silvered mace.', condition: { fact: 'room_entered', roomId: 'portrait-hall' } },
    ] })],
    pendingSpawns: [{ when: { fact: 'item_gone', item: 'onyx pendant' }, roomId: 'hall', statBlock: { id: 'count', name: 'The Pale Count' } }],
  } as unknown as Dungeon;
  const goal = (line: number, i: number) => dungeon.questlines![line]!.goals[i]!;

  // Found before any quest names it.
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'coffin' });
  assert.strictEqual(goal(0, 0).status, 'met', 'the goal is met on the spot');
  assert.strictEqual(await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'coffin' }), null, 'seeing it again is not news');

  // A quest written later whose goal names it completes on the next fact, whatever that is.
  await upsertQuests(SLUG, [{ id: 'coffin-below', name: 'The Coffin Below', description: '', status: 'open', log: [], addedAt: '', sourceDungeonId: 'cb', questlineId: dungeonQuestlineId('cb', 'count'), goals: [{ id: 'g1', text: 'x', status: 'open', condition: { fact: 'entity_discovered', entityId: 'coffin' } }] }]);
  const out = await recordFact(SLUG, dungeon, { kind: 'room_entered', roomId: 'hall', by: 'Guy' });
  assert.deepStrictEqual(out?.beats.map(b => b.id), ['coffin-below']);
  assert.strictEqual((await readQuests(SLUG, ['resolved']))[0]?.id, 'coffin-below');

  // Breaking the anchor brings the Count in.
  const broke = await recordFact(SLUG, dungeon, { kind: 'item_gone', item: 'Black Onyx Pendant', from: 'Veronica' });
  assert.deepStrictEqual(broke?.goals, [{ questlineId: 'count', goalId: 'anchor-broken' }]);
  assert(dungeon.entities.some(e => e.id === 'count'), 'the held Count is on the map');
  assert.strictEqual(dungeon.questlines![0]!.status, 'active', 'a goal still open: the strand goes on');

  // A judged goal is met by the Director's fact alone — the last one, so the strand is complete.
  await recordFact(SLUG, dungeon, { kind: 'goal_met', questlineId: 'count', goalId: 'anchor-learned', evidence: 'Arcana 25' });
  assert.deepStrictEqual([goal(0, 2).status, goal(0, 2).evidence], ['met', 'Arcana 25']);
  assert.strictEqual(dungeon.questlines![0]!.status, 'complete', 'every goal met: complete');
  assert.deepStrictEqual(closed, ['count:complete'], 'and told to the story');
  assert(!over, 'another strand is still open: the story goes on');

  // Leads: a hidden strand is heard of before it is reached. The diary found, the strand surfaces in the quest log with
  // its note; a second lead is one more note; a goal met is noted too — and the entry stays open, one per strand,
  // until a Director quest takes its place or the strand closes (it closed at the first goal, then a second entry
  // by the same name opened with the next note: Castle Black test 2's two "The Tithe"s).
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'scrollcase' });
  const priest = () => readQuests(SLUG, ['open', 'resolved', 'failed']).then(qs => qs.filter(q => q.questlineId === dungeonQuestlineId('cb', 'priest')));
  assert.deepStrictEqual(await priest().then(qs => qs.map(q => [q.name, q.description, q.status, q.goals.map(g => g.id)])),
    [['priest', '- A diary speaks of silver beneath the altar.', 'open', ['mace', 'dawn']]], 'a lead surfaces the strand, its open goals the quest\'s');
  assert(dungeon.questlines![1]!.revealed);
  assert.deepStrictEqual(dungeon.questlines![1]!.questIds, ['priest'], 'the strand learns of its quest');
  await recordFact(SLUG, dungeon, { kind: 'room_entered', roomId: 'portrait-hall', by: 'Ann' });
  assert.deepStrictEqual(await priest().then(qs => qs[0]?.log.map(e => e.text)), ['A portrait shows a priest with a silvered mace.'], 'another lead is a note');
  await recordFact(SLUG, dungeon, { kind: 'item_held', item: 'Silvered Mace of the Rising Sun', by: 'Ann' });
  assert.deepStrictEqual(await priest().then(qs => qs.map(q => [q.status, q.log.map(e => e.text)])),
    [['open', ['A portrait shows a priest with a silvered mace.', 'mace']]], 'a goal met is a note in the one open entry — never a close and a second entry');

  // A lead someone carries waits for their words, not their face (Max, 2026-10-31: Nikka's lead was in the quest log
  // the moment she was seen): seen, nothing; told (the Director's lead_told), the note lands.
  dungeon.entities.push({ id: 'cook', type: 'creature', x: 1, y: 1, name: 'The Cook', discovered: true } as Dungeon['entities'][number]);
  dungeon.questlines![1]!.leads!.push({ id: 'cook-talks', note: 'The cook says the cellar key hangs in the chapel.', condition: { fact: 'entity_discovered', entityId: 'cook' } });
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'cook' });
  const cookSaid = () => priest().then(qs => qs[0]!.log.some(e => e.text.startsWith('The cook says')));
  assert(!(await cookSaid()), 'seen is not told');
  await recordFact(SLUG, dungeon, { kind: 'lead_told', leadId: 'cook-talks' });
  assert(await cookSaid(), 'told, it reaches the quest log');

  // The last strand closes and the dungeon's story is over: its quest closes with it.
  await recordFact(SLUG, dungeon, { kind: 'goal_met', questlineId: 'priest', goalId: 'dawn', evidence: 'the Count burned' });
  assert.strictEqual(dungeon.questlines![1]!.status, 'complete');
  assert.deepStrictEqual(await priest().then(qs => qs.map(q => q.status)), ['resolved'], 'the strand complete closes its quest as done');
  assert(over, 'every strand closed: the story is over');

  // A goal that can never be met now loses its strand — its quest fails with it.
  const lost = {
    id: 'ls', name: 'Mill', rooms: dungeon.rooms, entities: [], cells: dungeon.cells,
    questlines: [strand('rescue', [{ id: 'safe', condition: { fact: 'npc_left', entityId: 'girl' } }])],
  } as unknown as Dungeon;
  await upsertQuests(SLUG, [{ id: 'find-her', name: 'Find Her', description: '', status: 'open', log: [], addedAt: '', sourceDungeonId: 'ls', questlineId: dungeonQuestlineId('ls', 'rescue'), goals: [] }]);
  const died = await recordFact(SLUG, lost, { kind: 'creature_dead', entityId: 'girl' });
  assert.deepStrictEqual([died?.blocked, lost.questlines![0]!.status], [[{ questlineId: 'rescue', goalId: 'safe' }], 'lost'], 'she died: she can never leave alive — lost');
  assert.strictEqual((await readQuests(SLUG, ['failed'])).find(q => q.id === 'find-her')?.status, 'failed', 'its quest fails with it');

  // A goal can wait on another (goal_met): one met meets it in the same breath.
  const chain = {
    id: 'ch', name: 'Tower', rooms: dungeon.rooms, entities: [], cells: dungeon.cells,
    questlines: [strand('tower', [{ id: 'gate', condition: { fact: 'room_entered', roomId: 'hall' } }, { id: 'inside', condition: { fact: 'goal_met', goalId: 'gate' } }])],
  } as unknown as Dungeon;
  await recordFact(SLUG, chain, { kind: 'room_entered', roomId: 'hall', by: 'Ann' });
  assert.deepStrictEqual(chain.questlines![0]!.goals.map(g => g.status), ['met', 'met'], 'a goal waiting on another is met with it');

  // With phases, a boss held for a fact is the climax's: the fact begins it, and the boss waits for it to open
  // (climax.ts); anyone else held for that fact still comes at once.
  const seal = { fact: 'item_gone', item: 'wax seal' } as const;
  const phased = {
    id: 'ph', name: 'Keep', rooms: [{ id: 'gate', x: 0, y: 0, width: 2, height: 5, phase: 'entrance' }, { id: 'hall', x: 2, y: 0, width: 3, height: 5 }], entities: [], cells: dungeon.cells,
    questlines: [strand('oath', [{ id: 'seal-broken', condition: seal }, { id: 'oath-kept' }], { revealed: true })],
    pendingSpawns: [
      { when: seal, roomId: 'hall', statBlock: { id: 'lord', name: 'The Lord', isBoss: true } },
      { when: seal, roomId: 'hall', statBlock: { id: 'herald', name: 'The Herald' } },
    ],
  } as unknown as Dungeon;
  await recordFact(SLUG, phased, { kind: 'item_gone', item: 'wax seal', from: 'Ann' });
  assert.strictEqual(phased.phase, 'climax', 'what brings the boss begins the climax');
  assert.ok(phased.entities.some(e => e.id === 'herald'), 'anyone else held for it comes at once');
  // The fact itself never brings the boss — only the climax opening does.
  const again = { ...phased, entities: [], pendingSpawns: [{ when: seal, roomId: 'hall', statBlock: { id: 'lord', name: 'The Lord', isBoss: true } }] } as unknown as Dungeon;
  assert.deepStrictEqual(spawnPending(again, () => true, p => !!p.statBlock.isBoss), []);
  assert.strictEqual(again.pendingSpawns?.length, 1);
  // A held creature with no fact waits for the Director.
  const waiting = { ...phased, entities: [], pendingSpawns: [{ roomId: 'hall', statBlock: { id: 'ghost', name: 'Ghost' } }] } as unknown as Dungeon;
  assert.deepStrictEqual(spawnPending(waiting, () => true), [], 'no fact: only the Director brings it');
}

pure();
void engine()
  .then(() => console.log('facts selfcheck: OK — order-free matching, loot lines leave their container, goals and quests met whenever their fact arrives, held creatures arrive on their fact, strands complete or are lost by their goals, leads and goals are noted in the quest log (a lead surfaces a hidden strand).'))
  .finally(() => deleteCampaign(SLUG));
