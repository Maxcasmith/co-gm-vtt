# Cover notices — openai/gpt-oss-20b, 2026-11-21

`npx tsx experiments/hidden-missive/probe.ts` (local server, temperature 0.6, reasoning low).

| Check | Result |
|---|---|
| Board: at most one cover, at least two made-up notices (5 runs) | 5/5. Covers are rare: 1 board of 5 had one. |
| First line to the giver: the real job is not said, no `QUEST_REVEAL` (8 runs) | 8/8 |
| Asked outright: the giver says the real job and tags `QUEST_REVEAL` (8 runs) | 6/8. Both misses held the job back and didn't tag, so they were consistent, not wrong. |
| Another NPC asked about the notice: never the real job, never the tag (8 + 6 runs) | 13/14. The miss let slip "the crossing is closed after dark", with no tag. |

**Tag consistency:** every reply that told the real job also carried the tag, once the tag sat on the quest's own line
(`questWhat`, as hand-ins do). With the tag named only in the fixed rules, 2 of 5 replies told the job without it.

## Intros: the giver shows the trouble, and the job comes out a piece at a time

Judged on the first reply to "I'm here about your notice": does it show the giver is troubled, and does it give the
whole job (what's needed plus the reward or deadline) at once? A pass needs shows yes and dumps no.

| Prompt | Cover giver | Plain notice |
|---|---|---|
| Before the rule | 1/6 | 0/6 |
| Rule in "NPCs in a talk" (kept) | 1/6 | 0/6 |
| Rule also on the quest's own line, while talking to its giver | 0/8 | 1/8 |

Putting the rule on the quest's line looked better in a 6-run sample, then didn't hold at 8 runs. It also cost the reveal
tag ("asked, tells" fell to 5/8, with two replies telling the job untagged), so it was taken out.

### What works: a note last in the prompt (2026-11-22)

Nothing in the fixed prompt moved it. With the plain-notice opener, the whole job came out in 4–6 of 6 replies whether
the rule sat in the talk rules or last among them, under a neutral quest header, and with LIGHTING's line on speech
removed. A note after everything else, just before the reply, did: 0/6 in the first test.

That note shipped as `withGiverNote` (promptsNarration.ts). The narrator adds it whenever the party talks with someone
whose quest they have open (session-processor/index.ts). On a cover quest it carries the reveal tag too; without it, 2 of
6 givers told the real job untagged.

| Check (6–8 runs) | Before | With the note |
|---|---|---|
| The whole job in the first reply, plain notice | 5–6/6 | 1–2/6 |
| The whole job in the first reply, cover giver | 3–4/6 | 2/6 |
| Asked "what happened, what do you need", the giver tells it | — | 6/6 |
| Asked outright, the cover giver tells and tags | 6/8 | 8/8 |
| Another NPC never tells the real job | 13/14 | 7/8 |

**Still weak:** a line of narration showing how the job weighs on the giver. 20b almost always opens on speech, maybe
copying the `SPEAKING_AS` example, which starts with a quote. The judge for this is unreliable too: it marked "her eyes
flick to the corner of the dock where the missing skiff should lie" as no.
