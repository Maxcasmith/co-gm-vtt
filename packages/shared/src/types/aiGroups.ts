import type { AiFeature } from "./config.ts";
import type { WorldMeta } from "./world.ts";

/** The sections of AI a co-GM game's GM switches on and off as a whole (docs/CO-GM.md). */
export const AI_GROUPS = ["narration", "combatNarration", "world", "dungeons", "triage", "recaps", "voices", "images", "characterHelpers"] as const;
export type AiGroup = typeof AI_GROUPS[number];

/** The areas inside each section, each with its own switch, in the order the GM reads them. */
export const AI_AREAS = {
  narration: ["answering", "improvisedActions", "roomDescriptions"],
  combatNarration: ["blows", "bossMoments", "aftermath"],
  world: ["npcs", "factions", "places", "quests", "nemeses", "worldMoves", "backstoryLore"],
  dungeons: ["scenes", "encounters", "dungeonBuilding", "puzzles", "dungeonRunning"],
  triage: ["sessionFiling", "discordRecordings", "npcMemories"],
  recaps: ["sessionRecap", "captions"],
  voices: ["narratorVoice", "combatVoices", "roomVoice", "storyboardVoices", "backstoryVoices"],
  images: ["creaturePortraits", "propArt", "tiles", "storyboardArt", "coverArt"],
  characterHelpers: ["concepts", "autoBuild", "backstoryWriting", "backstoryChecks"],
} as const satisfies Record<AiGroup, readonly string[]>;
export type AiArea = typeof AI_AREAS[AiGroup][number];

const GROUP_OF_AREA = Object.fromEntries(AI_GROUPS.flatMap(g => AI_AREAS[g].map(a => [a, g]))) as Record<AiArea, AiGroup>;
export const isAiArea = (area: unknown): area is AiArea => typeof area === "string" && Object.hasOwn(GROUP_OF_AREA, area);

/** What each area is called: on the GM's switches, and in the server's "AI is off for …". */
export const AI_AREA_NAMES: Record<AiArea, string> = {
  answering: "Answering Players", improvisedActions: "Improvised Combat Actions", roomDescriptions: "Room Descriptions",
  blows: "Blows and Spells", bossMoments: "Boss Moments", aftermath: "Finishers and Aftermath",
  npcs: "NPCs", factions: "Factions", places: "Places", quests: "Quests and Plot Hooks", nemeses: "Nemeses",
  worldMoves: "The World Moving On", backstoryLore: "Backstories Into the World",
  scenes: "Scenes", encounters: "Encounters and Bosses", dungeonBuilding: "Dungeon Building", puzzles: "Puzzles", dungeonRunning: "Running the Dungeon",
  sessionFiling: "Filing the Session", discordRecordings: "Discord Recordings", npcMemories: "NPC Memories",
  sessionRecap: "Session Recap", captions: "Storyboard Captions",
  narratorVoice: "Narrator Voice", combatVoices: "Combat Voice", roomVoice: "Room Text Voice", storyboardVoices: "Storyboard Voice", backstoryVoices: "Backstory Voice",
  creaturePortraits: "Creature Portraits", propArt: "Props", tiles: "Floors and Walls", storyboardArt: "Storyboard Pictures", coverArt: "Cover Art",
  concepts: "Character Concepts", autoBuild: "Auto-Build", backstoryWriting: "Writing Backstories", backstoryChecks: "Checking Backstories",
};

/** The area a feature belongs to, unless its call says a narrower one (a model several areas share: world writing,
 * combat narration…). A Record, so a new AiFeature fails the type check until it's given an area. */
export const AI_AREA_OF: Record<AiFeature, AiArea> = {
  // Live DM: replies, adjudication, reading what players mean.
  dmChatResponse: "answering", dmBrief: "answering", dmBlend: "answering", tagEffectProcessing: "answering",
  actionClassifier: "answering", wandJudge: "answering", combatSides: "answering",
  improvisedResolution: "improvisedActions", roomDescription: "roomDescriptions",
  combatNarration: "blows",
  // Planning VDM: building and advancing the world.
  campaignConcepts: "places", worldGeneration: "places", worldFrame: "places", worldSeed: "places", worldLore: "places",
  genreClassification: "places", compendium: "places",
  worldLoreSync: "backstoryLore", worldStateAdvance: "worldMoves", questGeneration: "quests", plotHookNormalize: "quests",
  nemesisGeneration: "nemeses",
  dungeonGeneration: "dungeonBuilding", dungeonPremise: "dungeonBuilding", dungeonScenarioSynopsis: "dungeonBuilding",
  dungeonStory: "dungeonBuilding", roomLayout: "dungeonBuilding", propSelection: "dungeonBuilding",
  arenaBrief: "scenes", encounterGeneration: "encounters",
  dungeonDirector: "dungeonRunning", dungeonAdaptation: "dungeonRunning", dungeonEpilogue: "dungeonRunning",
  puzzleNormalize: "puzzles", puzzleSolver: "puzzles", puzzleClues: "puzzles", puzzleDesign: "puzzles",
  sessionTriage: "sessionFiling", transcriptStrip: "discordRecordings",
  sessionRecap: "sessionRecap", storyboardCaptions: "captions",
  backstoryGeneration: "backstoryWriting", backstoryCheck: "backstoryChecks", characterConceptSuggestion: "concepts",
  characterBuildPick: "autoBuild",
  dmNarration: "narratorVoice", combatVoice: "combatVoices", dungeonRoomVoice: "roomVoice", storyboardVoice: "storyboardVoices", backstoryVoice: "backstoryVoices",
  tilesets: "tiles", storyboardImages: "storyboardArt", bestiaryPortraits: "creaturePortraits", propImages: "propArt", coverArt: "coverArt",
  // Drawn from the admin pages only, never for a game.
  itemIcons: "propArt", npcFaces: "creaturePortraits",
};

/** What a co-GM table is told about who runs it (`gm:state`). */
export type GmState = NonNullable<WorldMeta["gm"]>;

/** The name the GM's own lines go out under (chat log, speech view). The VDM reads them as narration. */
export const GM_SENDER = "Game Master";

/** A new co-GM game starts as a plain VTT: every section off (its areas wait, on). */
export const AI_GROUPS_OFF = Object.fromEntries(AI_GROUPS.map(g => [g, false])) as Record<AiGroup, boolean>;

/** Whether an area's AI runs: the VDM is tagged in (it then plays exactly like full AI), or both its section and the
 * area itself are on. */
export const areaOn = (gm: GmState, area: AiArea): boolean =>
  gm.vdmTagged || (gm.ai[GROUP_OF_AREA[area]] && !gm.aiOff?.includes(area));

/** Whether `feature` may run for this game, as part of `area`. A full-AI game (no `mode`) always may. */
export function aiAllowed(meta: Pick<WorldMeta, "mode" | "gm"> | null | undefined, feature: AiFeature, area: AiArea = AI_AREA_OF[feature]): boolean {
  if (meta?.mode !== "co-gm") return true;
  return !!meta.gm && areaOn(meta.gm, area);
}
