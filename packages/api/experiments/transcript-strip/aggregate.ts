// The aggregation step (discord/voiceTriage.ts aggregateVoice) on a real recorded session, against any local
// OpenAI-compatible model instead of the game's AI workflow settings: same strip prompt, same parser, same batches.
// Reads the session's parts, never chat.json; writes, in the session's voice folder (gitignored):
//   aggregated.json            what triage reads, as the aggregate step writes it (overwritten each run)
//   aggregated-<model>.json    the same, kept per model to compare
//   aggregated-<model>.txt     readable: every line, marked KEPT / CUT (shortened) / dropped, then a tally
//   (from packages/api)  GAME=<game> SESSION=<session> ADAPT_URL=http://127.0.0.1:8080 ADAPT_MODEL=<model> \
//     node --env-file=.env --import tsx experiments/transcript-strip/aggregate.ts
process.env.LLM_STUB = '1';
const { buildStripPrompt, parseStrip, STRIP_BATCH } = await import('@/discord/strip.ts');
const { readLines, saveAggregated } = await import('@/discord/voiceStore.ts');
const { writeCampaignFile } = await import('@/storage.ts');
import type { ChatPayload, VoiceLine } from 'shared';

const GAME = process.env.GAME ?? '';
const SESSION = process.env.SESSION ?? '';
const URL_ = (process.env.ADAPT_URL ?? 'http://127.0.0.1:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
if (!GAME || !SESSION) { console.log('Set GAME and SESSION.'); process.exit(1); }

const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: 16000, messages: [{ role: 'user', content }] }) });
  if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 300)}`);
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

const lines = await readLines(GAME, SESSION);
if (!lines.length) { console.log(`No parts saved for ${GAME}/${SESSION}.`); process.exit(1); }
console.log(`${lines.length} lines, ${Math.ceil(lines.length / STRIP_BATCH)} batch(es), on ${MODEL}`);

const kept: VoiceLine[] = [];
let unusable = 0;
const started = Date.now();
for (let i = 0; i < lines.length; i += STRIP_BATCH) {
  const batch = lines.slice(i, i + STRIP_BATCH);
  const t = Date.now();
  const raw = await post(buildStripPrompt(batch)).catch(err => { console.log(`  batch ${i / STRIP_BATCH + 1}: ${(err as Error).message}`); return ''; });
  const picked = parseStrip(raw, batch);
  // As in strip.ts: a batch the model fails on is kept whole.
  if (!picked) { unusable++; console.log(`  batch ${i / STRIP_BATCH + 1}: unusable reply, kept whole\n${raw.slice(0, 400)}`); }
  kept.push(...(picked ?? batch));
  console.log(`  batch ${i / STRIP_BATCH + 1}: ${(picked ?? batch).length}/${batch.length} kept, ${((Date.now() - t) / 1000).toFixed(1)}s`);
}

const spoken: ChatPayload[] = kept.map(l => ({ text: l.text, senderName: l.who, timestamp: l.at }));
const keptAt = new Map(kept.map(l => [`${l.who}|${l.at}`, l.text]));
const cut = lines.filter(l => { const k = keptAt.get(`${l.who}|${l.at}`); return k !== undefined && k !== l.text; }).length;
const time = (at: number) => new Date(at).toTimeString().slice(0, 8);
const readable = [
  `Aggregation of ${GAME} / ${SESSION} on ${MODEL}, ${new Date().toISOString()}`,
  `${lines.length} lines in, ${kept.length} kept (${cut} shortened), ${lines.length - kept.length} dropped; ${unusable} unusable batch(es); ${((Date.now() - started) / 1000).toFixed(0)}s`,
  '',
  ...lines.map(l => {
    const k = keptAt.get(`${l.who}|${l.at}`);
    const mark = k === undefined ? 'dropped' : k === l.text ? 'KEPT   ' : 'CUT    ';
    return `${mark} ${time(l.at)} [${l.who}] ${l.text}${k !== undefined && k !== l.text ? `\n           -> ${k}` : ''}`;
  }),
].join('\n');

const slug = MODEL.replace(/[^\w.-]+/g, '_');
await saveAggregated(GAME, SESSION, spoken);
await writeCampaignFile(GAME, `voice/${SESSION}/aggregated-${slug}.json`, JSON.stringify(spoken, null, 2));
await writeCampaignFile(GAME, `voice/${SESSION}/aggregated-${slug}.txt`, readable);
console.log(readable.split('\n')[1]);
console.log(`Wrote aggregated.json, aggregated-${slug}.json and aggregated-${slug}.txt`);
