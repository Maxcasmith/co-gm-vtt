// The local model (LM Studio) as an adapter and as a checklist judge — experiments only, never the paid chain.
import type { StoryProviderAdapter } from '@/providers/index.ts';

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';

export const post = async (content: string, effort = process.env.EFFORT ?? 'low'): Promise<string> => {
  // LM Studio answers an error body (no "choices") when it is busy or a model reloads, and drops the connection now and
  // then — wait and ask again.
  for (let attempt = 1; ; attempt++) {
    const body = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 30000, reasoning_effort: effort, messages: [{ role: 'user', content }] }) })
      .then(r => r.json()).catch((err: unknown) => ({ error: String(err) })) as { choices?: { message?: { content?: string } }[]; error?: unknown };
    if (body.choices) return body.choices[0]?.message?.content ?? '';
    console.error(`[local] no reply (try ${attempt}, ${content.length} chars asked): ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
    if (attempt >= 4) return '';
    await new Promise(res => setTimeout(res, 5000 * attempt));
  }
};

export let calls = 0;
export const resetCalls = () => { calls = 0; };
export const localAdapter = { complete: post, stream: async (p: string, on: (t: string) => void) => { calls++; const x = await post(p); on(x); return x; } } as unknown as StoryProviderAdapter;
/** The judge thinks a little harder than the builder — it reads the whole dungeon for one question. */
export const localJudge = (p: string) => post(p, 'medium');
