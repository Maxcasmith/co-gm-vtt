import type { Quest } from "./world.ts";
import type { Questline } from "./questlines.ts";

// A co-GM game's quest editor (docs/CO-GM.md, Quests): the GM writes questlines and the quests in them by hand, over the
// same stores the VDM writes (api storageWorld.ts upsertQuestlines / upsertQuests). A new quest is Undiscovered until
// the GM reveals it; Resolve hands the questline in and pays its coin (api quests/progress.ts handIn).

/** One questline and its quests, in order — what the editor lists, opens and saves. */
export interface GmQuestline { line: Questline; quests: Quest[] }
