import { jsonrepair } from 'jsonrepair';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { logDebug } from '../logger.ts';

// LLMs occasionally tack a stray closing quote onto true/false/null literals
// (e.g. `"factionAffiliation": null"`) — jsonrepair can't infer intent there, so strip it first.
export function parseLlmJson<T>(raw: string): T {
  const desanitized = raw.replace(/(:\s*(?:true|false|null))"(?=\s*[,}])/g, '$1');
  return JSON.parse(jsonrepair(desanitized)) as T;
}

/**
 * One focused call: its job, parsed and checked, retried once with what was wrong when the check fails. Null when both
 * tries fail — the stage it fed is simply left out — unless `salvage` can still use the last answer as it stands.
 */
export async function focused<T>(job: string, adapter: StoryProviderAdapter, onToken: (t: string) => void, prompt: string, check: (raw: unknown) => T | string, tries = 2, salvage?: (raw: unknown) => T | null): Promise<T | null> {
  let ask = prompt, last: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    let reply = '';
    try {
      reply = await adapter.stream(ask, onToken);
      last = parseLlmJson<unknown>(reply);
      const got = check(last);
      if (typeof got !== 'string') return got;
      logDebug(`[focused] ${job} unusable (try ${attempt + 1}): ${got} — ${reply.slice(0, 3000).replace(/\s+/g, ' ')}`);
      ask = `${prompt}\n\nYour last answer was unusable: ${got} Answer again, fixing that.`;
    } catch (err) {
      logDebug(`[focused] ${job} not JSON (try ${attempt + 1}): ${reply.slice(0, 300)}`);
      ask = `${prompt}\n\nYour last answer was not valid JSON (${err instanceof Error ? err.message : String(err)}). Return ONLY the JSON.`;
    }
  }
  const saved = last === undefined ? null : salvage?.(last) ?? null;
  if (saved) logDebug(`[focused] ${job} salvaged from its last answer`);
  return saved;
}
