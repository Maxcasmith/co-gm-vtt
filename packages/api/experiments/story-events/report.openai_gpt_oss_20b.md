# Story events probe — openai/gpt-oss-20b (effort low)

## Lights on the Water #1 (59s)
Expect: daily, The Docks, ~01:00–03:00
- q-90000-start: day 1 1h → note on the-docks: Four smugglers row in under a tarpaulin and unload untaxed brandy into the harbour.
- q-90000-end: day 1 3h → notes:strike · note on the-docks: The smugglers leave after unloading, their cargo hidden and the docks quiet again. · consequence (daily)

## The Last Caravan #1 (16s)
Expect: once, a dawn window on day 1 or 2, North Gate or anywhere
- q-192600-start: day 2 5.5h → note on north-gate: The merchant caravan unloads its last crate of the cure for the fever and prepares to depart at dawn.
- q-192600-end: day 2 6.5h → notes:strike · note on north-gate: The caravan departs, taking the final crate of the cure with it, leaving no more supply in town. · consequence

## The Ring in the Well #1 (7s)
Expect: none
- (none)

## Toll at the Ford #1 (12s)
Expect: once, Grey Ford, no time (on arrival)
- q-grey-ford-arrive: on entering grey-ford → note on grey-ford: Three bandits lie in wait among the reeds, ready to rob anyone who attempts to cross the ford.

## Miss: a night of smuggling missed #1
Expect: continue, rearm
- continue, rearm true — The smugglers slipped away again, leaving the harbourmaster empty‑handed and the town’s coffers still shrinking.

## Miss: the caravan gone #1
Expect: failed
- failed, rearm false — The merchant caravan has already departed with the last crate of the fever cure and will not return this season.

## Lights on the Water #2 (3s)
Expect: daily, The Docks, ~01:00–03:00
- q-90000-start: day 1 1h → note on the-docks: Four smugglers row in and unload untaxed brandy under a tarpaulin.
- q-90000-end: day 1 3h → notes:strike · note on the-docks: They finish unloading and depart. · consequence (daily)

## The Last Caravan #2 (4s)
Expect: once, a dawn window on day 1 or 2, North Gate or anywhere
- q-190800-start: day 2 5h → note on north-gate: A merchant caravan carrying the cure for the fever departs through North Gate.
- q-190800-end: day 2 6h → notes:strike · note on north-gate: The caravan has left the town, taking the cure with it. · consequence

## The Ring in the Well #2 (1s)
Expect: none
- (none)

## Toll at the Ford #2 (3s)
Expect: once, Grey Ford, no time (on arrival)
- q-grey-ford-arrive: on entering grey-ford → note on grey-ford: Three bandits hide among reeds, watching for travelers to cross.

## Miss: a night of smuggling missed #2
Expect: continue, rearm
- continue, rearm true — The smugglers slipped through the night, unloading another batch of brandy beneath the tarpaulin before dawn.

## Miss: the caravan gone #2
Expect: failed
- failed, rearm false — The merchant caravan departed at dawn with the last crate of the fever cure aboard and has vanished for the season.
