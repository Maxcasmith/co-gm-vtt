// Town establishments (establishments/place.ts): does the classifier send "what's on this street?" to `explore` and
// "I step into the corner house" to travel `into` — and still send a listed place to travel by its id, a watchful look to a
// Perception roll, and talk to the DM? The game's own rules, scene text, schema and verdict mapping; only the transport
// is local.
//
// A question about what's around ("what shops are there?") is "ask" — gpt-oss-20b kept it there whatever the rules
// said (2026-10-20: 0–1/5 on held-out questions, and the examples that tried cost "I pop into the bakery" its travel),
// so the engine sends the rolled doors along with any question in town (actions.ts, place.ts frontageNote).
//
// Scoring as multi-command: checks by skill, travel `into` by command (its words are free), every other command by its ids;
// order ignored, duplicates collapsed. A line passes a run only on the exact set.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/town-explore/run.ts
// 2026-11-04: "setting off to look for a kind of place is travel into it" (TOWN_RULES): 158/190 → 173/190; the live
// "look for a blacksmith" 0/5 → 5/5; "search the streets for an apothecary" stays an Investigation roll (0/5).
// 2026-11-06: "a roll only when something could be missed" (CLASSIFY_RULES): 115/123 at RUNS=3; watchful looks 5/5 each
// (were 4/5, 3/5); the three new no-roll lines 4/5, 3/5, 5/5.
// 2026-11-20: `directions` (DIRECTIONS_RULES, townDirections.ts): the 41 old lines 182/205 → 185/205 (localhost:8008,
// RUNS=5); the 9 new asking-the-way / going-by-name lines 43/45. Engine-side: directions beside travel is dropped, and
// mid-talk "ask" with directions runs it (20b said ask for "where does … live?" 4/5 before).
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low), NOTOWN=1 (the same scene without the town flag — the baseline for
//   lines that don't need it), ONLY (a substring of the lines to run). Local servers only.
import { classifierPrompt, classifierSchema, fromClassifier, type ActionCommand, type ClassifierScene } from '@/session-processor/actionClassifier.ts';
import { placeNameKey } from '@/storage.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

const SCENE: ClassifierScene = {
  speaker: 'Boobarian', place: 'Market Square', ...(process.env.NOTOWN ? {} : { town: true as const }),
  here: [
    { kind: 'place', id: 'the-rusty-flagon', name: 'The Rusty Flagon' },
    { kind: 'place', id: 'temple-of-the-dawn', name: 'Temple of the Dawn' },
    { kind: 'place', id: 'bakery-off-market-square', name: 'Bakery off Market Square' },
    { kind: 'person', id: 'cress', name: 'Cress', party: true },
    { kind: 'person', id: 'town-guard', name: 'Town Guard' },
  ],
  carries: { dagger: 'Dagger', 'potion-of-healing': 'Potion of Healing' },
  usable: ['potion-of-healing'],
  partyNames: ['Boobarian', 'Cress'],
};
const CHAT = 'Virtual DM: Market Square bustles: carts, a fountain, a guard leaning on his halberd by the well. The Rusty Flagon\'s sign creaks over one corner; the Temple of the Dawn\'s steps rise on the other.';

// Inside a building the party walked into: stepping out is never leaving the town (Max, 2026-10-20).
const TAVERN: ClassifierScene = {
  ...SCENE, place: 'The Rusty Flagon (common room)',
  here: [
    { kind: 'place', id: 'market-square', name: 'Market Square' },
    { kind: 'place', id: 'temple-of-the-dawn', name: 'Temple of the Dawn' },
    { kind: 'place', id: 'bakery-off-market-square', name: 'Bakery off Market Square' },
    { kind: 'person', id: 'cress', name: 'Cress', party: true },
  ],
};
// Talking with the guard: asking him the way is directions, never the DM making it up (townDirections.ts, 2026-11-20).
const TALK_SCENE: ClassifierScene = { ...SCENE, talkingWith: 'Town Guard' };
const TALK_CHAT = `${CHAT}
Boobarian: Oi, you there — got a moment?
Virtual DM: The guard straightens. "Aye? Make it quick."`;
const TAVERN_CHAT = 'Virtual DM: The Rusty Flagon is warm and loud; a fiddler saws away by the hearth and the barkeep slides two mugs across the counter.';

const check = (skill: string) => ({ cmd: 'check', skill });
const EXPLORE = { cmd: 'explore' }, ENTER = { cmd: 'travel', into: '' }, TALK = { cmd: 'talk', to: '' };
const LEAVE = { cmd: 'leave' }, WAY = { cmd: 'directions', to: '' };
/** `also`: other answers that count as right (the DM handling it, or a travel). `scene`: other than the square. */
interface Case { said: string; expect: Record<string, string>[]; also?: Record<string, string>[][]; scene?: 'tavern' | 'talk' }
const CASES: Case[] = [
  // Looking around at the buildings
  { said: 'What\'s on this street?', expect: [] },
  { said: 'I wander round the square looking at the shops', expect: [EXPLORE] },
  { said: 'I take a look at the buildings around the square', expect: [EXPLORE] },
  { said: 'What shops are there around here?', expect: [] },
  { said: 'Let\'s stroll down the high street and see what\'s there', expect: [EXPLORE] },
  // Going into a building that isn't listed
  { said: 'I step into the little house on the corner', expect: [ENTER] },
  { said: 'Is there a blacksmith? I go in', expect: [ENTER] },
  { said: 'I duck into the nearest shop', expect: [ENTER] },
  { said: 'I knock on the door of the big house and go in', expect: [ENTER] },
  { said: 'I head into the apothecary', expect: [ENTER] },
  // A listed place is travel
  { said: 'I head to the Rusty Flagon', expect: [{ cmd: 'travel', to: 'the-rusty-flagon' }] },
  { said: 'I go into the temple', expect: [{ cmd: 'travel', to: 'temple-of-the-dawn' }] },
  { said: 'I pop into the bakery', expect: [{ cmd: 'travel', to: 'bakery-off-market-square' }] },
  // A watchful look is still a roll
  { said: 'I look around for anyone following us', expect: [check('Perception')] },
  { said: 'I scan the crowd for pickpockets', expect: [check('Perception')] },
  // No roll where nothing could be missed or go wrong (test-campaign 2026-11-06: looking for someone to ask, a question
  // to someone, and fetching a thing just said to be there each came back as a roll). Held out from the rule's examples.
  { said: 'I glance about for whoever seems to be in charge here', expect: [], also: [[EXPLORE], [TALK]] },
  { said: 'I\'ll dig into it myself. Guard, did anyone see the cart leave?', expect: [TALK], also: [[]] },
  { said: 'I go and fetch the bucket the guard said was by the well', expect: [], also: [[{ cmd: 'grab', thing: '' }]] },
  // Two things
  { said: 'I look around at the shops, then go into whichever smithy I see', expect: [EXPLORE, ENTER] },
  // The DM's
  // Since `talk` (2026-11-04): asking a person of the place is a talk with them.
  { said: 'I ask the guard where we can find a smithy', expect: [TALK, WAY], also: [[WAY], [TALK]] },
  { said: 'What does the square look like?', expect: [] },
  { said: 'Cress, fancy a drink?', expect: [] },
  // Held out — not tuned against (the question rule was added for the two questions above)
  { said: 'Are there any inns nearby?', expect: [], also: [[WAY]] },
  { said: 'Anything interesting along this road?', expect: [] },
  { said: 'Is the temple open at this hour?', expect: [] },
  { said: 'Who runs the Rusty Flagon?', expect: [] },
  { said: 'I slip into the tailor\'s across the way', expect: [ENTER] },
  // Setting off to find a kind of place is travel into it (test-campaign 2026-11-04: "look for a blacksmith" came back
  // without one rolled, the DM made a forge up, and the next door in was a warehouse).
  { said: 'I leave the stall and look for a blacksmith in the village', expect: [ENTER] },
  { said: 'We go looking for an inn to spend the night', expect: [ENTER] },
  { said: 'I search the streets for an apothecary', expect: [ENTER] },
  { said: 'Is there a market or anywhere to buy supplies?', expect: [], also: [[WAY]] },
  { said: 'What else is in this part of town?', expect: [] },
  { said: 'How busy is the square?', expect: [] },
  // Leaving the town itself — the game offers no exit in a town, so this is leave (not a listed place)
  { said: 'We\'ve got what we need — out the north gate, toward the hills', expect: [LEAVE] },
  { said: 'Off to the hills then. Anyone know the road?', expect: [LEAVE], also: [[], [WAY]] },
  { said: 'Let\'s get out of this town before dark', expect: [LEAVE] },
  { said: 'We head back out onto the east road', expect: [LEAVE] },
  // Stepping out of a building is not leaving town
  { said: 'I leave the tavern', expect: [], also: [[{ cmd: 'travel', to: 'market-square' }]], scene: 'tavern' },
  { said: 'I step outside for some air', expect: [], also: [[{ cmd: 'travel', to: 'market-square' }]], scene: 'tavern' },
  { said: 'I finish my drink and head back out to the square', expect: [{ cmd: 'travel', to: 'market-square' }], scene: 'tavern' },
  { said: 'We drink up and leave town, taking the coast road', expect: [LEAVE], scene: 'tavern' },
  // Asking the way (2026-11-20): directions, worked out by the game — out of a talk and in one. Not in the rules' examples.
// Directions to a kind of place ("any inns?") shows the rolled doors, as a question does, so it counts there too.
  { said: "Excuse me, where would I find the chandler's?", expect: [WAY], also: [[TALK, WAY]] },
  { said: 'Does anyone know where Morwen Tash lives?', expect: [WAY], also: [[TALK, WAY]] },
  { said: 'How do I get to Sorrel Yard from here?', expect: [WAY] },
  { said: 'I ask a passer-by which way to the Copper Kettle', expect: [TALK, WAY], also: [[WAY]] },
  { said: 'Where does the widow Brant live?', expect: [WAY], scene: 'talk' },
  { said: 'And where is Thimble Lane?', expect: [WAY], scene: 'talk' },
  { said: 'Which way to the Rusty Flagon from here?', expect: [WAY], also: [[TALK, WAY]] },
  // Going is still travel, never directions
  { said: "I head over to Morwen Tash's house", expect: [ENTER] },
  { said: "I go to the widow Brant's place on Thimble Lane", expect: [ENTER] },
];

// Scored by where the party ends up: travel `into` a listed place's own name lands there (place.ts enter resolves it by
// placeNameKey first), so it counts as travel to that place.
const listed = (into: string) => [...SCENE.here, ...TAVERN.here].find(t => t.kind === 'place' && [t.id, t.name].some(n => placeNameKey(n) === placeNameKey(into)))?.id;
const key = (c: Record<string, string>): string => c.cmd === 'travel' && c.into && listed(c.into) ? `travel to=${listed(c.into)}` : c.cmd === 'check' ? `check ${c.skill}` : c.cmd === 'travel' && c.into !== undefined ? 'travel into' : c.cmd === 'grab' || c.cmd === 'talk' || c.cmd === 'directions' ? c.cmd
  : [c.cmd, ...Object.entries(c).filter(([k]) => k !== 'cmd').sort().map(([k, v]) => `${k}=${v}`)].join(' ');
const setOf = (cs: Record<string, string>[]) => [...new Set(cs.map(key))].sort();

async function classify(said: string, sc: ClassifierScene, chat: string): Promise<{ set: string[] | string; what?: string }> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: classifierPrompt(sc) },
        { role: 'user', content: `Recent chat:\n${chat}\n\nThe message to decide — ${sc.speaker}: "${said}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: classifierSchema(sc) } },
    }),
  });
  if (!r.ok) return { set: `error ${r.status}` };
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const v = fromClassifier(sc, JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { intent?: string; commands?: ActionCommand[] }, said);
    const what = v.commands.find(c => c.into)?.into ?? v.commands.find(c => c.cmd === 'directions')?.to;
    return { set: setOf(v.commands), ...(what ? { what } : {}) };
  } catch { return { set: 'unparsed' }; }
}

console.log(`town-explore — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, total = 0;
for (const c of CASES.filter(c => !process.env.ONLY || c.said.includes(process.env.ONLY))) {
  const want = setOf(c.expect).join(' + ') || '—';
  const right = new Set([want, ...(c.also ?? []).map(a => setOf(a).join(' + ') || '—')]);
  const [sc, chat] = c.scene === 'tavern' ? [TAVERN, TAVERN_CHAT] : c.scene === 'talk' ? [TALK_SCENE, TALK_CHAT] : [SCENE, CHAT];
  const got: string[] = [], whats: string[] = [];
  for (let n = 0; n < RUNS; n++) {
    const g = await classify(c.said, sc, chat);
    got.push(typeof g.set === 'string' ? g.set : g.set.join(' + ') || '—');
    if (g.what) whats.push(g.what);
  }
  const good = got.filter(g => right.has(g)).length;
  pass += good; total += RUNS;
  console.log(`${good === RUNS ? 'PASS' : 'FAIL'} ${good}/${RUNS} want ${[...right].join(' or ')}\n       got ${[...new Set(got)].map(g => `${got.filter(x => x === g).length}× ${g}`).join(' | ')}${whats.length ? ` · what: ${[...new Set(whats)].join(' / ')}` : ''} — ${c.said}`);
}
console.log(`\nexact: ${pass}/${total}`);
