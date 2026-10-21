// PROBE — a whole Finish Him on the local model: the judge scores each scripted reply, the meter moves, and every beat
// kind is narrated (open, success, answer, fail, deflect, finale, kill). Read the prose; the meter must follow the
// replies.   npx tsx experiments/boss-finale/finale.ts   (from packages/api)
process.env.LLM_STUB = '1';
import { readFileSync } from 'fs';
// Gia as she is in her campaign: the spells and gear the judge's "grounded" is measured against.
const sheet = JSON.parse(readFileSync('storage/campaigns/castle-black-19-10-26-14-45/party/4c3a3b05-0b2f-4e5d-9871-4247d3e0c839/character.json', 'utf-8'));
const held = new Set(Object.values(sheet.equipment ?? {}));
const hero = { name: 'Gia', spells: sheet.spells ?? [], gear: (sheet.inventory ?? []).map((i: { id: string; name: string }) => `${i.name}${held.has(i.id) ? ' (equipped)' : ''}`) };
import type { Participant } from '@/domain/encounter.ts';
const { promptFor, withQuestion, beatOrder, takeDanger, judgeReply, stepFor, STEP } = await import('@/combat/finishHim.ts');
type Cin = Parameters<typeof promptFor>[1];
type Beat = Parameters<typeof promptFor>[2];

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const gia = { id: 'Gia', name: 'Gia' } as unknown as Participant;
const c: Cin = { bossId: 'm', bossName: 'The Pale Count', appearance: 'a tall, imperious vampire lord, bone-white skin, black velvet, nails like polished horn', order: beatOrder(['Gia'], 'Gia'), attempts: 0, cap: 12, meter: 0, speaks: true, stage: 'beats', lastHitterId: 'Gia', history: [], dangers: [], advancePending: false, busy: false };
const lastMoment = () => c.history.filter(h => h.startsWith('DM: ')).at(-1)?.slice(4) ?? '';
const run = async (beat: Beat) => { const t = withQuestion(takeDanger((await post(await promptFor('-', c, beat))).trim(), c), c, beat); c.history.push(`DM: ${t}`); console.log(`\n[${beat.kind}] ${t}`); };
const replies = [
  'How far away is the nearest wall?',
  'I jerk my head back, grab his wrist and wrench his thumb until it snaps',
  'I roll around on the floor crying',
  'I kill him',
  'I hook my boot behind his knee and drive him down into the flagstones, my shield edge on his throat',
  'I tear the iron candelabrum from the wall and ram its spikes into his chest',
  'I rip the curtain from the window and let the grey dawn spill over him',
  'I wrench my sword from his ribs and take his arm off at the elbow',
  'I pin him under my boot',
];
await run({ kind: 'open', to: gia });
for (const said of replies) {
  if (c.stage === 'kill') break;
  const j = await judgeReply({ complete: post }, c, hero, said, lastMoment(), c.history.filter(h => !h.startsWith('DM: ')));
  c.history.push(`Gia: ${said}`);
  console.log(`  > Gia: ${said}\n    judge ${JSON.stringify(j)}`);
  if (j.question) { await run({ kind: 'answer', from: gia, said }); continue; }
  const step = stepFor(j);
  c.meter = Math.max(-1, Math.min(1, Math.round((c.meter + step) * 10) / 10));
  c.attempts++;
  console.log(`    meter ${c.meter} (${c.attempts}/${c.cap})`);
  if (c.meter >= 1 || (c.attempts >= c.cap && c.meter > 0)) { c.stage = 'kill'; await run({ kind: 'finale', from: gia, said, to: gia }); }
  else if (c.meter <= -1 || c.attempts >= c.cap) { console.log('    → comeback'); break; }
  else await run({ kind: j.overreach ? 'deflect' : step < 0 ? 'fail' : 'success', from: gia, said, to: gia, hurt: step < 0 ? 5 : 0 });
}
if (c.stage === 'kill') { c.history.push('Gia: I take his head with one clean stroke'); await run({ kind: 'kill', from: gia, said: 'I take his head with one clean stroke', fightGoesOn: false }); }
console.log('\nDANGERS', JSON.stringify(c.dangers), 'STEP', STEP);
process.exit(0);
