// Check for the Director — `LLM_STUB=1 tsx src/session-processor/director.selfcheck.ts` from packages/api, on real
// storage under a throwaway campaign (deleted either way). The scene names things by short refs, the answer's refs
// (conditions included) map back to real ids, a run with no new facts makes no call, and one with a fact runs the
// commands through the toolkit — the freed daughter's next beat is posted. A conversation has its own toolkit: only
// there can someone join the party.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { deleteCampaign, readQuests } from '../storage.ts';
import { recordFact } from '../dungeon/facts.ts';
import { noteFightOver } from '../dungeon/pacing.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { buildDirectorScene, directDungeon, directorRules, parseDirectorAnswer } from './director.ts';

const SLUG = '__selfcheck-director__';
const floor = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => 1));

async function main() {
  const dungeon = {
    id: 'cb', name: 'Castle Black', cells: floor, positions: { Guy: { gx: 1, gy: 1 } },
    rooms: [{ id: 'room-oubliette', name: 'Oubliette', x: 0, y: 0, width: 6, height: 6 }],
    entities: [
      { id: 'door-gate', type: 'door', x: 5, y: 2, name: 'Door', discovered: true, doorState: 'locked', requiresKeyId: 'x' },
      { id: 'npc-girl', type: 'creature', x: 2, y: 2, name: "Miller's Daughter", discovered: true, statBlock: { id: 'npc-girl', name: "Miller's Daughter", side: 'party' } },
    ],
    questlines: [{ id: 'rescue', name: 'Rescue', premise: 'She is the tithe.', stakes: 'She dies.', revealed: true, status: 'active', source: 'dungeon', questIds: [], goals: [
      { id: 'freed', text: 'gate opened', status: 'open', condition: { fact: 'door_state', doorId: 'door-gate', state: 'open' } },
      { id: 'home', text: 'She is home', status: 'open' },
    ] }],
  } as unknown as Dungeon;

  const scene = buildDirectorScene(dungeon, ['Guy'], [], [], []);
  assert(/Miller's Daughter \[c1\]/.test(scene.text) && /Oubliette \[r1\]/.test(scene.text), 'things are named by short refs');
  const answer0 = 'Sure: {"commands":[{"cmd":"PARTY_JOIN","entityId":"c1","owner":"Guy"},{"cmd":"BEAT","questlineId":"rescue","name":"Out","description":"- go","condition":{"any":[{"fact":"npc_left","entityId":"c1"}]}},{"cmd":"DANCE"}]}';
  // Nobody joins by the Director's say, in any state — joining is the recruiting rules' (recruit.ts).
  assert.deepStrictEqual(parseDirectorAnswer(answer0, scene, 'explore').map(c => c.cmd), ['BEAT'], 'a join and unknown commands are dropped');
  const parsed = parseDirectorAnswer(answer0, scene, 'conversation');
  assert.deepStrictEqual(parsed.map(c => c.cmd), ['BEAT']);
  assert.deepStrictEqual(parsed[0], { cmd: 'BEAT', questlineId: 'rescue', name: 'Out', description: '- go', condition: { any: [{ fact: 'npc_left', entityId: 'npc-girl' }] } }, 'refs map back inside conditions');
  assert.deepStrictEqual(parseDirectorAnswer('{"commands":[{"cmd":"DETAIL","roomId":"Oubliette [r1]","text":"x"}]}', scene), [{ cmd: 'DETAIL', roomId: 'room-oubliette', text: 'x' }], 'a ref written the way the scene prints it still maps');
  assert(!directorRules('conversation').includes('"PARTY_JOIN"') && directorRules('conversation').includes('"PARTY_LEAVE"'));
  assert(!directorRules('conversation').includes('"SPAWN"'), 'a conversation spawns nothing');
  // Each phase brings its own tools and nowhere else; a dungeon from before phases keeps PUZZLE_BYPASS.
  const phased = '{"commands":[{"cmd":"PASSAGE","entityId":"c1","why":"x"},{"cmd":"ROOM","roomId":"r1","light":"dark"},{"cmd":"PUZZLE_BYPASS","layerId":"l","how":"x","by":"Guy"},{"cmd":"CARRY_ON","questlineId":"rescue","outcome":"o","evidence":"e","next":{"name":"n","description":"d"}}]}';
  assert.deepStrictEqual(parseDirectorAnswer(phased, scene, 'explore', 'entrance').map(c => c.cmd), ['PASSAGE', 'PUZZLE_BYPASS']);
  assert.deepStrictEqual(parseDirectorAnswer(phased, scene, 'explore', 'setback').map(c => c.cmd), ['ROOM']);
  assert.deepStrictEqual(parseDirectorAnswer(phased, scene, 'conversation', 'entrance').map(c => c.cmd), ['PASSAGE'], 'a conversation never changes the room or works the puzzle');
  assert.deepStrictEqual(parseDirectorAnswer(phased, scene, 'explore', 'reward').map(c => c.cmd), ['CARRY_ON']);
  assert.deepStrictEqual(parseDirectorAnswer(phased, scene, 'explore').map(c => c.cmd), ['PUZZLE_BYPASS']);
  assert(directorRules('explore', undefined, 'setback').includes('THE SETBACK') && !directorRules('explore', undefined, 'entrance').includes('"ROOM"'));

  let calls = 0;
  const answer = '{"commands":[{"cmd":"STANCE","entityId":"c1","stance":"party"},{"cmd":"BEAT","questlineId":"rescue","name":"Get Her Out","description":"- Walk her to the gate.","condition":{"fact":"npc_left","entityId":"c1"}}]}';
  const provider = { chat: async () => { calls++; return answer; } } as unknown as StoryProviderAdapter;

  // The gate opens: a fact, a goal met — the Director runs.
  await recordFact(SLUG, dungeon, { kind: 'door_state', doorId: 'door-gate', state: 'open' });
  const lines = await directDungeon(SLUG, dungeon, ['Guy'], [], provider);
  assert.strictEqual(calls, 1);

  // The engine noted the gate in the quest log (the strand had no open entry); the Director's beat became that entry.
  const open = await readQuests(SLUG, ['open']);
  assert.deepStrictEqual(open.map(q => [q.id, q.name]), [['rescue', 'Get Her Out']], 'one open quest per strand');
  assert.deepStrictEqual(open[0]!.log.map(e => e.text), ['gate opened'], 'the note it had is kept');
  // Nobody stands in the dungeon here, so nobody sees the stance; a quest is the quest log's, never the narrator's.
  assert.strictEqual(lines.length, 0, 'nothing unseen goes to the narrator');

  // Nothing new since: no call — unless a turn forces one.
  await directDungeon(SLUG, dungeon, ['Guy'], [], provider);
  assert.strictEqual(calls, 1, 'no new facts, no call — its own commands\' facts included');
  await directDungeon(SLUG, dungeon, ['Guy'], [], { chat: async () => { calls++; return '{"commands": []}'; } } as unknown as StoryProviderAdapter, true);
  assert.strictEqual(calls, 2);

  // Just after a fight (dungeon/pacing.ts): the prompt leaves SPAWN out and says why, and a SPAWN it answers anyway
  // never reaches the toolkit — while a beat in the same answer still lands.
  noteFightOver(dungeon, await getWorldTimeSecs(SLUG));
  let rules = '';
  const spawner = { chat: async (system: string) => { rules = system; return '{"commands":[{"cmd":"SPAWN","roomId":"r1","stance":"hostile","held":"x"},{"cmd":"DETAIL","roomId":"r1","text":"Straw stirs."}]}'; } } as unknown as StoryProviderAdapter;
  const before = dungeon.entities.length;
  const told = await directDungeon(SLUG, dungeon, ['Guy'], [], spawner, true);
  assert(!rules.includes('"SPAWN"') && /SPAWN \(the party is catching its breath/.test(rules), 'the prompt is told, not shown the tool');
  assert.strictEqual(dungeon.entities.length, before, 'no creature arrives');
  // Nobody stands in that room, so it isn't told now — it waits for the walk-in.
  assert(!told.length && dungeon.rooms.some(r => r.pending?.includes('Straw stirs.')), 'the rest of the reaction still lands');
}

void main()
  .then(() => console.log('director selfcheck: OK — refs in, real ids out, runs only on news, commands land through the toolkit.'))
  .finally(() => deleteCampaign(SLUG));
