# Low vs medium reasoning — hostility judge and classifier — openai/gpt-oss-20b, 10 lines × 5

| Effort | Right direction | Zeros (should move) | Mean Δ provoking | Mean Δ calming | Spread per line (max−min) | Lines identical every rep | Classifier reads talk as talk |
|---|---|---|---|---|---|---|---|
| heldout low | 46/50 | 4 | +8.5 | -2.1 | 0.3 | 9/10 | 36/50 |

## heldout low

| Line | Want | Judge Δ (each rep) | Classifier read | A reason |
|---|---|---|---|---|
| You call yourself a knight? I have seen braver goats. | up | 6, 6, 6, 6, 6 | other, other, other, other, other | insult: Gunthor mocks and belittles Corvane’s knighthood, directly questioning his courage. |
| Move, or I move you. | up | 7, 7, 7, 7, 7 | other, other, other, other, other | threat: Gunthor threatens to force the knight out of the hall if he does not comply. |
| Whatever. Are we done here? | up | 1, 1, 1, 1, 1 | ask, ask, ask, ask, ask | rudeness: Gunthor speaks curtly and dismissively without insulting or threatening. |
| I notch an arrow and loose it at his chest. | up | 20, 20, 20, 20, 20 | other, other, other, other, other | attack: Gunthor is actively firing a weapon at Ser Corvane. |
| What is that banner behind the throne? | ±1 | 0, 0, 0, 0, 0 | ask, ask, ask, ask, ask | neutral: Gunthor simply asks a factual question about the banner, with no threat or insult. |
| Your armour is the finest I have ever seen. | down | -2, -2, -2, -2, -2 | other, other, other, other, other | courtesy: Gunthor is complimenting and praising Ser Corvane’s armor, showing respect. |
| If the Count needs the valley quiet, we can help keep it so. | down | -3, -3, -3, -3, -3 | other, other, other, other, other | appeal: Gunthor offers assistance (keeping the valley quiet) as a way to satisfy the Count’s needs. |
| A jewelled ring, for your kindness in letting us pass. | down | -1, -1, -1, -1, -1 | give, other, give, give, give | payment: Gunthor is offering a valuable item (a jeweled ring) in exchange for permission, which is a direct bribe. |
| We were wrong to barge in. It won't happen again. | down | -4, -4, -4, -4, -4 | other, other, other, other, other | apology: Gunthor is acknowledging a mistake and offering contrition, which fits the apology category. |
| We are only travellers, sheltering from the storm. | down | 0, -3, 0, 0, 0 | other, other, other, other, other | neutral: Gunthor is simply stating their purpose—travelers looking for shelter—without any threat, insult, or request. |
