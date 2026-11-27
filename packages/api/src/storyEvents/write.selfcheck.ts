// LLM_STUB=1 npx tsx src/storyEvents/write.selfcheck.ts (from packages/api) — no model, no storage.
import assert from 'node:assert';
import type { WorldMapState } from 'shared';
import { buildEventsPrompt, clockSecs, eventPlaces, readEventsAnswer, repeatPair, sceneWindow, windowOn, windowPair } from './write.ts';

const H = 3600, DAY = 86400;
assert.strictEqual(clockSecs('00:30'), 1800);
assert.strictEqual(clockSecs('23:59'), 23 * H + 59 * 60);
assert.strictEqual(clockSecs('24:00'), null);
assert.strictEqual(clockSecs('midnight'), null);

// 18:00 on day 0: a midnight window "tonight" (today, already gone) is the start of day 1 — and so is "tomorrow".
assert.deepStrictEqual(windowOn(18 * H, 0, 2 * H), { from: DAY, to: DAY + 2 * H });
assert.deepStrictEqual(windowOn(18 * H, 0, 2 * H, 1), { from: DAY, to: DAY + 2 * H }, "tomorrow's small hours");
assert.deepStrictEqual(windowOn(DAY + 30 * 60, 0, 2 * H), { from: DAY, to: DAY + 2 * H }, 'taken mid-window: this one');
assert.deepStrictEqual(windowOn(18 * H, 23 * H, 2 * H), { from: 23 * H, to: DAY + 2 * H }, 'a window past midnight');
assert.deepStrictEqual(windowOn(DAY + H, 23 * H, 2 * H), { from: 23 * H, to: DAY + 2 * H }, 'past midnight, still open');
assert.deepStrictEqual(windowOn(18 * H, 6 * H, 7 * H, 2), { from: 2 * DAY + 6 * H, to: 2 * DAY + 7 * H }, 'the day after tomorrow, counted from today');
assert.deepStrictEqual(windowOn(18 * H, 20 * H, 21 * H), { from: 20 * H, to: 21 * H }, 'later today');

const loc = (name: string, parent: string | undefined, kind = 'site') => ({ name, hex: { q: 0, r: 0 }, kind, ...(parent ? { parent } : {}), known: true, revealed: true, aliases: [] });
const map = { locations: {
  town: loc('Reedby', undefined, 'settlement'), mill: loc('The Mill', 'town'), barrow: loc('Old Barrow', undefined),
  hidden: { ...loc('Back Room', 'town'), known: false },
} } as unknown as WorldMapState;
const places = eventPlaces(map, { town: 'town', site: { slug: 'barrow', name: 'Old Barrow', brief: '' } }, ['hidden']);
assert.deepStrictEqual([...places.values()].map(p => `${p.slug}:${p.area}`).sort(), ['barrow:world', 'hidden:town', 'mill:town', 'town:world'], 'town grid inside a town, world map outside');

const answer = (events: unknown[]) => readEventsAnswer(JSON.stringify({ events }), 'q', places, 18 * H, 'town');
const ok = { at: 'The Mill', from: '00:00', to: '02:00', days: 0, repeat: 'daily', happens: 'It is here.', missed: 'It came and went.' };
const mill = { kind: 'location', slug: 'mill' } as const;
// A window is a pair: the note at its start; at its end that note struck, what it did, and the consequence call.
assert.deepStrictEqual(answer([ok]), [
  { id: `q-plan-${DAY}-start`, linkedQuest: 'q', source: 'plan', triggers: [{ world_time_reached: DAY }], effects: [{ type: 'notes:add', entity: mill, body: 'It is here.' }] },
  { id: `q-plan-${DAY}-end`, linkedQuest: 'q', source: 'plan', triggers: [{ world_time_reached: DAY + 2 * H }], effects: [
    { type: 'notes:strike', entity: mill, event: `q-plan-${DAY}-start` },
    { type: 'notes:add', entity: mill, body: 'It came and went.' },
    { type: 'consequence', quest: 'q', missed: 'It came and went.', repeat: { entity: mill, from: 0, to: 2 * H, happens: 'It is here.', missed: 'It came and went.' } },
  ] },
]);
assert.ok(!JSON.stringify(answer([{ ...ok, repeat: 'once' }])).includes('"repeat"'), 'a single chance never comes back');
const point = answer([{ ...ok, repeat: 'once', days: 2, from: '06:00', to: '06:00' }]);
assert.deepStrictEqual(point.map(e => e.triggers[0]!.world_time_reached), [2 * DAY + 6 * H, 2 * DAY + 7 * H], 'a single time is that hour');
// Nightly, again: the next pair, the night after.
assert.deepStrictEqual(repeatPair('q', { entity: mill, from: 0, to: 2 * H, happens: 'a', missed: 'b' }, DAY + 2 * H).map(e => e.triggers[0]!.world_time_reached), [2 * DAY, 2 * DAY + 2 * H]);
// A place with no time: one event, on arrival.
assert.deepStrictEqual(answer([{ ...ok, from: null, to: null }]), [{ id: 'q-mill-arrive', linkedQuest: 'q', source: 'plan', triggers: [{ entered_area: { map: 'town', anchor: 'mill', radius: 3 } }], effects: [{ type: 'notes:add', entity: mill, body: 'It is here.' }] }]);
// A deadline anywhere: its notes go on the town.
assert.ok(answer([{ ...ok, at: null }]).every(e => e.effects.every(fx => !('entity' in fx) || fx.entity.slug === 'town')), 'a deadline\'s notes are the town\'s');
assert.strictEqual(answer([{ ...ok, at: 'Nowhere Inn' }]).length, 0, 'a place not offered is dropped');
assert.strictEqual(answer([{ ...ok, at: 'Mill' }])[0]?.effects[0]?.type === 'notes:add' && (answer([{ ...ok, at: 'Mill' }])[0]!.effects[0] as { entity: { slug: string } }).entity.slug, 'mill', 'a leading "The" left off is the same place');
assert.strictEqual(answer([{ ...ok, at: 'The Old Barrow' }]).length, 2, 'and one put on is too');
const noEnd = answer([{ ...ok, missed: '' }]);
assert.deepStrictEqual(noEnd[1]!.effects[1], { type: 'notes:add', entity: mill, body: 'Over now, with nobody to stop it: It is here.' }, 'an empty end note: the scene, over');
assert.strictEqual(answer([{ ...ok, happens: '' }]).length, 0, 'no start note is still dropped');
assert.strictEqual(answer([{ ...ok, to: null }]).length, 0, 'half a window is dropped');
assert.strictEqual(answer([{ ...ok, at: null, from: null, to: null }]).length, 0, 'no place and no time is dropped');
assert.strictEqual(answer([ok, ok, ok]).length, 4, 'at most two events: two pairs');
assert.deepStrictEqual(readEventsAnswer('not json', 'q', places, 0), []);
// A scene's pair and a plan's pair starting at once keep apart.
assert.ok(!windowPair('q', mill, { from: DAY, to: DAY + H }, 'a', 'b', 'world').some(e => answer([ok]).some(x => x.id === e.id)), 'world and plan pairs never share an id');
// The starting scene's window: from play's start to "until", held 2–10 hours, past midnight too.
assert.deepStrictEqual(sceneWindow(9 * H, '15:00'), { from: 9 * H, to: 15 * H });
assert.deepStrictEqual(sceneWindow(9 * H, '10:00'), { from: 9 * H, to: 11 * H }, 'too short: held to 2 hours');
assert.deepStrictEqual(sceneWindow(9 * H, '08:00'), { from: 9 * H, to: 19 * H }, 'before the start reads as tomorrow: held to 10 hours');
assert.deepStrictEqual(sceneWindow(22 * H, '02:00'), { from: 22 * H, to: DAY + 2 * H }, 'past midnight');
assert.deepStrictEqual(sceneWindow(9 * H, 'soon'), { from: 9 * H, to: 15 * H }, 'not a time: 6 hours');
// A plan's events call sees what's already scheduled, and is told not to write it again.
const plan = { truth: 't', wants: 'w', stakes: 's' } as Parameters<typeof buildEventsPrompt>[0];
assert.ok(buildEventsPrompt(plan, 'Q', ['The Mill'], '09:00', '- q-1-end (q): at Day 1').includes('## Already scheduled (decided — never write these again'));
assert.ok(!buildEventsPrompt(plan, 'Q', ['The Mill'], '09:00').includes('Already scheduled'));

// Figures: who the planner sees outside a town place stands there from the start and leaves at the end — only names
// offered, only at a place in a town, and carried into tomorrow's pair.
const cast = new Map([['odo-fenn', 'odo-fenn'], ['mara', 'mara-of-the-mill']]);
const seen = readEventsAnswer(JSON.stringify({ events: [{ ...ok, outside: ['Odo Fenn', 'Mara', 'A Stranger', 'Odo Fenn'] }] }), 'q', places, 18 * H, 'town', cast);
assert.deepStrictEqual(seen[0]!.effects[1], { type: 'figures:add', place: 'mill', npcs: ['odo-fenn', 'mara-of-the-mill'] }, 'named, offered, once each');
assert.deepStrictEqual(seen[1]!.effects[1], { type: 'figures:remove', event: `q-plan-${DAY}-start` }, 'gone at the end');
const again = seen[1]!.effects.find(fx => fx.type === 'consequence') as { repeat?: { figures?: string[] } };
assert.deepStrictEqual(again.repeat?.figures, ['odo-fenn', 'mara-of-the-mill'], 'kept for tomorrow');
assert.ok(repeatPair('q', again.repeat as never, DAY + 2 * H)[0]!.effects.some(fx => fx.type === 'figures:add'), "tomorrow's pair has them");
const outdoorsWorld = readEventsAnswer(JSON.stringify({ events: [{ ...ok, at: 'Old Barrow', outside: ['Mara'] }] }), 'q', places, 18 * H, 'town', cast);
assert.ok(!JSON.stringify(outdoorsWorld).includes('figures'), 'a world-map place: no figures');
assert.ok(!JSON.stringify(readEventsAnswer(JSON.stringify({ events: [{ ...ok, outside: [] }] }), 'q', places, 18 * H, 'town', cast)).includes('figures'), 'nobody outside: no figures');
assert.ok(!JSON.stringify(answer([ok])).includes('figures'), 'no outside field: no figures');
assert.ok(buildEventsPrompt(plan, 'Q', ['The Mill'], '09:00', null, ['Odo Fenn']).includes('## People in it\n- Odo Fenn'), 'the cast is listed');
assert.ok(!buildEventsPrompt(plan, 'Q', ['The Mill'], '09:00').includes('## People in it'), 'no cast, no section');
console.log('storyEvents write selfcheck ok');
