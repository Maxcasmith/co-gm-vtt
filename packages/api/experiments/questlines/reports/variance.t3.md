# Suite 3 — variance by play — openai/gpt-oss-20b, 5 run(s) each, 323 calls

**Overall:** mean 91% · worst run 68% · spread ±8% · no pass line agreed yet

| Scenario | Mean | Worst | Spread |
|---|---|---|---|
| wyvern | 94% | 91% | ±3% |
| ferryman | 90% | 86% | ±4% |
| fiddle | 93% | 83% | ±7% |
| bees | 80% | 68% | ±9% |
| salt | 89% | 85% | ±2% |
| shrine | 98% | 90% | ±4% |

## Notes
- wyvern: run 2: replacement "Track the Wyvern Over the Ridge" vs "Drive the Wyvern Over the Ridge", "Watch the Crag" — overlap 17%
- wyvern: run 3: replacement "Seek a New Trail" vs "Drive the Wyvern from the Quarry", "Survey the Ridge for Wyvern Activity" — overlap 17%
- wyvern: run 4: replacement "Secure the Fell" vs "Drive the Wyvern Over the Ridge", "Secure the Ridge" — overlap 15%
- wyvern: run 5: replacement "Find the Wyvern's Roost by Another Path" vs "Send the Wyvern Back Over the Ridge", "Keep the Wyvern at Bay" — overlap 16%
- ferryman: run 1: replacement "Interview the Riverfolk" vs "Rescue Wil from the Barge" — overlap 7%
- ferryman: run 2: replacement "Rescue Wil from the river hold" vs "Rescue Wil from the Sunken Barge", "Escort Wil back to Eelmouth" — overlap 24%
- ferryman: run 3: replacement "Locate the Smugglers’ Hold" vs "Rescue Wil from the Sunken Barge" — overlap 15%
- ferryman: run 4: replacement "Find the Smugglers’ Sunken Barge" vs "Rescue Wil from the Barge" — overlap 27%
- ferryman: run 5: replacement "Find the Sunken Barge" vs "Rescue Wil from the Barge" — overlap 24%
- fiddle: run 2: replacement "Locate the Fiddle’s Current Owner" vs "Retrieve the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 33%
- fiddle: run 3: replacement "Locate the Fiddle’s New Owner" vs "Recover the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 30%
- fiddle: run 4: replacement "Track down the Collector" vs "Retrieve the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 11%
- bees: run 1: replacement "Investigate Miller's Lime Dump" vs "Stop the Lime Wash Disposal", "Clean the Brook" — overlap 21%
- bees: run 2, won: villainEscaped read as true, not false
- bees: run 2: replacement "Stop the Miller's Lime Dump" vs "End the Lime Wash Pollution", "Clear the Lime from the Brook" — overlap 39%
- bees: run 3: replacement "Stop Lime Dumping" vs "Cease the Lime Poisoning", "Restore the Orchard Hives" — overlap 19%
- bees: run 4, won: villainEscaped read as undefined, not false
- bees: run 4: replacement "Locate a Replacement Beekeeper" vs "Stop the Lime Wash", "Restore the Bee Hives" — overlap 16%
- bees: run 5, won: villainEscaped read as true, not false
- bees: run 5: replacement "Investigate the Miller's Lime Wash" vs "Stop Lime Pollution", "Clean the Brook for Bees" — overlap 29%
- salt: run 1: replacement "Find an Alternate Route Through the Hills" vs "Secure the route to Hollowmere", "Secure a New Convoy" — overlap 30%
- salt: run 2: replacement "Find a detour past the Narrows" vs "Escort the Carts to Hollowmere", "Escort the salt carts to Hollowmere" — overlap 22%
- salt: run 3: replacement "Seek an Alternative Path" vs "Escort the Salt Carts to Hollowmere", "Deliver the remaining salt carts to Hollowmere" — overlap 21%
- salt: run 4: replacement "Find an Alternate Pass" vs "Track Gethin One-Hand", "Guard the final leg to Hollowmere" — overlap 23%
- salt: run 5: replacement "Seek an Alternate Pass" vs "Secure the route to Hollowmere" — overlap 15%
- shrine: run 3: replacement "Secure the Crypt Against Return" vs "Secure the Hill Shrine" — overlap 21%