// The climax written late: `LLM_STUB=1 tsx src/dungeon/climax.selfcheck.ts` from packages/api. The stub answers no
// JSON, so the calls themselves fail here — the checks are run on written answers, and a failed compile must still
// release a waiting turn.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import { deleteCampaign } from '@/storage.ts';
import { checkCompiled, checkDraft, draftClimax, draftIsStale, draftPrompt, compilePrompt, DRAFT_EVERY, waitForClimax } from './climax.ts';
import { dungeonEvents } from './events.ts';

const SLUG = '__selfcheck-climax__';
const d = {
  id: 'd', name: 'Keep', width: 10, height: 10, cells: [],
  rooms: [{ id: 'r-gate', name: 'Gate', x: 0, y: 0, width: 4, height: 4, phase: 'entrance' }, { id: 'r-hall', name: 'Hall', x: 5, y: 0, width: 4, height: 4, phase: 'climax' }],
  entities: [
    { id: 'door-hall', type: 'door', name: 'Hall door', x: 4, y: 1, discovered: true, doorState: 'closed' },
    { id: 'c-warden', type: 'creature', name: 'Warden', x: 6, y: 1, discovered: true, statBlock: { id: 'c-warden', name: 'Warden' } },
  ],
  questlines: [{ id: 't', name: 'The Oath', premise: 'An oath binds the keep.', stakes: '', revealed: true, status: 'active', source: 'dungeon', questIds: [], goals: [{ id: 'kept', text: 'The oath is kept', status: 'open' }] }],
  facts: [{ kind: 'room_entered', roomId: 'r-hall', by: 'Ash', at: 0 }],
  phase: 'setback',
} as unknown as Dungeon;

async function main() {
  // A draft names real things or nothing; its start condition is resolved like a story trigger's.
  const draft = checkDraft(d)({ concept: 'c', leadUp: 'l', resolution: 'r', begins: { fact: 'creature_dead', name: 'Warden' } });
  assert.deepStrictEqual(typeof draft === 'object' && draft.begins, { fact: 'creature_dead', entityId: 'c-warden' });
  assert.match(checkDraft(d)({ concept: 'c', leadUp: 'l', resolution: 'r', begins: { fact: 'creature_dead', name: 'Nobody' } }) as string, /names nothing here/);
  assert.match(checkDraft(d)({ concept: 'c' }) as string, /"leadUp"/);
  assert.ok(typeof checkDraft(d)({ concept: 'c', leadUp: 'l', resolution: 'r' }) === 'object', 'no start condition: the Director judges');
  // The compiled climax: its opening commands land on real ids, and it must say what ends it.
  const compiled = checkCompiled(d)({ opening: [{ cmd: 'DOOR', where: 'Hall', state: 'sealed' }, { cmd: 'ROOM', where: 'Hall', light: 'dim' }], ends: { fact: 'creature_dead', name: 'Warden' }, resolution: 'r' });
  assert.ok(typeof compiled === 'object');
  assert.deepStrictEqual(compiled.opening.map(c => c.cmd), ['DOOR', 'ROOM']);
  assert.match(checkCompiled(d)({ opening: [], resolution: 'r' }) as string, /"ends"/);
  // The prompts carry the dungeon's own story and nothing else's.
  assert.match(draftPrompt(d), /The Oath/);
  assert.match(compilePrompt(d, { at: 0, phase: 'climax', concept: 'c', leadUp: 'l', resolution: 'r' }), /Its lead-up, being told now: l/);

  // A burst of new facts makes the draft stale.
  d.climax = { drafts: [], draftedAtFact: 1 };
  assert.ok(!draftIsStale(d));
  d.facts = Array.from({ length: 1 + DRAFT_EVERY }, () => d.facts![0]!);
  assert.ok(draftIsStale(d));
  await draftClimax(SLUG, d);
  assert.strictEqual(d.climax.drafts.length, 0, 'a failed draft writes nothing');

  // A turn in the climax waits on the compile — and a failed one still lets it through, the story as it was.
  d.phase = 'climax';
  let ready = false;
  dungeonEvents.on('climax_ready', ({ cid }) => { if (cid === SLUG) ready = true; });
  await waitForClimax(SLUG, d);
  assert.ok(d.climax.failed && ready, 'a failed compile releases the turn');
  await waitForClimax(SLUG, d);

  // A boss held back for the climax arrives as it opens — even when its compile failed — and both prompts say so.
  const held = { ...d, id: 'd2', phase: 'climax', climax: undefined, entities: [...d.entities], pendingSpawns: [{ roomId: 'r-hall', when: { fact: 'goal_met', goalId: 'kept' }, statBlock: { id: 'b-count', name: 'The Count', isBoss: true, size: 'Medium' } }] } as unknown as Dungeon;
  held.cells = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 1));
  assert.match(draftPrompt(held), /The Count is held back for the climax/);
  await waitForClimax(SLUG, held);
  assert.ok(held.entities.some(e => e.statBlock?.id === 'b-count'), 'the boss is on the map');
  assert.ok(!held.pendingSpawns?.length, 'and no longer held');
}

void main()
  .then(() => console.log('climax selfcheck: OK — drafts and compiles name real things, stale drafts are redrawn, a waiting turn is always released.'))
  .finally(() => deleteCampaign(SLUG));
