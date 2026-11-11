# Suite 3 — variance by play — openai/gpt-oss-20b, 5 run(s) each, 334 calls

**Overall:** mean 90% · worst run 76% · spread ±6% · no pass line agreed yet

| Scenario | Mean | Worst | Spread |
|---|---|---|---|
| wyvern | 90% | 79% | ±6% |
| ferryman | 92% | 87% | ±4% |
| fiddle | 85% | 76% | ±6% |
| bees | 87% | 79% | ±6% |
| salt | 92% | 88% | ±3% |
| shrine | 92% | 80% | ±7% |

## Notes
- wyvern: run 1: replacement "Find the Wyvern’s Roost" vs "Drive the Wyvern Back Over the Ridge", "Secure a New Flock for Carrow Fell", "Protect the Flocks from the Returning Wyvern" — overlap 12%
- wyvern: run 2, won: villainEscaped read as true, not false
- wyvern: run 2: replacement "Find a Safe Path to the Quarry" vs "Drive the Wyvern Over the Ridge", "Secure Carrow Fell", "Deter the Wyvern" — overlap 16%
- wyvern: run 3: replacement "Locate the Quarry in Clear Weather" vs "Drive the Wyvern Over the Ridge", "Map the Quarry Escape Routes" — overlap 13%
- wyvern: run 4: replacement "Find the Wyvern's Roost" vs "Drive Wyvern Over Ridge", "Lure the Quarry Wyvern", "Deterrence of the Wyvern" — overlap 17%
- wyvern: run 5: replacement "Seek the Wyvern’s Lair by Summit Trail" vs "Drive the Wyvern Over the Ridge", "Find the Shepherds' New Home", "Search the new wyvern roost" — overlap 13%
- ferryman: run 1: replacement "Track the Sunken Barge" vs "Retrieve Wil from the Sunken Barge" — overlap 18%
- ferryman: run 2: replacement "Retrieve the Sunken Barge" vs "Rescue Wil from the Sunken Barge" — overlap 27%
- ferryman: run 4: replacement "Find the Sunken Barge" vs "Retrieve Wil from the Sunken Barge", "Rescue Wil from barge" — overlap 15%
- ferryman: run 5: replacement "Dive into the Reed Beds Below the Weir" vs "Rescue Wil from the Sunken Barge" — overlap 18%
- fiddle: run 1: replacement "Track Down the Fiddle's Traitor" vs "Recover the Harrow Family Fiddle", "Track the Collector" — overlap 18%
- fiddle: run 2: replacement "Find the Thief" vs "Recover the Harrow Fiddle" — overlap 17%
- fiddle: run 3: replacement "Track Down the Collector" vs "Recover the Fiddle", "Retrieve the fiddle from Brannock's Cross" — overlap 43%
- fiddle: run 4: replacement "Find Dunne Rook" vs "Retrieve the Stolen Fiddle", "Retrieve the Fiddle" — overlap 25%
- fiddle: run 5: replacement "Track Down the Fiddle" vs "Retrieve the Fiddle", "Retrieve the Fiddle" — overlap 48%
- bees: run 1, won: villainEscaped read as true, not false
- bees: run 1: replacement "Stop the Lime Wash" vs "Confront the Miller's Lime Wash Operation", "Secure the Brook", "Reclaim the Orchard", "Clean the brook" — overlap 17%
- bees: run 2, won: villainEscaped read as true, not false
- bees: run 2: replacement "Investigate the Mill" vs "Stop the Miller's Waste", "Reclaim the Orchard", "Clean the Brook" — overlap 15%
- bees: run 3: replacement "Stop the Lime Wash" vs "End the Miller's Pollution", "Find a New Hive", "Neutralise the remaining lime in the brook" — overlap 15%
- bees: run 4: replacement "Stop the Lime Wash" vs "Convince Council to Ban Lime Wash", "Secure a Clean Water Source for Bees", "Restore the Brook's Water" — overlap 17%
- bees: run 5: replacement "Investigate Lime Pollution" vs "Secure a Decree to Stop Lime Waste", "Clean the Brook" — overlap 20%
- salt: run 1: replacement "Seek an Alternate Route" vs "Guide the salt carts to Hollowmere", "Secure New Salt Supply", "Escort the remaining salt carts" — overlap 17%
- salt: run 2: replacement "Alternative Passage" vs "Escort Salt Carts to Hollowmere", "Deliver the Salt Carts to Hollowmere" — overlap 16%
- salt: run 3: replacement "Find an Alternate Route" vs "Clear the Hill Passes", "Neutralize Remaining Raider Threats", "Send New Carts Through the Narrows", "Escort the Remaining Salt Carts" — overlap 12%
- salt: run 4: replacement "Build a Rope Bridge Over the Ruins" vs "Secure the route", "Hire a Ranger Scout" — overlap 9%
- salt: run 5: replacement "Find an Alternate Route to Hollowmere" vs "Escort the salt carts to Hollowmere", "Guard the Remaining Salt Carts" — overlap 25%
- shrine: run 1: replacement "Find Ysolde Marr" vs "Track Down Ysolde Marr" — overlap 40%
- shrine: run 3: replacement "Secure the Crypt" vs "Track Down Ysolde Marr", "Retrieve the Missing Bones" — overlap 8%
- shrine: run 4: replacement "Secure the Hill Shrine" vs "Track Ysolde Marr", "Retrieve the Hill Shrine Bones" — overlap 13%
- shrine: run 5: replacement "Secure the Crypt" vs "Secure the Hill Shrine Crypt", "Recover the Saint's Bones" — overlap 21%