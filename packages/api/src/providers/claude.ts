import { logError } from '../logger.ts';
import { reportUsage, type Usage } from '../usage.ts';

const API_BASE = 'https://api.anthropic.com/v1';
const ANTHROPIC_VERSION = '2023-06-01';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

interface ClaudeUsage { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
// Anthropic counts cache reads and writes apart from input_tokens; `input` is the whole prompt, as for the others.
const claudeUsage = (u: ClaudeUsage | undefined): Usage | null => {
  if (typeof u?.input_tokens !== 'number') return null;
  const cached = u.cache_read_input_tokens ?? 0;
  return { input: u.input_tokens + cached + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0, ...(cached ? { cached } : {}) };
};

export async function claudeChat(system: string, messages: ChatMessage[], apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${API_BASE}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({ model, max_tokens: 8000, system, messages }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { content: { text: string }[]; stop_reason?: string; usage?: ClaudeUsage };
  reportUsage(claudeUsage(data.usage));
  if (data.stop_reason === 'max_tokens') logError('providers/claude:claudeChat', new Error('response truncated at max_tokens'));
  return data.content[0]?.text ?? '';
}

export async function claudeComplete(prompt: string, apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${API_BASE}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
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
  const data = await res.json() as { content: { text: string }[]; usage?: ClaudeUsage };
  reportUsage(claudeUsage(data.usage));
  return data.content[0]?.text ?? '';
}

export async function claudeStream(
  prompt: string,
  apiKey: string,
  model: string,
  onToken: (token: string) => void,
  timeoutSeconds?: number,
): Promise<string> {
  const res = await fetch(`${API_BASE}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      stream: true,
      messages: [{ role: 'user', content: prompt }],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }

  let full = '';
  let usage: ClaudeUsage = {};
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
        const evt = JSON.parse(data) as { type: string; delta?: { text?: string }; message?: { usage?: ClaudeUsage }; usage?: ClaudeUsage };
        // Input tokens arrive with message_start, the output count with message_delta.
        if (evt.message?.usage) usage = { ...usage, ...evt.message.usage };
        if (evt.usage) { usage = { ...usage, ...evt.usage }; reportUsage(claudeUsage(usage)); }
        if (evt.type === 'content_block_delta' && evt.delta?.text) {
          full += evt.delta.text;
          onToken(evt.delta.text);
        }
      } catch (err) { logError('providers/claude:claudeStream', err); }
    }
  }
  return full;
}

export async function claudeValidateKey(apiKey: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    }),
    signal: AbortSignal.timeout(10000),
  });
  return res.ok || res.status === 400;
}
