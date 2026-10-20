// PROBE — Finish Him beats (combat/finishHim.ts) on a local model: does each beat land the player's move, escalate, aim
// the boss's next desperate act at the right PC, and leave the question to the game?   (from packages/api)
//   npx tsx experiments/boss-finale/finale.ts
process.env.LLM_STUB = '1';
import type { Participant } from '@/domain/encounter.ts';
const { promptFor, withQuestion, beatOrder } = await import('@/combat/finishHim.ts');
type Beat = Parameters<typeof promptFor>[2];

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const pc = (name: string) => ({ id: name, name }) as unknown as Participant;
const gia = pc('Gia'), bram = pc('Bram');
const c = { bossId: 'm', bossName: 'the Shambling Mound', appearance: 'a hulking heap of rotting vines and swamp moss that walks like a man', order: beatOrder(['Gia', 'Bram'], 'Gia'), step: 0, lastHitterId: 'Gia', history: [] as string[], advancePending: false, busy: false };
const replies = ['I take my greataxe and cut its arm off', 'I set the vines alight with my torch', 'I wrap my chain around its trunk and heave it off its roots', 'I leap onto its back and drive my dagger into the mossy core', 'I bring my axe down through the middle of it'];
const who = (id: string) => (id === 'Gia' ? gia : bram);
const run = async (beat: Beat) => { const t = withQuestion((await post(await promptFor('-', c, beat))).trim(), c, beat); c.history.push(`DM: ${t}`); console.log(`\n[${beat.kind}] ${t}`); };
await run({ kind: 'open', to: who(c.order[0]!) });
for (let i = 0; i < c.order.length; i++) {
  const from = who(c.order[i]!);
  c.history.push(`${from.name}: ${replies[i]}`);
  console.log(`  > ${from.name}: ${replies[i]}`);
  c.step++;
  if (c.step < c.order.length) await run({ kind: 'beat', from, said: replies[i]!, to: who(c.order[c.step]!) });
  else await run({ kind: 'finale', from, said: replies[i]!, to: gia });
}
c.history.push('Gia: I plant my boot on the last twitching vine and say "back to the swamp" as I bring the axe down.');
await run({ kind: 'kill', from: gia, said: 'I plant my boot on the last twitching vine and say "back to the swamp" as I bring the axe down.' });
process.exit(0);
