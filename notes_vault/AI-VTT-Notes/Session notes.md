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

------------

Coll said his name was Pell then said "No sorry that's confusing", followed by his name is Coll.
I asked if he looks like part of the guards, The VDM said no. Then later I asked why he called himself Pell after he spoke about the guard captain and he said he serves under Pell. After that I challenged the VDM on this and it said "You're right". We could potentially have a triage call happen on batched messages every X minutes. or do a 2 pass in conversation to read responses and check there's something that could be added to entity files on the go so this doesn't happen.

Mara asks for an uprising against Pell as he's there arguing with her. Then the VDM doubled back and said they were apart, then double backed again and said they were. Do we need positioning facts?

My options for the Mara vs Edrin beeswax block quest feel like "FIGHT" or "GIVE UP". Saying "Nobody has clearance to allow us to give back the blocks" means I can't actually do anything but take it by force or say "Sorry Mara we can't do anything"

Duplicate quests for wax claim

Ifrit: 0 / 500 in black on resolve, use white text

Lot's of Cellar based missive notices.

I cast light using magic and got this "The light on your lamp flares up the aisle, and a tall, grey-skinned figure with long clawed hands steps out of the recess under the stairs into it. Its claws scrape the flagstones as it turns toward you, between you and the frames."

I also noticed this "The grey figure takes another step into the aisle, its claws spread wide, and the lamp light catches on its knuckles as it edges between you and the frames. Behind it, the candles around the drain still burn in a full circle." But no such creature exists on the map

I suspect the broken drain was supposed to summon the boss I defeated in the first instance but they were pulled out early for some reason

Oren didn't give me the gold, I had to ask. It then gave me it when I explicitly asked which is good, if we can get it right the first time though then that's what we want

I had to ask the DM to resolve a quest, that is one way to handle it for sure, if we can ensure this is automated that would be best. Maybe we can provide a button on quest to resolve. That way if the DM misses something we can manually resolve it. Show a modal confirmation on resolve so players know they may get locked out if they resolve an unresolved quest. We should inform the player why the button is there (back up in case the VDM misses the resolve que, It will not reward the players, they still need to talk to the VDM about it if the reward was missed)

8pm came around, the event should have fired and since I'm in the right place the VDM should be moving the story forward, not the player

Mara gave me 12 gp for standing with her? Double check that for me. I don't remember that being the arrangement

Failing an athletics check crashed the session for some reason. Check the logs are still there. I assume this just doesn't log them against end of session. We need a fallback in case a crash happens again so a session isn't lost

Remove "Generate Cover" button until after the campaign gen is done if there is still no image

"Before anyone called her a witch hunter, Cressida was simply Cress, the trapper’s daughter who brought rabbits and medicinal roots to the village market. She lived with her father and younger sister above a tannery, where the smell never quite left their clothes. Her father taught her to read tracks in wet ground and shoot a hand crossbow without startling everything in the wood; her sister stitched scraps into the purple, red, and black leathers Cress wore until the seams shone. With her silver hair tucked beneath a hood and her fair skin weathered by cold, she spent her days checking snares and saving enough coin to move them somewhere with clean water." <- appearance should be more an FYI to the backstory, not a real part of it. "She carries her sister’s last embroidery inside her jacket" <- this is fine. It's subtle, adds to the character. and not just listing things

backstories should add to characters goals automatically if one is present. Long term and unchangable

"Following the hammering up the lane, you find the wide doors black with forge smoke standing open on a lit forge. Inside, a broad-shouldered man in a leather apron sets down his hammer and looks up at you." <- I'm still on the alley, we need to identify where the issues potentially come from, what we play and what we see need to be synced up. 

"the man (Virtual DM)" see this is what happens when we're not synced up "the man" is not a good npc name

I tried writing multiple posts at the same time, saw no green or red pips next to DM typing to indicate the processing, I also got two responses back instead of the expected one

----------

"Burned into the plank, the letters read ORRIN HALLOW — the second line beneath it scorched away to a dark smear. A halfling foreman by the carts is still calling out weights. Actually — the plank hangs on this warehouse's front. The name on it is a person's, not the trade's." <- Actually? What do you mean Actually?