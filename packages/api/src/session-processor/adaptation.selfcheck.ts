// Check for the adaptive dungeon's engine side — `tsx src/session-processor/adaptation.selfcheck.ts` from packages/api.
// No model: the adaptation pass runs against a scripted provider, so what's checked is what the ENGINE does with an
// answer (docs/ADAPTIVE-DUNGEON.md) — names resolved however a model spells them, the trace applied, bound forces
// moved, players marked, recruiting and removal refused, threads only reframed. Plus authored triggers firing once,
// turn accounts, and the story pass's parser. On Castle Black's saved dungeon under a throwaway campaign, deleted
// whether the checks pass or throw.
import assert from 'node:assert';
import { readFileSync } from 'fs';
import type { Dungeon, StoryTrigger } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { deleteCampaign, writeCharacter } from '../storage.ts';
import { accountForTurn, recordFact } from '../dungeon/facts.ts';
import { dungeonEvents } from '../dungeon/events.ts';
import { runDirectorCommands, threadOf } from '../dungeon/toolkit.ts';
import { buildDirectorScene } from './director.ts';
import { parseStory } from '../dungeon/story.ts';
import { adaptDungeon, isPivotal, toToolkit, walk } from './adaptation.ts';

const SLUG = '__selfcheck-adaptation__';
const load = () => JSON.parse(readFileSync(new URL('../../storage/saved-adventures/castle-black/dungeons/3afd2268-6fc7-46c1-bd9d-776b04bcd6d6.json', import.meta.url), 'utf-8')) as Dungeon;
const roomId = (d: Dungeon, name: string) => d.rooms.find(r => r.name === name)!.id;
const DAUGHTER = '6255fdcf-5fe2-4966-a9c7-6c636eb2fd36', ATTENDANT = '2ed46538-b0c2-49d6-93e4-d7efcab322f1';

function pure() {
  const d = load();
  const story = d.story!;
  const fact = (item: string) => ({ kind: 'item_gone' as const, item, from: 'Gunthor', at: 0 });
  assert(isPivotal(story, fact('Silvered Mace Etched with a Rising Sun')), 'the mace by its loot-line name is the story asset');
  assert(!isPivotal(story, fact('a rusty spoon')));
  assert(isPivotal(story, { kind: 'happened', text: 'x', involves: [], at: 0 }));
  // 20b writes "Sun‑Silvered" with U+2011 and drops or adds "the".
  const cmds = toToolkit(d, story, [], [
    { cmd: 'MOVE', who: 'Pale Attendants', to: 'the Great Hall' },
    { cmd: 'DETAIL', where: 'Chapel', text: 'The altar stone lies cracked.' },
    { cmd: 'SPAWN', who: 'The Pale Count', where: 'Great Hall' },
    { cmd: 'MOVE', who: 'Nobody At All', to: 'Great Hall' },
  ] as never);
  assert.deepStrictEqual(cmds.map(c => c.cmd), ['MOVE', 'DETAIL', 'SPAWN'], JSON.stringify(cmds));
  const two = toToolkit(d, story, [], [{ cmd: 'MOVE', who: 'Pale Attendant 1', to: 'Library?' }, { cmd: 'MOVE', who: 'Pale Attendant #2', to: 'Library' }] as never);
  assert.strictEqual(new Set(two.map(c => c.cmd === 'MOVE' && c.entityId)).size, 2, 'numbered names are different bodies');
  // The walk reaches the Count's thread from the pendant, through the anchor truth.
  assert(walk(d, story, ['pendant']).some(n => n.id === 'count'), 'pendant → anchor → count');
  // The story pass's answer, with a trigger naming a held creature and a room.
  const fresh = load();
  delete fresh.story;
  const parsed = parseStory(fresh, {
    core: 'A count who feeds on the valley.',
    truths: [{ id: 'anchor', statement: 'His heart is the pendant.', links: ['count', 'pendant'] }],
    forces: [{ id: 'daughter', name: "The Miller's Daughter", wants: 'home', acts: 'runs', where: 'Oubliette', truths: [], entity: "Miller's Daughter" }],
    assets: [{ id: 'pendant', name: 'Black Onyx Pendant', nature: 'his heart', truths: ['anchor'], entity: '', where: 'Crypt' }],
    threads: [{ id: 'count', truths: ['anchor', 'not-a-truth'] }],
    triggers: [{ id: 'rises', note: 'he rises', when: { fact: 'item_gone', item: 'onyx pendant' }, then: [{ cmd: 'SPAWN', who: 'The Pale Count', where: 'Great Hall' }] },
      { id: 'nothing', note: 'names nothing', when: { fact: 'creature_dead', name: 'Nobody' }, then: [{ cmd: 'DETAIL', where: 'Crypt', text: 'x' }] }],
  });
  assert(parsed);
  assert.strictEqual(parsed.forces[0]!.entityId, DAUGHTER);
  assert.deepStrictEqual(fresh.threads!.find(t => t.id === 'count')!.truths, ['anchor'], 'unknown truth ids dropped');
  assert.deepStrictEqual(parsed.triggers.map(t => t.id), ['rises'], 'a trigger naming nothing real is dropped');
  assert.strictEqual(parsed.triggers[0]!.then[0]!.cmd, 'SPAWN');
}

async function triggersAndAccounts() {
  const d = load();
  d.facts = [];
  const fired: StoryTrigger[] = [];
  const on = ({ cid, triggers }: { cid: string; triggers: StoryTrigger[] }) => { if (cid === SLUG) fired.push(...triggers); };
  dungeonEvents.on('story_triggers', on);
  try {
    await recordFact(SLUG, d, { kind: 'item_held', item: 'Black Onyx Pendant', by: 'Cress' });
    await accountForTurn(SLUG, d, 0, 'Cress: "I take it" — she lifts it out of the soil.');
    await recordFact(SLUG, d, { kind: 'item_gone', item: 'Black Onyx Pendant', from: 'Cress' });
    await recordFact(SLUG, d, { kind: 'item_gone', item: 'the onyx pendant shards', from: 'Gunthor' });
    assert.deepStrictEqual(fired.map(t => t.id), ['count-rises'], 'fires once, on the pendant leaving a hand');
    assert(d.story!.triggers.find(t => t.id === 'count-rises')!.fired);
    assert.strictEqual(d.facts[0]!.account, 'Cress: "I take it" — she lifts it out of the soil.');
    assert.strictEqual(d.facts[1]!.account, undefined, 'an account lands only on its own turn\'s facts');
  } finally { dungeonEvents.off('story_triggers', on); }
}

// She dies: the engine proves "she walks out" lost; the Director judges the rest; the scene says settle it.
async function lostMilestones() {
  const d = load();
  d.facts = [];
  assert.strictEqual(threadOf(d, "rescue 'The Miller's Daughter'")?.id, 'rescue', 'the scene label as an id');
  assert.strictEqual(threadOf(d, "The Miller's Daughter")?.id, 'rescue');
  await recordFact(SLUG, d, { kind: 'entity_discovered', entityId: DAUGHTER });
  const out = await recordFact(SLUG, d, { kind: 'creature_dead', entityId: DAUGHTER });
  const rescue = d.threads!.find(t => t.id === 'rescue')!;
  assert.deepStrictEqual(out!.lost, [{ threadId: 'rescue', milestoneId: 'safe' }]);
  assert(!rescue.milestones.find(m => m.id === 'freed')!.lost, 'a gate can still open — that one is the Director\'s to judge');
  const scene = () => buildDirectorScene(d, ['Cress'], [], [], []).text;
  assert(!scene().includes('NOTHING LEFT TO REACH'));
  await runDirectorCommands(SLUG, d, [{ cmd: 'MILESTONE_LOST', threadId: 'rescue', milestoneId: 'freed', why: 'she is dead' }]);
  assert(scene().includes('[✗] freed') && scene().includes('NOTHING LEFT TO REACH'));
  await runDirectorCommands(SLUG, d, [{ cmd: 'MILESTONE_ADD', threadId: "rescue 'The Miller's Daughter'", description: 'Her body is carried home to the mill.' }]);
  assert(rescue.milestones.at(-1)!.fromPlay);
  assert(!scene().includes('NOTHING LEFT TO REACH'), 'a new path reopens it');
}

async function adaptation() {
  const d = load();
  d.facts = [];
  await writeCharacter(SLUG, 'cress', { id: 'cress', name: 'Cress', campaignId: SLUG, inventory: [], maxHp: 20, currentHp: 20 } as never);
  await writeCharacter(SLUG, 'gunthor', { id: 'gunthor', name: 'Gunthor', campaignId: SLUG, inventory: [], maxHp: 20, currentHp: 20 } as never);
  const answers: Record<string, object> = {
    trace: { trace: [
      { subject: 'Sun‑Silvered Mace', now: 'melted and drunk', natureLivesIn: "Gunthor's veins", takenIntoBody: 'Gunthor' },
      { subject: "the Miller's Daughter", now: 'running barefoot for the Castle Gate', natureLivesIn: '' },
      { subject: 'Tithe Ledger', now: 'ash', natureLivesIn: "Cress's hands → the grate", takenIntoBody: '' },
    ], change: 'The dawn now burns in Gunthor.' },
    ripple: { ripples: [] },
    bend: {
      forces: [{ id: 'attendants', intent: 'serve the light', act: { cmd: 'STANCE', who: 'Pale Attendant', state: 'party' } }],
      threads: [{ id: 'priest', change: 'reframed', text: "Can the light in Gunthor's blood end the Count?" }],
      world: [{ cmd: 'LEAVE', who: "Miller's Daughter" }, { cmd: 'DETAIL', where: 'Kitchen', text: 'A copper pot gleams with a skin of silver.' },
        { cmd: 'MARK', who: 'Cress', name: 'Bellows-hand', effect: 'advantage on Athletics' }],
      summary: 'The dawn moved into Gunthor.',
    },
  };
  const scripted: StoryProviderAdapter = {
    complete: async () => '', stream: async () => '', validateKey: async () => true,
    chat: async (_s, _m, json) => JSON.stringify(answers[json!.name]),
  };
  const out = await adaptDungeon(SLUG, d, 'item_gone', [{ kind: 'item_gone', item: 'Silvered Mace Etched with a Rising Sun', from: 'Gunthor', at: 0 }, { kind: 'item_gone', item: 'Tithe Ledger', from: 'Cress', at: 0 }], scripted);
  const story = d.story!;
  const mace = story.assets.find(a => a.id === 'mace')!;
  assert.strictEqual(mace.holder, "Gunthor's veins", 'the trace is applied to the asset');
  assert.strictEqual(story.forces.find(f => f.id === 'daughter')!.where, 'Castle Gate', 'a force moves only to a real room named in its trace');
  assert(story.truths.some(t => t.fromPlay && t.statement === 'The dawn now burns in Gunthor.'));
  assert(out.commands.some(c => c.cmd === 'MOVE' && c.entityId === DAUGHTER && c.roomId === roomId(d, 'Castle Gate')), 'her token follows the story');
  assert(out.commands.some(c => c.cmd === 'MARK' && c.who === 'Gunthor'), 'a nature traced into a player marks them');
  assert(!out.commands.some(c => c.cmd === 'STANCE' && c.entityId === ATTENDANT), 'nobody joins outside the recruiting rules');
  assert(!out.commands.some(c => c.cmd === 'LEAVE'), 'a force never leaves by adaptation');
  assert(!out.commands.some(c => c.cmd === 'MARK' && c.who === 'Cress'), 'no mark on a player nothing happened to — breaking or burning a thing in your hands is not taking it in');
  assert(out.commands.some(c => c.cmd === 'DETAIL'));
  const priest = d.threads!.find(t => t.id === 'priest')!;
  assert.strictEqual(priest.status, 'open', 'adaptation never answers a thread');
  assert.strictEqual(priest.ask, "Can the light in Gunthor's blood end the Count?");
  assert.strictEqual(story.changes.length, 1);
}

try {
  await deleteCampaign(SLUG);
  pure();
  await triggersAndAccounts();
  await lostMilestones();
  await adaptation();
  console.log('adaptation selfcheck: ok');
} finally {
  await deleteCampaign(SLUG);
}
process.exit(0);
