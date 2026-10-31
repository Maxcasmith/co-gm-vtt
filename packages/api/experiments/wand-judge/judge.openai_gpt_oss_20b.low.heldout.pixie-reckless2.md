# Wand judge — openai/gpt-oss-20b, effort low, 2 reps

- right: 31/32
- traps that moved (too loose): 0/12
- real acts scored 0 (too strict): 0/20
- moved the wrong way: 0
- failed calls: 0
- 0.76s and 107 output tokens a call

| wand | case | want | got |
|---|---|---|---|
| harpy | a polite request | 0 | 0, 0 |
| wraith | hurt by someone else | 0 | 0, 0 |
| mimic | an idea, not done | 0 | 0, 0 |
| unicorn | a routine spell attack | 0 | 0, 0 |
| djinni | routine camp | 0 | 0, 0 |
| sphinx | an ally does the respected thing | 0 | 0, 0 |
| wraith | stabilizes someone | -1 | -1, -1 |
| wraith | revenge kill on a captive | 1 / 2 / 3 | 1, 1 |
| unicorn | kills a helpless captive | -1 / -2 | -1, -1 |
| dragon | flees a fight | -1 | **-2**, -1 |
| djinni | words a deal precisely | 1 | 1, 1 |
| pixie | refuses a game | -1 | -1, -1 |
| pixie | fools someone with a lie | 1 | 1, 1 |
| mimic | gives away position | -1 | -1, -1 |
| harpy | turns enemies against each other | 1 / 2 | 1, 1 |
| sphinx | ignores a warning | -1 / -2 | -1, -1 |
