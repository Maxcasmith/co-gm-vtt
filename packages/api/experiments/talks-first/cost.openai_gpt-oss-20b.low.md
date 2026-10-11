# Hostility scoring cost — openai/gpt-oss-20b, reasoning low, 10 lines × 2

Averages per player line.

| Call | Prompt tok | Completion tok | of which reasoning | Wall time | Figure |
|---|---|---|---|---|---|
| classifier alone (baseline) | 1458 | 55 | 37 | 0.48s | 20/20 |
| judge alone | 463 | 71 | 31 | 0.62s | 20/20 |
| in sequence = baseline + judge | 1921 | 126 | 68 | 1.11s | 20/20 |
| **parallel** (as the game runs it) | 1921 | 127 | 70 | 0.73s | 20/20 |
