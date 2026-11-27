// Runnable check for a point of interest's content — `npx tsx src/poiContent.selfcheck.ts` from packages/api.
// Asserts: the reward roll (a clue only with somewhere to point, coin scaled by level); clue targets stay in the town or
// near on the world map, hidden only; the part names the tag and reads "already found" once paid; payouts are matched
// by kind; and a build on a throwaway campaign sends the chat to the call, writes the part once, and a payout marks it.
import assert from 'node:assert';
import type { WorldMapState } from 'shared';
import { appendChatLog, deleteCampaign, emptyManifest, readEntity, readEntityMeta, writeEntityPart, writeManifest, writeWorldMap } from '@/storage.ts';
import { buildPoiContent, clueTargets, markPoiRewards, paysOut, readPoiHook, renderPoi, rollReward } from './poiContent.ts';

// Rewards.
assert.deepStrictEqual(rollReward(0.1, 3, [{ slug: 'a', name: 'A' }], () => 10), { kind: 'rumor', target: 'a', name: 'A' });
assert.deepStrictEqual(rollReward(0.1, 3, [], () => 10), { kind: 'item', name: '' }, 'nowhere to point: an item');
assert.deepStrictEqual(rollReward(0.5, 3, [], () => 10), { kind: 'item', name: '' });
assert.deepStrictEqual(rollReward(0.9, 3, [], () => 10), { kind: 'coin', sp: 30 }, '3d6 sp a level');
assert.deepStrictEqual(rollReward(0.9, 0, [], () => 10), { kind: 'coin', sp: 10 }, 'level floor of 1');

// Clue targets.
const loc = (o: object) => ({ known: false, revealed: false, aliases: [], kind: 'site', ...o });
const map = { locations: {
  vale: loc({ name: 'Vale', hex: { q: 0, r: 0 }, kind: 'region' }),
  town: loc({ name: 'Town', hex: { q: 0, r: 0 }, kind: 'settlement', revealed: true }),
  pump: loc({ name: 'Pump', hex: { q: 0, r: 0 }, parent: 'town', poi: 'well', revealed: true }),
  cellar: loc({ name: 'Cellar', hex: { q: 0, r: 0 }, parent: 'town' }),
  inn: loc({ name: 'Inn', hex: { q: 0, r: 0 }, parent: 'town', revealed: true }),
  cairn: loc({ name: 'Cairn', hex: { q: 3, r: 0 }, poi: 'shrine', revealed: true }),
  cave: loc({ name: 'Cave', hex: { q: 5, r: 0 } }),
  far: loc({ name: 'Far', hex: { q: 20, r: 0 } }),
} } as unknown as WorldMapState;
assert.deepStrictEqual(clueTargets(map, 'pump'), [{ slug: 'cellar', name: 'Cellar' }], 'a town clue: its hidden places only');
assert.deepStrictEqual(clueTargets(map, 'cairn'), [{ slug: 'cave', name: 'Cave' }], 'a world clue: hidden and near');

// The part, and payouts.
const coin = renderPoi('Pump', 'Hook.', 'Finds.', 'under a loose stone', { kind: 'coin', sp: 12 });
assert.ok(coin.includes('[[CURRENCY_ADD:<who finds it>:12:silver]]') && coin.includes('12 silver pieces — under a loose stone'));
assert.ok(renderPoi('P', 'h', 'f', 'a note', { kind: 'rumor', target: 'cave', name: 'Cave' }).includes('[[RUMOR:Cave]]'));
assert.ok(renderPoi('P', 'h', 'f', 'old', { kind: 'item', name: 'Tin Whistle', given: true }).includes('already found (Tin Whistle — old)'));
assert.deepStrictEqual(readPoiHook('x {"hook":"H","finds":"F","reward":"R","item":""} y'), { hook: 'H', finds: 'F', reward: 'R', item: '' });
assert.strictEqual(readPoiHook('{"hook":"","finds":"F"}'), null, 'no hook, no content');
const gain = { type: 'currency_add', player: 'A', denom: 'silver', amount: 3 } as const;
const item = { type: 'inventory_add', player: 'A', items: [{ name: 'Tin whistle' }] } as never;
assert.ok(paysOut({ kind: 'coin', sp: 3 }, [gain]));
assert.ok(paysOut({ kind: 'item', name: 'Tin Whistle' }, [item]) && !paysOut({ kind: 'item', name: 'Lantern' }, [item]));
assert.ok(paysOut({ kind: 'rumor', target: 'cave', name: 'Cave' }, [{ type: 'rumor', locationName: 'the cave' } as never]) === false, 'by exact name');
assert.ok(paysOut({ kind: 'rumor', target: 'cave', name: 'Cave' }, [{ type: 'rumor', locationName: 'Cave' }]));

// A build against a throwaway campaign: the chat reaches the call, the part is written once, a payout marks it.
const SLUG = '__selfcheck-poi-content__';
try {
  await deleteCampaign(SLUG);
  await writeWorldMap(SLUG, { ...map, seed: 's', roads: [], groupHexes: { blue: { q: 0, r: 0 } } } as unknown as WorldMapState);
  await writeEntityPart(SLUG, 'location', 'pump', 'profile', '# Pump\n\nAn iron pump.\n');
  await appendChatLog(SLUG, { text: 'My girl drank from the pump and took sick.', senderName: 'Tomas', timestamp: 1 });
  let calls = 0, sent = '';
  const ask = async (system: string, user: string) => { calls++; sent = `${system}\n${user}`; return JSON.stringify({ hook: 'It smells wrong.', finds: 'Green slime on the spout.', reward: 'wedged in the trough', item: '' }); };
  await buildPoiContent(SLUG, 'pump', 'all', ask, () => 0.9);
  await buildPoiContent(SLUG, 'pump', 'all', ask, () => 0.9);
  assert.strictEqual(calls, 1, 'written once');
  assert.ok(sent.includes('Tomas: My girl drank from the pump and took sick.') && sent.includes('The place: Pump, in Town (well).'), 'place and chat reach the call');
  const part = await readEntity(SLUG, 'location', 'pump', ['poi']);
  assert.ok(part?.includes('**Draws the eye:** It smells wrong.') && part.includes('Give it once'), 'part written');
  const reward = (await readEntityMeta(SLUG, 'location', 'pump')).poiReward;
  assert.ok(reward?.kind === 'coin' && reward.sp >= 3 && !reward.given, 'coin rolled');

  // Standing at the pump, the narrator pays the coin: found, and the part says so; a second payout changes nothing.
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'pump' });
  await markPoiRewards(SLUG, [{ type: 'inventory_add', player: 'A', items: [] }], 'all');
  assert.ok(!(await readEntityMeta(SLUG, 'location', 'pump')).poiReward?.given, 'the wrong kind pays nothing');
  await markPoiRewards(SLUG, [gain], 'all');
  assert.ok((await readEntityMeta(SLUG, 'location', 'pump')).poiReward?.given, 'marked given');
  const after = await readEntity(SLUG, 'location', 'pump', ['poi']);
  assert.ok(after?.includes('**Their find:** already found (') && !after.includes('Give it once'), 'the part says found');
} finally {
  await deleteCampaign(SLUG).catch(() => {});
}
console.log('poiContent selfcheck ok');
