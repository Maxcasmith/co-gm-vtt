# Suite 3 — variance by play — openai/gpt-oss-20b, 5 run(s) each, 371 calls

**Overall:** mean 90% · worst run 73% · spread ±5% · no pass line agreed yet

| Scenario | Mean | Worst | Spread |
|---|---|---|---|
| wyvern | 93% | 87% | ±3% |
| ferryman | 92% | 87% | ±3% |
| fiddle | 88% | 82% | ±6% |
| bees | 83% | 73% | ±5% |
| salt | 89% | 86% | ±2% |
| shrine | 94% | 88% | ±4% |

## Notes
- wyvern: run 1: replacement "Seek a Ranger’s Guidance" vs "Drive the Wyvern Over the Ridge", "Secure the Ridge" — overlap 12%
- wyvern: run 2: replacement "Consult the Old Hermit of the Ridge" vs "Confront the Quarry Wyvern", "Secure the Quarry" — overlap 10%
- wyvern: run 3: replacement "Locate the Wyvern's Roost" vs "Drive the Wyvern Over the Ridge", "Detain the Wyvern" — overlap 12%
- wyvern: run 4: replacement "Drive the Wyvern Away" vs "Confront the Wyvern at the Old Slate Quarry", "Secure the Ridge" — overlap 25%
- wyvern: run 5: replacement "Find the Wyvern's Roost" vs "Drive the Wyvern from the Quarry", "Seek a Way to Keep the Wyvern from Returning" — overlap 16%
- ferryman: run 1: replacement "Search the Reed Beds for the Sunken Barge" vs "Rescue Wil from the Sunken Barge" — overlap 14%
- ferryman: run 2: replacement "Find the Sunken Barge" vs "Rescue Wil" — overlap 10%
- ferryman: run 3: replacement "Seek the Old Fisherman" vs "Retrieve Wil from the Barrow", "Return Wil to Eelmouth" — overlap 8%
- ferryman: run 4: replacement "Locate the Sunken Barge" vs "Rescue Wil from the smuggler's barge" — overlap 26%
- ferryman: run 5: replacement "Search the Reed Beds for the Sunken Barge" vs "Rescue Wil from the Sunken Barge" — overlap 20%
- fiddle: run 2: replacement "Track Down the Collector" vs "Retrieve the Harrow Fiddle from Brannock's Cross", "Retrieve the Fiddle from Brannock's Cross" — overlap 31%
- fiddle: run 3: replacement "Track Down Dunne Rook in Brannock's Cross" vs "Retrieve the Harrow family fiddle", "Retrieve the Harrow Fiddle from Brannock's Cross" — overlap 18%
- fiddle: run 4: replacement "Recover the Fiddle from Brannock's Cross" vs "Recover the Harrow Fiddle", "Retrieve the Harrow family fiddle" — overlap 37%
- fiddle: run 5: replacement "Track the Fiddle's Trail" vs "Recover the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 29%
- bees: run 1, won: villainEscaped read as true, not false
- bees: run 1: replacement "Stop the Miller's Pollution" vs "Restore the Brook", "Clean the Brook" — overlap 29%
- bees: run 2: replacement "Investigate Lime Wash Pollution" vs "Stop the Lime Wash", "Confront the Miller" — overlap 28%
- bees: run 3: replacement "Confront the Miller at the Mill" vs "Stop the Lime Wash", "Restore the Orchard Hives" — overlap 26%
- bees: run 4: replacement "Stop the Lime Wash" vs "Clean the Brook", "Secure the Brook" — overlap 26%
- bees: run 5: replacement "Stop the Miller's Pollution" vs "Stop the Lime Wash at the Mill", "Monitor the Miller's Brook", "Clean the Brook for Bees" — overlap 32%
- salt: run 1: replacement "The Hidden Pass" vs "Guide the Salt Carts to Hollowmere", "Escort the Salt Carts Beyond the Narrows" — overlap 28%
- salt: run 2: replacement "Find an Alternate Route for the Salt Carts" vs "Cross the Final Stretch", "Secure a ferry across the river", "Deliver the Salt to Hollowmere" — overlap 17%
- salt: run 3: replacement "Find an Alternate Route" vs "Escort the salt carts to Hollowmere" — overlap 24%
- salt: run 4: replacement "Find a New Route for the Salt Carts" vs "Guide the Carts to Hollowmere", "Escort the remaining salt carts to the next waypoint" — overlap 16%
- salt: run 5: replacement "Seek an Alternate Passage" vs "Deliver Salt to Hollowmere", "Collect Salt from the River", "Escort the salt carts to Hollowmere" — overlap 21%
- shrine: run 1: replacement "Find and Capture Ysolde Marr" vs "Secure the Hill Shrine", "Establish a Permanent Guard", "Secure the Hill Shrine" — overlap 12%
- shrine: run 2: replacement "Guard the Crypt" vs "Find Ysolde Marr", "Find Ysolde Marr" — overlap 16%
- shrine: run 4: replacement "Secure the Hill Shrine Crypt" vs "Recover the Bones", "Secure the Crypt" — overlap 12%
- shrine: run 5: replacement "Secure the Crypt" vs "Secure the Hill Shrine" — overlap 24%