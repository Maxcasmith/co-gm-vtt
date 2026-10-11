# Hostility scoring cost — openai/gpt-oss-20b, reasoning medium, 10 lines × 2

Averages per player line.

| Call | Prompt tok | Completion tok | of which reasoning | Wall time | Figure |
|---|---|---|---|---|---|
| classifier alone (baseline) | 1458 | 158 | 139 | 1.13s | 20/20 |
| judge alone | 463 | 296 | 260 | 1.86s | 20/20 |
| in sequence = baseline + judge | 1921 | 454 | 400 | 2.99s | 20/20 |
| **parallel** (as the game runs it) | 1921 | 455 | 400 | 2.24s | 20/20 |
