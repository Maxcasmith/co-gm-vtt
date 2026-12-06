# Model choice

Last researched: **2026-10-19**. Prices are list USD per 1M tokens; benchmark is the Artificial Analysis
Intelligence Index (higher is smarter, ~58 is the top today). Re-check this file's date before researching again —
if it's under a month old, use it.

## Routing (live in `storage/config.json` since 2026-10-19)

Read as "first choice → fallback". Each row is one workflow in Settings → AI Workflows. The config before this change
is in `storage/backups/config-2026-10-19-before-model-routing.json`.

| Workflow | Chain | Features |
|---|---|---|
| **Planning VDM** | gpt-6.1-sol (high) → deepseek-flash (high) | world/dungeon/story generation, synopsis, lore, quests, premise, backstories, encounters, `roomLayout`, `compendium`, `worldSeed`, `arenaBrief` (unassigned: dungeon generation's model) |
| **Dungeon judgment** | deepseek-flash (high) → gpt-6.1-sol (medium) | `dungeonDirector`, `dungeonAdaptation` |
| **DM narration** | deepseek-flash (medium) → gpt-6.1-sol (low) | `dmChatResponse` |
| **Session wrap-up** | deepseek-flash (medium) → gpt-6-luna (medium) | `sessionRecap`, `dungeonEpilogue`, `improvisedResolution` |
| **Puzzles** | gpt-6-luna (medium) → deepseek-flash (medium) | `puzzleDesign`, `puzzleClues`, `puzzleSolver`, `puzzleNormalize` |
| **Flavour & small JSON** | gpt-6-luna (low) → deepseek-flash (thinking off) | `actionClassifier`, `wandJudge` (falls back to the classifier's), `combatNarration`, `roomDescription`, `combatSides`, `tagEffectProcessing`, `sessionTriage`, `genreClassification`, `propSelection`, `plotHookNormalize`, `characterBuildPick` |

deepseek-flash is a reasoning model: an effort set is how hard it thinks; **no effort set turns its thinking off**
(`providers/deepseek.ts`). The gates that need judgment fall back to a stronger model on another provider (Sol), so a
DeepSeek outage doesn't drop them to a weaker one. Kimi K3 is out: Sol scores higher (52 vs 44) for less ($2/$10 vs
$3/$15), and deepseek-flash about the same (39–45) for a tenth.

## Why, per gate

- **DM narration** — not just reading back results: only 31% of turns (38/121 on Oct 18–19) had game results; the
  rest the DM decides itself (NPC talk, questions, world reactions, every tag). It needs to follow a ~16k-token rule
  prompt, not to reason hard. Cheap, strong instruction-follower first; Sol as the quality net if the cheap ones fail.
- **Adaptation** — built and tested to run on gpt-oss-20b (see `adaptation.ts` header); its steps are small and
  shaped. A flagship is wasted here.
- **Director / adaptation** — decide what the dungeon does next, so thinking stays on (high). Fallback is Sol, not a
  cheaper model. If the Director shows weak judgment in play, swap the order (Sol first: ~$1.40 vs ~$0.40 on Oct 18–19).
- **Classifier** — must return its JSON schema exactly. OpenAI enforces the schema; DeepSeek only promises JSON (it
  answered in prose once, CLAUDE-README two-pass entry). So Luna first.
- **Flavour lines** — one sentence each. DeepSeek thinks by default and spent ~2,400 thinking tokens per room
  description; Luna at low effort doesn't, and the deepseek-flash fallback runs with thinking off.
- **Planning VDM** — once per campaign, quality matters, streams (cost is small either way). The one place a full
  reasoning model earns it.

## Puzzles on Luna (2026-10-29)

One paid run each on the same sample (`experiments/puzzle-gen/compare.ts`), costs from the usage log: deepseek-flash
(medium) $0.035, gpt-6-luna (medium) $0.008, gpt-6.1-sol (low) $0.050, and a Sol-design/Luna-clues hybrid $0.039. All
were logically correct with zero revisions (the engine picks every answer). Sol wrote richer mechanisms and voice; Luna's
were plainer but playable. Max chose Luna at ~6× less; the one practical gap (saying how the core resists picking,
forcing and magic) is now a rule every model follows (`Mechanism.ward`). Config backup:
`storage/backups/config-2026-10-29-before-puzzles-on-luna.json`.

## What it would have cost (Oct 18–19 traffic)

Same calls, same tokens, list prices, no cache discount: **now $11.47 → planned $1.63**. DM narration $5.70 → $0.60,
adaptation $4.63 → $0.41. With the prompt cache (see `prompts.ts` "Prompt cache order") both drop further.

## First playtest on it (Castle Black 19-10-26-14:45, 2026-10-19)

1h40m of play, 1.55M input tokens (31% cached), 238k output: **$1.98**. Two routing bugs made 90% of it, both fixed
the same day: every adaptation step was refused by DeepSeek's JSON mode (the prompt must contain the word "json" —
`providers/deepseek.ts` now adds "Reply in JSON." when it doesn't) and fell back to Sol ($1.79); every classifier call
was refused by OpenAI strict mode (`oneOf` in the schema — now `anyOf`) and fell back to deepseek-flash. Same session
with both working: **~$0.30**.

## Models

✓ = in our model list (`db/seed`, `useModelCatalog.ts`). Cached = price of a prompt-cache hit.

| Provider | Model ID | Input | Cached | Output | AA index | Listed |
|---|---|---|---|---|---|---|
| Anthropic | claude-fable-5-1 | 10.00 | 0.25 | 50.00 | 53 | ✓ |
| Anthropic | claude-opus-5-5 | 4.00 | 0.20 | 20.00 | 58 | ✓ |
| Anthropic | claude-sonnet-5-5 | 2.00 | 0.20 | 10.00 | 56 | ✓ |
| Anthropic | claude-haiku-5-5 | 0.10 | — | 0.50 | 43 | ✓ |
| OpenAI | gpt-6-astra | 10.00 | 1.00 | 50.00 | 53 | ✓ |
| OpenAI | gpt-6.1-sol | 2.00 | 0.10 | 10.00 | 52 | ✓ |
| OpenAI | gpt-6-luna | 0.10 | 0.01 | 0.50 | 38 | ✓ |
| OpenAI | gpt-5.6-sol | 4.00 | 0.40 | 20.00 | 47 | ✓ |
| OpenAI | gpt-5.6-terra | 2.00 | 0.20 | 12.00 | 42 | ✓ |
| OpenAI | gpt-5.6-luna | 0.20 | 0.02 | 1.20 | 37 | ✓ |
| OpenAI | gpt-5.5 | 5.00 | 0.50 | 30.00 | 38 | ✓ |
| OpenAI | gpt-5.4 | 2.50 | 0.25 | 15.00 | 39 | ✓ |
| OpenAI | gpt-5.4-mini | 0.75 | 0.075 | 4.50 | 24 | ✓ |
| DeepSeek | deepseek-flash (V4.1 Flash) | 0.15 / 0.30 | 0.003 / 0.006 | 0.60 / 1.20 | 39–45 | ✓ |
| DeepSeek | deepseek-v4-pro | 0.66 / 1.32 | 0.022 / 0.044 | 1.98 / 3.96 | 36 | ✓ |
| Moonshot | kimi-k3 | 3.00 | 0.30 | 15.00 | 30–44 | ✓ |
| Moonshot | kimi-k2.6 / kimi-k2.7-code | 0.95 | — | 4.00 | 26–27 | ✓ |
| Alibaba | qwen3.8-max | 2.00 | ~0.20 | 6.00 | 45 | ✓ |
| Alibaba | qwen3.8-flash | 0.15 | ~0.015 | 0.47 | ~40 | ✓ |

DeepSeek re-checked 2026-10-31: still these two models, same prices. DeepSeek prices are off-peak / peak; peak is 01:00–04:00 and 06:00–10:00 UTC on weekdays. `deepseek-v4-flash` (the ID
our config still uses) is retired: DeepSeek serves it with V4.1 Flash at the Flash price, so switch configs to
`deepseek-flash`. Kimi and DeepSeek ranges are low-to-max effort.

## Keys

Desktop reads keys from `storage/config.json` (Settings). Set there today: OpenAI, DeepSeek, Kimi (suspended — low
balance). Anthropic and Qwen have no key in Settings, so their models can't be picked until one is added.

## Rate limits (researched 2026-10-23, built into `providers/queue.ts`)

- **DeepSeek** — concurrency only, per account per model: deepseek-flash 2500, deepseek-v4-pro 500; past it, 429. No
  RPM/TPM. Raisable free via their capacity form.
- **OpenAI** — RPM/TPM per organization per model group, by tier (auto-upgrades at $5 / $100 / $500 spent): Sol at
  Build 5,000 RPM / 1M TPM, Launch 10,000 / 4M, Grow 15,000 / 40M; Luna double-ish. A 429 carries `Retry-After`;
  `insufficient_quota` is billing, never retried. Our tier isn't in the repo — check Settings → Organization → Limits.

## Not verified

- The GPT-6 / GPT-5.6 IDs and prices come from third-party trackers (no official OpenAI page reached); that they work
  on our Chat Completions adapter with `reasoning_effort` is assumed.
- AA index figures come from leaderboard mirrors (modelgrep, Artificial Analysis listing), not artificialanalysis.ai's
  own model pages. Qwen cached rates are the documented 10% rule, not per-model figures. Haiku 5.5's cached rate isn't
  published in our reference.
- None of these chains has been playtested. DM narration on a cheap model is the one to watch.
- `thinking: {type: "disabled"}` for deepseek-flash is assumed from DeepSeek's thinking-mode docs (the enabled form is
  what V4 Pro already sends); if flavour lines error on the DeepSeek fallback, that's the first suspect.

## Refreshing this file

1. Prices: each provider's pricing page (OpenAI, DeepSeek `api-docs.deepseek.com/quick_start/pricing`, Moonshot,
   Alibaba Model Studio, Anthropic via the `claude-api` skill).
2. Scores: the Artificial Analysis Intelligence Index leaderboard.
3. New model IDs: add a new `db/seed/<timestamp>_seed_models_*.sql` (don't edit old seeds) that upserts the full list
   and deletes every other code — the older seeds re-insert their rows each run, and the newest file runs last. Put the
   same rows in `LOCAL_STORY_PROVIDERS` in `packages/client/src/useModelCatalog.ts`, then `pnpm --filter api seed`.
4. Real usage to cost against: `storage/logs/usage-*.jsonl` (`pnpm --filter api usage`).

Sources: [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing) ·
[Alibaba Model Studio pricing](https://www.alibabacloud.com/help/en/model-studio/model-pricing) ·
[OpenAI pricing (api.foo)](https://api.foo/docs/en/openai-api-pricing/) ·
[Kimi pricing (benchlm)](https://benchlm.ai/moonshot/api-pricing) ·
[Artificial Analysis leaderboard](https://artificialanalysis.ai/leaderboards/models) ·
[modelgrep leaderboard](https://modelgrep.com/leaderboard)
