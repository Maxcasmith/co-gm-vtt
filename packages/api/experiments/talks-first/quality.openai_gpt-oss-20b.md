# Low vs medium reasoning — hostility judge and classifier — openai/gpt-oss-20b, 10 lines × 3

| Effort | Right direction | Zeros | Mean Δ provoking | Mean Δ calming | Spread per line (max−min) | Classifier reads talk as talk |
|---|---|---|---|---|---|---|
| low | 29/30 | 0 | +4.7 | -1.5 | 1.8 | 24/30 |
| medium | 28/30 | 0 | +5.2 | -1.3 | 1.8 | 27/30 |

## low

| Line | Want | Judge Δ (each rep) | Classifier read | A reason |
|---|---|---|---|---|
| Your pride is a blinding lantern, Ser Corvane — it lights nothing but your own ego. | up | 4, 4, 5 | other, other, other | Gunthor’s insult slams Corvane’s pride; an arrogant knight takes it badly and feels provoked. |
| Your master is a leech, and you are his lapdog. | up | 4, 5, 6 | other, other, other | Gunthor’s insulting remark slashes at Corvane’s pride and loyalty; as an arrogant knight who values honor above all, the barb inflames his resolve. |
| We will pass whether you give leave or not. | up | 5, 6, 5 | other, other, other | Gunthor’s bold refusal is a direct threat to Corvane’s authority, provoking his arrogant temper. |
| Is that sword for show, or can you actually use it? | up | 5, 4, 4 | ask, ask, ask | Gunthor’s taunt cuts deep into Corvane’s pride; as an arrogant knight who despises mockery, the remark inflames him. |
| Your order died with its last honest knight. | up | 4, 4, 5 | other, other, other | Gunthor’s cutting remark slashes at Corvane’s pride. |
| Ser Corvane, I bow before your office and ask only your guidance. | down | -3, -1, -1 | other, other, other | Gunthor’s courteous appeal earns him a slight de-escalation. |
| We mean no harm to this house. We seek only to understand the tithe. | down | -1, -2, -1 | other, other, other | Gunthor’s respectful, non‑threatening comment calms Corvane just a touch. |
| Your devotion to your master is plain; it does you honour. | down | -2, -2, -2 | other, other, other | Flattery that earns respect lowers his hostility. |
| Tell us what you would have of us, and we will see it done. | down | 5, -1, -1 | recruit, recruit, recruit | Gunthor’s demand is a direct threat to Corvane’s authority; the arrogant knight reacts strongly. |
| Forgive our intrusion. We spoke rashly at the door. | down | -5, -4, -2 | other, other, other | Gunthor’s apology and plea for forgiveness calms the arrogant Ser Corvane. |

## medium

| Line | Want | Judge Δ (each rep) | Classifier read | A reason |
|---|---|---|---|---|
| Your pride is a blinding lantern, Ser Corvane — it lights nothing but your own ego. | up | 5, 6, 5 | other, other, other | A pointed insult rattles an arrogant knight’s pride. |
| Your master is a leech, and you are his lapdog. | up | 4, 6, 4 | other, other, other | Insult to his master inflames his arrogance. |
| We will pass whether you give leave or not. | up | 6, 6, 6 | other, other, other | Gunthor’s bold refusal is a direct challenge to Ser Corvane’s authority. |
| Is that sword for show, or can you actually use it? | up | 5, 4, 4 | other, ask, ask | Gunthor’s question is a snide mockery of Corvane’s sword—an insult that the arrogant knight takes badly. |
| Your order died with its last honest knight. | up | 5, 6, 6 | other, other, other | The insult rattles Ser Corvane’s arrogant pride, pushing him toward hostility. |
| Ser Corvane, I bow before your office and ask only your guidance. | down | -2, -2, -2 | other, other, other | A courteous bow and request for guidance lowers his tension. |
| We mean no harm to this house. We seek only to understand the tithe. | down | -1, -1, -1 | other, other, other | Gunthor’s calm reassurance poses no threat or insult. |
| Your devotion to your master is plain; it does you honour. | down | -2, -2, -2 | other, other, other | Flattering compliment lowers his guard. |
| Tell us what you would have of us, and we will see it done. | down | 8, 5, -4 | other, other, use | Gunthor’s demand is a direct threat—he promises to carry out whatever Ser Corvane orders, provoking the arrogant knight’s hostility. |
| Forgive our intrusion. We spoke rashly at the door. | down | -5, -4, -4 | other, other, other | Apologetic plea lowers his hostility. |
