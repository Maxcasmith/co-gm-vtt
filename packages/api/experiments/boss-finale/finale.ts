// PROBE — Finish Him's prose on the local model: Max's own replies from a real run, played through every beat kind (open,
// success, answer, cost, finale, kill) in the test arena's scene. No judge — the beat kinds are fixed, so only the
// writing varies. Read it: can you follow where everyone is, does it stay inside the scene, is the answer plain?
//   npx tsx experiments/boss-finale/finale.ts   REPS=5 (from packages/api)
process.env.LLM_STUB = '1';
import type { Participant } from '@/domain/encounter.ts';
const { promptFor, withQuestion, beatOrder, takeDanger } = await import('@/combat/finishHim.ts');
type Cin = Parameters<typeof promptFor>[1];
type Beat = Parameters<typeof promptFor>[2];

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const gia = { id: 'Gia', name: 'Gia' } as unknown as Participant;
// The test arena around the Count, as sceneOf reads it.
const SCENE = 'a stone floor; around them: brick pier, wooden crate, sandbag line, wooden bench, stone plinth';
const SCRIPT: Beat[] = [
  { kind: 'open', to: gia },
  { kind: 'success', from: gia, said: 'I parry his hand with my shield and cut down his chest with my sword', to: gia },
  { kind: 'success', from: gia, said: 'I sidestep the lunge swiping his gut with my sword in the process', to: gia },
  { kind: 'answer', from: gia, said: "What's around me right now?" },
  { kind: 'cost', from: gia, said: 'I drop my sword and force him to let go as a hot combustion of burning hands explodes from my palm', to: gia, why: 'Force him to let go is vague.' },
  { kind: 'finale', from: gia, said: 'I follow his momentum, I run into him with my shield raised bashing him to the ground', to: gia },
  { kind: 'kill', from: gia, said: '"When you meet your maker tell him he\'s next" I stomp on his throat', fightGoesOn: false },
];

for (let rep = 1; rep <= Number(process.env.REPS ?? 5); rep++) {
  console.log(`\n===== RUN ${rep} =====`);
  const c: Cin = { bossId: 'm', bossName: 'The Pale Count', appearance: 'a tall, imperious vampire lord, bone-white skin, black velvet, nails like polished horn', order: beatOrder(['Gia'], 'Gia'), attempts: 0, cap: 12, meter: 0, speaks: true, stage: 'beats', lastHitterId: 'Gia', scene: SCENE, history: [], dangers: [], advancePending: false, busy: false };
  for (const beat of SCRIPT) {
    if ('said' in beat) { c.history.push(`Gia: ${beat.said}`); console.log(`  > Gia: ${beat.said}`); }
    if (beat.kind !== 'answer' && beat.kind !== 'open' && beat.kind !== 'kill') c.attempts++;
    const t = withQuestion(takeDanger((await post(await promptFor('-', c, beat))).trim(), c), c, beat);
    c.history.push(`DM: ${t}`);
    console.log(`[${beat.kind}] ${t}`);
  }
}
process.exit(0);
