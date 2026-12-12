import type { AiFeature } from "./config.ts";
import type { WorldMeta } from "./world.ts";

/** The switches a co-GM game's GM flips (docs/CO-GM.md). Each AI feature belongs to exactly one. */
export const AI_GROUPS = ["narration", "combatNarration", "world", "dungeons", "triage", "recaps", "voices", "images", "characterHelpers"] as const;
export type AiGroup = typeof AI_GROUPS[number];

/** A Record, so a new AiFeature fails the type check until it's given a group. */
export const AI_GROUP_OF: Record<AiFeature, AiGroup> = {
  // Live DM: replies, adjudication, reading what players mean.
  dmChatResponse: "narration", dmBrief: "narration", dmBlend: "narration", tagEffectProcessing: "narration",
  improvisedResolution: "narration", actionClassifier: "narration", wandJudge: "narration", combatSides: "narration",
  roomDescription: "narration",
  combatNarration: "combatNarration",
  // Planning VDM: building and advancing the world.
  campaignConcepts: "world", worldGeneration: "world", worldFrame: "world", worldSeed: "world", worldLore: "world",
  worldLoreSync: "world", worldStateAdvance: "world", genreClassification: "world", questGeneration: "world",
  nemesisGeneration: "world", plotHookNormalize: "world", compendium: "world",
  dungeonGeneration: "dungeons", dungeonPremise: "dungeons", dungeonScenarioSynopsis: "dungeons", roomLayout: "dungeons",
  propSelection: "dungeons", encounterGeneration: "dungeons", dungeonDirector: "dungeons", dungeonAdaptation: "dungeons",
  dungeonStory: "dungeons", dungeonEpilogue: "dungeons", puzzleNormalize: "dungeons", puzzleSolver: "dungeons",
  puzzleClues: "dungeons", puzzleDesign: "dungeons", arenaBrief: "dungeons",
  sessionTriage: "triage", transcriptStrip: "triage",
  sessionRecap: "recaps", storyboardCaptions: "recaps",
  backstoryGeneration: "characterHelpers", backstoryCheck: "characterHelpers", characterConceptSuggestion: "characterHelpers",
  characterBuildPick: "characterHelpers",
  dmNarration: "voices", combatVoice: "voices", dungeonRoomVoice: "voices", storyboardVoice: "voices", backstoryVoice: "voices",
  tilesets: "images", storyboardImages: "images", bestiaryPortraits: "images", propImages: "images", coverArt: "images",
  itemIcons: "images", npcFaces: "images",
};

/** What a co-GM table is told about who runs it (`gm:state`). */
export type GmState = NonNullable<WorldMeta["gm"]>;

/** The name the GM's own lines go out under (chat log, speech view). The VDM reads them as narration. */
export const GM_SENDER = "Game Master";

/** A new co-GM game starts as a plain VTT: every switch off. */
export const AI_GROUPS_OFF = Object.fromEntries(AI_GROUPS.map(g => [g, false])) as Record<AiGroup, boolean>;

/** Whether `feature` may run for this game. A full-AI game (no `mode`) always may; a co-GM game may while the VDM is
 * tagged in (it then plays exactly like full AI) or while the GM has the feature's group switched on. */
export function aiAllowed(meta: Pick<WorldMeta, "mode" | "gm"> | null | undefined, feature: AiFeature): boolean {
  if (meta?.mode !== "co-gm") return true;
  return !!meta.gm && (meta.gm.vdmTagged || meta.gm.ai[AI_GROUP_OF[feature]]);
}
