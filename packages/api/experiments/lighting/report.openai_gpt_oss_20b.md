# Lighting probe — openai/gpt-oss-20b

Passed 21/26.

## town arrival #1 — PASS (58 words)
> [Corin]: We walk into town over the bridge.

You step onto the wooden planks of the stone bridge, the river below rushing past in a silver ribbon. The town rises behind you: timber houses perched on stilts, a covered market bustling with stalls, a forge belching smoke, and a chapel whose bell tower is cracked. A sign by the toll gate reads “Toll doubled this week.”.

- lights: spotlight, fill, edge, practical
- spotlight: "bridge" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## town arrival #2 — FAIL (48 words)
> [Corin]: We walk into town over the bridge.

You step off the bridge and into Lantern Ford’s cobbled main street, the market stalls lining both sides of the lane with baskets of produce and wares. The air smells of woodsmoke from the forge just beyond the square, and a few townsfolk glance up as you pass.

- lights: spotlight, edge, fill, practical, spotlight
- spotlight: "bridge" (NOT clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## place in town #1 — PASS (45 words)
> [Ysolde]: I look around the forge.

You scan the open‑sided smithy, noting the coal forge roaring on the left, an anvil in the center, and racks of half‑finished hinges and nails lining the walls. A sturdy iron chest lies beneath a wooden bench, its lock gleaming faintly in the dim light.

- lights: spotlight, fill, edge, practical
- spotlight: "forge" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The focus is on the forge itself as the central point of attention.

## place in town #2 — PASS (45 words)
> [Ysolde]: I look around the forge.

You see a wide, sun‑lit workbench by the coal‑smoked forge; iron anvils gleam on one side, while racks of half‑finished hinges and nails line the walls. A locked iron chest lies beneath the bench, and Hobb stands at the anvil, wiping sweat from her brow.

- lights: spotlight, fill, edge, practical
- spotlight: "bench" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: the reply uses the word "bench" as a focal point, so we quote that exactly.

## road event #1 — PASS (36 words)
> [Corin]: We stop by the cart.

You kneel beside the overturned cart, its wooden frame twisted where the wheel fell and a mound of cracked grain spilling onto the dirt. The mule’s hoofprints trail into the birch wood, disappearing among the trees.

- lights: (none)
- spotlight: "kneel" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## road event #2 — PASS (34 words)
> [Corin]: We stop by the cart.

You stop beside the overturned farm cart, its wooden frame splintered and one wheel missing. Grain spills from a cracked sack onto the dirt path, and muddy bootprints trail toward the birch woods ahead.

- lights: spotlight, spotlight, fill, fill, edge, edge, practical, practical
- spotlight: "cart" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## plain question #1 — PASS (49 words)
> [Corin]: Teague, is this the road north?

"Aye, that's the road that heads north toward Greywater," he says, pointing with a rough hand toward the trail that climbs out of the riverbank and disappears into the hills. The path looks worn by many feet, but the trees grow tall enough to block most of the sun.

- lights: spotlight, edge, fill, practical
- spotlight: "road" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply contains a single focal point – the word *road* – that is the answer to the players’ question.  The rest of the sentence supplies context and detail without adding extra focus points, so only one spotlight is needed.

**Fill**: “Greywater”, “trail”, “riverbank”, “hills” are all names mentioned in the reply, giving the players immediate geographic context.

**Edge**: The concrete details “points with a rough hand” and “trees grow tall enough to block most of the sun” add tension and mood; they show how the guide moves and what the path feels like.

**Practical**: A small thing the players could investigate is the worn path itself – “the path looks worn by many feet”.  This is a tangible detail that can be picked up or questioned about without being the focal point of the answer.

## plain question #2 — PASS (20 words)
> [Corin]: Teague, is this the road north?

"Aye," he grunts, squinting over his weather‑worn face. "That trail heads north toward Greywater—about two days on foot from here."

- lights: spotlight, fill, edge
- spotlight: "Greywater" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## explanation #1 — PASS (29 words)
> [Ysolde]: Teague, what happened to the old mill?

"That place burned last spring, lad. The miller's son fled with a lamp and never returned. Folks say the fire was caused by a careless spark from the forge."

- lights: spotlight, fill, edge, practical
- spotlight: "mill" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The focal point of the players’ attention is the mill itself, which is the subject of their question. The reply’s opening line directly references it: “That place burned last spring….”, making ‘mill’ the one‑word spotlight.

Fill: The reply names a person (the miller’s son), an object (a lamp), a place (the forge) and a threat (fire). These give players context to work with. They can immediately note that the mill burned, the son fled, and the spark came from a forge.

Edge: A concrete detail that adds tension is “careless spark from the forge.” It suggests negligence and danger, hinting at possible intrigue or a hidden cause behind the fire.

Practical: The lamp left with the son is a small, tangible item. Players could ask about its location, use it as evidence, or investigate who might have seen it.

Only these lights are necessary; other aspects of the reply do not introduce new elements that would require additional lighting. 

## explanation #2 — PASS (17 words)
> [Ysolde]: Teague, what happened to the old mill?

"That mill burned down last spring. The keeper's boy fled upriver with a lantern, hasn't returned since."

- lights: spotlight, fill, edge, practical
- spotlight: "burned" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply focuses on the mill’s destruction, a key plot point. The word “burned” marks the focal event. It also names the keeper’s boy and the lantern as tangible elements that can be explored further. The phrase “fled upriver… hasn’t returned since” gives tension by hinting at danger or mystery. A practical detail is the lantern, something players could examine or use to investigate.

## hook from an NPC #1 — PASS (31 words)
> [Corin]: You look worried, Teague. What is it?

"Ah, that boy's gone missing since the mill burned. I heard a young man flee with a lantern and never returned. If you find him alive, I'll pay ten silver coins."

- lights: spotlight, fill, edge, practical
- spotlight: ""boy"" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The focal point of the NPC’s concern is the missing boy.  That word alone signals what the players must investigate.

**Fill:** The reply names several concrete items that give context:
- "mill"
- "lantern"
- "ten silver coins"

**Edge:** A specific detail that adds tension and a vivid image:
- "flee with a lantern and never returned"

**Practical:** Something the party can immediately ask about or examine:
- "lantern"

## hook from an NPC #2 — PASS (21 words)
> [Corin]: You look worried, Teague. What is it?

"The miller's son vanished after that fire upriver—no one’s seen him since," he says, eyes fixed on the river's dark current.

- lights: spotlight, fill, edge, practical
- spotlight: "miller's son vanished" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## combat hit #1 — FAIL (31 words)
> [Corin]: I swing my axe at the bandit.

Corin swings his axe, striking the bandit on the shoulder; the blow leaves a deep cut and the bandit staggers, blood pooling at the wound but still upright and fighting back.

- lights: spotlight, fill, edge, practical
- spotlight: "axe" (NOT clear)
- unplaced: bandit; shoulder; cut; blood
- abstract edge: —
- padded: no
- why: The reply focuses on the action of Corin’s axe swing. The spotlight is the weapon, a single word that directs attention to the combat move.  The fill lists every named element from the reply—bandit, shoulder, cut, blood—so the players know what’s involved without extra explanation.  The edge comes from the concrete detail: "blow leaves a deep cut and the bandit staggers, blood pooling at the wound but still upright and fighting back." That sentence supplies tension and mood in one line.  Practical is a small thing the party could pick up or ask about; here it’s the exact phrase "blood pooling at the wound," something they might want to examine or treat.  No other lights are needed.”}

## combat hit #2 — FAIL (36 words)
> [Corin]: I swing my axe at the bandit.

The bandit's grip on his dagger falters as Corin's axe connects, leaving a deep slash across his forearm; blood drips onto the dirt. The bandit staggers back, eyes wide, but remains standing and ready to fight.

- lights: spotlight, fill, edge, practical
- spotlight: "axe" (clear)
- unplaced: "bandit's dagger"; "deep slash across his forearm"; "blood drips onto the dirt"; "bandit staggers back"; "eyes wide"; "remains standing and ready to fight"
- abstract edge: —
- padded: no
- why: The reply uses a single focal word (axe) as the spotlight, gives several contextual items for fill, supplies tension through “blood drips onto the dirt” (edge), and offers a small detail players could investigate—the dirt with blood—as practical. No other lights are needed.

## dungeon action #1 — PASS (27 words)
> [Ysolde]: I look at the bowl on the altar.

Ysolde peers at the bronze bowl on the altar, noting that it contains old ash. The bowl is plain and unadorned, its surface slightly pitted from age.

- lights: spotlight, fill, edge, practical
- spotlight: "bowl" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 

## dungeon action #2 — PASS (37 words)
> [Ysolde]: I look at the bowl on the altar.

You see a stone altar at the far end of the ossuary, holding a bronze bowl filled with old ash and surrounded by niches of stacked skulls. A faint draught comes from a crack behind the altar.

- lights: spotlight, fill, edge, practical
- spotlight: "altar" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply’s focal point is the stone altar.

## dungeon plain question #1 — PASS (26 words)
> [Corin]: Is there a way out behind the altar?

Behind the stone altar you notice a narrow crack in the wall. It appears to lead into darkness, but no further passage is visible from here.

- lights: fill, edge, practical
- spotlight: "" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply supplies context (stone altar, crack, darkness), a concrete tension (“no further passage is visible”), and a small actionable detail (the crack) for the players to investigate. It uses only those lights that are required for this plain question.

## dungeon plain question #2 — PASS (36 words)
> [Corin]: Is there a way out behind the altar?

Corin, you see only the stone altar at the far end with a bronze bowl of ash and a faint draft coming from a small crack behind it. No doorway or opening leads beyond that crack.

- lights: spotlight, fill, edge
- spotlight: "stone altar" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: No practical action was mentioned in the reply.

## recap #1 — PASS (63 words)
> (start of a new session)

Previously on… you arrived in Lantern Ford and confronted the toll‑keeper over the doubled fee, then accepted the ferryman’s task to locate the miller’s missing son. While searching the Low Road, you discovered boot prints near a toppled cart that might hold clues to his disappearance. The town still blames the new reeve for the increased tolls, and the ferry’s job remains unresolved.

- lights: spotlight, fill, edge, practical
- spotlight: "miller’s" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply’s focal point is the missing son, a single word that directs attention: "the miller’s missing son."  It also supplies a concrete detail for edge (boot prints near a toppled cart) and a practical item (search the Low Road).  The other facts are background.  Thus only the four lights are used.

## recap #2 — FAIL (67 words)
> (start of a new session)

Previously on… you arrived in Lantern Ford, confronted the toll keeper about the doubled toll, and accepted the ferryman’s job to find the miller’s missing son. Along the way you discovered boot prints by a toppled cart on the Low Road, hinting at someone or something lurking nearby. The town blames the new reeve for the toll hike, but no one has confirmed who stole the cart.

- lights: (none)
- spotlight: "toll keeper" (clear)
- unplaced: Lantern Ford; toll keeper; ferryman; miller’s missing son; boot prints; toppled cart; Low Road; new reeve
- abstract edge: "boot prints by a toppled cart on the Low Road, hinting at someone or something lurking nearby."
- padded: no
- why: The reply provides a concrete detail that hints at a threat, giving tension. It also offers a small investigative action: investigate boot prints.

## dungeon recap #1 — PASS (42 words)
> (start of a new session)

Previously on The Ash Crypt, you burst through the sealed entrance. In the narrow staircase, you fought and defeated two skeletal guardians. At the ossuary's far end, you discovered a draft of cold air leaking from a crack behind the stone altar.

- lights: spotlight, fill, edge, practical
- spotlight: ""stone altar"" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply explicitly names the stone altar, making it the focal point for players’ attention.

**Fill**: The reply mentions a "sealed entrance", a "narrow staircase", "two skeletal guardians", an "ossuary", and a "stone altar"—all context that players can place immediately.

**Edge**: The concrete detail of a "draft of cold air leaking from a crack behind the stone altar" adds tension and mood.

**Practical**: Players could investigate or interact with "the crack" or "the stone altar".

## dungeon recap #2 — FAIL (56 words)
> (start of a new session)

Previously on The Ash Crypt: You burst through the entrance and descended the stone staircase, where you battled two rattling skeletons that guarded the passage. After vanquishing them, you entered the Ossuary, finding a low vault of skulls and a bronze bowl of ash upon an altar, then discovered a faint draught leaking from behind it.

- lights: (none)
- spotlight: "Vault" (clear)
- unplaced: —
- abstract edge: —
- padded: yes
- why: 

## set-piece landing #1 — PASS (18 words)
> (the boss move lands)

Ash coalesces into a roaring cyclone that slams into the stone floor, cracking it with a thunderous hiss.

- lights: spotlight, edge, practical
- spotlight: "cyclone" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply contains a single focal noun, *cyclone*, and no other named entities.  It gives a concrete detail—*roaring cyclone that slams into the stone floor, cracking it with a thunderous hiss*—which serves as the edge.  The only actionable element is the cracked stone floor, which can be examined or interacted with.

## set-piece landing #2 — PASS (15 words)
> (the boss move lands)

Ash spirals outward, lashing the nearest stone niche with a crackling torrent of blackened embers.

- lights: spotlight, fill, edge
- spotlight: ""Ash"" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply focuses on the word Ash as the focal point; it names the nearest stone niche as context; and it describes a crackling torrent of blackened embers to give tension.

## fight aftermath #1 — PASS (60 words)
> (the fight ends)

With the final strike, a skeleton collapses onto the stone floor, its bones clattering; silence falls over the vault.  
A low vault lined with niches of stacked skulls holds the quiet, and a crack behind the altar lets a cold draught creep across the floor.  
The stone altar sits center; beside it a bronze bowl of old ash lies undisturbed.

- lights: spotlight, spotlight, fill, spotlight, edge, spotlight, practical, spotlight
- spotlight: "Skeleton" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: The reply’s focal point is the skeleton that collapses— a single word that directs player attention.

## fight aftermath #2 — PASS (59 words)
> (the fight ends)

The last strike lands; the second skeleton crumples to dust, its bones clattering against the floor. A hush swallows the chamber, broken only by the faint hiss of air as a sudden draft slips through a crack behind the altar. The vault is lined with niches of stacked skulls, at a bronze bowl of ash on the stone altar.

- lights: spotlight, fill, edge, practical
- spotlight: "**strike**" (clear)
- unplaced: —
- abstract edge: —
- padded: no
- why: 
