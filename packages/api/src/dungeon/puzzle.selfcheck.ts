// `LLM_STUB=1 tsx src/dungeon/puzzle.selfcheck.ts` from packages/api. Puzzles without a model: picking what one guards
// (puzzleAnchor.ts), checking the split calls (puzzleStage.ts), placing and resolving them (puzzlePlace.ts), normalizing a
// template (puzzlePool.ts), and playing them (puzzle.ts). Fixture: a captive behind a locked cell whose key lies in the
// cellar; a two-room puzzle guards that key — a code lock in another room holds the page that solves the cellar's choice.
// Writes a throwaway campaign, deleted after.
import assert from 'node:assert';
import type { Character, Dungeon, DungeonEntity } from 'shared';
import { deleteCampaign, getCharacter, writeCharacter } from '../storage.ts';
import { registerDungeon, unregisterDungeon, dungeonsIn } from '../state.ts';
import { setTrackLocations } from '../partyGroups.ts';
import type { ManifestRoom } from './manifest.ts';
import type { DoorPlan, PlanRoom, Skeleton } from './manifestStages.ts';
import { nearRooms, pickAnchor, puzzleSite } from './puzzleAnchor.ts';
import { checkFrame, layerCount, listOf, planLayers, type DraftLayer, type Frame } from './puzzleStage.ts';
import { checkFactClue, checkMechanism, deriveAnswer, type Fact, type Mechanism } from './puzzleLayer.ts';
import { placePuzzle, resolvePuzzle } from './puzzlePlace.ts';
import { parseNormalizedPuzzle } from './puzzlePool.ts';
import { answerPuzzle, bypassPuzzle, hintPuzzle, isRight, puzzleBlock, puzzleBy, unsolved } from './puzzle.ts';
import { bypassKind, bypassLog, partyKit, readChecks, silverBulletLog } from './puzzleBypass.ts';
import { stampKeys } from './runtime.ts';
import { obstacleBase } from './obstacle.ts';

const SLUG = '__selfcheck-puzzle__';

// ── What it guards, and where ──────────────────────────────────────────────────────────────────────────────────────
const P = (name: string, connectsTo: string[], extra: Partial<PlanRoom> = {}): PlanRoom => ({ name, size: 'small', purpose: name, connectsTo, phase: 'between', signature: '', ...extra });
const plan: PlanRoom[] = [P('Gate', ['Hall'], { role: 'entrance' }), P('Hall', ['Cellar', 'Library', 'Den']), P('Cellar', ['Cell']), P('Cell', []), P('Library', []), P('Den', [])];
const doors: DoorPlan[] = [{ between: ['Cellar', 'Cell'], state: 'locked', key: { item: 'an iron key', room: 'Cellar' } }];
const skeleton = {
  threads: [{ id: 'rescue', name: 'The Captive', premise: 'A captive waits in the cell.', stakes: '', revealed: true, milestones: [] }],
  creatures: [{ id: 'captive', name: 'the captive', thread: 'rescue' }, { id: 'warden', name: 'the warden' }],
  things: [{ id: 'ledger', item: 'a ledger', thread: 'rescue' }],
  leads: [],
} as unknown as Skeleton;
const placement = { place: { captive: 'Cell', warden: 'Den', ledger: 'Library' }, rooms: {} };

const anchor = pickAnchor(skeleton, plan, doors, placement)!;
assert.deepStrictEqual([anchor.kind, anchor.kind === 'key' && anchor.behind, anchor.kind === 'key' && anchor.keyRoom], ['key', 'Cell', 'Cellar'], 'a story door\'s key comes first');
assert.ok(!nearRooms(plan, doors).has('Cell'), 'the near side never passes a locked door');
assert.strictEqual(pickAnchor(skeleton, plan, [], placement)!.kind, 'thing', 'no story door: a story thing');
assert.strictEqual(pickAnchor({ ...skeleton, things: [] } as Skeleton, plan, [], placement)!.kind, 'room', 'neither: the story room\'s door is sealed');
assert.strictEqual(pickAnchor({ ...skeleton, things: [], creatures: [] } as Skeleton, plan, [], placement), undefined, 'nothing in the story to guard: no puzzle');
const site = puzzleSite(anchor, skeleton, plan, doors, placement, 2);
assert.strictEqual(site.finalRoom, 'Cellar');
assert.strictEqual(site.nodeRooms.length, 1);
const room0 = site.nodeRooms[0]!;
assert.notStrictEqual(room0, 'Cellar', 'the earlier puzzle stands in another room');
assert.deepStrictEqual(site.holders.map(h => h.id), ['warden']);
// The thread the party came for outranks the kind: its thing before a hidden thread's door key.
const twoThreads = { ...skeleton, threads: [{ ...skeleton.threads[0]!, revealed: false }, { id: 'proof', name: 'The Proof', premise: 'p', stakes: '', revealed: true, milestones: [] }], things: [{ id: 'ledger', item: 'a ledger', thread: 'proof' }] } as Skeleton;
assert.strictEqual(pickAnchor(twoThreads, plan, doors, placement)!.thread.id, 'proof', 'the main thread\'s thing beats a hidden thread\'s key');
// The challenge phase's cast holds the key first.
const twoHolders = { ...skeleton, creatures: [...skeleton.creatures, { id: 'clerk', name: 'the clerk' }] } as Skeleton;
const withClerk = { ...placement, place: { ...placement.place, clerk: 'Library' } };
assert.deepStrictEqual(puzzleSite(anchor, twoHolders, plan, doors, withClerk, 2, ['clerk']).holders.map(h => h.id), ['clerk', 'warden']);
assert.strictEqual(layerCount('hard', 0), 1);
assert.strictEqual(layerCount('hard', 0.99), 3);

// ── The split calls ────────────────────────────────────────────────────────────────────────────────────────────────
const frameCheck = checkFrame({ n: 2, site });
assert.match(frameCheck({ builder: 'x', why: 'to keep the iron key from thieves', layers: [{ role: 'core', shape: 'code', job: 'a' }] }) as string, /exactly 2 layers/);
assert.match(checkFrame({ n: 1, site })({ builder: 'x', why: 'to keep the iron key from thieves', layers: [{ role: 'core', shape: 'use-key', job: 'a' }] }) as string, /never "use-key"/);
assert.match(frameCheck({ builder: 'x', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'choose-one', job: 'b' }] }) as string, /"why"/);
const trimmed = checkFrame({ n: 1, site })({ builder: 'x', why: 'to keep the iron key from thieves', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'order', job: 'b' }, { role: 'gate', shape: 'code', job: 'c' }] }) as Frame;
assert.deepStrictEqual(trimmed.layers.map(l => l.job), ['b'], 'too many layers: the core is kept');
assert.match(frameCheck({ builder: 'the captive', why: 'to keep the iron key', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'choose-one', job: 'b' }] }) as string, /never the captive/, 'the builder is never who it is kept from');
assert.match(frameCheck({ builder: 'the steward', why: 'to hide the ledger', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'choose-one', job: 'b' }] }) as string, /about what it guards/, 'the why is about the guarded thing');
const frame = frameCheck({ builder: 'the steward', why: 'to keep the iron key from thieves', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'choose-one', job: 'b' }] }) as Frame;

// Answer first: the mechanism has no answer; the engine picks it and the facts that give it; clues carry one fact each.
const mech = checkMechanism({ role: 'core', shape: 'order', job: 'x' }, skeleton);
assert.match(mech({ object: 'o', spotlight: 's', options: ['reed', 'reed', 'wave'] }) as string, /3-5 different "options"/);
assert.match(checkMechanism({ role: 'gate', shape: 'match', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['Rune of Dawn', 'Rune of Dusk', 'Rune of Noon'], partners: ['Glyph of Dawn', 'Glyph of Dusk', 'Glyph of Noon'] }) as string, /different thing from the options/, 'a partner is never the option under another word');
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['{"wave"', 'stone', 'reed'] }) as string, /plain words/);
assert.match(checkMechanism({ role: 'gate', shape: 'code', job: 'x' }, skeleton, undefined, 'choose-one', 'an iron key')({ object: 'o', spotlight: 's', parts: ['a: x', 'b: y', 'c: z'], yields: 'the iron key' }) as string, /last lock only/, 'the guarded thing is never handed on early');
assert.match(frameCheck({ builder: 'x', why: 'to keep the iron key from thieves', layers: [{ role: 'gate', shape: 'code', job: 'a' }, { role: 'core', shape: 'place-item', job: 'b' }] }) as string, /never "place-item"/);
// The ward is orphaned for the trial (SILVER_BULLETS_ON, puzzleBypass.ts): a core without one passes.
assert.strictEqual(typeof mech({ object: 'three plaques', spotlight: 'Three plaques: reed, wave, stone.', options: ['Plaque of Reed', 'Plaque of Wave', 'Plaque of Stone'], stakes: 'none' }), 'object', 'no ward is asked for');
const m = mech({ object: 'three plaques', spotlight: 'Three plaques: reed, wave, stone.', options: ['Plaque of Reed', 'Plaque of Wave', 'Plaque of Stone'], stakes: 'none', ward: 'Its seams are sealed with warded lead.' }) as Mechanism;
assert.strictEqual(m.ward, 'Its seams are sealed with warded lead.');
const seq = [0.1, 0.9, 0.5, 0.3];
const derived = deriveAnswer('order', m, undefined, () => seq.shift() ?? 0.5);
assert.deepStrictEqual([...derived.answer].sort(), [...m.options].sort(), 'the order is every option');
assert.strictEqual(derived.facts.length, 2, 'an order of three needs two links');
assert.ok(derived.facts.every(f => f.tags.flat().every(t => ['reed', 'wave', 'stone'].includes(t))), 'facts name what tells the options apart');
const code = deriveAnswer('code', { ...m, parts: ['bells: how many hang', 'arches: how many stand', 'saints: how many are carved'] }, undefined, () => 0.5);
assert.match(code.answer[0]!, /^\d \d \d$/);
const choose = deriveAnswer('choose-one', { ...m, options: ['amber flask', 'grey flask', 'blue flask'] }, undefined, () => 0.4);
assert.deepStrictEqual([choose.answer, choose.facts.length], [['grey flask'], 2], 'a choice: one right, each wrong one ruled out');
// Each clue is its own call, held to its one fact.
const [f1, f2] = derived.facts as [Fact, Fact];
const one = checkFactClue('order', f1, 'medium');
void f2;
assert.ok(typeof one({ title: 'A note', text: `The ${f1.tags[0]![0]} goes just before the ${f1.tags[1]![0]}.`, hidden: 'in a book' }) !== 'string');
assert.match(one({ title: 'A note', text: 'Something goes before something.' }) as string, /must name what it's about/);
assert.match(checkFactClue('code', { text: 'a', tags: [['dial'], ['1']] }, 'medium')({ title: 't', text: 'Dial B: the second number of the combination: 1' }) as string, /never say what to set/i, 'a code clue never states its digit outright');
assert.match(checkFactClue('code', { text: 'a', tags: [['5']] }, 'medium')({ title: 't', text: 'The seal bears five sigils; set the first dial to five.' }) as string, /never say what to set/i, 'a code clue gives its number only through what it counts');
assert.ok(typeof checkFactClue('code', { text: 'a', tags: [['bell'], ['3']] }, 'medium')({ title: 't', text: 'Thrice the bell was rung that night.' }) !== 'string', 'a number may be written as its word');
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['Read the page', 'Force the lid', 'Cast a spell'] }) as string, /never something they might do/, 'options are things, never actions');
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['Slot 1', 'Slot 2', 'Slot 3'] }) as string, /never a bare label/);
assert.match(checkMechanism({ role: 'gate', shape: 'match', job: 'x' }, skeleton)({ object: 'o', spotlight: 'Tokens: crozier, barrel, scallop.', options: ['crozier-marked token', 'barrel-marked token', 'scallop-marked token'], partners: ['seat with a crozier', 'bench with a barrel', 'stool with a scallop'] }) as string, /builder's secret/, 'a match never pairs by a shared mark');
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['Stone tile with rune A', 'Stone tile with rune B', 'Stone tile with rune C'] }) as string, /differ by what they are/);
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton, undefined, undefined, 'a scratched red keycard')({ object: 'o', spotlight: 's', options: ['Red keycard with faint scratches', 'Blue keycard', 'Green keycard'] }) as string, /never one of the options/, 'the guarded thing is never an option');
assert.match(checkMechanism({ role: 'core', shape: 'match', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['brass plate', 'silver keyhole', 'wooden latch'], partners: ['Bound by oath" etched near the glyph', 'steel', 'fire'] }) as string, /short name/);
assert.match(checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', options: ['river chest', 'tide chest', 'storm chest'], stakes: 'lethal', penalty: 'p', telegraph: 'The tide chest bears no scorch.' }) as string, /never which option is safe/i, 'a deadly warning never says which one is safe');
assert.strictEqual((checkMechanism({ role: 'core', shape: 'choose-one', job: 'x' }, skeleton)({ object: 'o', spotlight: 'Three chests: river, tide and storm.', options: ['river chest', 'tide chest', 'storm chest'], stakes: 'harmful', telegraph: 'It glows when the correct one is touched.', ward: 'Bound in warded iron.' }) as Mechanism).telegraph, '', 'a leaking warning on a harmful puzzle is dropped');
assert.match(checkMechanism({ role: 'core', shape: 'order', job: 'x' }, skeleton)({ object: 'o', spotlight: 'Three flat slabs.', options: ['pebble', 'tablet', 'branch', 'cog'] }) as string, /names every option/, 'what they see names every option');
assert.match(checkMechanism({ role: 'core', shape: 'code', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', parts: ['Dial two: bells', 'Dial three: arches', 'Dial four: saints'] }) as string, /never a bare label/, 'a dial named only by its number is a bare label');
assert.match(checkFactClue('choose-one', { text: 'a', tags: [['river']] }, 'medium')({ title: 't', text: 'The river chest grants access to those who master the water.' }) as string, /rule that one out/);
assert.match(checkFactClue('choose-one', { text: 'a', tags: [['marble']] }, 'medium')({ title: 't', text: 'The key lies beneath the marble tablet.' }) as string, /rule that one out/, '"lies" rules nothing out');
assert.match(checkFactClue('order', { text: 'a', tags: [['gear'], ['cog']] }, 'medium')({ title: 't', text: 'First the gear, then the cog.' }) as string, /never "first"/);
assert.match(checkFactClue('order', { text: 'a', tags: [['gear'], ['cog']] }, 'medium')({ title: 't', text: 'The gear. The cog.' }) as string, /how the two stand/);
assert.match(checkMechanism({ role: 'core', shape: 'code', job: 'x' }, skeleton)({ object: 'o', spotlight: 's', parts: ['⛓️: chains', '⚙️: gears', '🗝️: keys'] }) as string, /never a bare label/);

// The engine plans an invented puzzle's shapes: the core is always a thinking shape, last; neighbours differ.
for (let i = 0; i < 50; i++) {
  const p = planLayers(1 + (i % 3), i % 2 === 0);
  assert.ok(['choose-one', 'order', 'match', 'code'].includes(p.at(-1)!.shape) && p.at(-1)!.role === 'core' && p.slice(0, -1).every(l => l.role === 'gate'));
  assert.ok(p.every((l, x) => x === 0 || l.shape !== p[x - 1]!.shape));
  assert.ok(p.slice(1).every(l => l.shape !== 'use-key'), 'a key-fetch only ever opens the chain');
}

// Riddle answers as 20b shapes them, read back to a plain list (2026-10-29 logs).
assert.deepStrictEqual(listOf([{ order: ['Tessa', 'Oren', 'Mara'] }], 'order'), ['Tessa', 'Oren', 'Mara']);
assert.deepStrictEqual(listOf({ order: ['x', 'y'], code: 'C-D', 'use-key': 'Panel' }, 'code'), ['C-D']);
assert.deepStrictEqual(listOf(['code', '3'], 'code'), ['3']);

// Two written layers, for placing and playing: a code lectern that gives up a page, a deadly choice of flasks.
const gate: DraftLayer = { role: 'gate', shape: 'code', room: room0, object: 'a lectern', spotlight: 'A lectern with three dials.', options: [], optionsAreItems: false, answer: ['7 1 4'], effect: 'open', stakes: 'none', penalty: '', telegraph: '', hints: ['1', '2', 'It is 714.'],
  yields: { item: 'a vintner\'s page', text: 'Only the flask the colour of ash is safe.' }, clues: [{ title: 'A tally', text: 'seven, one, four', hidden: 'under a cushion', withPuzzle: false }] };
const core: DraftLayer = { role: 'core', shape: 'choose-one', room: 'Cellar', object: 'a wine cabinet', spotlight: 'A cabinet of three flasks.', options: ['amber flask', 'grey flask', 'blue flask'], optionsAreItems: true, answer: ['grey flask'], effect: 'open', stakes: 'lethal', penalty: 'the heart stops', telegraph: 'A body slumps by it.', hints: ['1', '2', 'grey'],
  clues: [{ title: 'A label', text: 'Never amber, never blue.', hidden: '', withPuzzle: true }] };

// ── Placing: the key moves into the cabinet, the door's lock follows it ─────────────────────────────────────────────
const rooms: ManifestRoom[] = plan.map(p => ({ name: p.name, size: p.size, connectsTo: p.connectsTo }));
rooms.find(r => r.name === 'Cellar')!.loot = [{ name: 'Iron key', hideDC: -99, contents: ['an iron key'] }];
rooms.find(r => r.name === 'Cellar')!.doors = [{ toRoom: 'Cell', state: 'locked', keyName: 'Iron key' }];
const placed = placePuzzle({ draft: { title: 'The Steward\'s Cellar', builder: 'the steward', why: 'to keep the iron key from thieves', seal: '', layers: [gate, core] }, difficulty: 'medium', site }, skeleton, rooms);
const loot = (room: string) => rooms.find(r => r.name === room)!.loot ?? [];
const cabinet = loot('Cellar').find(l => l.name === placed.layers[1]!.container)!;
assert.deepStrictEqual(cabinet.contents, ['an iron key'], 'the guarded key is in the last container');
assert.deepStrictEqual(loot('Cellar').find(l => l.name === 'Iron key')!.contents, ['nothing but dust'], 'and gone from where it lay');
assert.strictEqual(rooms.find(r => r.name === 'Cellar')!.doors![0]!.keyName, cabinet.name, 'the cell door\'s key now comes out of the cabinet');
const lectern = loot(room0).find(l => l.name === placed.layers[0]!.container)!;
assert.deepStrictEqual(lectern.contents, ['A vintner\'s page', 'amber flask', 'grey flask', 'blue flask'], 'the first puzzle gives up the page, and the flasks the next one chooses among');
assert.ok(['Gate', 'Hall', 'Den', 'Library'].filter(r => r !== room0).some(r => loot(r).some(l => l.contents?.includes('A tally'))), 'clues found first are hidden elsewhere on the near side');
assert.ok(rooms.find(r => r.name === 'Cellar')!.spotlight!.includes(core.telegraph), 'a deadly puzzle is telegraphed in its room');
assert.deepStrictEqual(Object.keys(placed.documents).sort(), ['A label', 'A tally', 'A vintner\'s page']);
{ // Two clues with one title are both kept: the repeat is numbered.
  const twin = structuredClone(core); twin.clues = [...twin.clues, { ...twin.clues[0]!, text: 'another text' }];
  const docs = placePuzzle({ draft: { title: 't', builder: 'b', why: 'w', seal: '', layers: [twin] }, difficulty: 'medium', site }, skeleton, plan.map(p => ({ name: p.name, size: p.size, connectsTo: p.connectsTo }))).documents;
  assert.deepStrictEqual(Object.keys(docs).sort(), ['A label', 'A label (2)']);
}

// ── Normalizing and answers ────────────────────────────────────────────────────────────────────────────────────────
const t = parseNormalizedPuzzle('```json\n{"title":"T","builderRole":"a maker","difficulty":"weird","layers":[{"role":"gate","shape":"nope","function":"open it","stakes":"lethal"},{"role":"gate","shape":"order","function":"order them"}]}\n```');
assert.deepStrictEqual(t.layers.map(l => [l.role, l.shape, l.stakes]), [['gate', 'choose-one', 'lethal'], ['core', 'order', 'none']]);
const L = (shape: string, options: string[], answer: string[]) => ({ shape, options, answer }) as never;
assert.ok(isRight(L('order', ['sun', 'moon', 'star'], ['moon', 'star', 'sun']), ['moon, star, sun']));
assert.ok(isRight(L('match', [], ['key=lock', 'cup=saucer']), ['saucer=cup, lock=key']));
assert.ok(isRight(L('code', [], ['3']), ['three times']), 'a spoken number is its digit');
assert.ok(!isRight(L('choose-one', ['amber flask', 'grey flask'], ['grey flask']), ['flask']), 'a word that fits two options answers neither');
assert.ok(isRight(L('order', ['Blueprint of the cargo hold', 'Engine layout diagram', 'Hull chart'], ['Hull chart', 'Engine layout diagram', 'Blueprint of the cargo hold']), ['Hull chart, Engine diagram, Cargo hold blueprint']), 'an option named in other words is still that option');
assert.ok(isRight(L('match', ['brass token', 'glass vial'], ['brass token=triangle rune', 'glass vial=wave-crest symbol']), ['Brass token=Triangle Rune, Glass vial=Wave-Crest Slot']), 'a partner named in other words is still that partner');

// ── Play ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const AT: Record<string, number> = { Gate: 0, Hall: 5, Cellar: 10, Cell: 15, Library: 20, Den: 25 };
function fixture(): Dungeon {
  const entities: DungeonEntity[] = [];
  for (const r of rooms) for (const [i, l] of (r.loot ?? []).entries()) entities.push({ id: `${r.name}-${i}`, type: 'loot', x: AT[r.name]! + 1 + i % 3, y: 1 + Math.floor(i / 3), name: l.name, discovered: true, hideDC: l.hideDC, contents: [...l.contents ?? []] });
  entities.push({ id: 'cell-door', type: 'door', x: 14, y: 2, width: 1, height: 1, name: 'Cell gate', discovered: true, doorState: 'locked', requiresKeyId: entities.find(e => e.name === cabinet.name)!.id, lockpickDC: 15 });
  const d: Dungeon = { id: 'puzzle-dungeon', name: 'Fixture', width: 30, height: 5, cells: Array.from({ length: 5 }, () => new Array(30).fill(1)),
    rooms: Object.entries(AT).map(([name, x]) => ({ id: name, name, x, y: 0, width: 5, height: 5 })), entities };
  d.puzzle = resolvePuzzle(placed, d.entities, d.rooms)!;
  d.documents = placed.documents;
  return d;
}
const live = () => dungeonsIn(SLUG)[0]!;
const ent = (name: string) => live().entities.find(e => e.name === name)!;

async function main() {
  const d0 = fixture();
  assert.ok(d0.puzzle, 'resolved');
  assert.strictEqual(d0.puzzle!.why, 'to keep the iron key from thieves');
  const [lecternE, cabinetE] = [d0.entities.find(e => e.name === lectern.name)!, d0.entities.find(e => e.name === cabinet.name)!];
  assert.deepStrictEqual([lecternE.locked, lecternE.puzzleLock, cabinetE.locked, cabinetE.puzzleLock], [true, true, true, true]);
  assert.strictEqual(obstacleBase(cabinetE), undefined, 'a puzzle lock is never forced');
  assert.deepStrictEqual(stampKeys<{ name: string; keyFor?: string }>(d0, [{ name: 'an iron key' }], cabinetE).map(i => i.keyFor), [cabinetE.id], 'the key taken from the cabinet opens the cell');

  registerDungeon(SLUG, d0);
  await setTrackLocations(SLUG, null, d0.id);
  live().positions = { Ava: { gx: AT[room0]! + 2, gy: 3 }, Bo: { gx: 12, gy: 3 } };
  for (const [id, name] of [['ava', 'Ava'], ['bo', 'Bo']] as const) await writeCharacter(SLUG, id, { id, name, campaignId: SLUG, currentHp: 10, maxHp: 10, inventory: [] } as never);

  // Both puzzles stand at once, each in its own room.
  assert.strictEqual(unsolved(live()).length, 2);
  assert.strictEqual(puzzleBy(live(), 'Ava')!.layer.id, 'layer-1');
  assert.strictEqual(puzzleBy(live(), 'Bo')!.layer.id, 'layer-2');
  assert.match(puzzleBlock(live(), 'Bo'), /body slumps/);
  assert.match(puzzleBlock(live(), 'Bo'), /keep the iron key/);
  assert.match(await hintPuzzle(SLUG, live(), 'Bo'), /"2"/);

  // The lectern: Ava's code opens it — the page and the flasks are inside.
  assert.match(await answerPuzzle(SLUG, live(), 'Ava', ['seven one four'], 'all'), /answers right/);
  assert.strictEqual(ent(lectern.name).locked, false);

  // The cabinet: a wrong flask kills Bo; the right one opens it, and the cell's key is there to take.
  assert.match(await answerPuzzle(SLUG, live(), 'Bo', ['amber flask'], 'all'), /deadly/);
  assert.strictEqual((await getCharacter(SLUG, 'bo'))?.deathState, 'dead');
  live().positions!.Ava = { gx: 12, gy: 3 };
  assert.match(await answerPuzzle(SLUG, live(), 'Ava', ['the grey flask'], 'all'), /theirs to take/);
  assert.strictEqual(ent(cabinet.name).locked, false);
  assert.strictEqual(unsolved(live()).length, 0);

  // Silver bullet or alternative (puzzleBypass.ts) — orphaned for the trial, but the kept functions still answer right.
  const no = { skipped: false, pieces: false, effort: false, wonOver: false };
  for (const c of [no]) assert.strictEqual(bypassKind(c), 'silver');                       // a spell, a pick, a smash, a teleport
  for (const c of [{ ...no, pieces: true }, { ...no, effort: true }, { ...no, wonOver: true }]) assert.strictEqual(bypassKind(c), 'alternative');
  assert.strictEqual(bypassKind({ ...no, skipped: true, pieces: true }), 'silver');
  for (const c of [{ ...no, skipped: true, effort: true }, { ...no, skipped: true, wonOver: true }]) assert.strictEqual(bypassKind(c), 'alternative');
  assert.deepStrictEqual(readChecks({ pieces: 'true', effort: 'yes', wonOver: true }), { skipped: false, pieces: true, effort: false, wonOver: true });
  // Any way past works.
  const d1 = fixture();
  unregisterDungeon(SLUG, live().id);
  registerDungeon(SLUG, d1);
  assert.match((await bypassPuzzle(SLUG, d1, 'layer-1', no, 'a spell opened every lock at once', 'Ava', 'all'))!, /another way/);
  assert.strictEqual(d1.entities.find(e => e.name === lectern.name)!.locked, false);
  await bypassPuzzle(SLUG, d1, 'layer-2', { ...no, pieces: true }, 'took the mechanism apart', 'Bo', 'all');
  // The labelling and log are orphaned for the trial (SILVER_BULLETS_ON): every way past just works, nothing is logged.
  assert.strictEqual(d1.puzzle!.layers.find(l => l.id === 'layer-1')!.solved?.how, 'alternative');
  assert.deepStrictEqual(await bypassLog(SLUG), []);
  assert.deepStrictEqual(await silverBulletLog(SLUG), []);
  assert.match(partyKit([{ name: 'Ava', species: 'Elf', class: 'Rogue', level: 3, stats: { str: 10 }, toolProficiencies: ["Thieves' Tools"], spells: ['Misty Step'] } as unknown as Character])[0]!, /Thieves' Tools.*Misty Step/);
}

main()
  .then(() => console.log('puzzle selfcheck: OK — guards a story door\'s key (or thing, or room), never past a locked door; split calls checked; the key moves into the last container and the door follows it; puzzles stand at once in their own rooms, one handing the next its page; a wrong deadly answer kills; any way past works (silver-bullet labels orphaned); puzzle locks never forced.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    for (const d of dungeonsIn(SLUG)) unregisterDungeon(SLUG, d.id);
    await deleteCampaign(SLUG);
    process.exit();
  });
