// HYPOTHESIS TEST — does the NPC trade call (shops/npcTrade.ts TRADE_RULES) say a person sells goods only when what's
// written of them shows it, and pick the right trade? Cases are neutral NPC files: traders met outside a shop, and
// people with belongings, jobs or services who sell nothing. The game's own prompt and schema.
//
//   JEV_URL=http://localhost:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/npc-trade/run.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low). Local servers only.
// 2026-11-26, gpt-oss-20b: 14/14 cases, 70/70 right (a cart of fish once general-store, a tinker's knives twice
// general-store — both allowed); traders missed 0/35, false trader 0/35.
import { TRADE_RULES, TRADE_SCHEMA } from '@/shops/npcTrade.ts';

const URL_ = process.env.JEV_URL ?? 'http://localhost:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

/** `expect`: the trade, or "" for no trader. `alt`: other trades that also count as right. */
interface Case { file: string; expect: string; alt?: string[] }
const npc = (name: string, observed: string, profile = '') => `# ${name}\n\n${profile}\n## Observed\n- ${observed}`;

const CASES: Case[] = [
  // Traders
  { file: npc('Tamsin', 'Hawker at the crossroads with a tray of buttons, thread, candles and tin cups for sale.'), expect: 'general-store' },
  { file: npc('Oskar', 'Sells smoked fish and cheeses off the back of a cart at the quay.'), expect: 'grocer', alt: ['butcher', 'general-store'] },
  { file: npc('Wenna', 'Carries a satchel of dried roots and leaves she sells to anyone feeling poorly.'), expect: 'herbalist', alt: ['apothecary'] },
  { file: npc('Dorrin', 'Travelling tinker; offers knives and a hand axe from his bundle, cheap.'), expect: 'smithy', alt: ['general-store'] },
  { file: npc('Lise', 'Sat by the bridge with a basket of fresh loaves and buns, a copper apiece.'), expect: 'bakery', alt: ['grocer'] },
  { file: npc('Hale', 'Old scholar who sells a few battered books and quills from his rooms.', '**Occupation:** Scholar'), expect: 'bookseller' },
  { file: npc('Mira', 'Wanders the market with rings and beads on a cord, haggling with passers-by.'), expect: 'jeweller', alt: ['general-store'] },
  // Not traders
  { file: npc('Brannoc', 'Gate guard, bored, leaning on his spear.', '**Occupation:** Guard'), expect: '' },
  { file: npc('Esk', 'Barkeep at the tavern; pours ale and serves stew.', '**Occupation:** Barkeep'), expect: '' },
  { file: npc('Rhosyn', 'Healer who tends the sick for a few coins.', '**Occupation:** Healer'), expect: '' },
  { file: npc('Cael', 'A farmer with a heavy pack on his way home from market.'), expect: '' },
  { file: npc('Ulla', 'Guide who offers to lead travellers over the pass for a fee.'), expect: '' },
  { file: npc('Fenn', 'Housemaid; dusts the parlour and carries a ring of keys.'), expect: '' },
  { file: npc('Bryn', 'A child chasing a dog through the square.'), expect: '' },
];

async function decide(c: Case): Promise<string> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: TRADE_RULES }, { role: 'user', content: c.file }],
      response_format: { type: 'json_schema', json_schema: { name: 'npc_trade', strict: true, schema: TRADE_SCHEMA } },
    }),
  });
  if (!r.ok) return `error ${r.status}`;
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const p = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { sells?: boolean; trade?: string };
    return p.sells ? p.trade || '?' : '';
  } catch { return 'unparsed'; }
}

console.log(`npc-trade — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, right = 0, falseTrader = 0, missed = 0, traders = 0;
for (const c of CASES) {
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) got.push(await decide(c));
  const good = got.filter(g => g === c.expect || c.alt?.includes(g)).length;
  right += good;
  if (good === RUNS) pass++;
  if (c.expect) { traders += RUNS; missed += got.filter(g => !g).length; } else falseTrader += got.filter(Boolean).length;
  console.log(`${good === RUNS ? 'ok  ' : 'MISS'} ${good}/${RUNS} [${c.expect || 'none'}] ${c.file.split('\n').at(-1)} → ${got.map(g => g || 'none').join(' | ')}`);
}
const others = CASES.filter(c => !c.expect).length * RUNS;
console.log(`\ncases ${pass}/${CASES.length}; right ${right}/${CASES.length * RUNS}; traders missed ${missed}/${traders}; false trader ${falseTrader}/${others}`);
