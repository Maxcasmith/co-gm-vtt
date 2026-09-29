export type StoryProvider = "claude" | "openai" | "deepseek" | "kimi" | "qwen" | "custom";

export type ReasoningEffort = "low" | "medium" | "high" | "maximum";

export interface ModelTier {
  provider: StoryProvider;
  model: string;
  effort?: ReasoningEffort;
  timeoutSeconds?: number; // undefined/empty = no timeout
  /** provider: "custom" only — an OpenAI-compatible server, POST `baseUrl + /chat/completions`. */
  baseUrl?: string;
  /** provider: "custom" only — sent as `Authorization: Bearer <apiKey>`. */
  apiKey?: string;
}

export type TextFeature =
  | "campaignConcepts" | "dungeonPremise" | "dungeonScenarioSynopsis" | "backstoryGeneration" | "backstoryCheck" | "characterConceptSuggestion" | "worldLoreSync" | "storyboardCaptions"
  | "nemesisGeneration" | "dmBrief" | "questGeneration" | "dmChatResponse" | "sessionTriage" | "sessionRecap" | "tagEffectProcessing" | "plotHookNormalize"
  | "worldGeneration" | "dungeonGeneration" | "worldStateAdvance" | "genreClassification" | "propSelection" | "roomLayout"
  | "combatNarration" | "encounterGeneration" | "improvisedResolution" | "roomDescription"
  | "compendium";

/** Spoken outputs. Kept apart from TextFeature so an audio workflow can never claim a text feature, or the reverse. */
export const AUDIO_FEATURES = ["dmNarration", "combatVoice", "dungeonRoomVoice", "storyboardVoice", "backstoryVoice"] as const;
export type AudioFeature = typeof AUDIO_FEATURES[number];

export type AiFeature = TextFeature | AudioFeature;

export type WorkflowType = "text" | "audio";

/** A self-hosted or third-party TTS server: POST `host + endpoint` with `{ [textAttribute]: line, [voiceAttribute]: voiceName }`. */
export interface CustomVoice {
  provider: "custom";
  host: string;
  endpoint: string;
  textAttribute: string;
  voiceAttribute: string;
  voiceName: string;
}

/** The voice an audio workflow speaks with. Browser speech is free and needs no key. */
export type VoiceTier =
  | { provider: "openai"; model: "gpt-4o-mini-tts"; voice: string }
  | { provider: "browser" }
  | CustomVoice;

interface WorkflowBase {
  id: string;
  name: string;
  enabled: boolean;
}

export interface TextWorkflow extends WorkflowBase {
  type: "text";
  models: ModelTier[];
  features: TextFeature[];
}

/** One voice, no fallback chain: a line is either spoken by it or skipped. */
export interface AudioWorkflow extends WorkflowBase {
  type: "audio";
  voices: VoiceTier[];
  features: AudioFeature[];
}

export type AiWorkflow = TextWorkflow | AudioWorkflow;

export interface ImageConfig {
  generateWorldMap: boolean;
  generateTilesets: boolean;
  generateStoryboard: boolean;
  generateBestiaryPortraits: boolean;
  generatePropImages: boolean;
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
  adminPassword: string;
  /** How long the DM waits for more player messages on the same track before replying, so near-simultaneous posts get one response. 0 = reply immediately. */
  dmBatchWindowSeconds: number;
}
