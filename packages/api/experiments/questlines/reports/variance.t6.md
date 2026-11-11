# Suite 3 — variance by play — openai/gpt-oss-20b, 5 run(s) each, 257 calls

**Overall:** mean 87% · worst run 72% · spread ±6% · no pass line agreed yet

| Scenario | Mean | Worst | Spread |
|---|---|---|---|
| fiddle | 86% | 80% | ±4% |
| bees | 83% | 72% | ±8% |
| salt | 89% | 86% | ±2% |
| shrine | 91% | 89% | ±2% |

## Notes
- fiddle: run 1: replacement "Track Down the Fiddle’s Current Owner" vs "Retrieve the Harrow Fiddle", "Track down the collector in Brannock's Cross" — overlap 25%
- fiddle: run 2: replacement "Track Down the Fiddle" vs "Recover the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 31%
- fiddle: run 3: replacement "Recover the Fiddle from the Collector" vs "Track Dunne Rook to Brannock's Cross", "Retrieve the Fiddle from Brannock's Cross" — overlap 40%
- fiddle: run 4: replacement "Find the Fiddle Seller" vs "Retrieve the Harrow Fiddle", "Retrieve the Fiddle from Brannock’s Cross" — overlap 17%
- fiddle: run 5: replacement "Track the Collector" vs "Recover the Harrow Fiddle", "Retrieve the Harrow Fiddle" — overlap 29%
- bees: run 1, won: villainEscaped read as true, not false
- bees: run 1: replacement "Expose the Miller’s Lime" vs "Stop the Lime Dumping", "Clean the Brook" — overlap 18%
- bees: run 2: replacement "Expose the Miller’s Lime Pollution" vs "Clean the Brook", "Cleanse the Brook" — overlap 18%
- bees: run 3, won: villainEscaped read as undefined, not false
- bees: run 3: replacement "Stop the Lime Dumping" vs "Stop the Lime Wash", "Clean the Brook" — overlap 32%
- bees: run 4: replacement "Clean the Brook" vs "Stop the Miller's Lime Dump", "Clean the Brook" — overlap 37%
- bees: run 5: replacement "Gather Proof of Lime Pollution" vs "Stop the Lime Wash", "Reestablish the Orchard Hives" — overlap 12%
- salt: run 1: replacement "Find an Alternate Route" vs "Escort the Salt Carts to Hollowmere", "Secure the Salt Road to Hollowmere" — overlap 27%
- salt: run 2: replacement "Find an Alternative Path" vs "Intercept the Raiders", "Escort the remaining salt carts safely" — overlap 14%
- salt: run 3: replacement "Find an Alternate Route" vs "Escort the Carts to Hollowmere", "Deliver the Salt Carts to Hollowmere" — overlap 19%
- salt: run 4: replacement "Find an Alternate Route to Hollowmere" vs "Escort the salt carts to Hollowmere", "Send new salt carts through the Narrows", "Track down Gethin and retrieve the stolen salt" — overlap 23%
- salt: run 5: replacement "Find an Alternate Route" vs "Track Gethin One-Hand", "Cross the River Thar" — overlap 23%
- shrine: run 1: replacement "Hire a Crypt Guardian" vs "Track Down Ysolde Marr", "Secure the Shrine" — overlap 16%
- shrine: run 2: replacement "Secure the Hill Shrine" vs "Track down Ysolde Marr", "Track down Ysolde Marr" — overlap 9%
- shrine: run 3: replacement "Guard the Hill Shrine" vs "Guard the Shrine" — overlap 19%
- shrine: run 4: replacement "Seek Ysolde Marr" vs "Find Ysolde Marr", "Secure the Hill Shrine" — overlap 22%
- shrine: run 5: replacement "Secure the Crypt" vs "Find Ysolde Marr", "Secure the Crypt" — overlap 21%