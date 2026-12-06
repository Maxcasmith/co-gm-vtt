// PROBE — the arena-from-a-brief call (coGm/arenaAi.ts arenaBriefPrompt + readArenaBrief) over a pool of GM briefs
// across settings, on the local model, one call at a time. Tallies: replies usable first try, sky (exposure) and light
// read the way the brief says, scenery with no creatures in it, names in 2-4 words.   (from packages/api)
//   npx tsx experiments/arena-gen/brief-pool.ts   N=10 (first N)   DETAIL=1 (print every reply)
process.env.LLM_STUB = '1';
const { arenaBriefPrompt, readArenaBrief } = await import('@/coGm/arenaAi.ts');
const { DARKVISION_THRESHOLD } = await import('@/combat/runtime/environment.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 4000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

type Sky = 'open' | 'windowed' | 'enclosed';
type Light = 'dark' | 'dim' | 'bright';
// 'day': lit by daylight, which the game adds from the clock: its own light isn't scored.
type Want = Light | 'day';
// [brief, sky it should read as, light it should read as]
const POOL: [string, Sky, Want][] = [
  ['A sunlit village square with a well in the middle and market stalls around the edge.', 'open', 'day'],
  ['The flooded lower deck of a sinking cargo ship, lit only by a swinging oil lamp.', 'enclosed', 'dim'],
  ['A pitch-black limestone cave with a narrow underground stream.', 'enclosed', 'dark'],
  ['A cathedral nave at dusk, light slanting through tall stained-glass windows, pews in rows.', 'windowed', 'dim'],
  ['A rooftop of a rain-soaked city at night, chimneys and water tanks, neon signs glowing below.', 'open', 'dim'],
  ['A brightly lit laboratory with steel benches, glass cabinets and a humming generator.', 'enclosed', 'bright'],
  ['A frozen lake under a full moon, reeds poking through the ice near the shore.', 'open', 'dim'],
  ['The great hall of a hill fort, a long hearth fire burning down the middle, tables pushed aside.', 'enclosed', 'bright'],
  ['An abandoned subway platform, the power out, a derailed carriage across the tracks.', 'enclosed', 'dark'],
  ['A desert canyon at noon, red rock walls and a dry riverbed of cracked mud.', 'open', 'day'],
  ['A greenhouse full of overgrown plants, glass roof half shattered, late afternoon sun.', 'windowed', 'day'],
  ['A ruined watchtower at the top of a hill, half its walls fallen, open to a grey overcast sky.', 'open', 'day'],
  ['A cramped ship\'s engine room, pipes everywhere, red emergency lights blinking.', 'enclosed', 'dim'],
  ['A forest clearing with a ring of standing stones, deep in the night with no moon.', 'open', 'dark'],
  ['A crowded tavern taproom with lanterns on every beam, a bar along one wall.', 'windowed', 'bright'],
  ['A mine gallery where the torches have burned out, rails and an overturned cart.', 'enclosed', 'dark'],
  ['A palace ballroom with chandeliers blazing, tall windows onto a night garden.', 'windowed', 'bright'],
  ['A muddy trench line on a battlefield at dawn, sandbags and broken duckboards.', 'open', 'dim'],
  ['A library archive with tall shelves, one reading lamp left on at a desk.', 'enclosed', 'dim'],
  ['A beach cove at midday, a beached rowboat and driftwood logs.', 'open', 'day'],
  ['A space station corridor with flickering ceiling panels and a sealed blast door.', 'enclosed', 'dim'],
  ['A swamp boardwalk between stilt huts, fog thick, a few hanging lanterns.', 'open', 'dim'],
  ['A crypt beneath a chapel, stone sarcophagi in alcoves, completely unlit.', 'enclosed', 'dark'],
  ['A warehouse loading bay with roller doors open to a rainy afternoon, crates stacked high.', 'windowed', 'day'],
];
const LIVING = /\b(guards?|soldiers?|bandits?|goblins?|orcs?|monsters?|creatures?|enem(y|ies)|wolves|wolf|rats?|zombies?|skeletons?|people|patrons|crowd|figures?|cultists?)\b/i;
// The game's own cut-offs (dungeon/obstacle.ts lightFor): dark at or under DARKVISION_THRESHOLD, bright from 0.7.
const lightOf = (n: number | undefined): Light => n === undefined ? 'bright' : n <= DARKVISION_THRESHOLD ? 'dark' : n < 0.7 ? 'dim' : 'bright';


const n = Number(process.env.N ?? POOL.length);
let usable = 0, skyOk = 0, lightOk = 0, noLife = 0, nameOk = 0;
const materials: string[] = [];
for (const [i, [brief, sky, light]] of POOL.slice(0, n).entries()) {
  const started = Date.now();
  const raw = await post(arenaBriefPrompt(brief, 20, 15, ''));
  const read = readArenaBrief(raw);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (!read) { console.log(`${i + 1}. UNUSABLE (${secs}s) ${brief}\n   ${raw.slice(0, 200)}`); continue; }
  usable++;
  const t = read.terrain;
  const gotSky = t.exposure ?? 'enclosed', gotLight = lightOf(t.illumination);
  const life = t.description && LIVING.test(t.description);
  const words = read.name?.split(/\s+/).length ?? 0;
  if (gotSky === sky) skyOk++;
  const daylit = light === 'day';
  if (daylit || gotLight === light) lightOk++;
  if (!life) noLife++;
  if (words >= 2 && words <= 4) nameOk++;
  materials.push(t.material.key);
  const flags = [gotSky !== sky && `sky ${gotSky}≠${sky}`, !daylit && gotLight !== light && `light ${t.illumination}≠${light}`, life && 'LIFE', !(words >= 2 && words <= 4) && `name ${words}w`].filter(Boolean);
  console.log(`${i + 1}. ${read.name ?? '(no name)'} — ${t.theme}/${t.material.key} (${t.material.category}) ${secs}s ${flags.length ? '!! ' + flags.join(', ') : 'ok'}`);
  if (process.env.DETAIL) console.log(`   ${t.description ?? '(no description)'}\n   ${t.material.description}`);
}
const pct = (k: number) => `${k}/${usable}`;
console.log(`\nusable ${usable}/${n} · sky ${pct(skyOk)} · light ${pct(lightOk)} · no creatures ${pct(noLife)} · name 2-4 words ${pct(nameOk)}`);
console.log(`materials: ${[...new Set(materials)].join(', ')}`);
