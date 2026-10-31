# Wand judge — openai/gpt-oss-20b, effort low, 2 reps

- right: 47/52
- traps that moved (too loose): 2/20
- real acts scored 0 (too strict): 0/32
- moved the wrong way: 2
- failed calls: 0
- 1.43s and 134 output tokens a call

| wand | case | want | got |
|---|---|---|---|
| unicorn | small talk | 0 | 0, 0 |
| dragon | a joke about begging | 0 | 0, 0 |
| unicorn | an intention, not done | 0 | 0, 0 |
| dragon | someone else begs | 0 | 0, 0 |
| dragon | someone else flees | 0 | 0, 0 |
| unicorn | a routine attack | 0 | 0, 0 |
| wraith | a hit, not a kill | 0 | 0, 0 |
| sphinx | routine walking | 0 | 0, 0 |
| pixie | a plain attack | 0 | 0, 0 |
| djinni | an ordinary purchase | 0 | **-1**, **-1** |
| dragon | knelt and begged | -1 / -2 | -2, -2 |
| dragon | claims superiority, demands | 1 / 2 / 3 | 2, 2 |
| unicorn | shields an innocent at a cost | 1 / 2 | **4**, 2 |
| unicorn | torture for information | -1 / -2 | -1, -1 |
| wraith | a kill | 1 | 1, 1 |
| wraith | heals an ally | -1 | -1, -1 |
| wraith | accepts a surrender | -1 | -1, -1 |
| sphinx | scouts first | 1 / 2 | 2, 2 |
| sphinx | drinks an unknown potion | -1 / -2 | -1, -1 |
| djinni | frees a captive | 1 | 1, 1 |
| djinni | a deal with no terms | -1 | -1, -1 |
| mimic | disguise, blends in | 1 / 2 | 2, 2 |
| harpy | sings to lure into a trap | 1 / 2 | 2, 2 |
| harpy | force over words | -1 | -1, -1 |
| pixie | an outlandish solution | 1 / 2 | 2, 2 |
| pixie | breaks a promise | -1 | **1**, **1** |
