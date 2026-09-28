import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { Router } from 'express';
import { getConfig } from '../storage.ts';
import { logError } from '../logger.ts';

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
