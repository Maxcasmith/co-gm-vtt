import { jsonrepair } from 'jsonrepair';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { logDebug } from '../logger.ts';

// LLMs occasionally tack a stray closing quote onto true/false/null literals
// (e.g. `"factionAffiliation": null"`) — jsonrepair can't infer intent there, so strip it first.
export function parseLlmJson<T>(raw: string): T {
  const desanitized = raw.replace(/(:\s*(?:true|false|null))"(?=\s*[,}])/g, '$1');
  try {
    return JSON.parse(jsonrepair(desanitized)) as T;
  } catch (err) {
    // A string run into the next key with no `", "` between them — `"…bells.\n\ndraw":"…"` (gpt-oss-20b, world seed,
    // 2026-11-26: 2 in 6). Only on failure: the escaped newlines become the missing `","`, the key's first letter lowercased.
    const joined = desanitized.replace(/(?:\\n)+([A-Za-z]\w*)":/g, (_, k: string) => `","${k[0]!.toLowerCase()}${k.slice(1)}":`);
    if (joined !== desanitized) try { return JSON.parse(jsonrepair(joined)) as T; } catch { /* the next repair */ }
    // One closer too many — `}}}]}]` where the nesting wants `}}]}]` (gpt-oss-20b, town lore, 2026-11-26: 1 in 8).
    const balanced = dropStrayClosers(joined);
    if (balanced !== joined) try { return JSON.parse(jsonrepair(balanced)) as T; } catch { /* the prose fallback below */ }
    // The answer wrapped in prose ("I’m going to rate them: {…}. Hope that helps.") — jsonrepair stops at the prose
    // (autoplay 2026-11-22: npcMemory digest, recruit temperament). Only on failure: the first object or array to its
    // last closing bracket. Prose with no JSON in it still throws.
    const start = desanitized.search(/[{[]/);
    const end = Math.max(desanitized.lastIndexOf('}'), desanitized.lastIndexOf(']'));
    if (start < 0 || end <= start || (start === 0 && end === desanitized.length - 1)) throw err;
    return JSON.parse(jsonrepair(desanitized.slice(start, end + 1))) as T;
  }
}

/** Drops every `}` or `]` that doesn't close the innermost open bracket (strings skipped), and a `"` standing between
 * two closers or a closer and the end (`…}]"}`, same reply) — a quote no string can start there. */
function dropStrayClosers(s: string): string {
  const open: string[] = [];
  let out = '', inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inString) {
      if (c === '\\') { out += c + (s[++i] ?? ''); continue; }
      if (c === '"') inString = false;
    } else if (c === '"') {
      if (/[}\]]\s*$/.test(out) && /^\s*([}\]]|$)/.test(s.slice(i + 1))) continue;
      inString = true;
    }
    else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      if (open.at(-1) !== c) continue;
      open.pop();
    }
    out += c;
  }
  return out;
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
