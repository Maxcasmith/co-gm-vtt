// The puzzle pool (Max, 2026-10-29): admin-written puzzles stripped into reusable templates, the way plot hooks are
// (prompts.ts buildPlotHookNormalizePrompt). The template keeps only each layer's job — so the same puzzle can be
// dressed for a swamp, a starship or a crypt, and nothing of the puzzle it came from reaches a generation prompt.
import { PUZZLE_DIFFICULTY, PUZZLE_SHAPES, PUZZLE_STAKES, type PuzzleDifficulty, type PuzzleTemplate, type PuzzleTemplateLayer } from 'shared';
import { getConfig, readCampaignFile, readPuzzleTemplates, writeCampaignFile, writePuzzleTemplates } from '../storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';

export type NormalizedPuzzle = Pick<PuzzleTemplate, 'title' | 'builderRole' | 'difficulty' | 'layers'>;

export function buildPuzzleNormalizePrompt(rawText: string): string {
  return `You are a tabletop RPG puzzle analyst. An admin has written a puzzle they ran for players and want reused in many future dungeons, in many settings. Your job is to abstract it into a reusable TEMPLATE — never to summarize or retell it.

RAW PUZZLE (as written by the admin):
${rawText}

Strip every concrete noun — no names, no places, no creatures, no specific objects or substances. Keep only what each part DOES, so the same template could later be dressed as something unrecognizable on the surface that plays the same way. Example of the level required: "pull the three levers in the order the mural shows" is stored as "set several controls in a sequence that clues found elsewhere reveal" — it could later be <one kind of thing> in <one kind of place>, or <another> in <another>.

Split it into LAYERS in the order the party must solve them: a layer is one obstacle with its own answer, and solving one gives what the next needs (an item, access, information). Most puzzles have 1-3.
- role: "core" for the layer the puzzle exists for (the real thinking); "gate" for an obstacle in front of it (a lock to open first, a key to fetch). Exactly one core.
- shape: how its answer is given — ${PUZZLE_SHAPES.join(', ')}.
- function: what the layer asks of the party, no concrete nouns.
- clueRoles: the clues that make it solvable, as roles ("a note describing what each option looks like"), never their content. Note where the admin hid them if it matters ("found elsewhere in the place", "found with the puzzle itself").
- stakes: what a wrong answer costs — ${PUZZLE_STAKES.join(', ')}.

builderRole: who would build a puzzle like this, as a role — the answer to "who put this here?".
difficulty: ${Object.keys(PUZZLE_DIFFICULTY).join(', ')} — how hard it is to work out once the clues are in hand.

Return ONLY a single valid JSON object — no markdown fences, no explanation:
{
  "title": "short admin-facing label, 2-6 words, describing its shape not its flavor",
  "builderRole": "string",
  "difficulty": "${Object.keys(PUZZLE_DIFFICULTY).join('|')}",
  "layers": [{ "order": 1, "role": "core|gate", "shape": "${PUZZLE_SHAPES.join('|')}", "function": "string", "clueRoles": ["string"], "stakes": "${PUZZLE_STAKES.join('|')}" }]
}`;
}

const pick = <T extends string>(allowed: readonly T[], v: unknown, fallback: T): T => allowed.includes(v as T) ? v as T : fallback;

/** The model's answer, kept to the template's shape. Throws when it has no usable layer. */
export function parseNormalizedPuzzle(raw: string): NormalizedPuzzle {
  const r = parseLlmJson<Record<string, unknown>>(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim());
  const layers: PuzzleTemplateLayer[] = (Array.isArray(r.layers) ? r.layers as Record<string, unknown>[] : [])
    .filter(l => typeof l.function === 'string' && l.function.trim())
    .slice(0, 3)
    .map((l, i) => ({
      order: i + 1,
      role: l.role === 'core' ? 'core' : 'gate',
      shape: pick(PUZZLE_SHAPES, l.shape, 'choose-one'),
      function: String(l.function).trim(),
      clueRoles: Array.isArray(l.clueRoles) ? l.clueRoles.map(String).filter(Boolean) : [],
      stakes: pick(PUZZLE_STAKES, l.stakes, 'none'),
    }));
  if (!layers.length) throw new Error('The puzzle came back with no layers');
  // Exactly one core: the last layer when the model named none, the first named when it named several.
  const core = layers.findIndex(l => l.role === 'core');
  layers.forEach((l, i) => { l.role = i === (core < 0 ? layers.length - 1 : core) ? 'core' : 'gate'; });
  return {
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'Untitled puzzle',
    builderRole: typeof r.builderRole === 'string' ? r.builderRole.trim() : '',
    difficulty: pick(Object.keys(PUZZLE_DIFFICULTY) as PuzzleDifficulty[], r.difficulty, 'medium'),
    layers,
  };
}

export async function normalizePuzzle(rawText: string): Promise<NormalizedPuzzle> {
  // Unticked in a saved config (every one, until set): the plot hooks' own normalizer.
  const config = await getConfig();
  const raw = await getFeatureProviderOr(config, 'puzzleNormalize', getFeatureProvider(config, 'plotHookNormalize', 'puzzles')).complete(buildPuzzleNormalizePrompt(rawText));
  return parseNormalizedPuzzle(raw);
}

// A co-GM game's own copy (docs/CO-GM.md, chunk 5a), as plotHookPool.ts keeps the plot hooks: written the first time
// its GM saves, in the game's folder, same shape. Until then — and always in a full-AI game — the shared pool.
const GAME_FILE = 'puzzle-templates.json';

export async function gamePuzzles(cid: string): Promise<PuzzleTemplate[]> {
  const own = await readCampaignFile(cid, GAME_FILE);
  return own === null ? readPuzzleTemplates() : JSON.parse(own) as PuzzleTemplate[];
}

export async function saveGamePuzzles(cid: string, all: PuzzleTemplate[]): Promise<void> {
  await writeCampaignFile(cid, GAME_FILE, JSON.stringify(all, null, 2));
}

/** Records that a template has been used by a campaign — in the game's own copy when it has one, else the shared pool. */
export async function markPuzzleUsed(templateId: string, campaignId: string): Promise<void> {
  const own = (await readCampaignFile(campaignId, GAME_FILE)) !== null;
  const all = own ? await gamePuzzles(campaignId) : await readPuzzleTemplates();
  const t = all.find(x => x.id === templateId);
  if (!t) return;
  t.usedIn.push({ campaignId, usedAt: new Date().toISOString() });
  await (own ? saveGamePuzzles(campaignId, all) : writePuzzleTemplates(all));
}
