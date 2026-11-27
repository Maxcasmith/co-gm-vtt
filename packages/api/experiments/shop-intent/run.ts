// HYPOTHESIS TEST — does the action classifier open the shop (`shop`, SHOP_RULES) when a player talking with a
// shopkeeper wants to buy, sell or barter, and leave plain talk, recruiting and other acts alone? Lines said mid-talk in
// a shop; controls with no shop in the scene must never come out `shop`. The game's own prompt, schema and verdict.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/shop-intent/run.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low). Local servers only.
// 2026-11-04, gpt-oss-20b: first rules 10/15 (shop 22/40 — questions came back "ask", browsing a Perception roll);
// with the question and browsing rules 13/15, shop 39/40, false shop 0/35.
// 2026-11-07: commission cases ("make me…" → commission) added. As a `tab` on shop: 0/20 caught and plain shop fell
// to 49/55; as its own listed command (SHOP_RULES `commission`): commission 20/20, shop+commission caught 73/75,
// false shop 1/70 ("Which hills do these come from?" once), give misses came back "other".
// 2026-11-04: give-back cases added (a live run opened the shop on "take it back"); before the give rule false shop
// 1/65, after 0/60 and shop still 55/55 — the two give misses came back "other", which the DM handles fine.
// 2026-11-26: talking where the place is no shop (TALK_SHOP_RULES — the game then asks shops/npcTrade.ts whether they
// sell): shop caught 104/105 overall, false shop 3/100 — a room twice, a pint once, before a service example 6/100 (a
// room 5/5). A false shop costs one npc-trade call and the DM is told to answer as usual. No-talk controls come back talk.
import { classifierPrompt, classifierSchema, fromClassifier, type ClassifierScene } from '@/session-processor/actionClassifier.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

interface Case { said: string; expect: string; keeper?: string; chat: string; shop: boolean }
const FORGE = 'Virtual DM: The smith sets down her tongs. "Blades on the wall, mail on the rack. Looking for something?"';
const STALL = 'Virtual DM: The herb-seller brushes dust off a row of jars. "Fresh from the hills this morning."';
const HANDED = 'Virtual DM: The smith drags a sealed crate out of the back room and sets it in your arms. "Yours to deal with now."';
const CHAPEL = 'Virtual DM: The verger looks up from his ledger. "The shrine is open to all travellers."';
const GATE = 'Virtual DM: A traveller sits on an upturned crate by the gate, a bundle at her feet. "Long road from the coast."';
const TAPROOM = 'Virtual DM: The barkeep wipes down the counter. "What will it be?"';
const PARLOUR = 'Virtual DM: The old man by the hearth looks up from his pipe. "Visitors, at this hour?"';

const CASES: Case[] = [
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'What do you sell?', expect: 'shop' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'How much for that axe on the wall?', expect: 'shop' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'I want to sell this old mace, what will you give me?', expect: 'shop' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'Would you swap my chain shirt and some coin for a breastplate?', expect: 'shop' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'Show me what you have.', expect: 'shop' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: "I'll take a look at your jars.", expect: 'shop' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Do you have any mistletoe? I need it for a spell.', expect: 'shop' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Can I buy some of those?', expect: 'shop' },
  // Talk, not trade
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'Have you heard anything about the bandits on the road?', expect: 'other' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'What is your name?', expect: 'other' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Thanks, have a good day.', expect: 'other' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Which hills do these come from?', expect: 'other' },
  // Handing something over or back is give, never shop
  { keeper: 'Smith', chat: FORGE, shop: true, said: "No thanks, I'm done with it. Take your lantern back.", expect: 'give' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Here, you keep the lantern, I have no use for it.', expect: 'give' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'I hand her the lantern.', expect: 'give' },
  { keeper: 'Smith', chat: HANDED, shop: true, said: "Ah, no... I'm out, take the crate back", expect: 'give' },
  // Recruiting still recruits
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'Close up the forge and come with us, we need a strong arm.', expect: 'recruit' },
  // In the shop, no conversation open (a nameless keeper rarely gets one)
  { chat: FORGE, shop: true, said: 'Can I see what you have for sale?', expect: 'shop' },
  { chat: FORGE, shop: true, said: 'How much is the breastplate?', expect: 'shop' },
  { chat: STALL, shop: true, said: 'I browse the jars on the shelf.', expect: 'shop' },
  { chat: STALL, shop: true, said: 'I head back out to the street.', expect: 'other' },
  // Asking for something made to order: shop, on the Commission tab
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'Could you forge me a longsword? I can wait a few days.', expect: 'commission' },
  { keeper: 'Herb-seller', chat: STALL, shop: true, said: 'Can you brew me a healing potion I can pick up later?', expect: 'commission' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: "I'd like to order a shield, made to my size.", expect: 'commission' },
  { chat: FORGE, shop: true, said: "Make me a batch of crossbow bolts, I'll come back for them.", expect: 'commission' },
  { keeper: 'Smith', chat: FORGE, shop: true, said: 'How long did it take you to learn smithing?', expect: 'other' },
  { keeper: 'Verger', chat: CHAPEL, shop: false, said: 'Could you make me a candle?', expect: 'other' },
  // Talking, no shop here (TALK_SHOP_RULES, 2026-11-26): asking the one talked with for their wares is shop — the game
  // finds out whether they sell anything (shops/npcTrade.ts). Food, a room, news are not.
  { keeper: 'Verger', chat: CHAPEL, shop: false, said: 'What do you sell?', expect: 'shop' },
  { keeper: 'Verger', chat: CHAPEL, shop: false, said: 'How much for a candle?', expect: 'shop' },
  { keeper: 'Traveller', chat: GATE, shop: false, said: 'Is any of that in your bundle for sale?', expect: 'shop' },
  { keeper: 'Traveller', chat: GATE, shop: false, said: "I'd buy a waterskin off you if you've got one spare.", expect: 'shop' },
  { keeper: 'Traveller', chat: GATE, shop: false, said: 'Can I see what you have for sale?', expect: 'shop' },
  { keeper: 'Old man', chat: PARLOUR, shop: false, said: 'Would you sell me that walking stick?', expect: 'shop' },
  { keeper: 'Traveller', chat: GATE, shop: false, said: 'Where are you headed?', expect: 'other' },
  { keeper: 'Barkeep', chat: TAPROOM, shop: false, said: 'A pint of your best and a bowl of stew.', expect: 'other' },
  { keeper: 'Barkeep', chat: TAPROOM, shop: false, said: 'How much for a room tonight?', expect: 'other' },
  { keeper: 'Barkeep', chat: TAPROOM, shop: false, said: 'Seen any strangers this week?', expect: 'other' },
  { keeper: 'Old man', chat: PARLOUR, shop: false, said: 'Tell me about the mill down the road.', expect: 'other' },
  { keeper: 'Old man', chat: PARLOUR, shop: false, said: 'Here, take this bread, you look hungry.', expect: 'give' },
  // No shop and nobody talked with: never `shop` — a question to someone opens a talk with them
  { chat: CHAPEL, shop: false, said: 'What do you sell?', expect: 'talk' },
  { chat: TAPROOM, shop: false, said: 'How much for a candle?', expect: 'talk' },
];

const scene = (c: Case): ClassifierScene => ({
  speaker: 'Rook', place: 'Market Lane', ...(c.keeper ? { talkingWith: c.keeper } : {}),
  here: [...(c.keeper ? [{ kind: 'person' as const, id: c.keeper.toLowerCase(), name: c.keeper }] : []), { kind: 'place', id: 'the-well', name: 'the Old Well' }],
  carries: { mace: 'Mace', 'chain-shirt': 'Chain Shirt', lantern: 'Lantern', crate: 'Sealed Crate', 'gold-pieces': 'Gold Pieces ×30' }, usable: [], town: true,
  ...(c.shop ? { shop: true as const } : {}),
});

async function classify(c: Case): Promise<string> {
  const s = scene(c);
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: classifierPrompt(s) }, { role: 'user', content: `Recent chat:\n${c.chat}\n\nThe message to decide — ${s.speaker}: "${c.said}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: classifierSchema(s) } },
    }),
  });
  if (!r.ok) return `error ${r.status}`;
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const v = fromClassifier(s, JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)), c.said);
    return v.act ? v.commands.map(x => x.cmd).join(',') : 'other';
  } catch { return 'unparsed'; }
}

console.log(`shop-intent — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, hits = 0, wanted = 0, falseShop = 0;
for (const c of CASES) {
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) got.push(await classify(c));
  const good = got.filter(g => g === c.expect).length;
  if (good === RUNS) pass++;
  if (c.expect === 'shop' || c.expect === 'commission') { wanted += RUNS; hits += good; } else falseShop += got.filter(g => g.includes('shop') || g.includes('commission')).length;
  console.log(`${good === RUNS ? 'ok  ' : 'MISS'} ${good}/${RUNS} [${c.expect}] "${c.said}" → ${got.join(' | ')}`);
}
console.log(`\nscenarios ${pass}/${CASES.length}; shop caught ${hits}/${wanted}; false shop ${falseShop}/${(CASES.length - CASES.filter(c => c.expect === 'shop' || c.expect === 'commission').length) * RUNS}`);
