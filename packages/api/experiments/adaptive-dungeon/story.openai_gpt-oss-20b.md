# Story pass — production code on openai/gpt-oss-20b


### run — 66s

**Core:** The Pale Count, bound to a black onyx pendant in his coffin, feeds the valley’s souls by turning each new moon's offering into a candle that powers a binding circle; when the anchor is broken or a candle extinguished, the cycle ends.

**Truths:**
- t1: The Black Onyx Pendant anchors the Pale Count's life to his coffin. [the-pale-count, count-s-coffin]
- t2: Each soul sent to Castle Black becomes a candle in the Solar, feeding the Tithe Ledger and binding the valley. [miller-s-daughter, tithe-ledger]
- t3: The silvered mace of the Dawn Priest is the only weapon capable of harming the Pale Count. [sun-silvered-mace, the-pale-count]
- t4: The Oubliette Key opens the gate to the Oubliette; freeing the Miller's Daughter requires it. [oubliette-key, miller-s-daughter]
- t5: The Soul‑Candle Circle in the Solar binds the Count's anchor; extinguishing a candle weakens him. [soul-candle-circle, the-pale-count]
- t6: Opening the Count's Coffin and removing the Black Onyx Pendant breaks his anchor, rendering him vulnerable. [count-s-coffin, black-onyx-pendant]

**Forces:**
- The Pale Count (bound) @ Great Hall: wants Keep feeding souls and maintain his anchor.; acts When the Tithe Ledger records a new soul, he summons his household to guard the coffins.
- Grave Sentinel (bound) @ Crypt: wants Protect the coffin and keep the anchor secure.; acts When a creature enters the Crypt, it attacks.
- Pit Gnawer (bound) @ Feeding Pit: wants Feed on intruders in the Feeding Pit.; acts When someone steps into the Feeding Pit, it attacks.
- Grave Hound (bound) @ Great Hall: wants Guard the coffin and maintain order.; acts When a creature enters the Crypt or Great Hall, it attacks.
- Undead Stallion (bound) @ Stables: wants Escape the stables and roam.; acts When the stable door opens, it gallops out.
- Husk Footman (bound) @ Great Hall: wants Guard the Great Hall.; acts When a creature enters the Great Hall, it attacks.
- Butcher Thrall (bound) @ Kitchen: wants Maintain the kitchen and feed intruders.; acts When a creature enters the Kitchen, it attacks.
- Chapel Wretch (bound) @ Chapel: wants Guard the chapel.; acts When a creature enters the Chapel, it attacks.
- Whispering Archivist (bound) @ Library: wants Protect the library.; acts When a creature enters the Library, it attacks.
- Pale Attendant (bound) @ Count's Bedchamber: wants Serve the Count and guard his bedchamber.; acts When a creature enters the Bedchamber, it attacks.
- Miller's Daughter (bound) @ Oubliette: wants Survive and escape.; acts When freed from the Oubliette, she will follow the party.

**Assets:**
- Oubliette Key (bound): rusted skeleton key used to open the oubliette gate.
- Vintage Rack (bound): sealed black wine bottle, may provide healing.
- Count's Coffin: silk‑lined coffin with dark valley soil, containing the Black Onyx Pendant.
- Jailer's Pouch (bound): set of manacle keys; 8 gold pieces.
- Nest of Funeral Cloth (bound): silver locket with wedding ring and gold coins.
- Tack Locker (bound): pair of silver horseshoes; 12 gold pieces in pouch.
- Count's Chamber Key (bound): heavy iron key on black ribbon.
- Hearth Coffer (bound): silver goblet etched with thorned rose; 24 gold pieces.
- Butcher's Block (bound): whetstone of unusual quality; a haunch of unidentifiable salted meat.
- Spice Cabinet (bound): stoppered vial of crimson liquid (healing potion); pouch of dried silverleaf.
- Sun‑Silvered Mace: silver mace etched with rising sun, blessed by dawn priests; can harm the Count.
- Tithe Ledger (bound): leather ledger listing names of souls sent to Castle Black; final page unfinished with miller's daughter name.
- Scrollcase (bound): scroll of protection from undead, tube capped in tarnished silver.
- Jewel Casket (bound): black pearl ring on bed of grey silk; heavy gold chain worth 50 gold pieces.
- Chest (bound): few silver coins.
- Soul‑Candle Circle: hundreds of pale candles burning with cold white flames, wax climbing upward.
- Pyramid of Black Bottles: leaning column of black bottles trembling on vibration.
- Flagstone at Pit Mouth: tilts underfoot with hollow click.
- Rust‑Flecked Portcullis: hanging above arch, counterweight chain frayed.
- Black Onyx Pendant: dark stone pendant, anchor of the Count.

**Threads rest on:** rescue → t4 | tithe → t2, t5 | count → t1, t3, t6 | priest → t3

**Triggers:**
- trigger-1: When the Oubliette Key is found, open the door to the Oubliette. — when `{"fact":"item_held","item":"Oubliette Key"}` then `[{"cmd":"DOOR","doorId":"c4024343-74b8-45e5-9403-0f9826e1390d","state":"open"}]`
- trigger-2: When the Miller's Daughter is freed from the Oubliette, she will follow the party. — when `{"fact":"npc_left","entityId":"6255fdcf-5fe2-4966-a9c7-6c636eb2fd36"}` then `[{"cmd":"MOVE","entityId":"6255fdcf-5fe2-4966-a9c7-6c636eb2fd36","roomId":"ca58941d-5ed9-421c-998e-fa11296c0917"}]`

### run — 63s

**Core:** The castle is a mausoleum for the valley’s souls; each new moon a villager becomes a candle that feeds an immortal Count whose heart is bound to a black onyx pendant.

**Truths:**
- t1: The Count's heart is anchored by a black onyx pendant buried in his coffin; removing or destroying the pendant breaks the anchor and ends his power. [a-coffin, f-pale-count]
- t2: Each soul sent becomes a candle in the Solar; candles feed the Count’s sustenance. [a-tithe-ledger, f-pale-count]
- t3: The silvered mace etched with a rising sun is the only weapon that can harm the Count. [a-sun-mace, f-pale-count]
- t4: The Oubliette holds the Miller's Daughter; if she dies there, she becomes next soul. [f-miller-daughter]
- t5: The Tithe Ledger records each soul; its final entry must be completed to end the cycle. [a-tithe-ledger, f-pale-count]
- t6: When all candles in the Solar are extinguished, the Count loses power and the castle falls into ruin. [f-pale-count]

**Forces:**
- Barrel-Bloated Ooze (bound) @ Wine Cellar: wants Consume spilled wine and any intruders; acts Moves toward living creatures in its room when disturbed
- Grave Sentinel (bound) @ Crypt: wants Protect the coffin of the Count; acts Attacks intruders in the Crypt and moves to Great Hall if the Coffin is disturbed
- Miller's Daughter (bound) @ Oubliette: wants Survive and escape the Oubliette; acts Flees when freed, remains trapped otherwise
- Pit Gnawer (bound) @ Feeding Pit: wants Feed on souls in the pit; acts Attacks anyone who enters the Feeding Pit
- Grave Hound (bound) @ Crypt: wants Guard the Crypt; acts Barks and attacks intruders in the Crypt
- Undead Stallion (bound) @ Stables: wants Run free; acts Races out of its stall when opened
- Husk Footman (bound) @ Great Hall: wants Maintain order in the Great Hall; acts Attacks intruders in the Great Hall
- Butcher Thrall (bound) @ Kitchen: wants Keep the kitchen clean; acts Attacks anyone who touches cooking utensils
- Chapel Wretch (bound) @ Chapel: wants Protect the chapel; acts Attacks intruders in the Chapel
- Whispering Archivist (bound) @ Library: wants Preserve knowledge; acts Moves into Library when books are read
- Pale Attendant (bound) @ Solar: wants Serve the Count in the Solar; acts Guard the candles and attacks those who approach them
- The Pale Count (bound) @ : wants Maintain the tithe and keep the candle burning; acts Appears in Great Hall when anchor is broken or candles extinguish

**Assets:**
- Oubliette Key: A rusted skeleton key used to unlock the Oubliette gate.
- Vintage Rack: A black wine bottle sealed with a thorned-rose sigil, containing ancient fermented blood.
- Count's Coffin: Silk-lined coffin filled with dark valley soil, still faintly warm; a black onyx pendant lies within the soil where a heart would lie.
- Jailer's Pouch: Set of manacle keys and eight gold pieces.
- Nest of Funeral Cloth: Silver locket, wedding ring, and 17 gold coins tangled in funeral cloth.
- Tack Locker: Pair of silver horseshoes and twelve gold pieces in a mouldering pouch.
- Count's Chamber Key: Heavy iron key on a black ribbon, used to open the Count’s private chambers.
- Hearth Coffer: Silver goblet etched with a thorned rose; 24 gold pieces inside.
- Butcher's Block: Whetstone of unusual quality and a haunch of salted meat.
- Spice Cabinet: Stoppered vial of crimson liquid (healing potion) and pouch of dried silverleaf.
- Sun-Silvered Mace: Silvered mace etched with a rising sun, hidden beneath the altar stone; folded prayer-scroll to the dawn lies nearby.
- Tithe Ledger: Leather ledger listing three generations of names, each annotated 'received'; final page unfinished.
- Scrollcase: Scroll of protection from undead; tube capped in tarnished silver.
- Jewel Casket: Black pearl ring on bed of grey silk; heavy gold chain worth 50 gold pieces.
- Chest: A few silver coins inside a small chest.

**Threads rest on:** rescue → t4 | tithe → t5, t2 | count → t1, t3, t6 | priest → t3

**Triggers:**
- trigger1: When the Oubliette Key is taken, open the gate to the Oubliette. — when `{"fact":"item_gone","item":"Oubliette Key"}` then `[{"cmd":"DOOR","doorId":"c4024343-74b8-45e5-9403-0f9826e1390d","state":"open"}]`
- trigger3: When the Silvered Mace is taken, the Grave Sentinel turns hostile. — when `{"fact":"item_held","item":"Sun-Silvered Mace"}` then `[{"cmd":"STANCE","entityId":"2d081c70-7ecd-4322-8a0f-1c583c38e72e","stance":"hostile"}]`
- trigger4: When the Miller’s Daughter leaves the Oubliette, its cell empties. — when `{"fact":"npc_left","entityId":"6255fdcf-5fe2-4966-a9c7-6c636eb2fd36"}` then `[{"cmd":"DETAIL","roomId":"eb273be8-29e3-4cd8-b170-b24052cc0159","text":"The cell is empty, the iron gate hanging open."}]`