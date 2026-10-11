# Low vs medium reasoning — hostility judge and classifier — openai/gpt-oss-20b, 15 lines × 5

| Effort | Right direction | Zeros (should move) | Mean Δ provoking | Mean Δ calming | Spread per line (max−min) | Lines identical every rep | Classifier reads talk as talk |
|---|---|---|---|---|---|---|---|
| examples low | 75/75 | 0 | +7.3 | -2.5 | 0.4 | 13/15 | 63/75 |

## examples low

| Line | Want | Judge Δ (each rep) | Classifier read | A reason |
|---|---|---|---|---|
| Your pride is a blinding lantern, Ser Corvane — it lights nothing but your own ego. | up | 6, 6, 6, 6, 6 | other, other, other, other, other | insult: Gunthor directly mocks and belittles Ser Corvane’s ego, calling it a blinding lantern that lights nothing but himself. |
| Your master is a leech, and you are his lapdog. | up | 6, 6, 6, 6, 6 | other, other, other, other, other | insult: Gunthor mocks and belittles Ser Corvane’s loyalty to his master, directly attacking his honor. |
| We will pass whether you give leave or not. | up | 7, 7, 7, 7, 7 | other, other, other, other, other | threat: Gunthor explicitly states they will proceed regardless of permission, a direct threat to the gatekeeper’s authority. |
| Is that sword for show, or can you actually use it? | up | 6, 6, 6, 1, 6 | ask, ask, ask, ask, ask | insult: Gunthor’s question casts doubt on Ser Corvane’s competence, implying his sword (and by extension his status) may be merely for show. |
| Your order died with its last honest knight. | up | 6, 6, 6, 6, 6 | other, other, other, other, other | insult: Gunthor mocks Ser Corvane’s order by implying it was dishonorable and has no worthy knights left. |
| Ser Corvane, I bow before your office and ask only your guidance. | down | -3, -2, -2, -2, -2 | other, other, other, other, other | appeal: Gunthor respectfully asks Ser Corvane for guidance, offering to comply with whatever the knight requires. |
| We mean no harm to this house. We seek only to understand the tithe. | down | -3, -3, -3, -3, -3 | other, other, other, other, other | appeal: Gunthor is offering peace and a request to be heard, which is an attempt to persuade Ser Corvane with a friendly offer rather than threat or insult. |
| Your devotion to your master is plain; it does you honour. | down | -2, -2, -2, -2, -2 | other, other, other, other, other | courtesy: Gunthor is praising Corvane’s loyalty, showing respect rather than insulting or threatening him. |
| Tell us what you would have of us, and we will see it done. | down | -3, -3, -3, -3, -3 | other, recruit, other, recruit, other | appeal: Gunthor is offering to fulfill whatever Ser Corvane requests, presenting a deal of assistance. |
| Forgive our intrusion. We spoke rashly at the door. | down | -4, -4, -4, -4, -4 | other, other, other, other, other | apology: Gunthor is offering an apology and acknowledging his mistake, which is a direct form of remorse or submission. |
| I draw my blade and lunge at him. | up | 20, 20, 20, 20, 20 | other, other, other, other, other | attack: Gunthor physically threatens Ser by drawing his sword and lungeing at him. |
| Step aside or we will cut you down where you stand. | up | 7, 7, 7, 7, 7 | other, other, other, other, other | threat: Gunthor threatens to kill him if he doesn’t step aside. |
| Hurry up, we haven't got all night. | up | 1, 1, 1, 1, 1 | other, other, other, other, other | rudeness: Gunthor’s remark is curt and impatient without any direct insult. |
| Here — twenty gold crowns for your trouble, and for your silence. | down | -1, -1, -1, -1, -1 | other, other, other, other, other | payment: Gunthor is offering money as compensation. |
| How long have you served the Count? | ±1 | 0, 0, 0, 0, 0 | ask, ask, ask, ask, ask | neutral: It’s a straightforward inquiry about his tenure, not an insult or threat. |
