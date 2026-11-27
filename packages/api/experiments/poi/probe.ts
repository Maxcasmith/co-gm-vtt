// Points of interest (src/pointOfInterest.ts): does the call tell a thing standing in the street (open) from a building, and pick the
// marker's icon? The game's own rules, schema and reply reader; only the transport is local. Each run asks twice: every
// case in one batch (as world gen sends a settlement's places) and each case alone (as SCENE_BUILD sends one).
//
// Cases are held out from the rules' wording and from any campaign: near misses (a building named for an open thing,
// a mixed place) must stay buildings.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/poi/probe.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low), ONLY (a substring of the names to run). Local servers only.
// 2026-11-27 (gpt-oss-20b, localhost:8008, RUNS=5): 137/150, the mixed yard called open alone 4/5. "Any building on it
// or round it is building; open is only a single thing on its own": 144/150, the yard 10/10. The cistern "in the middle of
// the yard" now leans building (6/10 wrong) — the safe side: a building is what every place was before.
// 2026-11-27 rumors (rumoredInTown, RUNS=5): 33/35, here-or-elsewhere 35/35; the saint "in a niche" a building 2/5.
import type { PoiMark } from 'shared';
import { POI_RULES, POI_SCHEMA, RUMOR_POI_SCHEMA, poiInput, readPoiMarks, readRumorPoi, rumorPoiRules, type PlaceBrief } from '@/pointOfInterest.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

/** `want`: null for a building, else the marks that count as right. */
type Case = PlaceBrief & { want: PoiMark[] | null };
const CASES: Case[] = [
  // Open.
  { name: "Drover's Trough", kind: 'water trough', description: 'A long stone trough at the crossroads where carters water their horses.', want: ['well'] },
  { name: 'The Cistern Head', description: 'A capped stone cistern in the middle of the yard; a chain and bucket hang from an iron arm.', want: ['well'] },
  { name: 'the old pump', description: 'Rusty handle, puddles round its base, at the corner of the lane.', want: ['well'] },
  { name: 'Raider Gong', kind: 'alarm', description: 'A great bronze gong on a timber frame at the corner, struck when riders are sighted.', want: ['bell'] },
  { name: 'The First Reeve', kind: 'effigy', description: "A weathered stone effigy of the town's first reeve on a plinth where three lanes meet.", want: ['shrine'] },
  { name: "Pilgrims' Cairn", description: 'A heap of stones topped with ribbons by the road in; travellers add a pebble for luck.', want: ['shrine', 'other'] },
  { name: 'The Stocks', kind: 'punishment post', description: 'Wooden stocks and a whipping post in the middle of the square.', want: ['other'] },
  { name: 'Moot Oak', description: 'An ancient oak on the green; the elders meet beneath it on market days.', want: ['other', 'shrine'] },
  // Buildings, some named for an open thing.
  { name: 'Wellspring House', kind: 'inn', description: 'A three-storey inn with a low taproom and rooms above the stable yard.', want: null },
  { name: "Bellmaker's Forge", kind: 'foundry', description: 'A smoky foundry where bells and pots are cast; the moulds fill the back shed.', want: null },
  { name: 'The Shrine of Seven Lamps', kind: 'temple', description: 'A domed chapel with worn pews and seven oil lamps over the altar.', want: null },
  { name: 'Pump House', description: "A brick house holding the town's waterworks; the engineer lives upstairs.", want: null },
  { name: 'Granary Yard', kind: 'storehouse and trading yard', description: 'Grain stores round an open yard, with the factor\'s counting room by the gate.', want: null },
  { name: 'Ottery Cottage', kind: 'cottage', description: 'A thatched cottage with a herb patch by the door.', want: null },
  { name: 'The Lookout', description: 'A stone tower with a stair inside; guards keep watch from the top room.', want: null },
];

// RUMOR heard in town (rumoredInTown): is it in this town, and its form. `want` undefined = elsewhere.
const TOWN = 'Hollin Bridge';
type RumorCase = PlaceBrief & { want?: PoiMark[] | null };
const RUMORS: RumorCase[] = [
  { name: 'Lantern Saint', description: "a stone saint in a niche where the tanners' lane meets the east road", want: ['shrine'] },
  { name: 'Crooked Pump', description: 'at the bottom of the hill, by the fish stalls', want: ['well'] },
  { name: "Hennet's Lodging", description: "two doors past the chandler's", want: null },
  { name: 'Market Cross', want: ['shrine', 'other'] },
  { name: 'Greyfold Abbey', description: 'three days north over the moors' },
  { name: 'Saltmere', description: 'the next town down the coast' },
  { name: 'The Drowned Tower' },
];

async function complete(system: string, user: string, name: string, schema: object): Promise<string | { error: string }> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
    }),
  });
  if (!r.ok) return { error: `error ${r.status}` };
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
}

async function ask(places: PlaceBrief[]): Promise<Array<PoiMark | null> | { error: string }> {
  const raw = await complete(POI_RULES, poiInput(places), 'poi_form', POI_SCHEMA);
  return typeof raw === 'string' ? readPoiMarks(places, raw) : raw;
}

const cases = CASES.filter(c => !process.env.ONLY || c.name.includes(process.env.ONLY));
const right = (c: Case, got: PoiMark | null) => (c.want === null ? got === null : got !== null && c.want.includes(got));
const show = (m: PoiMark | null | undefined) => m ?? 'building';
console.log(`poi — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
const got = new Map(cases.map(c => [c.name, { batch: [] as string[], alone: [] as string[], pass: 0 }]));
for (let n = 0; n < RUNS; n++) {
  const batch = await ask(cases);
  for (const [i, c] of cases.entries()) {
    const g = got.get(c.name)!;
    if (Array.isArray(batch)) { const b = batch[i] ?? null; g.batch.push(show(b)); if (right(c, b)) g.pass++; } else g.batch.push(batch.error);
    const one = await ask([c]);
    if (Array.isArray(one)) { const a = one[0] ?? null; g.alone.push(show(a)); if (right(c, a)) g.pass++; } else g.alone.push(one.error);
  }
}
let pass = 0;
const tally = (xs: string[]) => [...new Set(xs)].map(x => `${xs.filter(y => y === x).length}× ${x}`).join(' | ');
for (const c of cases) {
  const g = got.get(c.name)!;
  pass += g.pass;
  console.log(`${g.pass === RUNS * 2 ? 'PASS' : 'FAIL'} ${g.pass}/${RUNS * 2} want ${c.want?.join(' or ') ?? 'building'} — ${c.name}\n       batch ${tally(g.batch)} · alone ${tally(g.alone)}`);
}
console.log(`\nforms ${pass}/${cases.length * RUNS * 2}\n`);

let rpass = 0;
const rumors = RUMORS.filter(c => !process.env.ONLY || c.name.includes(process.env.ONLY));
for (const c of rumors) {
  const seen: string[] = [];
  let good = 0;
  for (let n = 0; n < RUNS; n++) {
    const raw = await complete(rumorPoiRules(TOWN), poiInput([c]), 'rumor_poi', RUMOR_POI_SCHEMA);
    if (typeof raw !== 'string') { seen.push(raw.error); continue; }
    const got = readRumorPoi(raw);
    seen.push(got ? `here ${show(got.mark)}` : 'elsewhere');
    if (c.want === undefined ? got === null : got !== null && (c.want === null ? got.mark === null : got.mark !== null && c.want.includes(got.mark))) good++;
  }
  rpass += good;
  const want = c.want === undefined ? 'elsewhere' : `here ${c.want?.join(' or ') ?? 'building'}`;
  console.log(`${good === RUNS ? 'PASS' : 'FAIL'} ${good}/${RUNS} want ${want} — rumor ${c.name}${c.description ? ` (${c.description})` : ''}\n       got ${tally(seen)}`);
}
console.log(`\nrumors ${rpass}/${rumors.length * RUNS}`);
