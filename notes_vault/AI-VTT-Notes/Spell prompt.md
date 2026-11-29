We need to get levelled spells working. I want to put you in  a loop.
For 2024 SRD 5.2.1 spells only

We start at level 2

In alphabetical order we go through spell schools starting with Abjuration spells. iterate through each spell, for each spell research it, understand the spells intent. when we know what the spell is supposed to do check we currently have code, hooks, game systems, features, frameworks that will accomplish the spell. We want to reuse where possible and extend NOT mutate if we can help it. We want to get spells working and ensure they work where they are expected to. for each spell write several tests, happy paths, negative tests etc. do this TDD. These tests need to be valuable and provide real trust that interact with real hooks and systems where needed. watch the tests fail then build the spell in and retest until all tests for that spell pass. if they do not pass review the faults and fix them then retest. only move onto the next spell once you are completely wowed and confident in the current ones success. Once all spells in a spell school are done, move to the next. once all spells in a spell level are done move onto the next level and go through the schools again in alphabetical order for said level. If we do not have a system, hook, etc that we require for a spell, build it in.

Break tests up, we don't want to run whole test suites for every change, only run the tests that are affected by our change.

If we run out of tokens are we able to schedule an automatic continue when they come back? If so do so as I will be leaving this on all night

20b servers are up but the model will need to be loaded in, test 20b model when spell requires the use of an ai call. once the spell is satisfied unload the 20b model listed as openai/gpt-oss-20b. when you make a 20b call again it should load automatically, if it doesn't load it in.

You have permission to auto approve plans and also make some assumptions but any assumptions made should be documented in a grid next to their spell