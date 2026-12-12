/** "customProvider" = a provider from the Custom Providers page, looked up by `ModelTier.providerId`. */
export type StoryProvider = "claude" | "openai" | "deepseek" | "kimi" | "qwen" | "custom" | "customProvider";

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
  /** provider: "customProvider" only — the CustomTextProvider id; `model` is one of its `models`. */
  providerId?: string;
}

/** An extra key/value merged into a custom provider's request body. Values are typed as text and
 * sent JSON-coerced ("0.7" → 0.7, "true" → true), anything unparseable stays a string. */
export interface CustomParam {
  key: string;
  value: string;
}

/** An OpenAI-compatible server (local LLM etc.): POST `baseUrl + /chat/completions`. */
export interface CustomTextProvider {
  id: string;
  name: string;
  type: "text";
  baseUrl: string;
  apiKey: string;
  models: string[];
  params: CustomParam[];
}

/** A TTS server: POST `host + endpoint` with `{ ...params, [textAttribute]: line, [voiceAttribute]: voice }`. */
export interface CustomAudioProvider {
  id: string;
  name: string;
  type: "audio";
  host: string;
  endpoint: string;
  textAttribute: string;
  voiceAttribute: string;
  voices: string[];
  params: CustomParam[];
}

/** An OpenAI-compatible image server: POST `baseUrl + /images/generations` (JSON), or `/images/edits` (multipart) when a
 * reference image rides along. `transparent` / `reference` say whether it can do a transparent background or take a
 * reference image — an image chain skips it for a transparent call it can't do, and sends it no reference it can't take. */
export interface CustomImageProvider {
  id: string;
  name: string;
  type: "image";
  baseUrl: string;
  apiKey: string;
  models: string[];
  params: CustomParam[];
  transparent: boolean;
  reference: boolean;
}

/** Saved to a local file on the API machine only — never config.json, a DB or S3. */
export type CustomProvider = CustomTextProvider | CustomAudioProvider | CustomImageProvider;

export type TextFeature =
  | "campaignConcepts" | "dungeonPremise" | "dungeonScenarioSynopsis" | "backstoryGeneration" | "backstoryCheck" | "characterConceptSuggestion" | "characterBuildPick" | "worldLoreSync" | "storyboardCaptions"
  | "nemesisGeneration" | "dmBrief" | "questGeneration" | "dmChatResponse" | "sessionTriage" | "sessionRecap" | "tagEffectProcessing" | "plotHookNormalize" | "puzzleNormalize" | "puzzleSolver" | "puzzleClues" | "puzzleDesign" | "arenaBrief" | "transcriptStrip"
  | "worldGeneration" | "worldFrame" | "worldSeed" | "worldLore" | "dungeonGeneration" | "worldStateAdvance" | "genreClassification" | "propSelection" | "roomLayout"
  | "combatNarration" | "encounterGeneration" | "improvisedResolution" | "roomDescription"
  | "compendium" | "actionClassifier" | "wandJudge" | "combatSides" | "dungeonDirector" | "dungeonEpilogue" | "dungeonAdaptation" | "dungeonStory" | "dmBlend";

/** Spoken outputs. Kept apart from TextFeature so an audio workflow can never claim a text feature, or the reverse. */
/** gpt-4o-mini-tts's voices — the names an OpenAI audio workflow, its NPC lists and a game's narrator pick from. */
export const OPENAI_TTS_VOICES = ['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse'] as const;

export const AUDIO_FEATURES = ["dmNarration", "combatVoice", "dungeonRoomVoice", "storyboardVoice", "backstoryVoice"] as const;
export type AudioFeature = typeof AUDIO_FEATURES[number];

/** Generated pictures. Kept apart like AUDIO_FEATURES; each runs only while an enabled image workflow ticks it (api imageFeatureOn). */
export const IMAGE_FEATURES = ["tilesets", "storyboardImages", "bestiaryPortraits", "propImages", "coverArt", "itemIcons", "npcFaces"] as const;
export type ImageFeature = typeof IMAGE_FEATURES[number];

export type AiFeature = TextFeature | AudioFeature | ImageFeature;

export type WorkflowType = "text" | "audio" | "image";

/** Which kind of workflow can own `feature`. */
export const workflowTypeOf = (feature: AiFeature): WorkflowType =>
  (AUDIO_FEATURES as readonly AiFeature[]).includes(feature) ? "audio" : (IMAGE_FEATURES as readonly AiFeature[]).includes(feature) ? "image" : "text";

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
  | CustomVoice
  | { provider: "customProvider"; providerId: string; voice: string };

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
  /** Voice names (of the same provider as `voices[0]`) an NPC of that gender is given at random, once, the first time
   * the DM speaks as them (api npcVoice.ts). Empty or missing = NPC lines stay in the narrator's voice. */
  npcVoices?: { male: string[]; female: string[] };
}

/** One card of an image chain: OpenAI's own image models, or a model of a Custom Providers image server. */
export interface ImageTier {
  provider: "openai" | "customProvider";
  model: string;
  timeoutSeconds?: number; // undefined/empty = no timeout
  /** provider: "customProvider" only — the CustomImageProvider id; `model` is one of its `models`. */
  providerId?: string;
}

/** Built-in OpenAI image models. A transparent call on gpt-image-2 is drawn by the flare model (api providers/openai.ts). */
export const OPENAI_IMAGE_MODELS = ["gpt-image-2", "gpt-image-2.5-flare"] as const;

/** A fallback chain like a text workflow's: each image is drawn by the first card that can (api providers/imageChain.ts). */
export interface ImageWorkflow extends WorkflowBase {
  type: "image";
  models: ImageTier[];
  features: ImageFeature[];
}

export type AiWorkflow = TextWorkflow | AudioWorkflow | ImageWorkflow;

export interface ApiKeys {
  openai: string;
  anthropic: string;
  deepseek: string;
  kimi: string;
  qwen: string;
}

export interface AppConfig {
  workflows: AiWorkflow[];
  /** Merged in from the local custom-providers file on read, stripped on save. API keys are blanked in GET /api/config. */
  customProviders: CustomProvider[];
  apiKeys: ApiKeys;
  /** How long the DM waits for more player messages on the same track before replying, so near-simultaneous posts get one response. 0 = reply immediately. */
  dmBatchWindowSeconds: number;
  /** Content sources players may pick from (contentSources.ts) — the SRD is always on whatever this holds. Global for now. */
  enabledSources: string[];
  /** Development only: session end archives the chat log but skips every LLM pass (entity notes, acts, story tags, session notes, goal review). The API ignores it outside NODE_ENV=development. */
  devSkipSessionProcessing: boolean;
  /** Development only: new campaigns and dungeon crawls are generated as small test worlds (2 regions,
   * 3 places a town, 3–4 dungeon rooms) — cheap test data. The API ignores it outside NODE_ENV=development. */
  devTestWorlds: boolean;
  /** Development only: finishing a character skips the backstory-to-world-lore pass (no LLM call). The API ignores it outside NODE_ENV=development. */
  devSkipBackstoryIntegration: boolean;
  /** Development only: no image is generated anywhere, whatever the image workflows tick — every pipeline uses only the
   * art already stored (api imageFeatureOn). The API ignores it outside NODE_ENV=development. */
  devSkipArt: boolean;
}
