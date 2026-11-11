# Quest quality — the checklist the questline suites score against

Written 2026-11-10 for docs/QUESTLINES.md stage 4. Each item says where it comes from and where it is checked:
**engine** (code), **judge** (a strict yes/no read on the local model), or **suite** (`experiments/questlines/`).
Items are general — they read the same for any quest, never one we tested.

## A quest's goals (quest planner, checker, dungeon generator)

| # | Item | Checked | Source |
|---|---|---|---|
| G1 | A state of the world, never an action or an order — any honest route counts, someone else's too | engine `quests/goalRules.ts`; suite 5 | Max, 2026-11-09 (the vampire case) |
| G2 | Never names the party or a hero | engine | Max, 2026-11-09 |
| G3 | Never pay, a reward, or the one who asked being told or handed the result — that is the hand-in's | engine; judge (`writeGoals`) | Max, 2026-11-10 (the resolver) |
| G4 | Never a feeling — checkable from play | engine; judge; suite 5 `checkable` | Max's rule 2 of goal-writing |
| G5 | Part of the job — never the asker's wider hopes for afterwards | judge (`writeGoals`) | Max, 2026-11-09 |
| G6 | An end, not a step on the way (a strand's goals) | suite 5 `ends` | Max, 2026-11-09 (ends vs means) |
| G7 | Not already true when the party arrives | suite 5 `not_true_yet` | found in the 2026-11-10 dungeon run |
| G8 | 1-3 goals | engine; suite 5 | docs/QUESTLINES.md §2 |

## A next quest (the checker, suite 2)

| # | Item | Checked | Source |
|---|---|---|---|
| N1 | Follows from what actually happened at the table | judge `follows_play` | CD Projekt RED: consequences that come from the player's own choices are what players remember [2][3] |
| N2 | Moves the questline's goal closer | judge `serves_goal` | Max: every quest serves a goal (docs/QUESTLINES.md) |
| N3 | One purpose — never two jobs stacked | judge `one_goal` | Max, 2026-11-09 shapes ("never stack a second shape") |
| N4 | Something only the party can do — never an errand, a fetch, a chain of small tasks | judge `not_chore`; engine `ERRAND` on a quest's ask | Max, 2026-11-09 ("MMO style and rubbish") |
| N5 | The party can see the stakes | judge `stakes` | Max's quest framework (stakes you can see) |
| N6 | Written plainly — who, what, where | judge `clear`; engine `placeAsObject` | Max's #1 writing rule (clear before clever) |
| N7 | Built from the people and places already in play | engine `usesPlay` | Max's quest framework; reuse-before-invent in the plan prompts |
| N8 | Never a quest the questline already had | engine (`checkVerdict`) | Max, 2026-11-09 (duplicate tasks in a thread) |

## A questline as a whole

| # | Item | Checked | Source |
|---|---|---|---|
| Q1 | The checker decides what play called for: next, complete, lost | suite 1 | docs/QUESTLINES.md §3 cases |
| Q2 | A lost questline leaves its fallout as a later hook | suite 1 (fallout rate) | Max's quest framework (the loose end) |
| Q3 | The next quest changes with how the last was played | suite 3 | CD Projekt RED: choices with consequences [2][3] |
| Q4 | The play is read right — the choice taken, whether the villain got away | suite 3 | docs/QUESTLINES.md §1 |
| Q5 | A taken quest gets a working questline | suite 4 | docs/QUESTLINES.md |
| Q6 | Any one lead is enough to move on — the answer never hangs on one clue | engine `checkLeads` | The Three Clue Rule [1] |
| Q7 | A quest has the five-room shape: hook, investigation, setback with a hard choice, climax, resolution | quest plan (`quests/plan.ts`) | The Five Room Dungeon [4]; Max's quest framework |
| Q8 | A hard choice has real costs on every side — no option is plainly right | engine `checkSetback` | CD Projekt RED [2]; Max's quest framework |

## Sources

1. Justin Alexander, "The Three Clue Rule", The Alexandrian — https://thealexandrian.net/wordpress/1101/roleplaying-games/three-clue-rule-part-3-the-three-clue-rule
2. Paweł Sasko (CD Projekt RED), "10 Key Quest Design Lessons from The Witcher 3 and Cyberpunk 2077", GDC 2023 — https://gdcvault.com/play/1028897/10-Key-Quest-Design-Lessons (listing; content from the coverage below)
3. Game Developer, "10 key takeaways from the quest design of Cyberpunk 2077 and The Witcher 3" — https://www.gamedeveloper.com/marketing/10-key-takeaways-from-the-quest-design-of-cyberpunk-2077-and-the-witcher-3
4. Johnn Four, the 5 Room Dungeon (Roleplaying Tips) — summarised at https://rpgbot.net/5-room-dungeons-with-johnn-four-rpgbot-podcast-s2e72
