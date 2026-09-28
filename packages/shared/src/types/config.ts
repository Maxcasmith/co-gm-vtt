export type StoryProvider = "claude" | "openai" | "deepseek" | "kimi" | "qwen";

export type ReasoningEffort = "low" | "medium" | "high" | "maximum";

export interface ModelTier {
  provider: StoryProvider;
  model: string;
  effort?: ReasoningEffort;
  timeoutSeconds?: number; // undefined/empty = no timeout
}

export type AiFeature =
  | "campaignConcepts" | "dungeonPremise" | "dungeonScenarioSynopsis" | "backstoryGeneration" | "backstoryCheck" | "characterConceptSuggestion" | "worldLoreSync" | "storyboardCaptions"
  | "nemesisGeneration" | "dmBrief" | "questGeneration" | "dmChatResponse" | "sessionTriage" | "sessionRecap" | "tagEffectProcessing" | "plotHookNormalize"
  | "worldGeneration" | "dungeonGeneration" | "worldStateAdvance" | "genreClassification" | "propSelection" | "roomLayout"
  | "combatNarration" | "encounterGeneration" | "improvisedResolution"
  | "compendium";

export interface AiWorkflow {
  id: string;
  name: string;
  enabled: boolean;
  models: ModelTier[];
  features: AiFeature[];
}

export interface ImageConfig {
  generateWorldMap: boolean;
  generateTilesets: boolean;
  generateStoryboard: boolean;
  generateBestiaryPortraits: boolean;
  generatePropImages: boolean;
}

export type NarrationModel = "none" | "browser" | "gpt-4o-mini-tts";

export interface NarrationConfig {
  model: NarrationModel;
  voice: string;
}

export interface ApiKeys {
  openai: string;
  anthropic: string;
  deepseek: string;
  kimi: string;
  qwen: string;
}

export interface AppConfig {
  workflows: AiWorkflow[];
  apiKeys: ApiKeys;
  image: ImageConfig;
  narration: NarrationConfig;
  adminPassword: string;
  /** How long the DM waits for more player messages on the same track before replying, so near-simultaneous posts get one response. 0 = reply immediately. */
  dmBatchWindowSeconds: number;
}
