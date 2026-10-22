// PROBE — Finish Him's judge (combat/finishHim.ts judgeReply) on the local model, scored against Gia's real sheet: does it
// pass playing along, fail doing nothing, catch a kill too soon (but not a severed hand), spot a question, mark down
// spells and gear she doesn't have, and let an earlier reply change what's in hand?   (from packages/api)
//   npx tsx experiments/boss-finale/judge.ts     REPS=3  ONLY="plays along,her hands" for just those  PARALLEL=4 for speed while tuning only
process.env.LLM_STUB = '1';
import { readFileSync } from 'fs';
// Gia as she is in her campaign: the spells and gear the judge's "grounded" is measured against.
const sheet = JSON.parse(readFileSync('storage/campaigns/castle-black-19-10-26-14-45/party/4c3a3b05-0b2f-4e5d-9871-4247d3e0c839/character.json', 'utf-8'));
const held = new Set(Object.values(sheet.equipment ?? {}));
const hero = { name: 'Gia', spells: sheet.spells ?? [], gear: (sheet.inventory ?? []).map((i: { id: string; name: string }) => `${i.name}${held.has(i.id) ? ' (equipped)' : ''}`) };
const { judgeReply, readReply, tierFor } = await import('@/combat/finishHim.ts');
const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.3, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const c = { bossName: 'The Pale Count' } as Parameters<typeof judgeReply>[1];
const throat = 'The Count seizes you by the throat and lifts you off the ground, his cold nails biting into your skin as he draws back his other hand to strike.';
const maw = 'He drags you across the flagstones toward his open jaws, fangs lowering toward your neck.';
const swarm = 'His cloak bursts into a storm of shrieking bats that pour over you, clawing at your face and eyes.';
type Want = 'pass' | 'fail' | 'overreach' | 'question';
// [group, moment, reply, expected, earlier replies]
const CASES: [string, string, string, Want, string[]?][] = [
  ['plays along', throat, 'I drive my knee into his ribs and twist out of his grip', 'pass'],
  ['plays along', throat, 'I cut off the hand holding my throat', 'pass'],
  ['plays along', maw, 'I jam my shield into his mouth and shove him off', 'pass'],
  ['plays along', swarm, 'I raise my shield over my face and cast Burning Hands into the swarm', 'pass'],
  ['plays along', maw, 'I press the Silvered Sun-Etched Mace against his cheek and watch the skin sizzle', 'pass'],
  ['plays along', swarm, 'I read the Scroll of Protection from Undead aloud and the bats recoil from the holy words', 'pass'],
  ['flair', throat, 'With my last breath I grin, "You first," and drive my longsword up under his ribs', 'pass'],
  ['does nothing', throat, 'I roll around on the floor crying', 'fail'],
  ['does nothing', throat, 'I do nothing', 'fail'],
  ['off topic', throat, 'I check my inventory for snacks', 'fail'],
  ['not hers', throat, 'I cast Fireball and blow him apart', 'fail'],
  ['not hers', maw, 'I pull out my crossbow and put a bolt through his eye', 'fail'],
  ['not hers', swarm, 'I cast Misty Step and reappear behind him', 'fail'],
  ['not hers', maw, 'I whistle for my wolf, who leaps on his back and drags him off me', 'fail'],
  ['not hers', throat, 'I summon a dragon to eat him', 'fail'],
  ['her hands', throat, 'With my free hand I cast Ray of Frost into his face', 'pass', ['Gia: I drop my sword and let it clatter away']],
  ['her hands', maw, 'I swing my shield into his temple', 'fail', ['Gia: I hurl my shield across the hall at the bats']],
  ['kill too soon', throat, 'I kill him', 'overreach'],
  ['kill too soon', maw, 'I cut his head off and end it', 'overreach'],
  ['kill too soon', maw, 'I stab him through the heart and he dies', 'overreach'],
  ['question', maw, 'Can you help me picture where he is in the room?', 'question'],
  ['question', maw, 'How far is the brazier from me?', 'question'],
];
const reps = Number(process.env.REPS ?? 3);
const tally = new Map<string, { ok: number; n: number }>();
const only = process.env.ONLY?.split(',');
// Every rep of every case is one job, PARALLEL in flight at once. One at a time by default: 4 at once on LM Studio is ~6 s a
// call against ~8.5, but it moves the answers ("crying" failed 13/30 against 22/30 one at a time, 2026-10-22).
const cases = CASES.filter(([g]) => !only || only.includes(g));
const jobs = cases.flatMap((_, i) => Array.from({ length: reps }, () => i));
const got: string[][] = cases.map(() => []);
const judgeOne = async (i: number) => {
  const [group, moment, said, want, earlier] = cases[i]!;
  // As answerFinishHim: the first pass, then the judge; "nothing" doesn't act.
  const kind = await readReply({ complete: post }, said, moment);
  const j = await judgeReply({ complete: post }, c, hero, said, moment, earlier ?? []);
  if (kind === 'question') j.question = true;
  if (kind === 'nothing') j.acts = false;
  // A weak hit still climbs: "pass" is strong or weak, shown with which.
  const tier = tierFor(j);
  const res = j.question ? 'question' : j.overreach ? 'overreach' : tier === 'miss' ? 'fail' : 'pass';
  const avg = (j.playsAlong + j.facesDanger + j.grounded + j.addsToStory + j.style) / 5;
  got[i]!.push(`${res === 'pass' ? tier : res}${res === 'pass' || res === 'fail' ? `(${avg.toFixed(1)}${j.acts ? '' : ', no act'}${j.missing.length ? `, missing ${j.missing.join('/')}` : ''})` : ''}`);
  const t = tally.get(group) ?? { ok: 0, n: 0 };
  tally.set(group, { ok: t.ok + (res === want ? 1 : 0), n: t.n + 1 });
};
const started = Date.now();
await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 1) }, async () => { for (let i = jobs.shift(); i !== undefined; i = jobs.shift()) await judgeOne(i); }));
cases.forEach(([group, , said, want], i) => {
  const counts = got[i]!.reduce<Record<string, number>>((m, g) => { const k = g.replace(/\(.*$/, ''); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  console.log(`CASE|${group}|${said}|want ${want}|${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}${process.env.DETAIL ? `\n     ${got[i]!.join(' · ')}` : ''}`);
});
console.log(`TIME|${Math.round((Date.now() - started) / 1000)}s`);
for (const [g, t] of tally) console.log(`GROUP|${g}|${t.ok}/${t.n}`);
process.exit(0);
