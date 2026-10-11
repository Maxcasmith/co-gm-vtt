import { logError } from '../logger.ts';
import { openaiUsage, reportUsage } from '../usage.ts';

// Alibaba DashScope's OpenAI-compatible mode, international endpoint (the Beijing/mainland
// endpoint is cheaper but requires a China-region account — not assumed here).
const API_BASE = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export async function qwenChat(system: string, messages: ChatMessage[], apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      messages: [{ role: 'system', content: system }, ...messages],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { choices: { message: { content: string } }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  return data.choices[0]?.message.content ?? '';
}

export async function qwenComplete(prompt: string, apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      messages: [{ role: 'user', content: prompt }],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { choices: { message: { content: string } }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  return data.choices[0]?.message.content ?? '';
}

export async function qwenStream(
  prompt: string,
  apiKey: string,
  model: string,
  onToken: (token: string) => void,
  timeoutSeconds?: number,
): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      stream: true,
      // The token counts come in a last chunk of their own (usage.ts).
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: prompt }],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }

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
        const evt = JSON.parse(data) as { choices: { delta?: { content?: string } }[]; usage?: unknown };
        if (evt.usage) reportUsage(openaiUsage(evt.usage));
        const delta = evt.choices[0]?.delta?.content;
        if (delta) { full += delta; onToken(delta); }
      } catch (err) { logError('providers/qwen:qwenStream', err); }
    }
  }
  return full;
}

export async function qwenValidateKey(apiKey: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  return res.ok;
}
