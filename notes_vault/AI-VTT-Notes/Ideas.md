----
We can also look at events adding map tokens to settlements, We should also provide map tokens around settlements in general, adding more when buildings become discovered.

We should do a mobile version of this so people can play on their phones. no need to ensure shortcuts work, let's just ensure full combat works, character sheet and other game overlays etc.

We should smooth the lighting and the weather effects
We should add a group vote upon leaving town and leaving dungeons (I think we already have this)

The group vote call should remove the sidebar for all players

Can we click on the calendar image and have it show in an overlay that can be closed

----
### to check
Are BBEG milestone events published? We should get the first milestone event set at game start

Check what world map events we have going, what roll tables, do we have points of interest or just rumors and settlements


-----
### In dev

We could have tips appear on a timer for dungeon and encounter generation "Right click on an enemy token with an attack to access it's body parts list. Targeting different body parts will have a different effect on the creature" Something like that. Along with a slideshow of art so we're not just stuck looking at a Generating overlay for a while.

Transitioning to and from the loading screens could have a cool transition effect, See old turn based RPG stage change animations like pokemon, final fantasy, Even octopath traveler. A cool screen effect which transitions us between exploration, combat, and loading states

**Campaign Introduction** Similar to how we have dungeon storyboards I think we need campaign storyboards. Not a lot just 6 - 9 to give us an overview and intro to the world.

We should then fade to black and have some text fade in, wait a sec, then fade out "Let's meet our heroes" Then we enter character storyboards.

Finally we should show the campaign image.

I also think we should have an intro to any town so we're not just dumped in the middle of something. Veyr puts our starting location in the weigh house which is alright but why did we start here? What reason do our characters have to be here? We need a believable introduction to the town we're in and whilst we explore it we find the wagon of wax at the weigh house

A side note is maybe we should create event areas in town that have this happening. Perhaps on campaign gen we supply the world events from the quests or vice versa so the game immediately knows what the events are/ when they end. In the case of the wax wagon we'd need a fired event to say the wagon has stopped at the weigh house, plus what quest it's related to. we also need another scheduled event to remove the wagon. Something like that. If we initiate the game with this setup then we have structure right from the start and there's no risk of early breaks

For multiple people messaging the VDM all repeatedly in the same group we currently have a throttle to help group things together. If messages aren't sent within the throttle can we actually run a hold on the output until all messages are resolved then send a final very cheap call with only the visible output of all the calls and a very short input instruction to blend them together seamlessly in a way that is clear and easy to understand. It's a bit longer on the wait but it prevents the plethora of output batches that occur. We could also have a pip for each request present (Only if multiple), red until we get a response where it goes green. We can limit concurrent calls to 3. disabling input and enter for everyone if 3 requests are currently sent until the response comes back. (items that send during throttled threshold I think should count as one since they fall under one call). Keep the pips easy to see and ensure they don't break styling.

Can we have the narrator in AI workflows be a global narrator. If narration ai enabled in AI workflows can we show a section in Game settings for a narrator dropdown set to "global narrator"

In Veyr c3 you'll notice there was a moment where all I did was say "Yeah!" and "You tell em!". for moments where I don't need to input we should find a way to allow the story to unravel without my input. Maybe a sequence of cutscene based fetch requests, means we wouldn't need to have all the character prompts or input. we could have a much shorter input mostly narrative to help the scene move forward without player interaction.

Can we change voice mid stream? For quoted dialogue use the npc voice, otherwise use narrator. Instead of having it change narrator on "speaking as"