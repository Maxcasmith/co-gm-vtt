import type { ReasoningEffort } from 'shared';
import { logError } from '../logger.ts';
import { providerError } from './queue.ts';
import { metered, openaiUsage, reportUsage } from '../usage.ts';
import { responseFormat, type JsonFormat } from './jsonFormat.ts';

const API_BASE = 'https://api.openai.com/v1';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

// OpenAI's reasoning models accept low|medium|high — no true "maximum" tier, collapse to high.
function toOpenaiEffort(effort?: ReasoningEffort): 'low' | 'medium' | 'high' | undefined {
  switch (effort) {
    case 'low': return 'low';
    case 'medium': return 'medium';
    case 'high': return 'high';
    case 'maximum': return 'high';
    default: return undefined;
  }
}

export async function openaiChat(system: string, messages: ChatMessage[], apiKey: string, model: string, effort?: ReasoningEffort, timeoutSeconds?: number, json?: JsonFormat): Promise<string> {
  const reasoningEffort = toOpenaiEffort(effort);
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      // Was 1024 — on a reasoning model (reasoning_effort set), reasoning tokens are deducted
      // from this same budget, so the visible reply could get cut to almost nothing. Matches
      // openaiComplete's cap below rather than being the one outlier.
      max_completion_tokens: 8000,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      messages: [{ role: 'system', content: system }, ...messages],
      ...responseFormat(json),
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) throw await providerError(res);
  const data = await res.json() as { choices: { message: { content: string }; finish_reason?: string }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  if (data.choices[0]?.finish_reason === 'length') logError('providers/openai:openaiChat', new Error('response truncated at max_completion_tokens'));
  return data.choices[0]?.message.content ?? '';
}

export async function openaiComplete(prompt: string, apiKey: string, model: string, effort?: ReasoningEffort, timeoutSeconds?: number): Promise<string> {
  const reasoningEffort = toOpenaiEffort(effort);
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      // Matches openaiStream's budget below. At 8000 a reasoning model spent the whole allowance
      // thinking and returned empty content, which reached the caller as '' and blew up in
      // JSON.parse — see the prop-dressing fallback that returned nothing in 85s.
      max_completion_tokens: 16000,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      messages: [{ role: 'user', content: prompt }],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) throw await providerError(res);
  const data = await res.json() as { choices: { message: { content: string }; finish_reason?: string }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  if (data.choices[0]?.finish_reason === 'length') logError('providers/openai:openaiComplete', new Error('response truncated at max_completion_tokens'));
  return data.choices[0]?.message.content ?? '';
}

export async function openaiStream(
  prompt: string,
  apiKey: string,
  model: string,
  onToken: (token: string) => void,
  effort?: ReasoningEffort,
  timeoutSeconds?: number,
): Promise<string> {
  const reasoningEffort = toOpenaiEffort(effort);
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_completion_tokens: 16000,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      stream: true,
      // The token counts come in a last chunk of their own (usage.ts).
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: prompt }],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) throw await providerError(res);

  let full = '';
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6);
      if (data === '[DONE]') continue;
      try {
        const evt = JSON.parse(data) as { choices: { delta?: { content?: string }; finish_reason?: string | null }[]; usage?: unknown };
        if (evt.usage) reportUsage(openaiUsage(evt.usage));
        const token = evt.choices[0]?.delta?.content;
        if (token) { full += token; onToken(token); }
        // Truncation is silent otherwise: the stream just stops mid-token and the caller gets a
        // string that looks complete until JSON.parse rejects it. On a reasoning model the thinking
        // is charged against the same budget, so this trips long before the visible output does.
        if (evt.choices[0]?.finish_reason === 'length') logError('providers/openai:openaiStream', new Error(`response truncated at max_completion_tokens (${full.length} chars)`));
      } catch (err) { logError('providers/openai:openaiStream', err); }
    }
  }
  return full;
}

export async function openaiValidateKey(apiKey: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  return res.ok;
}

export async function openaiValidateImageKey(apiKey: string): Promise<boolean> {
  return openaiValidateKey(apiKey);
}

const DEFAULT_DESCRIBE_INSTRUCTION = 'Describe this character\'s physical appearance in detail: face shape, hair colour and style, skin tone, distinctive features, expression, and any visible clothing or accessories. Be specific and vivid. 2-3 sentences only.';

export async function describeImage(base64image: string, apiKey: string, instruction: string = DEFAULT_DESCRIBE_INSTRUCTION): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'gpt-4o',
      max_completion_tokens: 300,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: instruction },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64image}`, detail: 'low' } },
        ],
      }],
    }),
  });
  if (!res.ok) throw await providerError(res);
  const data = await res.json() as { choices: { message: { content: string } }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  return data.choices[0]?.message.content ?? '';
}

// OpenAI's default image model — gpt-image-2 takes arbitrary WIDTHxHEIGHT (both divisible by 16, aspect
// ratio 1:3-3:1, total pixels 655,360-8,294,400) which every pipeline here asks for (exact atlas sizes).
export const OPENAI_IMAGE_BASE = API_BASE;

async function readImageResponse(res: Response): Promise<Buffer> {
  if (!res.ok) throw await providerError(res);
  const data = await res.json() as { data: { url?: string; b64_json?: string; b64?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  reportUsage({ images: data.data.length, ...(data.usage ? { input: data.usage.input_tokens ?? 0, output: data.usage.output_tokens ?? 0 } : {}) });
  const item = data.data[0];
  if (!item) throw new Error('No image returned');
  if (item.b64)      return Buffer.from(item.b64, 'base64');
  if (item.b64_json) return Buffer.from(item.b64_json, 'base64');
  if (item.url)      return Buffer.from(await (await fetch(item.url)).arrayBuffer());
  throw new Error('No image data in response');
}

// background:'transparent' requires output_format 'png' or 'webp' (jpeg has no alpha → 400).
// gpt-image-2 rejects it ("Transparent background is not supported for this model"); the 2.5 family
// (flare/sunburst, both probed OK at 2048x2048 with real alpha) accepts it. The prompt must not
// describe a backdrop or it overrides the flag.
const TRANSPARENT_IMAGE_MODEL = 'gpt-image-2.5-flare';

export interface ImageCall {
  /** OPENAI_IMAGE_BASE, or a Custom Providers image server's base URL — both speak OpenAI's images API. */
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  size: string;
  background?: 'transparent' | undefined;
  /** Sent to /images/edits so the output keeps the reference's likeness and style (storyboard.ts passes the portrait). */
  reference?: Buffer | undefined;
  /** A custom provider's extra body params (custom.ts paramsBody). */
  extra?: Record<string, unknown>;
  timeoutSeconds?: number | undefined;
  /** Usage report label: 'openai', or 'custom' for a local server. */
  meter: string;
}

/** One image from an OpenAI-compatible server: JSON /images/generations, or multipart /images/edits with a reference. */
export async function requestImage(c: ImageCall): Promise<Buffer> {
  const model = c.background && c.baseUrl === OPENAI_IMAGE_BASE && c.model === 'gpt-image-2' ? TRANSPARENT_IMAGE_MODEL : c.model;
  const base = c.baseUrl.replace(/\/+$/, '');
  const auth: Record<string, string> = c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {};
  const signal = c.timeoutSeconds ? { signal: AbortSignal.timeout(c.timeoutSeconds * 1000) } : {};
  const alpha = c.background ? { background: c.background, output_format: 'png' } : {};
  return metered(c.meter, `${model} ${c.size}`, 'image', async () => {
    if (!c.reference) {
      const res = await fetch(`${base}/images/generations`, {
        method: 'POST', ...signal,
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ ...c.extra, model, prompt: c.prompt, n: 1, size: c.size, ...alpha }),
      });
      return readImageResponse(res);
    }
    const form = new FormData();
    for (const [k, v] of Object.entries({ ...c.extra, model, prompt: c.prompt, size: c.size, ...alpha })) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    form.append('image[]', new Blob([new Uint8Array(c.reference)], { type: 'image/jpeg' }), 'reference.jpg');
    const res = await fetch(`${base}/images/edits`, { method: 'POST', ...signal, headers: auth, body: form });
    return readImageResponse(res);
  }, () => 0);
}
