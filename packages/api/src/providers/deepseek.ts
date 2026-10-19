import type { ReasoningEffort } from 'shared';
import { logError } from '../logger.ts';
import { openaiUsage, reportUsage } from '../usage.ts';
import type { JsonFormat } from './jsonFormat.ts';

const API_BASE = 'https://api.deepseek.com/v1';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

// DeepSeek accepts low|high|max — collapse the app's 4-level UI onto that.
// https://api-docs.deepseek.com/guides/thinking_mode/
const toDeepseekEffort = (effort?: ReasoningEffort) => effort === 'low' ? 'low' : effort === 'maximum' ? 'max' : 'high';
function thinkingParams(model: string, effort?: ReasoningEffort) {
  if (model === 'deepseek-v4-pro') return { thinking: { type: 'enabled' }, reasoning_effort: toDeepseekEffort(effort) };
  // V4.1 Flash thinks by default (~2,400 thinking tokens on a one-line room description). An effort set is how hard it
  // thinks; none set turns thinking off — the cheap flavour-line gates (docs/MODEL-CHOICE.md).
  if (model === 'deepseek-flash') return effort ? { thinking: { type: 'enabled' }, reasoning_effort: toDeepseekEffort(effort) } : { thinking: { type: 'disabled' } };
  return {};
}

// DeepSeek has no json_schema mode, only JSON Output (`json_object`): valid JSON, shape not enforced — the
// prompt carries the shape and the caller validates. https://api-docs.deepseek.com/guides/json_mode
// JSON mode refuses a prompt without the word "json" in it: every adaptation step did (216 calls, all fell back to
// Sol — Castle Black, 2026-10-19), so the system prompt gets a line saying so when nothing else does.
const withJsonWord = (system: string, messages: ChatMessage[]) =>
  /json/i.test(system + messages.map(m => m.content).join('')) ? system : `${system}\n\nReply in JSON.`;

export async function deepseekChat(system: string, messages: ChatMessage[], apiKey: string, model: string, effort?: ReasoningEffort, timeoutSeconds?: number, json?: JsonFormat): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 32000,
      ...thinkingParams(model, effort),
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'system', content: json ? withJsonWord(system, messages) : system }, ...messages],
    }),
    ...(timeoutSeconds ? { signal: AbortSignal.timeout(timeoutSeconds * 1000) } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? res.statusText);
  }
  const data = await res.json() as { choices: { message: { content: string }; finish_reason?: string }[]; usage?: unknown };
  reportUsage(openaiUsage(data.usage));
  // V4-Flash thinks whether asked to or not: at 1024 its reasoning spent the whole budget and the Director got an
  // empty answer 26 calls in 30 (Castle Black, 2026-10-10); at 8000, 4 in 20 (test 2, 2026-10-14) — now 32000
  // (ADD-IT-TO-THE-LATERBASE "Director pacing"). Truncation is logged, never silent.
  if (data.choices[0]?.finish_reason === 'length') logError('providers/deepseek:deepseekChat', new Error('response truncated at max_tokens'));
  return data.choices[0]?.message.content ?? '';
}

export async function deepseekComplete(prompt: string, apiKey: string, model: string, effort?: ReasoningEffort, timeoutSeconds?: number): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 32000,
      ...thinkingParams(model, effort),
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

export async function deepseekStream(
  prompt: string,
  apiKey: string,
  model: string,
  onToken: (token: string) => void,
  effort?: ReasoningEffort,
  timeoutSeconds?: number,
): Promise<string> {
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      // DeepSeek caps output at 8192 regardless of what's requested — don't ask for more.
      max_tokens: 8192,
      ...thinkingParams(model, effort),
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
        const evt = JSON.parse(data) as { choices: { delta?: { content?: string; reasoning_content?: string } }[]; usage?: unknown };
        if (evt.usage) reportUsage(openaiUsage(evt.usage));
        const delta = evt.choices[0]?.delta;
        // R1-style models stream thinking under reasoning_content before the real answer starts —
        // surface it to onToken (visible progress) but never fold it into `full` (parsed downstream).
        if (delta?.reasoning_content) onToken(delta.reasoning_content);
        if (delta?.content) { full += delta.content; onToken(delta.content); }
      } catch (err) { logError('providers/deepseek:deepseekStream', err); }
    }
  }
  return full;
}

export async function deepseekValidateKey(apiKey: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  return res.ok;
}
