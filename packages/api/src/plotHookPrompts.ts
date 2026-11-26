import { PLOT_HOOK_TAGS } from 'shared';

// ── Plot hook pool (admin-authored, normalized here into a reusable skeleton) ─────────────────────
// This runs once, at authoring time, when the admin submits or edits raw arc text in the Plot Hooks
// resource tab. It is NOT the reflavor step — reflavor (turning the skeleton back into a concrete,
// campaign-specific quest, with a freshly invented vehicle) happens later, per-campaign, in
// session-processor's plot hook candidate prompt. This prompt's only job is stripping a hand-written
// arc down to its reusable skeleton, so that later step always starts from the same clean shape.
export function buildPlotHookNormalizePrompt(rawText: string): string {
  return `You are a tabletop RPG story analyst. An admin has written a plot arc they think is compelling and want reused across many future campaigns, in many different genres. Your job is to abstract it into a reusable SKELETON — never to summarize or rewrite it as prose.

RAW ARC (as written by the admin):
${rawText}

The skeleton must be stripped of every concrete noun — no character names, no faction names, no place names, no specific monster or threat type. Keep only each beat's narrative FUNCTION — what role it plays in the arc — so the exact same skeleton could later be reflavored into a completely different genre and be unrecognizable on the surface while telling structurally the same story.

Example of the level of abstraction required: a "rats infesting the basement, the mayor wants them exterminated" arc does NOT get stored as "clear out the rats" — it gets stored as a beat like "an authority figure asks the party to exterminate a low-status pest/threat living beneath a settlement", because that same beat could later become a ratfolk uprising, a fungal outbreak, or a horde of graveyard revenants depending on the campaign it's reflavored into. Do the same level of abstraction for every beat below.

Tags: choose ONLY from this fixed list — ${PLOT_HOOK_TAGS.join(', ')}. Include a tag only if it is central to the arc's actual dramatic engine, never for a theme the arc merely brushes past. When in doubt, leave it out — a false tag on this device means it gets selected for campaigns it doesn't actually fit. Never invent a tag outside this list, and never include a genre/setting tag (fantasy, horror, sci-fi, etc.) — genre is decided per-campaign at reflavor time, not stored here.

structuralRequirements: short plain-English phrases naming the entity roles this arc needs to exist (e.g. "an authority figure or faction the party can trust or oppose", "a settlement or community at risk") — roles, never named entities.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "title": "string — short admin-facing label for this arc, 2-6 words, describing its shape not its flavor (e.g. 'Trusted Protector Turns Persecutor')",
  "tags": ["string — zero or more, only from the fixed list above"],
  "structuralRequirements": ["string — a needed entity role, as plain English"],
  "beats": [
    { "order": 1, "function": "string — this beat's narrative function only, no concrete nouns" }
  ]
}`;
}
