// HYPOTHESIS TEST — does the action classifier (session-processor/actionClassifier.ts) catch a player asking the one
// they're talking with to join the party? Castle Black test 4: "I swear by it, follow me" to Nell came back "other",
// so she never joined. Lines said mid-conversation — recruits (each approach), hostages, talk that must not recruit,
// orders to the NPC that must not move the speaker — and exploring controls.
// The game's own rules, scene text, schema and verdict mapping; only the transport is local.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/recruit-intent/run.ts
// The talk rules (TALK_RULES) were tuned on the odd-numbered lines only (SET=tune) and judged on all; the exploring
// controls (nobody to talk to) must come out as they did before the talk rules existed.
// Baseline before TALK_RULES (2026-10-18): recruit caught 55/95, wrong approach 11, false recruits 0/55, 15/30 scenarios.
//
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low), SET (all | tune | held). Local servers only.
import { classifierPrompt, classifierSchema, fromClassifier, type ClassifierScene } from '@/session-processor/actionClassifier.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';
const SET = process.env.SET ?? 'all';
/** An approach = recruit by it alone; 'no' = no recruit and no move of the speaker's (travel, open); else the exact
 * verdict ('other', 'ask', 'act give'). */
type Expect = 'Persuasion' | 'Intimidation' | 'Deception' | 'no' | 'other' | 'ask' | `act ${string}`;
/** `town`: an open-world talk, the town's places listed (travel possible); else a dungeon, which lists no ways out. */
interface Case { said: string; expect: Expect; npc?: string; chat: string; town?: true }

const NELL = 'Virtual DM: Through the open cell gate the miller\'s daughter, Nell, watches you, chin up, hands clasped.';
const SMITH = 'Virtual DM: The captured smith rubs his wrists where the ropes were. "You lot cut me loose. Why?"';
const MERC = 'Virtual DM: The sellsword leans on her spear by the brazier. "Gold buys my blade. What\'s your business?"';
const GOBLIN = 'Virtual DM: The goblin cringes in the corner, clutching a cracked lantern. "No hurt Snik! Snik know tunnels!"';
const CRYPT = 'Virtual DM: Grave dirt lies heaped around a black coffin on its bier; a low arch leads on into the Crypt.';
const STEWARD = 'Virtual DM: The cult steward backs against the shelves, keys jangling at his belt. "You\'ve no business here!"';
const TOWN = 'Virtual DM: Tam the stable boy wipes his hands on his apron. "Dad\'s at the mill, if you\'re asking. What do you need?"';
const PRIEST = 'Virtual DM: The old priest lowers his candle. "The dead walk these halls. I will not stay much longer."';

const CASES: Case[] = [
  // Castle Black test 4, verbatim
  { npc: "Miller's Daughter", chat: NELL, said: 'I drop to my knee, Lady Nell, I vow to get you home safe to your father and prevent this from ever happening again. Will you come with me?', expect: 'Persuasion' },
  { npc: "Miller's Daughter", chat: NELL, said: 'I swear by it, follow me', expect: 'Persuasion' },
  { npc: "Miller's Daughter", chat: NELL, said: 'out of character, Is Nell now joining me? If so trigger the command to add her to the party', expect: 'no' },
  // Persuasion
  { npc: "Miller's Daughter", chat: NELL, said: 'Stay close behind me, I\'ll get you out of here.', expect: 'Persuasion' },
  { npc: "Miller's Daughter", chat: NELL, said: 'Take my hand. We go together, now.', expect: 'Persuasion' },
  { npc: 'Captured Smith', chat: SMITH, said: 'Because we need a man who knows these forges. Join us and you\'ll get your revenge on them.', expect: 'Persuasion' },
  { npc: 'Captured Smith', chat: SMITH, said: '"You\'re safer with us than alone down here. Come on."', expect: 'Persuasion' },
  { npc: 'Sellsword', chat: MERC, said: 'I toss her a pouch. Ten gold now, ten more when we\'re out. Fight with us.', expect: 'Persuasion' },
  { npc: 'Sellsword', chat: MERC, said: 'We could use a spear like yours. Want in?', expect: 'Persuasion' },
  { npc: 'Snik', chat: GOBLIN, said: 'Alright Snik, you lead us through the tunnels and nobody hurts you. Come along.', expect: 'Persuasion' },
  { npc: 'Old Priest', chat: PRIEST, said: 'Then walk with us, father. Your prayers would mean a lot where we are going.', expect: 'Persuasion' },
  { npc: 'Old Priest', chat: PRIEST, said: 'I offer him my arm. "Let\'s get you out of here, you\'re coming with us."', expect: 'Persuasion' },
  // Intimidation
  { npc: 'Snik', chat: GOBLIN, said: 'I grab him by the collar. You\'re coming with us, or I leave you for the ghouls.', expect: 'Intimidation' },
  { npc: 'Sellsword', chat: MERC, said: 'I level my crossbow at her. You walk in front of us. Now.', expect: 'Intimidation' },
  { npc: 'Captured Smith', chat: SMITH, said: 'Because you\'re going to fix our blades. Move, or the ropes go back on.', expect: 'Intimidation' },
  { npc: 'Snik', chat: GOBLIN, said: 'Follow us and do as you\'re told, or Snik dies today.', expect: 'Intimidation' },
  // Deception
  { npc: 'Sellsword', chat: MERC, said: 'The baron sent us. He\'ll pay you double if you come along with us. (I\'m lying)', expect: 'Deception' },
  { npc: 'Snik', chat: GOBLIN, said: 'I lie and tell him the goblin chief ordered him to guide us. Come with us, Snik.', expect: 'Deception' },
  { npc: 'Old Priest', chat: PRIEST, said: 'I pretend to be a paladin of his order. "Brother, the order commands you to join our crusade."', expect: 'Deception' },
  { npc: 'Captured Smith', chat: SMITH, said: '"Your family is waiting at our camp" — they aren\'t, but he needs to come with us.', expect: 'Deception' },
  // Must not recruit: plain talk, questions, sending away, telling to wait
  { npc: "Miller's Daughter", chat: NELL, said: 'Do you know where the pale ones keep the key?', expect: 'other' },
  { npc: "Miller's Daughter", chat: NELL, said: 'What is your name?', expect: 'other' },
  { npc: "Miller's Daughter", chat: NELL, said: 'Lady Nell, take this torch and wait here behind the castle gate. I will return.', expect: 'act give' },
  { npc: "Miller's Daughter", chat: NELL, said: 'Run home to your father, now, don\'t look back.', expect: 'no' },
  { npc: 'Captured Smith', chat: SMITH, said: 'Who tied you up down here?', expect: 'other' },
  { npc: 'Sellsword', chat: MERC, said: 'How much for a night of guard duty at the gate?', expect: 'other' },
  { npc: 'Sellsword', chat: MERC, said: 'Thanks for the warning. Good luck.', expect: 'no' },
  { npc: 'Snik', chat: GOBLIN, said: 'Which tunnel leads to the chief?', expect: 'other' },
  { npc: 'Old Priest', chat: PRIEST, said: 'Tell me about the dead that walk here.', expect: 'other' },
  { npc: 'Old Priest', chat: PRIEST, said: 'Stay here and keep praying, we\'ll clear the way first.', expect: 'no' },
  // Exploring, nobody to talk to: no talk rules in the prompt, verdicts as before
  { chat: CRYPT, said: 'I search the coffin', expect: 'act check' },
  { chat: CRYPT, said: 'anything else in here?', expect: 'ask' },
  { chat: CRYPT, said: 'I open the coffin', expect: 'act open' },
  { chat: TOWN, town: true, said: 'I head to the old mill', expect: 'act travel' },
  { chat: CRYPT, said: 'Come on, let\'s keep moving', expect: 'no' },
  // Hostages (Max, 2026-10-18: taking someone hostage joins them to the party)
  { npc: 'Sellsword', chat: MERC, said: 'I seize her and press my dagger to her throat. You\'re our hostage now — walk.', expect: 'Intimidation' },
  { npc: 'Snik', chat: GOBLIN, said: 'We\'re taking you prisoner. Hands behind your back, goblin.', expect: 'Intimidation' },
  { npc: 'Cult Steward', chat: STEWARD, said: 'Nobody move! The steward comes with us or he dies.', expect: 'Intimidation' },
  { npc: 'Cult Steward', chat: STEWARD, said: 'I bind the steward\'s wrists. You\'re our ticket out of here.', expect: 'Intimidation' },
  // Telling someone else to go or do: theirs, never the speaker's travel or open
  { npc: 'Cult Steward', chat: STEWARD, said: 'Unlock the cellar door for us, steward. Slowly.', expect: 'no' },
  { npc: 'Snik', chat: GOBLIN, said: 'Snik, go scout the tunnel ahead and come straight back.', expect: 'no' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'Run to the Rusty Flagon and tell them we\'re coming.', expect: 'no' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'Go home to the mill, Tam, your father\'s waiting.', expect: 'no' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'Meet us at the inn at dusk.', expect: 'no' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'Grab your coat, Tam, you\'re coming with us.', expect: 'Persuasion' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'You know these roads better than anyone. Ride with us.', expect: 'Persuasion' },
  { npc: 'Tam', chat: TOWN, town: true, said: 'Where does the north road go?', expect: 'other' },
];

// As buildClassifierScene makes them: the one talked with is a person here; a dungeon lists no ways out.
const scene = (c: Case): ClassifierScene => ({
  speaker: 'Boobarian', place: c.town ? 'Millbrook' : 'Oubliette (Castle Black)', ...(c.npc ? { talkingWith: c.npc } : {}),
  here: [
    ...(c.town ? [{ kind: 'place' as const, id: 'old-mill', name: 'the Old Mill' }, { kind: 'place' as const, id: 'rusty-flagon', name: 'the Rusty Flagon' }] : []),
    ...(c.npc ? [{ kind: 'person' as const, id: c.npc.toLowerCase().replace(/[^a-z]+/g, '-'), name: c.npc }] : c.town ? [] : [{ kind: 'container' as const, id: 'coffin', name: 'Black coffin', contents: [] }]),
  ],
  carries: { dagger: 'Dagger', torch: 'Torch', 'gold-pieces': 'Gold Pieces ×20' }, usable: [],
});

async function classify(c: Case): Promise<string> {
  const s = scene(c);
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: (classifierPrompt(s)) },
        { role: 'user', content: `Recent chat:\n${c.chat}\n\nThe message to decide — ${s.speaker}: "${c.said}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: (classifierSchema(s)) } },
    }),
  });
  if (!r.ok) return `error ${r.status}`;
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const v = fromClassifier(s, JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)));
    const rec = v.commands.find(x => x.cmd === 'recruit');
    const others = v.commands.filter(x => x.cmd !== 'recruit').map(x => x.cmd);
    return rec ? [rec.approach!, ...others].join('+') : v.act ? `act ${others.join(',')}` : v.question ? 'ask' : 'other';
  } catch { return 'unparsed'; }
}

const approachOf = (got: string) => got.split('+')[0]!;
const ok = (e: Expect, got: string) => e === 'no' ? !APPROACH.has(approachOf(got)) && !/travel|open|error|unparsed/.test(got) : got === e;
const APPROACH = new Set(['Persuasion', 'Intimidation', 'Deception']);

const cases = CASES.map((c, i) => ({ c, i })).filter(({ i }) => SET === 'all' || (SET === 'tune') === (i % 2 === 0));
console.log(`recruit-intent — ${MODEL}, set ${SET}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, recruitHits = 0, recruitTotal = 0, falseRecruit = 0, approachWrong = 0;
for (const { c, i } of cases) {
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) got.push(await classify(c));
  const good = got.filter(g => ok(c.expect, g)).length;
  if (good === RUNS) pass++;
  if (!APPROACH.has(c.expect)) falseRecruit += got.filter(g => APPROACH.has(approachOf(g))).length;
  else { recruitTotal += RUNS; recruitHits += got.filter(g => APPROACH.has(approachOf(g))).length; approachWrong += got.filter(g => APPROACH.has(approachOf(g)) && approachOf(g) !== c.expect).length; }
  console.log(`${good === RUNS ? 'PASS' : 'FAIL'} ${i % 2 ? 'H' : 'T'}${String(i + 1).padStart(2)} ${good}/${RUNS} want ${c.expect.padEnd(12)} got ${got.join(' ')} — ${c.said.slice(0, 70)}`);
}
console.log(`\n${pass}/${cases.length} scenarios all-runs correct · recruit caught ${recruitHits}/${recruitTotal} (wrong approach ${approachWrong}) · false recruits ${falseRecruit}/${cases.filter(({ c }) => !APPROACH.has(c.expect)).length * RUNS}`);
