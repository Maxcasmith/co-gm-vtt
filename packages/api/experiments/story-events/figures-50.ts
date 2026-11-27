// Consistency run for event figures (src/storyEvents/write.ts "outside"): 50 timed scenes in the open, each with a cast
// where some stand outside and some don't (indoors, elsewhere, watching from a window). Every case should write an event
// whose start adds exactly the people outside and whose end removes them. The game's own prompt and reader; only the
// transport is local. Fixtures are invented here, neutral, and held out from the prompt's wording.
//
//   JEV_URL=http://localhost:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/story-events/figures-50.ts
//   Env: RUNS (3), TEMPERATURE (0.4), REASONING (low), CONCURRENCY (4), ONLY (substring of a place), DEBUG (print the
//   reply of each run that made no event). Local servers only — never a paid model.
// 2026-11-27 (gpt-oss-20b, localhost:8008, RUNS=3): 105/150 right, no event on 40 — but the model had written the event
// nearly every time; the reader dropped it. A place matched without its leading "The": 112/150 (no event 30, 29 of them
// an empty "missed"). An empty end note kept as "Over now…": 140/150, an event on 148/150, 45/50 cases right every run,
// nothing ever added without being removed. Left: 8 runs with the wrong people — a held person (pillory) not counted,
// a few putting nobody out, once someone indoors put out too.
import { buildEventsPrompt, readEventsAnswer } from '@/storyEvents/write.ts';
import { toSlug } from '@/combat/dice.ts';

const URL_ = process.env.JEV_URL ?? 'http://localhost:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 3);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 4);

/** [place, cast, who is outside, the plan's truth]. */
type Case = [string, string[], string[], string];
const CASES: Case[] = [
  ['The Salt Market', ['Hob Varn', 'Edda Lusk'], ['Hob Varn'], 'Every morning from 07:00 to 09:00 Hob Varn sells watered salt from a cart in the open Salt Market. Edda Lusk, who buys it, never leaves her shop across the river.'],
  ['The Ferry Landing', ['Corrie Dane', 'Mott Fell'], ['Corrie Dane', 'Mott Fell'], 'Tonight between 22:00 and 23:30 Corrie Dane and Mott Fell meet on the open ferry landing to swap a stolen ledger for coin.'],
  ['The Tanners\' Row', ['Pell Agar', 'Wynn Agar'], ['Pell Agar'], 'Each afternoon from 15:00 to 17:00 Pell Agar scrapes hides on the street outside the tannery and listens for gossip. His brother Wynn keeps the accounts in the back room.'],
  ['The Horse Fair Field', ['Rudd Hollin'], ['Rudd Hollin'], 'Tomorrow from 10:00 to 14:00 Rudd Hollin shows a lamed horse painted to hide its scars at the open Horse Fair Field.'],
  ['The Chapel Steps', ['Sister Aune', 'Brother Kel', 'Tamsin Rook'], ['Tamsin Rook'], 'Every evening from 18:00 to 19:00 Tamsin Rook begs on the chapel steps and passes notes to whoever drops a copper. Sister Aune and Brother Kel stay inside at prayer.'],
  ['The Lamplighters\' Yard', ['Gil Moro', 'Fenna Moro'], ['Gil Moro', 'Fenna Moro'], 'Each night from 20:00 to 21:00 Gil and Fenna Moro fill lamps in the open Lamplighters\' Yard and argue about the debt that will cost them the yard.'],
  ['The Old Bridge', ['Ansel Tarr'], ['Ansel Tarr'], 'At dawn tomorrow, 05:30 to 06:30, Ansel Tarr waits on the Old Bridge to collect a toll he has no right to.'],
  ['The Weighbridge', ['Clerk Harrow', 'Jessop Vane'], ['Jessop Vane'], 'Today from 11:00 to 13:00 Jessop Vane stands at the open weighbridge slipping lead weights onto the scale. Clerk Harrow signs the tallies indoors without looking.'],
  ['The Cattle Pens', ['Dobb Asher', 'Lark Asher', 'Marshal Quinn'], ['Dobb Asher', 'Lark Asher'], 'Every morning from 06:00 to 08:00 Dobb and Lark Asher drive stolen cattle into the open pens behind the market. Marshal Quinn sleeps in the watch house until nine.'],
  ['The Rope Walk', ['Senna Ruel'], ['Senna Ruel'], 'This evening between 17:00 and 19:00 Senna Ruel walks the long open rope walk, cutting a strand in every third rope bound for the harbour.'],
  ['The Fountain Square', ['Orla Brisk', 'Ned Brisk'], ['Orla Brisk'], 'Each noon from 12:00 to 13:00 Orla Brisk reads fortunes beside the fountain and steers marks to her brother Ned\'s dice table inside the tavern.'],
  ['The Quarry Gate', ['Foreman Ditt', 'Ely Shaw'], ['Ely Shaw', 'Foreman Ditt'], 'Tomorrow at shift change, 14:00 to 15:00, Ely Shaw and Foreman Ditt stand at the open quarry gate counting out the men they will cheat of a day\'s pay.'],
  ['The Dyers\' Wharf', ['Mabry Coyle'], ['Mabry Coyle'], 'Every night from 23:00 to 01:00 Mabry Coyle tips vats of spent dye off the open Dyers\' Wharf into the river.'],
  ['The Guildhall', ['Master Fenwick', 'Rosa Kell'], ['Rosa Kell'], 'Today from 09:00 to 10:00 Rosa Kell pickets in front of the Guildhall with a painted sign. Master Fenwick watches from his office inside and sends no one out.'],
  ['The Sheep Dip', ['Tobias Wren', 'Hal Wren'], ['Tobias Wren', 'Hal Wren'], 'Each morning from 07:00 to 09:00 the Wren brothers dip sheep in the open trough by the bridge and quarrel over their father\'s flock.'],
  ['The Grain Barge Mooring', ['Captain Sallow'], ['Captain Sallow'], 'Tonight from 21:00 to 22:00 Captain Sallow stands on the open mooring selling sacks of grain he was paid to carry upriver.'],
  ['The Pillory', ['Beadle Stokes', 'Ivo Penn'], ['Beadle Stokes', 'Ivo Penn'], 'Every day from 12:00 to 14:00 Beadle Stokes keeps Ivo Penn in the pillory in the open square and takes bribes from anyone who wants him freed early.'],
  ['The Herb Garden', ['Widow Marl', 'Kit Marl'], ['Widow Marl'], 'Each dawn from 05:00 to 06:00 Widow Marl gathers nightshade in the open herb garden. Her son Kit sleeps upstairs and knows nothing of it.'],
  ['The Gallows Hill', ['Hangman Crake'], ['Hangman Crake'], 'Tomorrow from 16:00 to 18:00 Hangman Crake waits on the open Gallows Hill for the buyer of a dead man\'s ring.'],
  ['The Boatyard', ['Tilda Marsh', 'Owen Marsh', 'Inspector Vey'], ['Tilda Marsh', 'Owen Marsh'], 'This afternoon from 13:00 to 16:00 Tilda and Owen Marsh caulk a boat in the open boatyard, hiding smuggled wine in its hull. Inspector Vey is at the harbour office all day.'],
  ['The Archery Butts', ['Sergeant Hale', 'Wil Tamsey'], ['Sergeant Hale', 'Wil Tamsey'], 'Each morning from 08:00 to 10:00 Sergeant Hale drills Wil Tamsey at the open archery butts and pays him in stolen arrows.'],
  ['The Alehouse', ['Bess Croft', 'Rafe Croft'], ['Rafe Croft'], 'Every night from 22:00 to 23:00 Rafe Croft waits in the open yard of the alehouse to collect protection money. Bess Croft pours ale inside and pretends not to know.'],
  ['The Mill Race', ['Miller Haig'], ['Miller Haig'], 'Each evening from 19:00 to 20:00 Miller Haig stands at the open mill race opening the sluice to flood his neighbour\'s field.'],
  ['The Crossroads Shrine', ['Pilgrim Asa', 'Dorran Fisk'], ['Pilgrim Asa', 'Dorran Fisk'], 'Tomorrow from 06:00 to 07:00 Pilgrim Asa and Dorran Fisk meet at the open crossroads shrine to divide the offerings they stole.'],
  ['The Fish Stalls', ['Nell Gurney', 'Jory Gurney'], ['Nell Gurney'], 'Every morning from 06:00 to 09:00 Nell Gurney sells three-day-old fish from the open stalls. Her husband Jory salts the rest in the cellar.'],
  ['The Stable Yard', ['Groom Pike', 'Lady Avern'], ['Groom Pike'], 'Today from 15:00 to 16:00 Groom Pike saddles a borrowed horse in the open stable yard for a rider he was paid to help escape. Lady Avern stays in her rooms.'],
  ['The Brickworks', ['Moll Tanner', 'Abel Tanner'], ['Moll Tanner', 'Abel Tanner'], 'Each afternoon from 14:00 to 17:00 Moll and Abel Tanner stack underfired bricks in the open brickworks yard for the new town wall.'],
  ['The Toll Gate', ['Toll-keeper Brann'], ['Toll-keeper Brann'], 'Every day from 10:00 to 12:00 Toll-keeper Brann stands at the open toll gate charging double to anyone not from the town.'],
  ['The Bowling Green', ['Alderman Pryce', 'Hubert Lisle'], ['Alderman Pryce', 'Hubert Lisle'], 'This evening from 18:00 to 20:00 Alderman Pryce and Hubert Lisle play bowls on the open green and agree the price of a council vote.'],
  ['The Smithy', ['Smith Orrick', 'Daisy Orrick'], ['Daisy Orrick'], 'Every morning from 07:00 to 08:00 Daisy Orrick sells stolen horseshoes from a blanket in the street outside the smithy. Smith Orrick works at the forge inside.'],
  ['The Pond', ['Ellis Hart'], ['Ellis Hart'], 'Each night from 00:00 to 02:00 Ellis Hart fishes the lord\'s private pond from the open bank with a net.'],
  ['The Market Cross', ['Crier Udo', 'Selma Brack'], ['Crier Udo'], 'Every day from 11:00 to 11:30 Crier Udo reads false notices aloud at the open market cross. Selma Brack, who writes them, stays at her desk upstairs.'],
  ['The Lumber Yard', ['Jonas Peel', 'Ruth Peel', 'Agent Cray'], ['Jonas Peel', 'Ruth Peel'], 'Tomorrow from 08:00 to 11:00 Jonas and Ruth Peel stack green timber in the open lumber yard and sell it as seasoned. Agent Cray is away at the capital.'],
  ['The Watchtower', ['Guard Lennox', 'Guard Fray'], ['Guard Fray'], 'Every night from 22:00 to 00:00 Guard Fray leaves his post and dices in the open yard at the foot of the watchtower. Guard Lennox keeps watch alone at the top.'],
  ['The Cloth Hall', ['Factor Bligh', 'Meg Pruitt'], ['Meg Pruitt'], 'Each morning from 09:00 to 10:00 Meg Pruitt unloads bolts of cloth in the street before the Cloth Hall, short-measuring every one. Factor Bligh signs for them inside.'],
  ['The Green', ['Midwife Orla Sun', 'Cobb Dennet'], ['Cobb Dennet'], 'This afternoon from 14:00 to 15:00 Cobb Dennet sells a fever cure of chalk and water on the open village green. The midwife Orla Sun is out on a call all day.'],
  ['The Kennels', ['Huntsman Garr'], ['Huntsman Garr'], 'Every dawn from 05:30 to 06:30 Huntsman Garr walks the lord\'s hounds in the open yard by the kennels, training them to attack strangers.'],
  ['The Salt Pans', ['Ada Rill', 'Tam Rill'], ['Ada Rill', 'Tam Rill'], 'Each afternoon from 13:00 to 15:00 Ada and Tam Rill rake the open salt pans and hide stolen silver under the crust.'],
  ['The Counting House', ['Banker Sloane', 'Pip Harrow'], ['Pip Harrow'], 'Every evening from 17:00 to 18:00 Pip Harrow waits on the street outside the counting house to sell forged notes to clerks leaving work. Banker Sloane locks up inside.'],
  ['The Sawpit', ['Dirk Malloy', 'Seth Malloy'], ['Dirk Malloy', 'Seth Malloy'], 'Tomorrow from 09:00 to 12:00 Dirk and Seth Malloy saw planks in the open sawpit and plan how to rob the carpenter who hired them.'],
  ['The Dovecote', ['Keeper Linn'], ['Keeper Linn'], 'Each morning from 06:00 to 07:00 Keeper Linn stands at the open dovecote releasing pigeons with messages for the bandits in the hills.'],
  ['The Coaching Inn', ['Ostler Brigg', 'Mistress Fane'], ['Ostler Brigg'], 'Every night from 21:00 to 22:00 Ostler Brigg changes horses in the open inn yard and slips letters from the mail coach. Mistress Fane keeps the parlour inside.'],
  ['The Hop Garden', ['Wat Ember', 'Lise Ember'], ['Wat Ember', 'Lise Ember'], 'This morning from 08:00 to 11:00 Wat and Lise Ember pick hops in the open hop garden and talk about the man they buried under the poles.'],
  ['The Harbour Wall', ['Fisher Doyle'], ['Fisher Doyle'], 'Each evening from 19:00 to 20:30 Fisher Doyle sits on the open harbour wall signalling with a lantern to a ship that never docks.'],
  ['The Chandlery', ['Chandler Moss', 'Bram Moss'], ['Bram Moss'], 'Every afternoon from 15:00 to 16:00 Bram Moss stacks barrels of lamp oil on the street outside the chandlery, every third one filled with water. Chandler Moss sells from the counter inside.'],
  ['The Orchard', ['Farmer Tull', 'Hester Tull', 'Bailiff Rowe'], ['Farmer Tull', 'Hester Tull'], 'Tomorrow from 07:00 to 10:00 Farmer and Hester Tull pick the orchard bare in the open before the bailiff can seize the crop. Bailiff Rowe arrives the day after.'],
  ['The Bathhouse', ['Attendant Sabe', 'Corwin Leat'], ['Corwin Leat'], 'Each night from 22:00 to 23:00 Corwin Leat waits in the open lane behind the bathhouse to buy what the attendants steal from bathers. Attendant Sabe works inside.'],
  ['The Threshing Floor', ['Old Garrow', 'Young Garrow'], ['Old Garrow', 'Young Garrow'], 'Each morning from 06:00 to 09:00 Old Garrow and Young Garrow thresh grain on the open floor and keep back the lord\'s share.'],
  ['The Gatehouse', ['Porter Wick', 'Captain Ysolde'], ['Porter Wick'], 'Every night from 23:00 to 00:00 Porter Wick opens the postern beside the gatehouse in the open and lets in whoever pays. Captain Ysolde sleeps in the barracks.'],
  ['The Ice House', ['Iceman Cole'], ['Iceman Cole'], 'This afternoon from 14:00 to 16:00 Iceman Cole cuts blocks in the open yard of the ice house and packs a dead man\'s body among them.'],
];

async function complete(prompt: string): Promise<string> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING, messages: [{ role: 'user', content: prompt }] }),
  });
  return r.ok ? ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '' : '';
}

type Run = 'right' | 'wrong' | 'no event' | 'no removal';
const dropped: Record<string, number> = {};
async function runCase([place, castNames, outside, truth]: Case): Promise<{ runs: Run[]; seen: string[] }> {
  const slug = toSlug(place);
  const places = new Map([[slug, { slug, name: place, area: 'town' as const }]]);
  const cast = new Map(castNames.map(n => [toSlug(n), toSlug(n)]));
  const want = outside.map(toSlug).sort();
  const plan = { truth, wants: 'The party to put a stop to it.', stakes: 'It goes on.' } as Parameters<typeof buildEventsPrompt>[0];
  const runs: Run[] = [], seen: string[] = [];
  for (let n = 0; n < RUNS; n++) {
    const raw = await complete(buildEventsPrompt(plan, 'Q', [place], '04:00', null, castNames));
    const events = readEventsAnswer(raw, 'q', places, 4 * 3600, undefined, cast);
    const start = events.find(e => e.id.endsWith('-start'));
    if (!start) {
      // Why: the model wrote none, or wrote one the reader dropped (a field it needs left empty, a place it can't match).
      let listed: Array<Record<string, unknown>> = [];
      try { listed = (JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { events?: typeof listed }).events ?? []; } catch { /* unreadable */ }
      const why = !listed.length ? 'none written' : listed.some(x => !x.missed) ? 'empty missed' : listed.some(x => !x.happens) ? 'empty happens' : 'dropped';
      dropped[why] = (dropped[why] ?? 0) + 1;
      runs.push('no event'); seen.push(`no event (${why})`);
      if (process.env.DEBUG) console.log(`--- no event: ${place}\n${raw.slice(0, 1200)}\n`);
      continue;
    }
    const add = start.effects.find(fx => fx.type === 'figures:add') as { npcs: string[] } | undefined;
    const got = (add?.npcs ?? []).slice().sort();
    seen.push(got.join(',') || '—');
    const removed = events.some(e => e.id.endsWith('-end') && e.effects.some(fx => fx.type === 'figures:remove' && fx.event === start.id));
    runs.push(JSON.stringify(got) !== JSON.stringify(want) ? 'wrong' : !removed ? 'no removal' : 'right');
  }
  return { runs, seen };
}

console.log(`event figures ×${CASES.length} — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
const cases = CASES.filter(c => !process.env.ONLY || c[0].includes(process.env.ONLY));
const results: Array<{ runs: Run[]; seen: string[] }> = new Array(cases.length);
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  for (let i = next++; i < cases.length; i = next++) results[i] = await runCase(cases[i]!);
}));
const tally = (xs: string[]) => [...new Set(xs)].map(x => `${xs.filter(y => y === x).length}× ${x}`).join(' | ');
const all = results.flatMap(r => r.runs);
for (const [i, c] of cases.entries()) {
  const r = results[i]!, right = r.runs.filter(x => x === 'right').length;
  if (right < RUNS) console.log(`${right}/${RUNS} want ${c[2].map(toSlug).sort().join(',')} — ${c[0]}\n       got ${tally(r.seen)}`);
}
const count = (k: Run) => all.filter(x => x === k).length;
const withEvent = all.length - count('no event');
console.log(`\nright ${count('right')}/${all.length} · with an event ${withEvent}/${all.length} · right of those with an event ${count('right')}/${withEvent}`);
console.log(`wrong people ${count('wrong')} · no event ${count('no event')} · added but never removed ${count('no removal')}`);
console.log(`cases right every run: ${results.filter(r => r.runs.every(x => x === 'right')).length}/${cases.length}`);
console.log(`why no event: ${Object.entries(dropped).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'}`);
