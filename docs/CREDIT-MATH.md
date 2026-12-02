# Credit math — what a credit buys, roughly

Last worked out: **2026-12-02**. Players never see credits — only dollars (1 credit = 1¢). They see these as rough
estimates beside each top-up (web Billing page, `CreditsCard.tsx`): "about N messages or M new campaigns", and in its
description "a message costs about $0.02, a new campaign about $3.50". Always worded as **approximate averages, not
exact**.

Internal only: the numbers include our markup (`CREDIT_MARKUP` in `packages/shared/src/types/credits.ts`). Never name
the markup, the provider cost or the margin in anything a player reads.

## Where the numbers live

`packages/shared/src/types/credits.ts`: `AVG_USD_PER_MESSAGE`, `AVG_USD_PER_CAMPAIGN` (provider list cost) →
`CREDITS_PER_MESSAGE`, `CREDITS_PER_CAMPAIGN` (× `CREDIT_MARKUP`, to credits at $0.01 each) → `creditEstimate(credits)`.
Change the two averages here; everything shown follows.

## How they were worked out

From the usage log (`packages/api/storage/logs/usage-*.jsonl`, every model call's tokens), each call priced at the
model its workflow routes to (`docs/MODEL-CHOICE.md`) and that model's list price (`db/seed/*_seed_model_prices.sql`):

- **A message** — every play call (no campaign tag) divided by the number of DM narration calls (`dmChatResponse`,
  one per player message): narration and judgment on deepseek-flash, the small calls (action classifier, combat lines,
  room text, recaps) on gpt-6-luna. 320 messages → **$0.013 a message** (narration itself $0.004; the classifier and
  the flavour calls around it are the rest). Untagged calls (no feature) left out.
- **A new campaign** — every Planning call tagged with a real campaign (not a `__test__` one, 50+ calls so it's a whole
  generation), priced at gpt-6.1-sol: 24 campaigns, median **$2.11**, mean $2.85, 75th percentile $4.27. Rounded to
  **$2.50** between median and mean.
- Images aren't counted (they bill separately per image).

With today's markup: a message ≈ 2 credits, a campaign ≈ 350 credits. Packs: 500 → ~250 messages or 1 campaign;
1,000 → ~500 or 2; 2,500 → ~1,250 or 7; Cloud's 1,500 monthly allowance → ~750 or 4.

## When to redo it

Whenever cost changes: model routing (`storage/config.json`), a prompt that grows or shrinks (the narrator prompt is
the big one), a new model call per message or per generation, prices (`model_prices`), or `CREDIT_MARKUP`. Re-run the
averages (the script is a page of Python over the usage log — group by feature/campaign, price per the routing table),
update the two constants and the date and numbers above.
