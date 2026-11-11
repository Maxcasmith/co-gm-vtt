// Check for the Director's toolkit — `LLM_STUB=1 tsx src/dungeon/toolkit.selfcheck.ts` from packages/api, on real
// storage under a throwaway campaign (deleted either way): a keyless door locked is sealed, a freed captive joins the
// party (off the map, into the allies) and walks out with her owner, a beat must name real ids and posts a quest in its
// strand, a strand closes with its quests and — the last one — ends the story; walking out loses what was left open.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import { dungeonQuestlineId } from 'shared';
import { deleteCampaign, loadPartyAllies, readQuests, writeCharacter } from '../storage.ts';
import { stubAdapter } from '../providers/stub.ts';
import { beatProblem, leaveDungeon, runDirectorCommands } from './toolkit.ts';
import { joinParty } from '../recruit.ts';
import { dungeonEvents } from './events.ts';

const SLUG = '__selfcheck-toolkit__';
const floor = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 1));

async function main() {
  await writeCharacter(SLUG, 'guy', { id: 'guy', name: 'Guy', campaignId: SLUG, inventory: [] } as never);
  const dungeon = {
    id: 'cb', name: 'Castle Black', cells: floor, positions: { Guy: { gx: 1, gy: 1 } },
    rooms: [{ id: 'cell', name: 'Oubliette', x: 0, y: 0, width: 5, height: 5 }, { id: 'hall', name: 'Great Hall', x: 5, y: 0, width: 5, height: 5 }],
    entities: [
      { id: 'gate', type: 'door', x: 4, y: 2, name: 'Door', discovered: true, doorState: 'closed' },
      { id: 'girl', type: 'creature', x: 2, y: 2, name: "Miller's Daughter", discovered: true, statBlock: { id: 'girl', name: "Miller's Daughter", side: 'party' } },
    ],
    questlines: [
      { id: 'rescue', name: 'Rescue', premise: '', stakes: '', revealed: true, status: 'active', source: 'dungeon', questIds: [], goals: [{ id: 'safe', text: 'out', status: 'open', condition: { fact: 'npc_left', entityId: 'girl' } }] },
      { id: 'count', name: 'Count', premise: '', stakes: '', revealed: false, status: 'active', source: 'dungeon', questIds: [], goals: [{ id: 'ended', text: 'The Count is ended', status: 'open' }] },
    ],
  } as unknown as Dungeon;
  let over = false;
  dungeonEvents.on('questlines_closed', ({ cid }) => { if (cid === SLUG) over = true; });

  // She's won over (recruit.ts — the only way anyone joins): off the map, into the party's allies.
  assert(await joinParty(SLUG, "Miller's Daughter", 'Guy', stubAdapter, dungeon));
  const lines = await runDirectorCommands(SLUG, dungeon, [
    { cmd: 'DOOR', doorId: 'gate', state: 'locked' },
    { cmd: 'BEAT', questlineId: 'rescue', name: 'Get Her Out', description: 'Walk her to the gate.', condition: { fact: 'npc_left', entityId: 'girl' } },
    { cmd: 'BEAT', questlineId: 'count', name: 'Nowhere', description: 'x', condition: { fact: 'entity_discovered', entityId: 'no-such-thing' } },
  ], stubAdapter);
  assert.strictEqual(dungeon.entities[0]!.doorState, 'sealed', 'a keyless door locked is sealed');
  assert(!dungeon.entities.some(e => e.id === 'girl'), 'a joined ally leaves the map');
  const ally = (await loadPartyAllies(SLUG)).find(a => a.id === 'girl');
  assert.strictEqual(ally?.ownerId, 'guy', 'she is Guy\'s ally, same id');
  const open = await readQuests(SLUG, ['open']);
  assert.deepStrictEqual(open.map(q => [q.id, q.questlineId, q.goals[0]?.condition]), [['get-her-out', dungeonQuestlineId('cb', 'rescue'), { fact: 'npc_left', entityId: 'girl' }]], 'the beat with real ids is posted in its strand, its fact its goal; the one naming nothing is dropped');
  assert.deepStrictEqual(dungeon.questlines![0]!.questIds, ['get-her-out'], 'the strand learns of it');
  assert.strictEqual(lines.length, 1, 'the door is told; a quest is the quest log\'s, never the narrator\'s');

  // Told to wait (PARTY_LEAVE inside the dungeon): she stays on the map beside Guy, off the roster — and hasn't left
  // the castle, so "she gets out" isn't met. Asked along again she rejoins.
  const parted = await runDirectorCommands(SLUG, dungeon, [{ cmd: 'PARTY_LEAVE', allyId: 'girl' }], stubAdapter);
  assert(/stays here/.test(parted[0] ?? ''), parted.join(' | '));
  assert(dungeon.entities.some(e => e.id === 'girl') && !(await loadPartyAllies(SLUG)).some(a => a.id === 'girl'), 'on the map, off the roster');
  assert.strictEqual(dungeon.questlines![0]!.goals[0]!.status, 'open', 'waiting inside is not leaving');
  assert(await joinParty(SLUG, "Miller's Daughter", 'Guy', stubAdapter, dungeon));

  // Guy walks out: his ally leaves with him — the goal is met, the strand complete, its quest done, and she stays in the party.
  await leaveDungeon(SLUG, dungeon, ['Guy'], false);
  assert.deepStrictEqual([dungeon.questlines![0]!.goals[0]!.status, dungeon.questlines![0]!.status], ['met', 'complete']);
  assert((await loadPartyAllies(SLUG)).some(a => a.id === 'girl'), 'still an ally until a PARTY_LEAVE');
  assert.strictEqual((await readQuests(SLUG, ['resolved']))[0]?.id, 'get-her-out');

  // A beat that replaces another takes its place — the old one is never shown as done (Castle Black test 2, "The Tithe").
  await runDirectorCommands(SLUG, dungeon, [{ cmd: 'BEAT', questlineId: 'count', name: 'The Hall', description: '- Look in the hall.', condition: { fact: 'room_entered', roomId: 'hall' } }], stubAdapter);
  await runDirectorCommands(SLUG, dungeon, [{ cmd: 'BEAT', questlineId: 'count', name: 'The Gate', description: '- Open the gate.', condition: { fact: 'door_state', doorId: 'gate', state: 'open' }, replaces: 'the-hall' }], stubAdapter);
  const count = (await readQuests(SLUG, ['open', 'resolved'])).filter(q => q.questlineId === dungeonQuestlineId('cb', 'count'));
  assert.deepStrictEqual(count.map(q => [q.name, q.status]), [['The Gate', 'open']], 'replaced in place, nothing resolved');

  // A beat met at the party's feet, or naming an item that exists nowhere, is refused (beatProblem).
  const here = new Set(['cell']);
  assert(/already there/.test(beatProblem(dungeon, { fact: 'room_entered', roomId: 'cell' }, here, []) ?? ''));
  assert(/anywhere/.test(beatProblem(dungeon, { any: [{ fact: 'item_held', item: 'soul-candle' }, { fact: 'room_entered', roomId: 'hall' }] }, here, []) ?? ''), 'a candle only a DETAIL made');
  assert(/at hand/.test(beatProblem(dungeon, { fact: 'item_held', item: 'candle' }, here, ['Soul Candle']) ?? ''), 'already carried');
  assert.strictEqual(beatProblem(dungeon, { fact: 'room_entered', roomId: 'hall' }, here, []), undefined, 'a room elsewhere is a real aim');

  // Phase tools: a guardian lets them by, a way out opens, the climax begins, a strand's answer opens a new questline.
  const keep = {
    id: 'keep', name: 'Keep', cells: floor, positions: {},
    rooms: [{ id: 'gatehouse', name: 'Gatehouse', x: 0, y: 0, width: 5, height: 5, phase: 'entrance' }, { id: 'yard', name: 'Yard', x: 5, y: 0, width: 5, height: 5 }],
    entities: [{ id: 'warden', type: 'creature', x: 1, y: 1, name: 'Warden', discovered: true, statBlock: { id: 'warden', name: 'Warden', side: 'enemies' } }],
    questlines: [{ id: 'oath', name: 'Oath', premise: '', stakes: '', revealed: true, status: 'active', source: 'dungeon', questIds: [], goals: [{ id: 'kept', text: 'The oath is kept', status: 'open' }] }],
  } as unknown as Dungeon;
  await runDirectorCommands(SLUG, keep, [{ cmd: 'PASSAGE', entityId: 'warden', why: 'paid off' }, { cmd: 'EXIT', roomId: 'yard', how: 'a breach in the wall' }, { cmd: 'CLIMAX', why: 'x' }], stubAdapter);
  assert.strictEqual(keep.entities[0]!.hostility, 0, 'the guardian stops barring the way');
  assert(keep.rooms[1]!.wayOut, 'a way out opened');
  assert.strictEqual(keep.phase, 'climax');
  await runDirectorCommands(SLUG, keep, [{ cmd: 'CARRY_ON', questlineId: 'oath', outcome: 'kept', evidence: 'e', next: { name: 'The Price', description: '- Pay it.' } }], stubAdapter);
  assert.strictEqual(keep.questlines![0]!.status, 'complete');
  assert((await readQuests(SLUG, ['open'])).some(q => q.id === 'the-price' && !q.sourceDungeonId), 'the new question outlives the dungeon');
  over = false;

  // The last group out: the Director judges first, then every strand still open is lost — its open goals blocked.
  let judged = false;
  await leaveDungeon(SLUG, dungeon, ['Guy'], true, async () => { judged = true; });
  assert(judged, 'the Director has its last look');
  assert.deepStrictEqual(dungeon.questlines!.map(t => [t.id, t.status, t.outcome]), [['rescue', 'complete', 'out'], ['count', 'lost', 'Party abandoned mission']], 'won on the way out stays won; the rest is lost');
  assert.strictEqual(dungeon.questlines![1]!.goals[0]!.status, 'blocked', 'its open goal can never be now');
  assert.deepStrictEqual((await readQuests(SLUG, ['failed'])).map(q => q.name), ['The Gate'], 'and its open quest fails with it');
  assert(over, 'the last strand closing ends the story');
}

void main()
  .then(() => console.log('toolkit selfcheck: OK — sealed doors, joining the party, waiting behind and walking out, beats checked against real ids, strands close with their quests and end the story.'))
  .finally(() => deleteCampaign(SLUG));
