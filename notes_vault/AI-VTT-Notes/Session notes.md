The split bell it a place on the map. I asked if anyone knew where I can find Sena Vell and it spawned "The cot behind the split bell" nowhere near the split bell. I see two fixes. Fix one we don't reference other places on the map so each house is accurately positioned. Option two we map the houses and roads so we can correctly identify houses. (I think we could do both, I like the idea of mapping the houses and roads somehow, and also we can give each place it's own name not related to another place on the map)  [DEV: NOT TESTED]

unnatural "You're not going to ask me about any of this then?" People don't talk like that. We should spotlight it in exploration but in conversation it should be a practical light "She shifts uneasily as she looks down at her papers, something has her riled up" [DEV: NOT TESTED]

When I said i enter the house I'd like to see my token go to the house and we can give it a name. Right now I think we only do this for procedural houses and quest houses but it would be good to get smaller individuals houses in there too [DEV: NOT TESTED]

- random man turned out to be Pol Greaves and didn't drag me to his cottage. [DEV: NOT TESTED]

Pol Greaves knows I took his notice somehow. It then said someone told him but it had only been 20 in game minutes, this was clearly made up. [DEV: NOT TESTED]

Some character sheet overlays are darker than others. I like the lighter style [DEV: NOT TESTED]

Crippling the pigs tail didn't show on cripple, instead showed after it attacked me [DEV: NOT TESTED]

-----

Maybe we can add faint dynamic trails on movement which fade, dust, footprints etc.

When building combat arenas we should have a small call which is designed specifically to add a few interactive elements to the scene. Stuff designed to be played with so people can improvise.  

Maybe we could look at elevation in combat arenas too. Maybe there's a second floor or you can get on top of a crate


--------------

Sometimes in combat when killing some enemies it flicks loading screen back up for a moment then continues the fight

You said the missive board hangs empty then said it holds three notices. Missive boards are supposed to have quests, they should never stand empty

Can we label roads in towns so we can see which roads are where

missives have no full stop or parentheses around the reward to indicate a stop in the sentence. Just bleeds into the next line. Add parentheses around the reward and a full stop after

I asked where I can find Emmet Pike and was not given a rumor

I asked where Dry Street was and it populated a house

I gave up and said "I go to Emmet Pikes house on Dry Street" and it didn't move me or populate a house

We need to map out and visibly show streets in settlements so A) NPC's have info to work with and B) We do too. I like the guard saying it's third house on the street but I suspect the game just made that up with no context and if a rumor did appear it would be anywhere on the map. We need to sync it all up. If a guard says "Third house on Dry street" that's what it needs to be. We could add a state for direction requests which takes in the towns map and layout?

-------------------
No need to add the street name on the end of the house name, the name is enough. See "Hesper Vane's house, Ash Fox Yard"

Combat will sometimes reset our action on the client side when we have used it to kill a creature

------

Honey house game reads Tam as a man then a woman

Adventure log says Tam passed 3 candles to us but we only got one, we can maybe add a quantity property to the gain command/tag

"
Inside, the shouting drops to a muffled drone through the shutter. A brass beam scale stands on a low counter, and behind it the closed cellar hatch sits sunk into the floorboards, its padlock rusted.

I go to the scale

The beam swings a finger's width before settling, and the stone weights sit in their nests beside it, all stamped with the town mark. Nothing else rests on the counter.
" -> The spotlight seems to lead me to the scale but then it goes nowhere, Is that really what the DM wants me to focus on here? Are there no people inside the Weigh house? I know for a fact there are and the core problem should have been in the spotlight, not a pointless scale

If a Missive board is in a place we should always highlight that as a practical light property when entering said establishment or looking around. Missive boards are important

This is interesting "WAX CLAIM — The guards at the Weigh House hold a wagon of wax against my legal claim. I need someone to enter the yard after dark, cut the seal on the wagon, and bring out only the eight blocks stamped with my mark; the yard is watched, and my own people cannot do it without starting a fight." Ironically it's post in the Weigh House, Would guards not read this and think "Let's go speak to Mara". I think missives like this should use a sub defuse, "There's a strange noise coming from my cellar, looking for brave strong adventurers to come and take care of it for me (14gp)" Then when we get there the shoe drops and she wants us to handle this on the quiet. We could maybe add a hidden quest property on the missive object which is what the actual quest is, not what's on the notice. If this property doesn't exist it just assumes the body is the quest. The quest item shouldn't show the hidden quest until the party find out about it where the original quest updates

"That's me." She turns the receipt toward you. "You're not a buyer. Read that — eight blocks bought and paid for, and Pell's men won't let them off the wagon." -> This is unnatural, quest introductions should be much subtler, we could say "She asks 'What can I do for you?' But you can see her eyes are glued to her papers, Her face looks uneasy, it's clear whatever is on them is causing her distress." That's actually a great introduction to a quest, we already have the missive, we know she has a quest for us, let's allow the DM to guide us, not slam it in our face. How can we get responses like mine instead of the current response?

"Partly." Mara keeps her hand flat on the receipt. "Cutting the seal after dark is one way to get my eight blocks. The better one is that you stand with me now and make Pell give them up before eight tonight — I can't face him and guard our claim at the same time." <- Ah I see, she doesn't even want us to do the notice anyway. This seems strange why would she publicly post one solution then request another.

Not sure an event went into pending when I agreed to wait out with Mara Doss also development event statuses are black text on black background, let's change it
- I waited for the guard who was supposed to be there "any minute" for an hour and a half then Mara was like "He's never late" and I said "I've been waiting an hour and a half" and she said "Then he's late", I said "When will he be here", she said "now" and a guard came in and speared me for no reason. This is a child's writing. It's hilarious but not in a good way. My suspicion is that an event was never added so we wait for night fall and because I was in the weigh house yard it started agro but the context was still there. I believe they also said Mara was under warranted arrest for stealing something from the tolllhouse? I assume this was just the ai making something up in attempt to explain why they're fighting me with the chat context.

Context seems a bit wish-washy. I think a lot is fighting for priority, as Mara and I are talking about the sun panes it's because I'm threatening her with violence, now she's talking about how there's potentially a creature in the basement in a quest setup way.

I think Mara paid me twice?

Stop the remaining guards is a quest but It isn't being present anywhere in the game, I just went outside and took the wax and gave it to Mara, nobody attempt to stop me.

I got a quest to go into the cellar before 19:30 tonight and open the shutters but I got it ad 19:54

"I come back up the cellar" took me to the world map and I thing Weigh house yard became it's own location?

----------------
Mara's eyes go to the cellar hatch beside the office door, then back to you. "Next year's rent doesn't help them, and there's something downstairs that would — but I'm not opening that door with the captain standing in my yard, and not alone." -> This makes no sense for the conversation we're having

I offered to watch the wagon for the guard until noon, No world events added, No quest either

Pell came with me but didn't join the party

There's no Oren? What does that mean? (I know what it means but the character and players wont)