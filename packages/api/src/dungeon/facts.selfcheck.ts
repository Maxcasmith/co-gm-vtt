// Check for the thread fact feed — `tsx src/dungeon/facts.selfcheck.ts` from packages/api. Pure matching first, then
// recordFact on real storage under a throwaway campaign: the Castle Black case — the coffin found before anything
// asked for it still meets the milestone and the beat that name it later, and a held creature arrives on the
// milestone that calls it. The throwaway campaign is deleted whether the checks pass or throw.
import assert from 'node:assert';
import type { Dungeon, DungeonRoom } from 'shared';
import { deleteCampaign, readQuests, upsertQuests } from '../storage.ts';
import { conditionMet, factMatches, recordFact, sameItem, takeFromLoot } from './facts.ts';
import { spawnPending } from './placer.ts';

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

async function engine() {
  const dungeon = {
    id: 'cb', name: 'Castle Black', rooms: [{ id: 'hall', x: 0, y: 0, width: 5, height: 5 }], entities: [], cells: [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]],
    threads: [{ id: 'count', name: 'The Pale Count', premise: '', stakes: '', revealed: false, status: 'open', milestones: [
      { id: 'coffin', description: 'coffin found', condition: { fact: 'entity_discovered', entityId: 'coffin' } },
      { id: 'anchor-broken', description: 'pendant destroyed', condition: { fact: 'item_gone', item: 'onyx pendant' } },
      { id: 'anchor-learned', description: 'judged' },
    ] }],
    pendingSpawns: [{ milestoneId: 'anchor-broken', roomId: 'hall', statBlock: { id: 'count', name: 'The Pale Count' } }],
  } as unknown as Dungeon;

  // Found before any beat names it.
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'coffin' });
  assert(dungeon.threads![0]!.milestones[0]!.hitAt !== undefined, 'the milestone is met on the spot');
  assert.strictEqual(await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'coffin' }), null, 'seeing it again is not news');

  // A beat written later that names it completes on the next fact, whatever that is.
  await upsertQuests(SLUG, [{ id: 'coffin-below', name: 'The Coffin Below', description: '', status: 'open', log: [], addedAt: '', sourceDungeonId: 'cb', threadId: 'count', condition: { fact: 'entity_discovered', entityId: 'coffin' } }]);
  const out = await recordFact(SLUG, dungeon, { kind: 'room_entered', roomId: 'hall', by: 'Guy' });
  assert.deepStrictEqual(out?.beats.map(b => b.id), ['coffin-below']);
  assert.strictEqual((await readQuests(SLUG, ['resolved']))[0]?.id, 'coffin-below');

  // Breaking the anchor brings the Count in.
  const broke = await recordFact(SLUG, dungeon, { kind: 'item_gone', item: 'Black Onyx Pendant', from: 'Veronica' });
  assert.deepStrictEqual(broke?.milestones, [{ threadId: 'count', milestoneId: 'anchor-broken' }]);
  assert(dungeon.entities.some(e => e.id === 'count'), 'the held Count is on the map');

  // A judged milestone is met by the Director's fact alone.
  await recordFact(SLUG, dungeon, { kind: 'milestone', threadId: 'count', milestoneId: 'anchor-learned', evidence: 'Arcana 25' });
  assert(dungeon.threads![0]!.milestones[2]!.hitAt !== undefined);

  // Leads: a hidden strand is heard of before it is reached. The diary found, the strand surfaces in the quest log with
  // its note; a second lead is one more note; the mace taken is noted too — and the entry stays open, one per strand,
  // until a Director beat takes its place or the thread ends (it closed at the first milestone, then a second entry
  // by the same name opened with the next note: Castle Black test 2's two "The Tithe"s).
  dungeon.threads!.push({ id: 'priest', name: "The Priest's Legacy", premise: '', stakes: '', revealed: false, status: 'open',
    leads: [
      { id: 'diary', note: 'A diary speaks of silver beneath the altar.', condition: { fact: 'entity_discovered', entityId: 'scrollcase' } },
      { id: 'portrait', note: 'A portrait shows a priest with a silvered mace.', condition: { fact: 'room_entered', roomId: 'hall' } },
    ],
    milestones: [
      { id: 'mace', description: 'The mace is taken up.', condition: { fact: 'item_held', item: 'silvered mace' } },
      { id: 'dawn', description: 'The dawn strikes the Count.' },
    ] });
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'scrollcase' });
  const priest = () => readQuests(SLUG, ['open', 'resolved']).then(qs => qs.filter(q => q.threadId === 'priest'));
  assert.deepStrictEqual(await priest().then(qs => qs.map(q => [q.name, q.description, q.status, q.condition])),
    [["The Priest's Legacy", '- A diary speaks of silver beneath the altar.', 'open', undefined]], 'a lead surfaces the strand');
  assert(dungeon.threads![1]!.revealed);
  await recordFact(SLUG, dungeon, { kind: 'room_entered', roomId: 'hall', by: 'Ann' });
  assert.deepStrictEqual(await priest().then(qs => qs[0]?.log.map(e => e.text)), ['A portrait shows a priest with a silvered mace.'], 'another lead is a note');
  await recordFact(SLUG, dungeon, { kind: 'item_held', item: 'Silvered Mace of the Rising Sun', by: 'Ann' });
  await recordFact(SLUG, dungeon, { kind: 'milestone', threadId: 'priest', milestoneId: 'dawn', evidence: 'the Count burned' });
  assert.deepStrictEqual(await priest().then(qs => qs.map(q => [q.status, q.log.map(e => e.text)])),
    [['open', ['A portrait shows a priest with a silvered mace.', 'The mace is taken up.', 'The dawn strikes the Count.']]], 'milestones are notes in the one open entry — never a close and a second entry');

  // A lead someone carries waits for their words, not their face (Max, 2026-10-31: Nikka's lead was in the quest log
  // the moment she was seen): seen, nothing; told (the Director's lead_told), the note lands.
  dungeon.entities.push({ id: 'cook', type: 'creature', x: 1, y: 1, name: 'The Cook', discovered: true } as Dungeon['entities'][number]);
  dungeon.threads![1]!.leads!.push({ id: 'cook-talks', note: 'The cook says the cellar key hangs in the chapel.', condition: { fact: 'entity_discovered', entityId: 'cook' } });
  await recordFact(SLUG, dungeon, { kind: 'entity_discovered', entityId: 'cook' });
  const cookSaid = () => priest().then(qs => qs[0]!.log.some(e => e.text.startsWith('The cook says')));
  assert(!(await cookSaid()), 'seen is not told');
  await recordFact(SLUG, dungeon, { kind: 'lead_told', leadId: 'cook-talks' });
  assert(await cookSaid(), 'told, it reaches the quest log');

  // With phases, a boss held for a milestone is the climax's: the milestone begins it, and the boss waits for it to open
  // (climax.ts); anyone else held for that milestone still comes at once.
  const phased = {
    id: 'ph', name: 'Keep', rooms: [{ id: 'gate', x: 0, y: 0, width: 2, height: 5, phase: 'entrance' }, { id: 'hall', x: 2, y: 0, width: 3, height: 5 }], entities: [], cells: dungeon.cells,
    threads: [{ id: 'oath', name: 'Oath', premise: '', stakes: '', revealed: true, status: 'open', milestones: [{ id: 'seal-broken', description: 'seal broken', condition: { fact: 'item_gone', item: 'wax seal' } }] }],
    pendingSpawns: [
      { milestoneId: 'seal-broken', roomId: 'hall', statBlock: { id: 'lord', name: 'The Lord', isBoss: true } },
      { milestoneId: 'seal-broken', roomId: 'hall', statBlock: { id: 'herald', name: 'The Herald' } },
    ],
  } as unknown as Dungeon;
  await recordFact(SLUG, phased, { kind: 'item_gone', item: 'wax seal', from: 'Ann' });
  assert.strictEqual(phased.phase, 'climax', 'the boss\'s milestone begins the climax');
  assert.ok(phased.entities.some(e => e.id === 'herald'), 'anyone else held for it comes at once');
  // The milestone itself never brings the boss — only the climax opening does.
  const again = { ...phased, entities: [], pendingSpawns: [{ milestoneId: 'm', roomId: 'hall', statBlock: { id: 'lord', name: 'The Lord', isBoss: true } }] } as unknown as Dungeon;
  assert.deepStrictEqual(spawnPending(again, 'm', p => !!p.statBlock.isBoss), []);
  assert.strictEqual(again.pendingSpawns?.length, 1);
}

pure();
void engine()
  .then(() => console.log('facts selfcheck: OK — order-free matching, loot lines leave their container, beats and milestones met whenever their fact arrives, held creatures spawn on their milestone, leads and milestones are noted in the quest log (a lead surfaces a hidden strand).'))
  .finally(() => deleteCampaign(SLUG));
