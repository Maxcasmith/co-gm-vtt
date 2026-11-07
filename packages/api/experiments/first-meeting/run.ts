// HYPOTHESIS TEST — on first meeting, does firstMeeting's call find a figure the world's notes describe (by name or by
// what they are) and leave alone a role the notes never pin to anyone? The game's own notes, rules and schema; only the
// transport is local. Notes come from a real campaign's files (CAMPAIGN), read the way the DM reads them.
//
//   CAMPAIGN=<slug> npx tsx experiments/first-meeting/run.ts
//   Env: JEV_URL, JEV_MODEL (openai/gpt-oss-20b), RUNS (5), TEMPERATURE (0.4). Local servers only.
//   Cases are "who:expected name, or - for not found", comma-separated in CASES.
import { MEETING_RULES, MEETING_SCHEMA, worldNotes } from '@/session-processor/firstMeeting.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const CID = process.env.CAMPAIGN!;
const CASES = (process.env.CASES ?? '').split(',').filter(Boolean).map(c => c.split(':') as [string, string]);
const CHAT = process.env.CHAT ?? '';

const notes = await worldNotes(CID, null);
console.log(`first-meeting — ${MODEL}, ${RUNS} runs, notes ${notes.length} chars\n`);
for (const [who, want] of CASES) {
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) {
    const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      model: MODEL, temperature: Number(process.env.TEMPERATURE ?? 0.4), max_tokens: 4000, reasoning_effort: 'low',
      messages: [{ role: 'system', content: MEETING_RULES }, { role: 'user', content: `${notes}\n\n## Recent chat\n${CHAT}\n\n## The one they're talking with\n"${who}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'first_meeting', strict: true, schema: MEETING_SCHEMA } } }) });
    const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
    try { const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); got.push(j.found ? j.name : '-'); if (n === 0 && j.found) console.log(`   profile: ${j.profile.replace(/\n/g, ' / ')}`); } catch { got.push('unparsed'); }
  }
  const good = got.filter(g => g === want).length;
  console.log(`${good === RUNS ? 'ok  ' : 'MISS'} ${good}/${RUNS} "${who}" want ${want} → ${got.join(' | ')}\n`);
}
