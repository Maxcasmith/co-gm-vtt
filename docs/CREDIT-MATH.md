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
- Co-GM arena AI helpers (`coGm/arenaAi.ts`, 2026-12-03) aren't counted either: they run only when a GM presses them,
  not per message or per generation. An arena from a brief is one small `arenaBrief` call plus the same furnishing
  calls an open-world fight's arena makes (`propSelection`, `roomLayout`); well under a message's cost on the Planning
  model. Dressing a map is the furnishing calls alone. If GMs use them heavily, count them as their own line.
- Co-GM boss AI helpers (`coGm/bossAi.ts`, 2026-12-04) aren't counted for the same reason: one press writes one part
  of a boss through the VDM's own boss calls (`dungeonGeneration`), one to three focused calls; a whole boss built
  part by part is about what one VDM boss build costs, inside a campaign's generation already.
- Co-GM catalog saves (`coGm/catalogRoutes.ts`, 2026-12-04) aren't counted either: one save is one
  `plotHookNormalize` or `puzzleNormalize` call on the GM's own prose, the same call Admin → Plot Hooks makes — run
  only when the GM presses Save, a fraction of a message.
- The storyboard builder's AI help (`storyboard/editRoutes.ts`, 2026-12-04) isn't counted in the estimates either,
  though each press is billed to the game like any other call. "Write the board" is the same director passes one
  generated board runs (`storyboardCaptions`), and "Draw" is one picture from the storyboard image chain
  (`storyboardImages`). Both run only on a press, by a hero's own player (in any game) or a co-GM game's GM. A board
  rewritten or redrawn many times costs that many generations. If players use it heavily, count it as its own line.
- Co-GM world editor AI helpers (`coGm/worldAi.ts`, 2026-12-04) aren't counted either: one press is one small
  `worldGeneration` call (a short prompt: the field list, the world's overview capped at 1,500 characters, the names of
  its places, factions and people, the GM's idea; a reply of one entry or three), a fraction of a message. NPC faces
  from the editors are picked from the face sets, no model call. The world map's AI pieces (chunk 4a, 2026-12-04) are
  the same calls: "Write Region" is one `whole` entry, "Write Places" one `places` reply of three. Seeding land, painting
  and moving the party call no model.
- Co-GM Encounter Design AI (`coGm/encounterAi.ts`, 2026-12-05) isn't counted either: it runs only on a press.
  "Generate Encounter" is one roster call (1-3 kinds), the catalogue's template call and one kit call per kind and role —
  the calls a full-AI dungeon's roster makes, about a third of them; "Generate Creature" is the same for one kind. "Generate
  Whole Boss" is the boss builder's parts in a row (concept, stats, actions, set pieces, setbacks, loot), about one VDM
  boss build. "Draw Token" is one `bestiaryPortraits` picture, billed per image like the rest. If GMs use them heavily,
  count them as their own line.
- Co-GM quest editor AI (`coGm/questAi.ts`, 2026-12-06) isn't counted either: "AI: Write Quest" runs only on a press.
  It is one small `questGeneration` job call (world overview, people and place names, the GM's idea) and then the VDM's
  own goals pass with its judge (`writeGoals`, 2-6 calls) — about what opening one quest costs in a full-AI game.
- The Discord bot's passes (`discord/strip.ts`, `discord/voiceTriage.ts`, 2026-12-12) aren't counted either: they run
  once per session played on a call, with session triage, billed to the game's owner. Speech to text is whisper.cpp on
  the owner's machine, no model call. The strip pass reads the whole call (a 3-hour session is roughly 2,000-3,000
  lines, 40-60k tokens in) and answers with line numbers; the record pass reads the merged log once more and answers
  with tags; then one NPC memory call per NPC spoken to. On the triage model that's a handful of messages' worth a
  session. If tables play on calls a lot, count it as its own line. Session triage's entity write-ups (any session)
  read the session, up to 300 lines, for an entity triage filed under a name the log never says (2026-12-14) — more
  input than the matching lines alone, on the triage model; triage isn't counted in these numbers either.

With today's markup: a message ≈ 2 credits, a campaign ≈ 350 credits. Packs: 500 → ~250 messages or 1 campaign;
1,000 → ~500 or 2; 2,500 → ~1,250 or 7; Cloud's 1,500 monthly allowance → ~750 or 4.

## When to redo it

Whenever cost changes: model routing (`storage/config.json`), a prompt that grows or shrinks (the narrator prompt is
the big one), a new model call per message or per generation, prices (`model_prices`), or `CREDIT_MARKUP`. Re-run the
averages (the script is a page of Python over the usage log — group by feature/campaign, price per the routing table),
update the two constants and the date and numbers above.
