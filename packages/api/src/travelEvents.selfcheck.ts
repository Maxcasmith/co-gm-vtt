// Runnable check for travel events — `tsx src/travelEvents.selfcheck.ts` from packages/api. Fixed
// random numbers throughout: the strike chance and cooldown, anchor choice (existing wilderness
// site, never one inside a settlement, else a new hidden site), and all three noticing outcomes.
import assert from 'node:assert';
import type { Hex, Terrain, WorldMapState } from 'shared';
import { hexDistance } from 'shared';
import { dis, rollInitiative } from './combat/dice.ts';
import { EVENT_COOLDOWN_HOURS, eventChance, eventStrikes, inSettlement, noticeTrouble, startEvent, wildSitesNear } from './travelEvents.ts';

const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };
const land = (): Terrain => 'plains';

// Chance grows with the hours spent crossing; roads halve it; about one event per 8 hours overall.
assert.ok(Math.abs(eventChance(1, 'plains') - 0.125) < 1e-9);
assert.ok(Math.abs(eventChance(1, 'road') - 0.0625) < 1e-9);
assert.ok(eventChance(8, 'mountain') > eventChance(4, 'forest'));
assert.strictEqual(eventStrikes(undefined, 2, 'plains', () => 0.1), true, 'low roll strikes');
assert.strictEqual(eventStrikes(undefined, 2, 'plains', () => 0.9), false, 'high roll misses');
assert.strictEqual(eventStrikes(EVENT_COOLDOWN_HOURS - 1, 8, 'mountain', () => 0), false, 'cooldown holds');
assert.strictEqual(eventStrikes(EVENT_COOLDOWN_HOURS, 2, 'plains', () => 0), true, 'cooldown over');
assert.strictEqual(eventStrikes(0, 1, 'road', () => 0.99, true), true, 'forced');

const base = (): WorldMapState => ({
  seed: 's', roads: [], groupHexes: { blue: { q: 0, r: 0 } },
  locations: {
    'vesper-hollow': { name: 'Vesper Hollow', hex: { q: 1, r: 0 }, kind: 'settlement', known: true, revealed: true, aliases: [] },
    'sooted-swan': { name: 'Sooted Swan', hex: { q: 1, r: 0 }, kind: 'site', parent: 'vesper-hollow', known: false, revealed: false, aliases: [] },
    'old-well': { name: 'Old Well', hex: { q: 1, r: 1 }, kind: 'site', known: false, revealed: false, aliases: [] },
    'far-cave': { name: 'Far Cave', hex: { q: 9, r: 0 }, kind: 'site', type: 'cave', known: false, revealed: false, aliases: [] },
  },
});

// "Nearby" skips anything inside a settlement — the city tavern one hex away is not the open road.
{
  const map = base();
  assert.ok(inSettlement(map, 'sooted-swan') && !inSettlement(map, 'old-well'));
  assert.deepStrictEqual(wildSitesNear(map, { q: 0, r: 0 }), ['old-well']);
}

const ctx = (over: Partial<Parameters<typeof startEvent>[2]> = {}) =>
  ({ hex: { q: 0, r: 0 } as Hex, terrain: 'plains' as const, snowy: false, nowSecs: 100, terrainAt: land, nemeses: [], rand: seq(0.1), ...over });

// A hostile event anchors to the nearby wilderness site, starts the cooldown, and uses the anchor up.
{
  const map = base();
  const { event, created } = startEvent(map, 'blue', ctx());
  assert.strictEqual(event.kind, 'hostile');
  assert.strictEqual(event.anchor, 'old-well');
  assert.strictEqual(created, null);
  assert.strictEqual(map.events?.blue, event);
  assert.strictEqual(map.hoursSinceEvent?.blue, 0);
  assert.ok(event.signs.some(s => s.skill === 'Perception') && event.signs.some(s => s.skill === 'Survival'), 'a sign per skill');
  assert.ok(event.stealthDc >= 11 && event.stealthDc <= 16);

  // Nothing wild left nearby → a new hidden site 1–3 hexes off, off every existing place.
  const second = startEvent(map, 'blue', ctx({ rand: seq(0.9) }));
  assert.strictEqual(second.event.kind, 'peaceful');
  assert.ok(second.created && second.event.anchorCreated);
  const site = map.locations[second.created]!;
  assert.ok(!site.revealed && site.kind === 'site');
  assert.ok(hexDistance(site.hex, { q: 0, r: 0 }) >= 1 && hexDistance(site.hex, { q: 0, r: 0 }) <= 3);
  assert.ok(!Object.entries(map.locations).some(([s, l]) => s !== second.created && l.hex.q === site.hex.q && l.hex.r === site.hex.r));
  assert.deepStrictEqual(second.event.signs, [], 'peaceful events have nothing to notice');
}

// The Nemesis can be behind a hostile event (rand 0.1 < the Nemesis share).
{
  const map = base();
  const { event } = startEvent(map, 'blue', ctx({ nemeses: [{ id: 'n1', name: 'The Ash Knight' }] }));
  assert.strictEqual(event.anchor, 'nemesis:n1');
}

// Noticing: passive → rolled → ambush.
{
  const signs = [{ sense: 'sight' as const, skill: 'Perception' as const }, { sense: 'tracks' as const, skill: 'Survival' as const }];
  const party = [{ name: 'Jo', perception: 5, survival: 1 }, { name: 'Ivalice', perception: 1, survival: 4 }];
  const passive = noticeTrouble(party, 15, signs, () => { throw new Error('no roll when passive spots it'); });
  assert.strictEqual(passive.outcome, 'passive');
  assert.deepStrictEqual(passive.signs.map(s => s.spottedBy), ['Jo', 'Ivalice']);

  const rolls: string[] = [];
  const rolled = noticeTrouble(party, 16, signs, (name, skill) => { rolls.push(`${name}:${skill}`); return skill === 'Survival' ? 17 : 3; });
  assert.deepStrictEqual(rolls, ['Jo:Perception', 'Ivalice:Survival'], 'best at each skill rolls');
  assert.strictEqual(rolled.outcome, 'rolled');
  assert.deepStrictEqual(rolled.signs.map(s => s.spottedBy), [undefined, 'Ivalice']);

  assert.strictEqual(noticeTrouble(party, 16, signs, () => 2).outcome, 'ambush');
  assert.strictEqual(noticeTrouble([], 5, signs, () => 20).outcome, 'ambush');
}

// An ambush leaves the players Surprised: Initiative with Disadvantage (2024), and only then.
assert.strictEqual(rollInitiative({}, [], [dis('Surprised')]).mode, 'disadvantage');
assert.strictEqual(rollInitiative({}, []).mode, 'normal');

console.log('travelEvents selfcheck ok');
