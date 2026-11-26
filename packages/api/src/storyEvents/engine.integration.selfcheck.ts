// World events end to end on a throwaway campaign — no LLM:
//   LLM_STUB=1 npx tsx src/storyEvents/engine.integration.selfcheck.ts   (from packages/api)
// Covers: a window's pair, both ends fired by one long clock move, each stamped at its own time, the start note struck,
// both archived, and a daily one back for the next night; cancelling the end (EVENT_CANCEL) stops the rest; a settled
// quest cancels its pending events and fires what waits on its outcome; events set off by another fire in the same
// pass; in_area / entered_area / party level; a wait finds the next one here; EVENT_ADD from the DM; timestamps.
// The town-grid half of the area check (token cells around a door) needs a laid-out town and is covered by play.
import assert from 'node:assert';
import type { Quest } from 'shared';
import { LLM_STUB } from '@/providers/stub.ts';
import { deleteCampaign, emptyManifest, readEntity, readManifest, readQuest, updateWorldMap, upsertQuests, writeCharacter, writeManifest, writeWorldMap } from '@/storage.ts';
import { addPlacesInside, buildWorldMap, travelTo } from '@/worldMap.ts';
import { advanceClock, applyEffects } from '@/effects.ts';
import { writePlan } from '@/quests/plan.ts';
import type { QuestPlan } from '@/quests/planTypes.ts';
import { nextFire, onStep } from './engine.ts';
import { addEvents, readArchive, readEvents } from './store.ts';
import { windowPair } from './write.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-world-events__';
const H = 3600, DAY = 86400;
const NOW = 18 * H;
const quest = (id: string): Quest => ({ id, name: id, description: 'd', status: 'open', questlineId: `ql-${id}`, goals: [], log: [], addedAt: '2026-11-21' });
const plan = (questId: string) => ({ questId, size: 'small', twist: false, level: 1, truth: 't', hook: 'h', stakes: 's', wants: 'w', offer: { denom: 'gold', amount: 1 }, canPay: { denom: 'gold', amount: 1 }, leads: [], resolution: { remembered: 'r', looseEnd: { name: 'n', description: 'd', needsVillainFree: false } }, stage: 'resolution' }) as unknown as QuestPlan;
const mill = { kind: 'location', slug: 'the-mill' } as const;
const clock = async () => (await readManifest(SLUG))!.worldTimeSecs!;
const notes = async () => (await readEntity(SLUG, 'location', 'the-mill', ['notes'])) ?? '';
const archived = async (id: string) => (await readArchive(SLUG)).find(e => e.id === id);
const pending = async (id: string) => (await readEvents(SLUG)).find(e => e.id === id);
async function waitFor(what: string, pred: () => Promise<boolean>): Promise<void> {
  for (const until = Date.now() + 5000; !(await pred());) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await new Promise(r => setTimeout(r, 50));
  }
}

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  const map = buildWorldMap('events-seed', [{ slug: 'coast', name: 'Coast', grid: { col: 1, row: 1 }, places: [{ slug: 'reedby', name: 'Reedby', kind: 'settlement', hint: 'heart' }] }], 'reedby', NOW);
  addPlacesInside(map, 'reedby', [{ slug: 'the-mill', name: 'The Mill' }, { slug: 'the-inn', name: 'The Inn' }]);
  const town = map.locations['reedby']!.hex;
  map.locations['old-barrow'] = { name: 'Old Barrow', hex: { q: town.q + 4, r: town.r }, kind: 'site', known: true, revealed: true, aliases: [] } as never;
  travelTo(map, 'blue', 'reedby', NOW);
  await writeWorldMap(SLUG, map);
  await writeManifest(SLUG, { ...emptyManifest(), worldTimeSecs: NOW, currentLocation: 'the-inn' });
  await writeCharacter(SLUG, 'fixture-aria', { id: 'fixture-aria', campaignId: SLUG, name: 'Aria', level: 3, inventory: [] } as never);
  await upsertQuests(SLUG, [quest('q'), quest('q2'), quest('q3')]);
  await writePlan(SLUG, plan('q'));

  // A nightly window, slept through in one long move: both ends fire, each at its own time, and it comes again.
  const repeat = { entity: mill, from: 0, to: 2 * H, happens: 'A shape prowls the yard.', missed: 'The shape has gone; the hives are wrecked.' };
  await addEvents(SLUG, windowPair('q', mill, { from: DAY, to: DAY + 2 * H }, repeat.happens, repeat.missed, 'plan', repeat));
  const added = await pending(`q-plan-${DAY}-start`);
  assert.ok(added?.createdAt && added.createdWorld === NOW && added.status === 'PENDING', 'stamped when written');
  const twice = { id: 'q-twice-arrive', source: 'plan' as const, triggers: [{ world_time_reached: 9 * DAY }], effects: [] };
  assert.strictEqual((await addEvents(SLUG, [twice, twice])).length, 1, 'one id twice in a batch: added once');
  await applyEffects(SLUG, [{ type: 'event_cancel', id: 'q-twice-arrive' }], 'all');
  assert.strictEqual(await nextFire(SLUG, ['blue'], NOW, DAY + 3 * H), null, 'not at the inn: a wait there doesn\'t stop for it');
  await advanceClock(SLUG, DAY + 8 * H - NOW);
  assert.deepStrictEqual([(await archived(`q-plan-${DAY}-start`))?.deployedAt, (await archived(`q-plan-${DAY}-end`))?.deployedAt], [DAY, DAY + 2 * H], 'both fired, at their own times');
  assert.ok(!(await readEvents(SLUG)).some(e => e.id.startsWith(`q-plan-${DAY}`)), 'fired ones leave events.json');
  const n = await notes();
  assert.ok(n.includes('~~Day 2, 12:00 AM — A shape prowls the yard.') && n.includes('Day 2, 2:00 AM — The shape has gone; the hives are wrecked.'), 'the start note struck, the end noted, stamped');
  await waitFor('tomorrow night\'s pair', async () => !!(await pending(`q-consequence-${2 * DAY}-start`)));
  assert.strictEqual((await pending(`q-consequence-${2 * DAY}-end`))?.source, 'consequence');

  // There when the next one is due: a wait stops at it. Stopped in play: the end is cancelled and never fires.
  await writeManifest(SLUG, { ...(await readManifest(SLUG))!, currentLocation: 'the-mill' });
  assert.strictEqual(await nextFire(SLUG, ['blue'], await clock(), 3 * DAY), 2 * DAY, 'at the mill: the wait stops at midnight');
  await advanceClock(SLUG, 2 * DAY + 30 * 60 - await clock());
  assert.strictEqual((await archived(`q-consequence-${2 * DAY}-start`))?.status, 'DEPLOYED');
  await applyEffects(SLUG, [{ type: 'event_cancel', id: `q-consequence-${2 * DAY}-end` }], 'all');
  await advanceClock(SLUG, 3 * H);
  assert.strictEqual((await archived(`q-consequence-${2 * DAY}-end`))?.status, 'CANCELLED', 'cancelled, archived');
  assert.ok(!(await readEvents(SLUG)).some(e => e.id.startsWith('q-')), 'nothing comes back');

  // Chained, gated and placed: one sets off another in the same pass; level and area conditions.
  await applyEffects(SLUG, [{ type: 'scene_state', locationName: 'The Mill', state: 'Quiet; the miller grinding at the stones.' }], 'all');
  const t = await clock();
  await addEvents(SLUG, [
    { id: 'a', source: 'world', triggers: [{ world_time_reached: t + H }], effects: [{ type: 'notes:add', entity: mill, body: 'A bell rings.' }] },
    { id: 'b', source: 'world', triggers: [{ event_deployed: 'a' }], effects: [{ type: 'notes:add', entity: mill, body: 'Doors bang shut.' }] },
    { id: 'lvl', source: 'world', triggers: [{ party_level_reached: 4 }], effects: [{ type: 'notes:add', entity: mill, body: 'Word of the party spreads.' }] },
    { id: 'here', source: 'world', triggers: [{ in_area: { map: 'town', anchor: 'the-mill', radius: 3 }, world_time_reached: t + H }], effects: [] },
    { id: 'there', source: 'world', triggers: [{ in_area: { map: 'town', anchor: 'the-inn', radius: 3 } }], effects: [] },
    { id: 'barrow', source: 'world', triggers: [{ entered_area: { map: 'world', anchor: 'old-barrow', radius: 0 } }], effects: [] },
  ]);
  await advanceClock(SLUG, 2 * H);
  assert.deepStrictEqual(await Promise.all(['a', 'b', 'here'].map(async id => (await archived(id))?.status)), ['DEPLOYED', 'DEPLOYED', 'DEPLOYED'], 'chained and placed ones fired');
  assert.ok((await notes()).includes('A bell rings.') && (await notes()).includes('Doors bang shut.'), 'both notes landed');
  // The live state from before is out of date once something happens there: what happened goes onto it, newest last —
  // else "Quiet" wins over the bell (veyr-c3 2026-11-24: the captain's 7:45 arrival lost to a state from before it).
  const live = (await readEntity(SLUG, 'location', 'the-mill', ['current-state'])) ?? '';
  assert.ok(/Quiet; the miller/.test(live) && /Since then[^\n]*A bell rings\./.test(live) && live.indexOf('A bell rings.') < live.indexOf('Doors bang shut.'), live);
  assert.ok(await pending('lvl') && await pending('there') && await pending('barrow'), 'level 3, not at the inn, not at the barrow: waiting');
  await updateWorldMap(SLUG, m => { m.groupHexes.blue = m.locations['old-barrow']!.hex; m.towns = {}; });
  await onStep(SLUG, 'blue');
  assert.strictEqual((await archived('barrow'))?.status, 'DEPLOYED', 'walked in: fired');

  // A settled quest: its pending events cancelled, and what waited on its outcome fires.
  await addEvents(SLUG, [
    { id: 'q2-later', linkedQuest: 'q2', source: 'plan', triggers: [{ world_time_reached: (await clock()) + DAY }], effects: [] },
    { id: 'after-q2', source: 'world', triggers: [{ quest_status: { quest: 'q2', status: 'failed' } }], effects: [{ type: 'quest:update', quest: 'q3', entry: 'The news reaches them.' }] },
  ]);
  await applyEffects(SLUG, [{ type: 'quest_fail', id: 'q2', why: 'Too late.' }], 'all');
  await waitFor('the settled quest\'s events', async () => (await archived('q2-later'))?.status === 'CANCELLED' && (await archived('after-q2'))?.status === 'DEPLOYED');
  await waitFor('its effect', async () => !!(await readQuest(SLUG, 'q3'))?.log.some(l => l.text === 'The news reaches them.'));

  // The DM schedules one in play: a note on a named place at a time, tomorrow.
  await applyEffects(SLUG, [{ type: 'event_add', time: '12:00', days: 1, entity: 'The Mill', note: 'A buyer comes for the flour.' }], 'all');
  const dm = (await readEvents(SLUG)).find(e => e.source === 'dm');
  const today = Math.floor((await clock()) / DAY) * DAY;
  assert.deepStrictEqual(dm?.triggers, [{ world_time_reached: today + DAY + 12 * H }], 'noon tomorrow');
  await applyEffects(SLUG, [{ type: 'event_add', time: 'noonish', days: 0, entity: 'The Mill', note: 'x' }, { type: 'event_add', time: '12:00', days: 0, entity: 'Nowhere', note: 'x' }], 'all');
  const dmEvents = (await readEvents(SLUG)).filter(e => e.source === 'dm');
  assert.strictEqual(dmEvents.length, 2, 'a bad time is dropped; an unknown place is not');
  assert.deepStrictEqual(dmEvents[1]?.effects.map(f => (f as { entity?: unknown }).entity), [{ kind: 'location', slug: 'the-mill' }], 'it lands where the group is — where it was arranged');
  await applyEffects(SLUG, [{ type: 'event_add', time: '12:00', days: 1, entity: 'The Mill', note: 'The buyer, again.' }], 'all');
  assert.strictEqual((await readEvents(SLUG)).filter(e => e.source === 'dm').length, 2, 'the same appointment told again is the one kept');
  // An evening hour written as morning ("06:30" said at 17:00) is the evening's; one still ahead stays as told.
  const day0 = Math.floor((await clock()) / DAY) * DAY;
  await writeManifest(SLUG, { ...(await readManifest(SLUG))!, worldTimeSecs: day0 + 17 * H });
  await applyEffects(SLUG, [{ type: 'event_add', time: '06:30', days: 0, entity: 'The Mill', note: 'Meet at half six.' }, { type: 'event_add', time: '01:00', days: 0, entity: 'The Mill', note: 'Meet at one.' }], 'all');
  const told = (await readEvents(SLUG)).filter(e => e.source === 'dm').slice(-2).map(e => (e.triggers[0] as { world_time_reached: number }).world_time_reached);
  assert.deepStrictEqual(told, [day0 + 18.5 * H, day0 + DAY + H], 'half six said in the evening is 18:30; one in the morning stays tomorrow 01:00');
}

main()
  .then(() => { console.info('world events engine integration selfcheck passed'); })
  .catch(err => { console.info(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
