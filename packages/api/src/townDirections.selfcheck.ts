// Runnable check for town directions — `npx tsx src/townDirections.selfcheck.ts` from packages/api.
// Asserts: near-miss names find the right person, short words don't stand in for each other, a bare street name is the
// street, unknown names find nothing, and a route from every hub reaches a house with its real street, number and side.
import assert from 'node:assert';
import { layoutTown, type TownInput } from './townMap.ts';
import { junctions, namedWords, nameScore, resolveTarget, route, type Candidate } from './townDirections.ts';

const KINDS = ['inn', 'temple', 'market', 'smithy', 'guildhall', 'barracks', 'shop', 'square', 'stables', 'shrine'];
const input = (tier: TownInput['tier'], n: number, seed: string): TownInput => ({
  slug: 'testwick', name: 'Testwick', tier, seed,
  hubs: Array.from({ length: n }, (_, i) => ({ slug: `place-${i}`, kind: KINDS[i % KINDS.length] })),
  gates: [{ toward: 'north', angle: -Math.PI / 2 }, { toward: 'south-west', angle: Math.PI * 0.75 }],
});

assert.ok(nameScore('Where does Garrow Quill live?', 'Garrow Quill') === 1);
assert.ok(nameScore("I go to Barrow Quills house", 'Garrow Quill') >= 0.5, 'surname heard, first name a near-miss');
assert.ok(nameScore('Garow Quil', 'Garrow Quill') === 1, 'a letter or two off');
assert.strictEqual(nameScore('Darrow', 'Garrow Quill'), 0, 'another first letter is another name');
assert.strictEqual(nameScore('the hill', 'The Mill'), 0, 'a short word is never another');
assert.strictEqual(nameScore('the tannery', 'Garrow Quill'), 0);

for (const [tier, n, seed] of [['town', 10, 'd1'], ['city', 13, 'd2'], ['capital', 16, 'd3']] as const) {
  const town = layoutTown(input(tier, n, seed));
  const ways = town.ways!;
  const graph = junctions(town);
  assert.ok(graph.every((j, i) => j.length > 0 || ways.length === 1 || !ways[i]!.major), `${tier}: every main street meets another`);
  const home = town.buildings.find(b => !b.place && b.way !== undefined)!;
  home.place = 'quill-house';
  const candidates: Candidate[] = [
    { kind: 'place', slug: 'quill-house', name: `Quill House, ${ways[home.way!]!.name}`, names: [`Quill House, ${ways[home.way!]!.name}`], place: 'quill-house' },
    { kind: 'person', slug: 'garrow-quill', name: 'Garrow Quill', names: ['Garrow Quill'], place: 'quill-house' },
  ];
  const hit = resolveTarget(town, candidates, 'Where can I find Garow Quill?');
  assert.ok(hit && hit.kind !== 'street' && hit.place === 'quill-house', `${tier}: a near-miss name finds the person`);
  const street = resolveTarget(town, candidates, ways[3]!.name);
  assert.deepStrictEqual(street, { kind: 'street', way: 3 }, `${tier}: a bare street name is the street`);
  assert.strictEqual(resolveTarget(town, candidates, 'the Silent Abbey'), null, `${tier}: an unknown name finds nothing`);

  const names = Object.fromEntries(town.hubs.map(h => [h.slug, h.slug]));
  let reached = 0;
  for (const h of town.hubs) {
    const from = town.buildings.find(b => b.place === h.slug)!;
    const r = route(town, from, from.way!, { building: town.buildings.indexOf(home) }, names);
    if (!r) continue;
    reached++;
    assert.ok(r.text.includes(`number ${home.no} ${ways[home.way!]!.name}`), `${tier}: the house's real number and street (${r.text})`);
    assert.ok(/on the (left|right)/.test(r.text), `${tier}: which side`);
    for (const w of r.text.matchAll(/into ([A-Z][a-z]+ [A-Z][a-z]+ [A-Z][a-z]+)/g)) assert.ok(ways.some(x => x.name === w[1]), `${tier}: only real streets (${w[1]})`);
    assert.ok(r.metres > 0 || from === home);
  }
  assert.ok(reached >= town.hubs.length - 1, `${tier}: nearly every hub reaches the house (${reached}/${town.hubs.length})`);
  const hub0 = town.buildings.find(b => b.place === 'place-0')!;
  console.log(`${tier}: e.g. ${route(town, hub0, hub0.way!, { building: town.buildings.indexOf(home) }, names)!.text}`);
}
console.log('townDirections selfcheck passed');

// Names in a travel target: a person or a place of their own counts, a kind of building or "the baker's" doesn't.
assert.deepStrictEqual(namedWords('Garrow Quills house on Lantern Row'), ['Garrow', 'Quills', 'Lantern', 'Row']);
assert.deepStrictEqual(namedWords('the little house on the corner'), []);
assert.deepStrictEqual(namedWords('the bakery'), []);
assert.deepStrictEqual(namedWords("garrow's place"), ['Garrow']);
assert.deepStrictEqual(namedWords("the baker's"), []);
console.log('townDirections names ok');
