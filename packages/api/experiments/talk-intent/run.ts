// HYPOTHESIS TEST — does the action classifier open a conversation (`talk`, START_TALK_RULES) when a player speaks to
// someone of the place — named or not — and never when they speak to a party member, to the one they're already
// talking with, or to the game master? The game's own prompt, schema and verdict; only the transport is local.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/talk-intent/run.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low). Local servers only.
// 2026-11-04, gpt-oss-20b: 14/14 scenarios, talk 35/35, false talk 0/35. Alongside: recruit-intent 104/125 recruits, 0/110 false
// (106/125, 6/110 false without START_TALK_RULES); town-explore 169/190 (173 before — misses spread 4/5, run noise).
// 2026-11-06, gpt-oss-20b, + two unlisted-creature cases: talk 42/45 and 39/45 on two runs, false talk 0/35; rewording
// CLASSIFY_RULES' "other — talking to characters" line scored 37/45 and 40/45 (noise), so it was left as it was.
import { classifierPrompt, classifierSchema, fromClassifier, type ClassifierScene } from '@/session-processor/actionClassifier.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

/** 'talk' = a talk command (any other commands beside it allowed); else the exact verdict. */
interface Case { said: string; expect: string; chat: string; talking?: string; npcs?: string[] }
const INN = 'Virtual DM: The common room is half full. A broad-shouldered innkeeper polishes mugs; a girl carries stew between the tables; two carters argue by the fire.';
// Someone the chat describes but the scene doesn't list, and not a plain townsperson (2026-11-06: a talk never opened).
const FIELD = 'Virtual DM: Wagons stand in the muddy field behind the market. A great grey wyrm lies coiled beside the drinking trough, asking the drovers for salt.';
const QUAY = 'Virtual DM: Gulls wheel over the quay. A ferryman coils rope beside his boat, and a customs officer in a blue coat checks crates with a slate.';

const CASES: Case[] = [
  { chat: INN, said: 'I walk up to the innkeeper. "Evening. Got a room for the night?"', expect: 'talk' },
  { chat: INN, said: 'Excuse me, miss — what\'s the stew tonight?', expect: 'talk' },
  { chat: INN, said: '"What are you two arguing about?" I ask the carters.', expect: 'talk' },
  { chat: QUAY, said: 'I call out to the ferryman. "When do you cross next?"', expect: 'talk' },
  { chat: QUAY, said: 'I show the customs officer my papers and ask if we can pass.', expect: 'talk' },
  { chat: QUAY, said: 'Hello there!', expect: 'talk' },
  { chat: QUAY, npcs: ['harbourmaster-ilse'], said: 'Harbourmaster, a word please.', expect: 'talk' },
  { chat: FIELD, said: 'I approach the wyrm "You after salt?"', expect: 'talk' },
  { chat: FIELD, said: 'I walk over to the drovers and ask what the wyrm wants.', expect: 'talk' },
  // Party members: never a talk
  { chat: INN, said: 'Wren, do you want to split a room?', expect: 'other' },
  { chat: INN, said: 'I turn to Bram. "Keep an eye on the door."', expect: 'other' },
  { chat: QUAY, said: '"Ready to go, Wren?"', expect: 'other' },
  // Already talking with them: not a new talk
  { chat: INN, talking: 'the innkeeper', said: 'And how much for stabling the horses?', expect: 'other' },
  // To the game master, or no one
  { chat: INN, said: 'Is there anyone suspicious in the room?', expect: 'ask' },
  { chat: QUAY, said: 'I sit on a crate and wait for the tide.', expect: 'other' },
  { chat: INN, said: 'I look around the room for anyone watching us', expect: 'check' },
];

const scene = (c: Case): ClassifierScene => ({
  speaker: 'Rook', place: c.chat === INN ? 'The Grey Goose' : c.chat === FIELD ? 'The Drovers\' Field' : 'Saltmarsh Quay', ...(c.talking ? { talkingWith: c.talking } : {}),
  here: [
    { kind: 'person', id: 'wren', name: 'Wren', party: true }, { kind: 'person', id: 'bram', name: 'Bram', party: true },
    ...(c.npcs ?? []).map(n => ({ kind: 'person' as const, id: n, name: n.split('-').map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ') })),
    ...(c.talking ? [{ kind: 'person' as const, id: 'innkeeper', name: c.talking }] : []),
    { kind: 'place', id: 'market', name: 'the Market' },
  ],
  carries: { dagger: 'Dagger', 'gold-pieces': 'Gold Pieces ×12' }, usable: [], town: true, partyNames: ['Rook', 'Wren', 'Bram'],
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
    return v.act ? v.commands.map(x => x.cmd === 'talk' ? `talk(${x.to})` : x.cmd).join(',') : v.question ? 'ask' : 'other';
  } catch { return 'unparsed'; }
}

const ok = (e: string, got: string) => e === 'talk' ? got.includes('talk(') : got === e;
console.log(`talk-intent — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, hits = 0, wanted = 0, falseTalk = 0;
for (const c of CASES) {
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) got.push(await classify(c));
  const good = got.filter(g => ok(c.expect, g)).length;
  if (good === RUNS) pass++;
  if (c.expect === 'talk') { wanted += RUNS; hits += good; } else falseTalk += got.filter(g => g.includes('talk(')).length;
  console.log(`${good === RUNS ? 'ok  ' : 'MISS'} ${good}/${RUNS} [${c.expect}] "${c.said}" → ${got.join(' | ')}`);
}
const others = CASES.filter(c => c.expect !== 'talk').length * RUNS;
console.log(`\nscenarios ${pass}/${CASES.length}; talk caught ${hits}/${wanted}; false talk ${falseTalk}/${others}`);
