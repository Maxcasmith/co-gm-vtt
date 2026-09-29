import { logError } from '../logger.ts';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

// Self-hosted / third-party OpenAI-compatible server: POST `baseUrl + /chat/completions`.
// No reasoning_effort — local OSS models generally don't support it.

export async function customChat(system: string, messages: ChatMessage[], baseUrl: string, apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, max_tokens: 8000, messages: [{ role: 'system', content: system }, ...messages] }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { choices: { message: { content: string }; finish_reason?: string }[] };
  if (data.choices[0]?.finish_reason === 'length') logError('providers/custom:customChat', new Error('response truncated at max_tokens'));
  return data.choices[0]?.message.content ?? '';
}

export async function customComplete(prompt: string, baseUrl: string, apiKey: string, model: string, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, max_tokens: 16000, messages: [{ role: 'user', content: prompt }] }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { choices: { message: { content: string }; finish_reason?: string }[] };
  if (data.choices[0]?.finish_reason === 'length') logError('providers/custom:customComplete', new Error('response truncated at max_tokens'));
  return data.choices[0]?.message.content ?? '';
}

export async function customStream(
  prompt: string,
  baseUrl: string,
  apiKey: string,
  model: string,
  onToken: (token: string) => void,
  timeoutSeconds?: number,
): Promise<string> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, max_tokens: 16000, stream: true, messages: [{ role: 'user', content: prompt }] }),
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
        const evt = JSON.parse(data) as { choices: { delta?: { content?: string }; finish_reason?: string | null }[] };
        const token = evt.choices[0]?.delta?.content;
        if (token) { full += token; onToken(token); }
        if (evt.choices[0]?.finish_reason === 'length') logError('providers/custom:customStream', new Error(`response truncated at max_tokens (${full.length} chars)`));
      } catch (err) { logError('providers/custom:customStream', err); }
    }
  }
  return full;
}

export async function customValidateKey(baseUrl: string, apiKey: string): Promise<boolean> {
  if (!baseUrl.trim()) return false;
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  return res.ok;
}
