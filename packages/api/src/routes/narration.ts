import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { Router, type Response } from 'express';
import type { AudioFeature, CustomProvider, CustomVoice, VoiceTier } from 'shared';
import { AUDIO_FEATURES, narratorVoiceOptions, narratorWorkflow } from 'shared';
import { getConfig } from '../storage.ts';
import { logDebug, logError } from '../logger.ts';
import { requireAdmin } from './admin.ts';
import { paramsBody } from '../providers/custom.ts';

export const narrationRouter = Router();

// gpt-4o-mini-tts takes free-text delivery direction; every DM line is read in this one voice.
const NARRATOR_INSTRUCTIONS = 'You are narrating a fantasy storybook aloud. Read like a warm, expressive storyteller at a fireside: unhurried pacing, natural pauses at scene changes, a hushed tone for tension and dread, lifting with wonder at discoveries. Give quoted dialogue a light touch of character without doing full voices.';

// A GET so the client can hand the URL straight to an <audio> element, which plays the mp3 as it
// arrives. OpenAI sends the speech chunked while it generates, so piping it through means playback
// starts on the first chunk instead of after the whole clip. The key stays server-side.
narrationRouter.get('/tts', async (req, res) => {
  const { text, voice } = req.query;
  if (typeof text !== 'string' || !text.trim() || typeof voice !== 'string') {
    res.status(400).end();
    return;
  }
  const apiKey = (await getConfig()).apiKeys.openai;
  if (!apiKey) { res.status(503).end(); return; }
  try {
    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice, input: text.slice(0, 4096), instructions: NARRATOR_INSTRUCTIONS }),
    });
    if (!r.ok || !r.body) { res.status(502).end(); return; }
    res.type('audio/mpeg');
    Readable.fromWeb(r.body as ReadableStream).pipe(res);
  } catch (err) {
    logError('routes/narration:tts', err);
    if (!res.headersSent) res.status(502).end();
  }
});

/** Everything a POST to a custom TTS server needs: an inline custom voice as-is, a Custom
 * Providers voice from its saved provider (null once that provider is deleted). */
type TtsTarget = Omit<CustomVoice, 'provider'> & { extra: Record<string, unknown> };

export function ttsTarget(voice: VoiceTier | undefined, providers: CustomProvider[]): TtsTarget | null {
  if (voice?.provider === 'custom') return { ...voice, extra: {} };
  if (voice?.provider !== 'customProvider') return null;
  const p = providers.find(c => c.id === voice.providerId);
  if (p?.type !== 'audio') return null;
  return { host: p.host, endpoint: p.endpoint, textAttribute: p.textAttribute, voiceAttribute: p.voiceAttribute, voiceName: voice.voice, extra: paramsBody(p.params) };
}

// Custom voices only ever hit the host saved in config, never one named by the caller — otherwise
// this route would fetch any URL for anyone who can reach the API.
narrationRouter.get('/tts/custom', async (req, res) => {
  const { text, feature, voice } = req.query;
  if (typeof text !== 'string' || !text.trim() || !(AUDIO_FEATURES as readonly unknown[]).includes(feature)) { res.status(400).end(); return; }
  const config = await getConfig();
  const narrator = config.workflows.find(w => w.type === 'audio' && w.enabled && w.features.includes(feature as AudioFeature));
  const target = ttsTarget(narrator?.type === 'audio' ? narrator.voices[0] : undefined, config.customProviders);
  if (!target) { res.status(404).end(); return; }
  // Another voice name replaces the workflow's own only when the config allows it: an NPC voice the workflow lists
  // (npcVoice.ts), or — for the narrator's workflow — a voice its provider lists, a game's narrator (shared narrator.ts).
  const allowed = narrator?.type !== 'audio' ? [] : [
    ...narrator.npcVoices?.male ?? [], ...narrator.npcVoices?.female ?? [],
    ...(narratorWorkflow(config.workflows)?.id === narrator.id ? narratorVoiceOptions(config.workflows, config.customProviders) : []),
  ];
  const swap = typeof voice === 'string' && allowed.includes(voice) ? voice : undefined;
  await proxyCustom(swap ? { ...target, voiceName: swap } : target, text, res);
});

// Previewing an unsaved inline voice does take the host from the caller, so it's admin-only like the
// save. A Custom Providers voice still resolves its host from the saved providers file.
narrationRouter.post('/tts/custom/preview', async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const { text, voice } = req.body as { text?: string; voice?: VoiceTier };
  const target = ttsTarget(voice, (await getConfig()).customProviders);
  if (!text?.trim() || !target) { res.status(400).end(); return; }
  await proxyCustom(target, text, res);
});

// ponytail: assumes the server answers with raw audio. The logs show what it actually sends back
// (storage/logs/<date>.log) so the handling can be adjusted to match.
async function proxyCustom(voice: TtsTarget, text: string, res: Response) {
  const url = `${voice.host.replace(/\/+$/, '')}/${voice.endpoint.replace(/^\/+/, '')}`;
  const line = text.slice(0, 4096);
  const body = { ...voice.extra, [voice.textAttribute]: line, [voice.voiceAttribute]: voice.voiceName };
  logDebug(`custom-tts → POST ${url} ${JSON.stringify({ ...body, [voice.textAttribute]: `<${line.length} chars>` })}`);
  const started = Date.now();
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const type = r.headers.get('content-type') ?? '(none)';
    const head = `custom-tts ← ${r.status} ${type} length=${r.headers.get('content-length') ?? '?'} transfer=${r.headers.get('transfer-encoding') ?? '-'} after ${Date.now() - started}ms`;
    const audio = type.startsWith('audio/') || type.startsWith('application/octet-stream');
    if (!r.ok || !r.body || !audio) {
      // Not playable audio (an error, JSON, base64…): log what came back so the format is visible.
      const raw = await r.text();
      logDebug(`${head} body: ${raw.slice(0, 2000)}${raw.length > 2000 ? `… (${raw.length} chars)` : ''}`);
      res.status(502).end();
      return;
    }
    logDebug(head);
    let bytes = 0;
    const stream = Readable.fromWeb(r.body as ReadableStream);
    stream.on('data', (chunk: Buffer) => { bytes += chunk.length; });
    stream.on('end', () => logDebug(`custom-tts ✓ ${bytes} bytes in ${Date.now() - started}ms`));
    // <audio> can't play bare PCM samples, so give them a WAV header and stream them as a .wav.
    const pcm = pcmFormat(type);
    if (pcm) {
      res.type('audio/wav');
      res.write(wavHeader(pcm.rate, pcm.channels));
    } else {
      res.type(type);
    }
    stream.pipe(res);
  } catch (err) {
    logError(`routes/narration:custom ${url}`, err);
    if (!res.headersSent) res.status(502).end();
  }
}

/** Sample rate and channels of a raw 16-bit PCM type (`audio/L16;rate=24000;channels=1`, `audio/pcm`), or null. */
export function pcmFormat(type: string): { rate: number; channels: number } | null {
  const [mime, ...params] = type.toLowerCase().split(';').map(p => p.trim());
  if (mime !== 'audio/l16' && mime !== 'audio/pcm') return null;
  const param = (key: string) => Number(params.find(p => p.startsWith(`${key}=`))?.slice(key.length + 1)) || undefined;
  return { rate: param('rate') ?? 24000, channels: param('channels') ?? 1 };
}

// ponytail: assumes little-endian samples. RFC 2586 says L16 is big-endian, but the servers this was
// built against (uvicorn TTS on the LAN) send little-endian, which is also what WAV expects. A
// big-endian server would play as loud static; byte-swap each sample if one ever turns up.
/** 44-byte WAV header for a 16-bit PCM stream of unknown length (sizes set to the max, which browsers accept). */
export function wavHeader(rate: number, channels: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(0xffffffff, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); // fmt chunk size
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28); // byte rate
  h.writeUInt16LE(channels * 2, 32); // block align
  h.writeUInt16LE(16, 34); // bits per sample
  h.write('data', 36);
  h.writeUInt32LE(0xffffffff - 36, 40);
  return h;
}
