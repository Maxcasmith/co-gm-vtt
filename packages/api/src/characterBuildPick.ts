// Auto-build classifier: the character creator hands over a few choices it owns the lists for (a background,
// skill picks, spells, shop items…) and the model picks the options that best fit the player's concept. The
// client builds every list from its own tables, so the engine stays the source of truth on what's legal — this
// only chooses among them, and every reply is checked against the lists before it goes back.
import type { StoryProviderAdapter, ChatMessage } from './providers/index.ts';
import { logError } from './logger.ts';

export interface PickOption { name: string; description?: string }
export interface PickDecision {
  key: string;
  title: string;
  options: PickOption[];
  count: number;
  /** Shop-style: pick up to `count`, fewer is fine. Otherwise exactly `count`. */
  upTo?: boolean;
}

const SYSTEM = `You help a beginner finish a level-1 D&D 2024 character. The player described the character they want, and a build has been started from it. For each decision, pick the options that best bring the concept to life while keeping the character effective at what the build is for.

Rules:
- Pick only names from that decision's option list, spelled exactly.
- Pick exactly the number asked for, unless the decision says "up to".
- Never pick the same name twice, across all decisions.
- Prefer the clear, standard choice for this class and concept over a niche one.

Return ONLY a JSON object with one key per decision, each an array of picked names.`;

function decisionText(d: PickDecision): string {
  const how = d.upTo ? `up to ${d.count}` : `exactly ${d.count}`;
  const opts = d.options.map(o => `- ${o.name}${o.description ? ` — ${o.description}` : ''}`).join('\n');
  return `DECISION "${d.key}" — ${d.title} (pick ${how}):\n${opts}`;
}

function schemaFor(decisions: PickDecision[]): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: decisions.map(d => d.key),
    properties: Object.fromEntries(decisions.map(d => [d.key, {
      type: 'array',
      items: { type: 'string', enum: d.options.map(o => o.name) },
      ...(d.upTo ? {} : { minItems: d.count }),
      maxItems: d.count,
    }])),
  };
}

/** The reply checked against the lists: unknown or repeated names dropped, each capped at its count, and an
 * exact decision the model left short topped up from the front of its list (the client orders lists best-first). */
export function validatePicks(decisions: PickDecision[], reply: Record<string, unknown>): Record<string, string[]> {
  const used = new Set<string>();
  const out: Record<string, string[]> = {};
  for (const d of decisions) {
    const names = new Set(d.options.map(o => o.name));
    const raw = Array.isArray(reply[d.key]) ? reply[d.key] as unknown[] : [];
    const picks = raw.filter((n): n is string => typeof n === 'string' && names.has(n) && !used.has(n)).filter((n, i, a) => a.indexOf(n) === i).slice(0, d.count);
    picks.forEach(n => used.add(n));
    // ponytail: top-up takes list order, not fit — only hit when the model under-picks twice.
    if (!d.upTo) for (const o of d.options) { if (picks.length >= d.count) break; if (!used.has(o.name)) { picks.push(o.name); used.add(o.name); } }
    out[d.key] = picks;
  }
  return out;
}

export async function pickBuildOptions(provider: StoryProviderAdapter, concept: string, build: string, decisions: PickDecision[]): Promise<Record<string, string[]>> {
  const live = decisions.filter(d => d.options.length > 0 && d.count > 0);
  if (live.length === 0) return {};
  const messages: ChatMessage[] = [{
    role: 'user',
    content: `PLAYER'S CONCEPT:\n${concept}\n\nBUILD SO FAR:\n${build}\n\n${live.map(decisionText).join('\n\n')}`,
  }];
  let reply: Record<string, unknown> = {};
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await provider.chat(SYSTEM, messages, { name: 'build_picks', schema: schemaFor(live) });
      reply = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, unknown>;
      break;
    } catch (err) {
      if (attempt === 2) logError('characterBuildPick:pickBuildOptions', err);
    }
  }
  return validatePicks(live, reply);
}
